/**
 * Bringing structures onto the builder's canvas: uploaded files (.cdx, .cdxml, .chemdraft), pasted SMILES
 * (or ChemDraft's Edit > Copy As > SMILES), and a ChemDraft clipboard PNG whose embedded drawing survived the
 * browser. Each import returns the molecule objects to append (the editor's append endpoint places them and
 * gives them fresh ids, one undo step per import), what was refused and why, and plain notes.
 *
 * Bounds: a file or picture of at most MAX_IMPORT_BYTES is read; pasted text of at most MAX_PASTE_CHARS, and
 * at most MAX_PASTE_LINES SMILES at once. Nothing is changed silently:
 * - a file whose visible layer was edited outside ChemDraft opens the ChemDraft drawing saved inside it, and
 *   says so; a file with no readable document is refused with the reader's reason;
 * - a reader warning that may touch chemistry refuses the molecule it names (by its id, the id it had in the
 *   file, or the file id of one of its atoms or bonds), or every molecule of the file when it names none the
 *   builder can trace; informational warnings (INFORMATIONAL_WARNING) are listed;
 * - a page that holds a bracket, a bracket group or a repeat count (of any kind or usage), or that a bracket or
 *   repeat-unit reader warning names, is refused as a whole with BRACKETS_REFUSAL; such a warning that names no
 *   page refuses every page of the file;
 * - every page of a file is read, and the page count is stated;
 * - a pasted SMILES followed by a CXSMILES extension block (" |...|") is refused before it is read: the
 *   block is chemistry (radicals, stereo groups) the plain SMILES does not carry;
 * - a pasted SMILES whose molecule does not read back as the SMILES (a lost isotope, radical or stated
 *   configuration) is refused;
 * - a paste that is neither SMILES nor ChemDraft's own data is refused with FOREIGN_PASTE, one plain line.
 */
import type { ChemDraftDocument, DocumentObject, MoleculeObject } from "@chemdraft/chem-core";
import { looksLikeSmilesStrict } from "@chemdraft/clipboard-adapter";
import { applyPatch, createEmptyDocument } from "@chemdraft/chem-core";
import {
  createSmilesMolecule, SMILES_PASTE_SOURCE, type PastedStructureDepiction
} from "@chemdraft/document-workflow-core";
import * as OCL from "openchemlib";
import { openNativeDocument, parseSelectionClipboardPayload, SMILES_PASTE_OPTIONS } from "../../../documentWorkflow";
// The package's index does not re-export the reader yet; this is its own module, pure and bounded.
import { readChemDraftSelectionFromPng } from "../../../../../../packages/clipboard-adapter/src/pngSelection";
import { emptyGameDocument, readDrawing } from "../../mark/molecule";

/** The largest file or picture the builder reads. */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
/** The longest pasted text the builder reads. */
export const MAX_PASTE_CHARS = 100_000;
/** The most SMILES one paste may hold (the builder takes 60 problems). */
export const MAX_PASTE_LINES = 100;

export const FOREIGN_PASTE =
  "Only SMILES or a ChemDraft drawing can be pasted here. From other drawing programs, copy the structure as SMILES.";
export const PNG_WITHOUT_DRAWING =
  "This picture has no ChemDraft drawing in it (the browser may have removed it). In ChemDraft use Edit > Copy As > SMILES and paste again, or save the file as .chemdraft and upload it.";
export const TOO_LARGE = `The file is larger than ${MAX_IMPORT_BYTES / 1024 / 1024} MB, the builder's limit.`;
export const PASTE_LOSES_CHEMISTRY =
  "Pasting it would change it (an isotope, a radical or a stated configuration would be lost), so it was not added.";
export const VISIBLE_LAYER_EDITED =
  "This file was changed outside ChemDraft after ChemDraft saved it; the ChemDraft drawing saved inside it was used.";

export interface ImportRefusal {
  /** What was refused: a molecule's name or id, a SMILES, or the whole file. */
  item: string;
  reason: string;
}

export interface ImportResult {
  /** Molecule objects to append to the canvas, in order (their ids may collide with the canvas's: the append endpoint remaps them). */
  molecules: MoleculeObject[];
  refused: ImportRefusal[];
  /** Plain notes: page count, cosmetic warnings, objects that are not molecules, a visible-layer conflict. */
  notes: string[];
}

const refusedImport = (item: string, reason: string): ImportResult => ({ molecules: [], refused: [{ item, reason }], notes: [] });

/**
 * Reader warnings that do not touch chemistry: they are listed as notes. Every other warning is taken to touch
 * it and refuses the molecule it names (or every molecule, when it names none). Each kept molecule is still
 * read by the game's own reader when the tutor goes on (readMolecule.ts).
 * - an external file was opened (generic: what it omitted is warned about separately);
 * - no canonical structure string was stored (the graph itself is kept, and is what the game reads);
 * - the visible layer was edited (handled: the embedded ChemDraft document is used, and said so);
 * - colours, fonts, page offsets, arrows, objects that are not chemistry;
 * - atom-map numbers are not kept (they are not part of a target's identity).
 * Bracket and repeat-unit warnings are none of these: they refuse their page (isBracketWarning).
 */
const INFORMATIONAL_WARNING = new RegExp([
  "^cdxml\\.external_subset_imported$", "^cdxml\\.structure_string_not_derived$", "^cdxml\\.visible_layer_modified$",
  "^cdx\\.native_payload_modified$", "^cdxml\\.native_payload_hash_mismatch$", "^cdxml\\.colou?r_", "^cdxml\\.font_",
  "^cdxml\\.page_offset_invalid$", "^cdxml\\.unknown_objects_not_saved$", "^cdxml\\.wavy_dual_shaft_arrow_straightened$",
  "^document\\.atom_maps_not_kept$", "^selection\\.warning$"
].join("|"));

interface ReaderWarning {
  code: string;
  message: string;
  sourceObjectId?: string;
}

export const BRACKETS_REFUSAL = "Brackets and repeat units are not supported in problem sets; remove them and try again.";
export const UNATTRIBUTED_WARNING = (message: string) =>
  `The file reader reported a change it could not tie to one molecule, so no molecule of the file was added: ${message}`;

/** The source ids that name a page object or a part of one: its id, the id it had in the file, its atoms' and bonds' file ids. */
function sourceIdsOf(object: DocumentObject): string[] {
  const ids = [object.id, (object as { compatibility?: { originalId?: unknown } }).compatibility?.originalId];
  if (object.type === "molecule") for (const part of [...object.atoms, ...object.bonds]) ids.push((part as { cdxmlSourceId?: unknown }).cdxmlSourceId);
  return ids.filter((id): id is string => typeof id === "string" && id !== "");
}

/** Every source id that names a page object or a part of one (sourceIdsOf), to its object. */
function sourceOwners(document: ChemDraftDocument): Map<string, { objectId: string; molecule: boolean }> {
  const owners = new Map<string, { objectId: string; molecule: boolean }>();
  const claim = (id: string, objectId: string, molecule: boolean) => {
    const known = owners.get(id);
    // An id two objects share names neither for certain: it is taken to name no one (unattributed).
    if (known && known.objectId !== objectId) owners.set(id, { objectId: "", molecule: true });
    else owners.set(id, { objectId, molecule });
  };
  for (const page of document.pages) {
    for (const object of page.objects) for (const id of sourceIdsOf(object)) claim(id, object.id, object.type === "molecule");
  }
  return owners;
}

/** Whether a reader warning is about a bracket, a bracket group or a repeat unit (its code, or a selection's message). */
function isBracketWarning(warning: ReaderWarning): boolean {
  return /bracket|repeat|sru|polymer/i.test(warning.code) || /bracket|repeat/i.test(warning.message);
}

/** Keys whose string value names an object's kind (a native type, an unknown object's source type, a raw element or graphic type). */
const KIND_KEYS = new Set(["type", "sourceObjectType", "name", "GraphicType"]);

/**
 * Whether a page object is, holds or carries a bracket, a bracket group or a repeat count, wherever the reader
 * put it: a native bracket, an unknown object preserved from a bracket group, or bracket or repeat fields kept
 * in compatibility data. Bounded by the import's size; deep nesting is taken as a bracket (refused).
 */
function carriesBracket(value: unknown, depth = 0): boolean {
  if (depth > 64) return true;
  if (Array.isArray(value)) return value.some(entry => carriesBracket(entry, depth + 1));
  if (value === null || typeof value !== "object") return false;
  for (const [key, entry] of Object.entries(value)) {
    if (/bracket|repeat/i.test(key)) return true;
    if (KIND_KEYS.has(key) && typeof entry === "string" && /bracket|repeat/i.test(entry)) return true;
    if (carriesBracket(entry, depth + 1)) return true;
  }
  return false;
}

/** The pages (by index) refused for brackets: those that carry one, those a bracket warning names, every page for a warning that names none. */
function bracketPages(document: ChemDraftDocument, warnings: readonly ReaderWarning[]): Set<number> {
  const refused = new Set<number>();
  document.pages.forEach((page, index) => {
    if (page.objects.some(object => object.type === "bracket" || carriesBracket(object))) refused.add(index);
  });
  // An id on several pages names each of them.
  const pagesOf = new Map<string, Set<number>>();
  document.pages.forEach((page, index) => {
    for (const object of page.objects) for (const id of sourceIdsOf(object)) pagesOf.set(id, (pagesOf.get(id) ?? new Set()).add(index));
  });
  for (const warning of warnings) {
    if (!isBracketWarning(warning)) continue;
    const named = warning.sourceObjectId === undefined ? undefined : pagesOf.get(warning.sourceObjectId);
    for (const index of named ?? document.pages.keys()) refused.add(index);
  }
  return refused;
}

/** The molecules of every page of a document, the notes and refusals its reader warnings call for. */
function moleculesOfDocument(document: ChemDraftDocument, warnings: readonly ReaderWarning[], label: string): ImportResult {
  const result: ImportResult = { molecules: [], refused: [], notes: [] };
  // A page with a bracket of any kind is refused whole (bracketPages); its warnings say nothing more.
  const bracketed = bracketPages(document, warnings);
  const chemistry = warnings.filter(warning => !INFORMATIONAL_WARNING.test(warning.code) && !isBracketWarning(warning));
  // A chemistry warning is tied to a molecule through the source id it names: the molecule's own id, the id
  // it had in the file, or the file id of one of its atoms or bonds. One that names no object, or a part the
  // builder cannot trace (a CDX atom node of an external file), refuses every molecule of the file.
  const owners = sourceOwners(document);
  const owned = new Map<string, ReaderWarning[]>();
  const unattributed: ReaderWarning[] = [];
  for (const warning of chemistry) {
    const owner = warning.sourceObjectId === undefined ? undefined : owners.get(warning.sourceObjectId);
    if (!owner || owner.objectId === "") unattributed.push(warning);
    else owned.set(owner.objectId, [...(owned.get(owner.objectId) ?? []), warning]);
  }
  // Listed once each; that no structure string was stored says nothing a tutor can act on.
  const notes = warnings.filter(entry => INFORMATIONAL_WARNING.test(entry.code) && !isBracketWarning(entry) && entry.code !== "cdxml.structure_string_not_derived");
  for (const message of new Set(notes.map(warning => warning.message))) result.notes.push(message);
  // A warning about an object that is not a molecule (it is not added) is listed.
  for (const [objectId, own] of owned) {
    if (owners.get(objectId)?.molecule === false) for (const warning of own) result.notes.push(warning.message);
  }
  let others = 0;
  let molecules = 0;
  const pages = document.pages.length;
  document.pages.forEach((page, index) => {
    const pageMolecules = page.objects.filter((object): object is MoleculeObject => object.type === "molecule");
    molecules += pageMolecules.length;
    if (bracketed.has(index)) {
      // The whole page, with one message: nothing on it is added, molecules or not.
      result.refused.push({ item: pages === 1 ? label : `${label}: page ${index + 1}`, reason: BRACKETS_REFUSAL });
      return;
    }
    others += page.objects.length - pageMolecules.length;
    for (const object of pageMolecules) {
      const reasons = [
        ...(unattributed.length > 0 ? [UNATTRIBUTED_WARNING(unattributed.map(warning => warning.message).join(" "))] : []),
        ...(owned.get(object.id) ?? []).map(warning => warning.message)
      ];
      if (reasons.length > 0) result.refused.push({ item: `${label}: molecule ${object.id}`, reason: reasons.join(" ") });
      else result.molecules.push(object);
    }
  });
  result.notes.unshift(`${label}: read ${pages} page${pages === 1 ? "" : "s"}, ${molecules} molecule${molecules === 1 ? "" : "s"}.`);
  if (others > 0) result.notes.push(`${label}: ${others} object${others === 1 ? " that is" : "s that are"} not a molecule (text, arrows, shapes) ${others === 1 ? "was" : "were"} not added.`);
  if (molecules === 0 && bracketed.size === 0) result.refused.push({ item: label, reason: "It has no molecules." });
  return result;
}

/** What openNativeDocument returned, as an import. */
function fromOpenResult(open: ReturnType<typeof openNativeDocument>, label: string): ImportResult {
  const warnings = open.warnings as readonly ReaderWarning[];
  if (open.document) return moleculesOfDocument(open.document, warnings, label);
  if (open.conflict) {
    // The warnings describe the visible layer, which is not used.
    const result = moleculesOfDocument(open.conflict.embeddedDocument, [], label);
    result.notes.push(VISIBLE_LAYER_EDITED);
    return result;
  }
  const reason = warnings.map(warning => warning.message).join(" ") || "It has no drawing the builder can read.";
  return refusedImport(label, reason);
}

const CDX_SIGNATURE = "VjCD0100";

/** An uploaded file (see the module comment). Never throws. */
export function importStructureFile(name: string, bytes: Uint8Array): ImportResult {
  const label = name || "The file";
  if (bytes.length > MAX_IMPORT_BYTES) return refusedImport(label, TOO_LARGE);
  if (bytes.length === 0) return refusedImport(label, "The file is empty.");
  const binary = /\.cdx$/i.test(name) || String.fromCharCode(...bytes.subarray(0, 8)) === CDX_SIGNATURE;
  try {
    if (binary) return fromOpenResult(openNativeDocument(bytes), label);
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return refusedImport(label, "The file is not a ChemDraft, CDXML or CDX file (it is not text, and not binary CDX).");
    }
    return fromOpenResult(openNativeDocument(text), label);
  } catch (error) {
    return refusedImport(label, `The file cannot be read (${(error as Error).message}).`);
  }
}

/** A ChemDraft clipboard PNG: its embedded drawing when it survived, else PNG_WITHOUT_DRAWING. Never throws. */
export function importPastedPng(bytes: Uint8Array): ImportResult {
  if (bytes.length > MAX_IMPORT_BYTES) return refusedImport("The picture", TOO_LARGE);
  const read = readChemDraftSelectionFromPng(bytes);
  if (read.status === "absent") return refusedImport("The picture", PNG_WITHOUT_DRAWING);
  if (read.status === "invalid") return refusedImport("The picture", `${PNG_WITHOUT_DRAWING} (${read.error})`);
  return importSelectionJson(read.json, "The picture");
}

/** ChemDraft's private selection JSON (from a PNG or the clipboard). */
function importSelectionJson(json: string, label: string): ImportResult {
  let payload: ReturnType<typeof parseSelectionClipboardPayload>;
  try {
    payload = parseSelectionClipboardPayload(json);
  } catch {
    payload = undefined;
  }
  if (!payload) return refusedImport(label, `${PNG_WITHOUT_DRAWING} (its drawing data cannot be read)`);
  const document = createEmptyDocument();
  const holder: ChemDraftDocument = { ...document, pages: [{ ...document.pages[0]!, objects: payload.objects }] };
  const warnings = (payload.warnings ?? []).map(message => ({ code: "selection.warning", message }));
  return moleculesOfDocument(holder, warnings, label);
}

/** What SMILES paste needs from the app: its depiction (and, optionally, its identity verification). */
export interface SmilesPasteDeps {
  /** smilesListPaste's depictSmilesForPaste; undefined for text that is not SMILES. */
  depict(smiles: string, signal?: AbortSignal): Promise<{ depiction: PastedStructureDepiction; warnings?: string[]; molecule?: MoleculeObject } | undefined>;
  /** smilesPasteIdentity's verifySmilesPaste: throws when the depiction is not the SMILES. */
  verify?(depiction: PastedStructureDepiction, smiles: string): Promise<void>;
}

/** The app's own SMILES paste path (loaded on first use, so the builder's core stays light until a paste). */
export async function appSmilesPasteDeps(): Promise<SmilesPasteDeps> {
  const [{ depictSmilesForPaste }, { verifySmilesPaste }] = await Promise.all([
    import("../../../smilesListPaste"), import("../../../smilesPasteIdentity")
  ]);
  return { depict: (smiles, signal) => depictSmilesForPaste(smiles, signal ? { signal } : {}), verify: verifySmilesPaste };
}

/** A one-atom SMILES (looksLikeSmilesStrict wants two characters). */
const ONE_ATOM = /^(?:[BCNOPSFI]|Cl|Br)$/;

export const CXSMILES_REFUSAL =
  "It carries CXSMILES extensions after the SMILES (the |...| part: radicals, stereo groups, labels or coordinates), which the builder cannot keep, so it was not added. Paste the plain SMILES.";

interface PastedLine {
  smiles: string;
  /** The line goes on with a CXSMILES extension block ("SMILES |...|"), which is chemistry, not a name. */
  extended: boolean;
}

/** The lines of a paste: each line's first field and whether a CXSMILES block follows it; undefined when it is not a SMILES list. */
function pastedLines(text: string): PastedLine[] | undefined {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(line => line !== "");
  if (lines.length === 0) return undefined;
  const parsed = lines.map(line => {
    const [first, ...rest] = line.split(/\s+/);
    return { smiles: first!.replace(/^["']|["']$/g, ""), extended: rest.join(" ").startsWith("|") };
  });
  if (!parsed.every(line => looksLikeSmilesStrict(line.smiles) || ONE_ATOM.test(line.smiles))) return undefined;
  return parsed;
}

/** The SMILES of a paste, one per line (the first field of a line; a name may follow it), or undefined when it is not a SMILES list. */
export function pastedSmilesTokens(text: string): string[] | undefined {
  return pastedLines(text)?.map(line => line.smiles);
}

/** The stereo-, isotope- and charge-sensitive ID code of a SMILES, or undefined. */
function idcodeOf(smiles: string): string | undefined {
  try {
    return OCL.Molecule.fromSmiles(smiles).getIDCode();
  } catch {
    return undefined;
  }
}

/** Whether a molecule object reads (as the game reads it) as exactly this SMILES. */
function readsAs(molecule: MoleculeObject, smiles: string): boolean {
  const document = emptyGameDocument("builder-paste");
  const read = readDrawing(applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object: molecule }));
  if (read.status !== "ready") return false;
  try {
    return read.molecule.getIDCode() === idcodeOf(smiles);
  } catch {
    return false;
  }
}

/**
 * Pasted text: SMILES (one per line), ChemDraft's own CDXML, or ChemDraft's private selection JSON. Anything
 * else is refused with FOREIGN_PASTE. `deps` is the app's SMILES paste path (appSmilesPasteDeps).
 */
export async function importPastedText(text: string, deps: SmilesPasteDeps, signal?: AbortSignal): Promise<ImportResult> {
  if (text.length > MAX_PASTE_CHARS) return refusedImport("The paste", `The paste is longer than ${MAX_PASTE_CHARS.toLocaleString("en-US")} characters, the builder's limit.`);
  const trimmed = text.replace(/^﻿/, "").trim();
  if (trimmed === "") return refusedImport("The paste", "The paste is empty.");
  if (trimmed.startsWith("<")) {
    // A ChemDraft CDXML (it carries ChemDraft's own document) is read; any other XML is another program's.
    let open: ReturnType<typeof openNativeDocument>;
    try {
      open = openNativeDocument(trimmed);
    } catch {
      return refusedImport("The paste", FOREIGN_PASTE);
    }
    return open.source === "native-payload" ? fromOpenResult(open, "The paste") : refusedImport("The paste", FOREIGN_PASTE);
  }
  if (trimmed.startsWith("{")) {
    const payload = (() => {
      try {
        return parseSelectionClipboardPayload(trimmed);
      } catch {
        return undefined;
      }
    })();
    return payload ? importSelectionJson(trimmed, "The paste") : refusedImport("The paste", FOREIGN_PASTE);
  }
  const lines = pastedLines(trimmed);
  if (!lines) return refusedImport("The paste", FOREIGN_PASTE);
  if (lines.length > MAX_PASTE_LINES) return refusedImport("The paste", `The paste has ${lines.length} lines; the builder reads at most ${MAX_PASTE_LINES} at once.`);
  const result: ImportResult = { molecules: [], refused: [], notes: [] };
  let notSmiles = 0;
  const holder = createEmptyDocument();
  const reserved = new Set<string>();
  for (const { smiles, extended } of lines) {
    signal?.throwIfAborted();
    // Refused before anything reads the SMILES: what follows it is chemistry the SMILES alone does not carry.
    if (extended) {
      result.refused.push({ item: smiles, reason: CXSMILES_REFUSAL });
      continue;
    }
    try {
      const parsed = await deps.depict(smiles, signal);
      if (!parsed) {
        notSmiles++;
        result.refused.push({ item: smiles, reason: "It is not a SMILES the builder can read." });
        continue;
      }
      await deps.verify?.(parsed.depiction, smiles);
      const molecule = parsed.molecule ?? createSmilesMolecule(holder, { x: 100, y: 100 }, parsed.depiction, smiles,
        { ...SMILES_PASTE_SOURCE, reservedObjectIds: reserved }, SMILES_PASTE_OPTIONS);
      reserved.add(molecule.id);
      if (!readsAs(molecule, smiles)) {
        result.refused.push({ item: smiles, reason: PASTE_LOSES_CHEMISTRY });
        continue;
      }
      result.molecules.push(molecule);
      for (const warning of parsed.warnings ?? []) result.notes.push(`${smiles}: ${warning}`);
    } catch (error) {
      if (signal?.aborted) throw error;
      result.refused.push({ item: smiles, reason: (error as Error).message || "It cannot be read." });
    }
  }
  // Nothing in it was SMILES after all: it is another program's text.
  if (notSmiles === lines.length) return refusedImport("The paste", FOREIGN_PASTE);
  return result;
}
