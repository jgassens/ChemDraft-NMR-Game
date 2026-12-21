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
 * - a page that holds a bracket, a bracket group or a repeat count (of any kind or usage, anywhere in its
 *   objects' data: findBracket in mark/brackets.ts, the one detector), or that a bracket or repeat-unit reader
 *   warning names, is refused as a whole with BRACKETS_REFUSAL; such a warning that names no page, or a bracket
 *   in the document's preserved fields, refuses every page of the file;
 * - every page of a file is read, and the page count is stated;
 * - a name typed after a pasted SMILES (the rest of its line, trimmed) is returned beside the molecule it names
 *   (ImportResult.names); it never decides whether the line is SMILES;
 * - a pasted SMILES followed by a CXSMILES extension block (" |...|") is refused before it is read: the
 *   block is chemistry (radicals, stereo groups) the plain SMILES does not carry;
 * - a pasted SMILES is drawn by the chemistry the game itself runs under the site's script policy: OpenChemLib
 *   (the ocl-adapter's depictSmiles2D and ChemDraft's createSmilesMolecule, as the game depicts its targets).
 *   RDKit is never started: its JavaScript glue compiles functions from strings at load, which the site's
 *   Content-Security-Policy forbids;
 * - SMILES paste is a deliberately narrow, safe subset, checked against the text as WRITTEN (writtenSmiles.ts)
 *   and the Problem Setter's own valence table (valenceTable.ts), never only against OpenChemLib's reading of
 *   itself (OpenChemLib normalizes some structures while it parses them). Whether the paste is a SMILES list at all
 *   is judged by one linear scan per line (smilesShaped), and the page gets a turn before each line's own checks,
 *   the first included. Before any parser reads a line, it is
 *   refused for a line longer than MAX_WRITTEN_LINE_CHARS (before it is tokenized), for a stereo mark ('/', '\',
 *   '@': stereo is drawn on the canvas), for more than MAX_PASTE_WRITTEN_ATOMS written atoms of any kind or more
 *   than MAX_BUILDER_HEAVY_ATOMS heavy atoms (D, T, [2H], [3H], [H] count as hydrogens), for '.' (several parts),
 *   for text outside the strict subset the builder reads itself (an empty or unbalanced branch included), for an
 *   element the table does not list, and for an aromatic ring that cannot be given alternating single and double
 *   bonds as written (c1cccc1, c1-c-c-c-c-c-1). The line is then read once by OpenChemLib, drawn, and read by the
 *   game; both readings must have exactly the charged atoms written (element and charge; CN(=O)=O is refused, not
 *   redrawn with charges), pass the valence table atom by atom, and be the graph the text writes under an atom
 *   mapping (writtenSmiles.ts compareGraphs: every atom's element, charge, mass and hydrogens, every bond's
 *   adjacency and order; a Kekulé spelling of an aromatic ring is the same ring, and a ring written aromatic that a
 *   reading holds as an allowed Kekulé assignment of it, 2-pyridone or caffeine, is too: aromaticity flags alone are
 *   OpenChemLib's perception, not chemistry); the game's reading must also be OpenChemLib's (its ID code, and the ID
 *   code of its SMILES read again). A radical, an aromatic ring that
 *   cannot alternate (with the [nH] hint), an atom written aromatic outside a ring (c:c, c#n), a bonded chloride, several parts, a lost D or T label each get their own
 *   message; an atom is named by its written number only when the written-to-parsed mapping is certain;
 * - a paste that is neither SMILES nor ChemDraft's own data is refused with FOREIGN_PASTE, one plain line.
 */
import type { ChemDraftDocument, DocumentObject, MoleculeObject } from "@chemdraft/chem-core";
import { readChemDraftSelectionFromPng } from "@chemdraft/clipboard-adapter";
import { applyPatch, createEmptyDocument } from "@chemdraft/chem-core";
import {
  createSmilesMolecule, pastedStructureDepictionFromMolfile, SMILES_PASTE_SOURCE, type PastedStructureDepiction
} from "@chemdraft/document-workflow-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import * as OCL from "openchemlib";
import { openNativeDocument, parseSelectionClipboardPayload, SMILES_PASTE_OPTIONS } from "../../../documentWorkflow";
import { BRACKETS_REFUSAL, findBracket } from "../../mark/brackets";
import { emptyGameDocument, readDrawing } from "../../mark/molecule";
import { MAX_BUILDER_HEAVY_ATOMS } from "./cuts";
import { atomName, radicalAtom } from "./readMolecule";
import { TABLE_CHARGED_NAMES, TABLE_ELEMENTS, tableFinding, valenceList, type TableFinding } from "./valenceTable";
import {
  atomSymbol, compareGraphs, countWrittenAtoms, isWrittenHydrogen, MAX_WRITTEN_LINE_CHARS, moleculeCharges, moleculeGraph, readWrittenSmiles,
  unknownWrittenElement, writtenCharges, writtenGraph, type ComparedGraph, type WrittenSmiles
} from "./writtenSmiles";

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
  "Pasting it would change it (an isotope, a charge, a radical or a stated configuration would be lost), so it was not added.";
export const PASTE_SEVERAL_PARTS =
  "It is made of several separate parts (a salt, or several molecules joined by '.'). The game plays those in Draw mode only, so it was not added. Paste each molecule on a line of its own.";
export const PASTE_RADICAL =
  "It has a radical (an unpaired electron), which the game's fragments cannot carry, so it was not added.";
/** The note for a pasted double bond whose E/Z the SMILES leaves open (it is drawn and played open). */
export const UNSTATED_EZ_NOTE = (count: number) =>
  `E/Z is not stated for ${count} double bond${count === 1 ? "" : "s"}: ${count === 1 ? "it is" : "they are"} drawn and played without a configuration.`;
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
  /**
   * SMILES paste only, and only when an accepted line carried a name: the name typed after each accepted SMILES
   * on its line (the rest of the line, trimmed), index for index with `molecules`; undefined for a line with no
   * name. The page makes it the problem's name.
   */
  names?: (string | undefined)[];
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

/** The one plain bracket message (mark/brackets.ts), re-exported here for the importers' callers. */
export { BRACKETS_REFUSAL };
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

/** The pages (by index) refused for brackets: those that carry one, those a bracket warning names, every page for a warning that names none. */
function bracketPages(document: ChemDraftDocument, warnings: readonly ReaderWarning[]): Set<number> {
  const refused = new Set<number>();
  // The one bracket detector (mark/brackets.ts), page by page; preserved document-level fields name every page.
  document.pages.forEach((page, index) => {
    if (findBracket({ ...document, pages: [page], compatibility: { warnings: [] } })) refused.add(index);
  });
  if (findBracket({ ...document, pages: [] })) for (const index of document.pages.keys()) refused.add(index);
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

/** What SMILES paste needs: a depiction. */
export interface SmilesPasteDeps {
  /** The SMILES drawn for ChemDraft; undefined for text that is not SMILES. Throws a chemistry refusal. */
  depict(smiles: string, signal?: AbortSignal): Promise<{ depiction: PastedStructureDepiction; warnings?: string[]; molecule?: MoleculeObject } | undefined>;
}

/** Hydrogen isotopes as the molfile reader names them (it reads M  ISO 2 and 3 on an H as the elements D and T). */
const HYDROGEN_ISOTOPE_ELEMENTS = new Set(["D", "T"]);

/**
 * A SMILES drawn by OpenChemLib, as the game draws its targets (depictSmiles2D: it refuses a SMILES whose reading
 * would invent a radical or change a bracket atom's hydrogens), with every isotope its molfile states carried
 * onto the atom it belongs to: a heavy isotope as the atom's isotope, deuterium and tritium as the elements D and T
 * (as a molfile reader and a drawn label give them). Throws for text OpenChemLib cannot read as SMILES.
 */
export function depictSmilesWithOpenChemLib(smiles: string): { depiction: PastedStructureDepiction; warnings?: string[] } {
  const drawn = depictSmiles2D(smiles, SMILES_PASTE_OPTIONS);
  // The depiction's atoms are its molfile's atoms, in the same order; an isotope is carried only onto an atom of
  // the same element (anything else is left out, and the read-back check then refuses the paste).
  const fromMolfile = pastedStructureDepictionFromMolfile(drawn.molfile).atoms;
  const atoms = drawn.atoms.map((atom, index) => {
    const stated = fromMolfile[index];
    if (stated && atom.element === "H" && HYDROGEN_ISOTOPE_ELEMENTS.has(stated.element)) return { ...atom, element: stated.element };
    return stated?.isotope !== undefined && stated.element === atom.element ? { ...atom, isotope: stated.isotope } : atom;
  });
  const open = drawn.bonds.filter(bond => bond.stereo === "either").length;
  return { depiction: { atoms, bonds: drawn.bonds }, ...(open > 0 ? { warnings: [UNSTATED_EZ_NOTE(open)] } : {}) };
}

/**
 * The Problem Setter's SMILES paste: OpenChemLib only (depictSmilesWithOpenChemLib, then importPastedText's own
 * read-back check), which runs under the site's script policy. No RDKit engine is ever started.
 */
export async function appSmilesPasteDeps(): Promise<SmilesPasteDeps> {
  return { depict: async smiles => depictSmilesWithOpenChemLib(smiles) };
}

/** A one-atom SMILES (smilesShaped otherwise wants two characters). */
const ONE_ATOM = /^(?:[BCNOPSFI]|Cl|Br)$/;

export const CXSMILES_REFUSAL =
  "It carries CXSMILES extensions after the SMILES (the |...| part: radicals, stereo groups, labels or coordinates), which the builder cannot keep, so it was not added. Paste the plain SMILES.";

interface PastedLine {
  smiles: string;
  /** The line goes on with a CXSMILES extension block ("SMILES |...|"), which is chemistry, not a name. */
  extended: boolean;
  /** The rest of the line after the SMILES and whitespace, trimmed, as typed; undefined when nothing follows. */
  name?: string;
}

/** The characters a SMILES may hold (the clipboard adapter's looksLikeSmiles set), by character code. */
const SMILES_CHARACTER = (() => {
  const table = new Uint8Array(128);
  for (const char of "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789@+-[]()=#$%./\\:*") table[char.charCodeAt(0)] = 1;
  return table;
})();
const isSmilesCharacter = (code: number) => code < 128 && SMILES_CHARACTER[code] === 1;
const isLetter = (code: number) => (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
const isLowercase = (code: number) => code >= 97 && code <= 122;

/**
 * Whether a line's first field looks like SMILES, in one linear pass (no pattern that can backtrack: a paste of
 * 100,000 characters is judged in a few milliseconds). It decides what the clipboard adapter's looksLikeSmilesStrict
 * decides: at least two characters, every one a SMILES character, a letter among them, not an InChI, and outside
 * bracket atoms ([...], when a ']' closes them) and Cl/Br no lowercase letter but the aromatic b c n o p s. A
 * one-atom line (C, N, Cl) is SMILES too. A line too long to read is still a SMILES line when it passes (it is
 * refused on its own, PASTE_LINE_TOO_LONG).
 */
export function smilesShaped(smiles: string): boolean {
  if (ONE_ATOM.test(smiles)) return true;
  if (smiles.length < 2 || smiles.startsWith("InChI=")) return false;
  let letter = false;
  // The first ']' at or after the scan's position: found once each, so the scan stays linear however many '[' there are.
  let nextClose = smiles.indexOf("]");
  for (let at = 0; at < smiles.length; at++) {
    const code = smiles.charCodeAt(at);
    if (!isSmilesCharacter(code)) return false;
    if (code === 91 /* [ */ && nextClose > at) {
      // A bracket atom: its inside may hold any letters; every character of it is still checked.
      for (let inside = at + 1; inside < nextClose; inside++) {
        const within = smiles.charCodeAt(inside);
        if (!isSmilesCharacter(within)) return false;
        if (isLetter(within)) letter = true;
      }
      at = nextClose;
      nextClose = smiles.indexOf("]", at + 1);
      continue;
    }
    if (at === nextClose) nextClose = smiles.indexOf("]", at + 1);
    if (!isLetter(code)) continue;
    letter = true;
    const next = smiles[at + 1];
    if ((code === 67 /* C */ && next === "l") || (code === 66 /* B */ && next === "r")) {
      at++;
      continue;
    }
    if (isLowercase(code) && !"bcnops".includes(smiles[at]!)) return false;
  }
  return letter;
}

/**
 * The lines of a paste: each line's first field, whether a CXSMILES block follows it, and otherwise the name typed
 * after it (the rest of the line; it never decides whether the line is SMILES); undefined when it is not a SMILES
 * list. Linear in the paste's length (smilesShaped), so it runs before the first yield.
 */
function pastedLines(text: string): PastedLine[] | undefined {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(line => line !== "");
  if (lines.length === 0) return undefined;
  const parsed: PastedLine[] = [];
  for (const line of lines) {
    const space = line.search(/\s/);
    const first = space < 0 ? line : line.slice(0, space);
    const rest = space < 0 ? "" : line.slice(space).trimStart();
    const smiles = first.replace(/^["']/, "").replace(/["']$/, "");
    if (!smilesShaped(smiles)) return undefined;
    const extended = rest.startsWith("|");
    parsed.push({ smiles, extended, ...(!extended && rest !== "" ? { name: rest.trimEnd() } : {}) });
  }
  return parsed;
}

/** The SMILES of a paste, one per line (the first field of a line; a name may follow it), or undefined when it is not a SMILES list. */
export function pastedSmilesTokens(text: string): string[] | undefined {
  return pastedLines(text)?.map(line => line.smiles);
}

/** A pasted line longer than MAX_WRITTEN_LINE_CHARS, refused before it is tokenized. */
export const PASTE_LINE_TOO_LONG = (length: number) =>
  `It is ${length.toLocaleString("en-US")} characters long; a pasted line may be at most ${MAX_WRITTEN_LINE_CHARS.toLocaleString("en-US")}, so it was not added.`;
/** A pasted line whose comparison with the text could not finish quickly (a bounded search ran out). */
export const PASTE_CHECK_TOO_COMPLEX =
  "It could not be checked against the text quickly enough, so it was not added. Draw it on the canvas instead.";
/** The most atoms of any kind (hydrogens included) a pasted line may write; a longer line is refused before anything reads it. */
export const MAX_PASTE_WRITTEN_ATOMS = 200;
/** A pasted line of more written atoms of any kind than MAX_PASTE_WRITTEN_ATOMS. */
export const PASTE_TOO_MANY_ATOMS = (atoms: number) =>
  `It writes ${atoms} atoms (hydrogens included); a pasted line may write at most ${MAX_PASTE_WRITTEN_ATOMS}, so it was not added.`;
/** A pasted SMILES of more heavy atoms than a problem may have (MAX_BUILDER_HEAVY_ATOMS), counted as written. */
export const PASTE_TOO_LARGE = (heavy: number) =>
  `It has ${heavy} heavy atoms; a problem set takes at most ${MAX_BUILDER_HEAVY_ATOMS}, so it was not added.`;
/** A pasted SMILES with a stereo mark ('/', '\\', '@'), refused before it is read. */
export const PASTE_STEREO =
  "Stated stereo cannot be pasted: draw it on the canvas, where you can choose Play without stereo, or paste it without / \\ @.";
/** A pasted SMILES whose charged atoms would not land as written. */
export const PASTE_CHARGES =
  "It would be redrawn with different charges, so it was not added. Write the charges as you mean them, e.g. C[N+](=O)[O-].";
/** A pasted SMILES the builder's own reading of the text does not cover. */
export const PASTE_UNREADABLE = "It is not a SMILES the builder can read.";
/** An aromatic ring OpenChemLib cannot give alternating single and double bonds (it would read a radical). */
export const PASTE_AROMATIC_RING =
  "Its aromatic ring cannot be given alternating single and double bonds as written, so it was not added.";
/** A correctly written aromatic ring that the reading gives an unpaired electron (lowercase pyridine written with '='). */
export const PASTE_AROMATIC_MISREAD =
  "Its aromatic ring is not read as written, so it was not added. Write the ring in lowercase without '=' (c1ccncc1), or in capitals with alternating bonds (C1=CC=NC=C1).";
/** An atom written aromatic (lowercase) that is on no ring (c:c, c#n). */
export const PASTE_AROMATIC_OUTSIDE_RING =
  "It writes an atom aromatic (lowercase) outside a ring, so it was not added. Only ring atoms can be aromatic: write a chain in capitals with its bonds, e.g. C=C or C#N.";
/** The hint added to PASTE_AROMATIC_RING when the ring has a nitrogen written without a hydrogen. */
export const PASTE_NH_HINT = "If a ring nitrogen carries a hydrogen, write it [nH] (pyrrole is c1cc[nH]c1).";

/** "Its atom 2 (N+)" when the written atom is known for certain, else "Its N+ atom". */
const subject = (name: string, number: number | undefined) => (number === undefined ? `Its ${name} atom` : `Its atom ${number} (${name})`);
/** A charged atom that can only be read with an unpaired electron (a chloride bonded to carbon). */
export const PASTE_CHARGE = (atom: string, number?: number) =>
  `${subject(atom, number)} cannot have that charge with these bonds (it would need an unpaired electron), so it was not added. Check the charge.`;
/** An atom whose bonds and hydrogens add up to a valence the table does not allow its element and charge. */
export const PASTE_VALENCE = (atom: string, occupied: number, allowed: readonly number[], number?: number) =>
  `${subject(atom, number)} makes ${occupied} bond${occupied === 1 ? "" : "s"} (hydrogens counted); ${atom} makes ${valenceList(allowed)}, so it was not added. Check the bonds and charges there.`;
/** A charge the table does not list for its element. */
export const PASTE_CHARGE_NOT_TAKEN = (atom: string, number?: number) =>
  `${subject(atom, number)} has a charge problem sets do not take (only ${TABLE_CHARGED_NAMES}), so it was not added. Draw it on the canvas without that charge.`;
/** An element the table does not list. */
export const PASTE_ELEMENT = (symbol: string) =>
  `It contains ${symbol}; problem sets take only ${TABLE_ELEMENTS.slice(0, -1).join(", ")} and ${TABLE_ELEMENTS[TABLE_ELEMENTS.length - 1]}, so it was not added.`;
/** A deuterium or tritium label the paste would not keep (a drawn D or T label is kept). */
export const PASTE_HYDROGEN_ISOTOPE =
  "Its deuterium or tritium label would be lost by pasting, so it was not added. Draw the D (or T) label on the canvas instead.";

/**
 * The written atom number (1-based) of each OpenChemLib atom, when the mapping is certain: OpenChemLib keeps the
 * written order of a SMILES without hydrogen atoms of their own (it moves those, and may drop them), so the
 * mapping is taken only for such a line, with as many atoms as written and every element in the written order.
 * Otherwise undefined, and messages name the element only.
 */
function writtenNumbers(molecule: OCL.Molecule, written: WrittenSmiles): ((atom: number) => number) | undefined {
  if (written.atoms.some(isWrittenHydrogen) || molecule.getAllAtoms() !== written.atoms.length) return undefined;
  for (let atom = 0; atom < written.atoms.length; atom++) if (atomSymbol(molecule, atom) !== written.atoms[atom]!.symbol) return undefined;
  return atom => atom + 1;
}

/** Whether the text writes an aromatic nitrogen with no hydrogen and two neighbours (pyrrole's nitrogen, written without its H). */
function writesBareRingNitrogen(written: WrittenSmiles): boolean {
  return written.atoms.some((atom, index) => {
    if (!atom.aromatic || atom.symbol !== "N" || (atom.hydrogens ?? 0) > 0) return false;
    const neighbours = written.bonds.flatMap(bond => (bond.from === index ? [bond.to] : bond.to === index ? [bond.from] : []));
    return neighbours.length === 2 && !neighbours.some(other => isWrittenHydrogen(written.atoms[other]!));
  });
}

/** The refusal for what the valence table found in a pasted molecule. */
function pasteTableRefusal(finding: TableFinding, number: ((atom: number) => number) | undefined): string {
  if (finding.kind === "element") return PASTE_ELEMENT(finding.symbol);
  if (finding.kind === "charge") return PASTE_CHARGE_NOT_TAKEN(finding.name, number?.(finding.atom));
  return PASTE_VALENCE(finding.name, finding.occupied, finding.allowed, number?.(finding.atom));
}

/** The refusal for an aromatic ring that cannot be given alternating bonds, with the [nH] hint when it applies. */
const aromaticRingRefusal = (written: WrittenSmiles) => (writesBareRingNitrogen(written) ? `${PASTE_AROMATIC_RING} ${PASTE_NH_HINT}` : PASTE_AROMATIC_RING);

/**
 * Why a molecule (OpenChemLib's reading of the line, or the game's reading of the drawing that landed) is not
 * what the text writes, or undefined: several parts; a radical (an aromatic ring OpenChemLib cannot give
 * alternating bonds, a charge an atom cannot carry with its bonds, or a radical as such); charged atoms other than
 * the written ones; an atom the valence table refuses; a graph other than the written one (compareGraphs), with
 * its own message when the masses differ by a written D or T that is missing. `number` maps an atom to its written
 * number when that is certain (writtenNumbers), and then the written order is the first mapping tried.
 */
function pasteRefusal(molecule: OCL.Molecule, written: WrittenSmiles, graph: ComparedGraph, number: ((atom: number) => number) | undefined): string | undefined {
  if (molecule.getFragments().length > 1) return PASTE_SEVERAL_PARTS;
  const radical = radicalAtom(molecule);
  if (radical !== undefined) {
    // An aromatic atom as written: the written atom itself when the mapping is certain, else a ring atom of an element the text writes aromatic.
    const aromatic = number
      ? written.atoms[number(radical) - 1]!.aromatic
      : molecule.isRingAtom(radical) && written.atoms.some(atom => atom.aromatic && atom.symbol === atomSymbol(molecule, radical));
    // The text's own Kekulé assignment was found before any reading (writtenGraph), so a reading that gives an
    // aromatic atom an unpaired electron has misread a ring the text writes correctly.
    if (aromatic) return PASTE_AROMATIC_MISREAD;
    if (molecule.getAtomCharge(radical) !== 0) return PASTE_CHARGE(atomName(molecule, radical), number?.(radical));
    return PASTE_RADICAL;
  }
  if (moleculeCharges(molecule).join() !== writtenCharges(written).join()) return PASTE_CHARGES;
  const finding = tableFinding(molecule);
  if (finding) return pasteTableRefusal(finding, number);
  // Aromaticity flags are not compared: a ring written aromatic that the reading holds as an allowed Kekulé
  // assignment of it (2-pyridone, caffeine) is the molecule written (compareGraphs' "kekule" rule).
  const comparison = compareGraphs(graph, moleculeGraph(molecule), { orderCertain: number !== undefined });
  if (comparison === "hydrogenIsotope") return PASTE_HYDROGEN_ISOTOPE;
  if (comparison === "tooComplex") return PASTE_CHECK_TOO_COMPLEX;
  return comparison === "same" ? undefined : PASTE_LOSES_CHEMISTRY;
}

/** Gives the page a turn (painting, input) between two pasted lines. */
const yieldToPage = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/** The game's reading of a molecule object (as the game reads a drawing), or undefined when it cannot read it. */
function landedReading(molecule: MoleculeObject): OCL.Molecule | undefined {
  const document = emptyGameDocument("builder-paste");
  const read = readDrawing(applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object: molecule }));
  return read.status === "ready" ? read.molecule : undefined;
}

/**
 * Whether the game's reading of the landed molecule is exactly OpenChemLib's reading of the line, compared by
 * OpenChemLib's stereo-, isotope-, charge- and radical-sensitive ID code: the game's reading itself, and the game's
 * reading written as SMILES (what the problem set will hold) and read again. The SMILES texts are not compared:
 * OpenChemLib's toIsomericSmiles depends on the atom order and Kekulé form it starts from, so one molecule can
 * give c1cc2ccccc2cc1 or c(cc1)cc2c1cccc2 (naphthalene), and the ID code is its canonical form. This alone is
 * OpenChemLib against itself: pasteRefusal compares both readings with the text as well.
 */
function readsAs(landed: OCL.Molecule, pasted: OCL.Molecule): boolean {
  try {
    const idcode = pasted.getIDCode();
    return landed.getIDCode() === idcode && OCL.Molecule.fromSmiles(landed.toIsomericSmiles()).getIDCode() === idcode;
  } catch {
    return false;
  }
}

/**
 * Pasted text: SMILES (one per line), ChemDraft's own CDXML, or ChemDraft's private selection JSON. Anything
 * else is refused with FOREIGN_PASTE. `deps` draws the SMILES (appSmilesPasteDeps: OpenChemLib).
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
  const names: (string | undefined)[] = [];
  let notSmiles = 0;
  const holder = createEmptyDocument();
  const reserved = new Set<string>();
  for (const { smiles, extended, name } of lines) {
    // Each line is read on the page's own thread: the page gets a turn before each, the first included, so only the
    // linear checks above (size, shape) run before the first turn.
    signal?.throwIfAborted();
    await yieldToPage();
    signal?.throwIfAborted();
    // Refused before anything reads the SMILES: what follows it is chemistry the SMILES alone does not carry.
    if (extended) {
      result.refused.push({ item: smiles, reason: CXSMILES_REFUSAL });
      continue;
    }
    // Stated stereo is refused before anything reads the line: it is drawn on the canvas, where the tutor chooses.
    if (/[\\/@]/.test(smiles)) {
      result.refused.push({ item: smiles, reason: PASTE_STEREO });
      continue;
    }
    // Too long to read at all: refused before it is tokenized.
    if (smiles.length > MAX_WRITTEN_LINE_CHARS) {
      result.refused.push({ item: smiles, reason: PASTE_LINE_TOO_LONG(smiles.length) });
      continue;
    }
    // Too large, counted as written before any parser reads it (OpenChemLib's reading of a long chain takes
    // seconds): every atom, hydrogens included, then the heavy atoms a problem may have.
    const counted = countWrittenAtoms(smiles);
    if (counted.all > MAX_PASTE_WRITTEN_ATOMS) {
      result.refused.push({ item: smiles, reason: PASTE_TOO_MANY_ATOMS(counted.all) });
      continue;
    }
    if (counted.heavy > MAX_BUILDER_HEAVY_ATOMS) {
      result.refused.push({ item: smiles, reason: PASTE_TOO_LARGE(counted.heavy) });
      continue;
    }
    if (smiles.includes(".")) {
      result.refused.push({ item: smiles, reason: PASTE_SEVERAL_PARTS });
      continue;
    }
    // The text as written, read without OpenChemLib: what every atom must be once read.
    const written = readWrittenSmiles(smiles);
    if (!written) {
      notSmiles++;
      result.refused.push({ item: smiles, reason: PASTE_UNREADABLE });
      continue;
    }
    const unknown = unknownWrittenElement(written);
    if (unknown !== undefined) {
      result.refused.push({ item: smiles, reason: PASTE_ELEMENT(unknown) });
      continue;
    }
    // The graph the text writes: an aromatic atom on no ring, or an aromatic ring that cannot alternate as
    // written, is refused here.
    const shape = writtenGraph(written);
    if (shape.status !== "graph") {
      const reason = shape.status === "aromaticOutsideRing" ? PASTE_AROMATIC_OUTSIDE_RING
        : shape.status === "kekule" ? aromaticRingRefusal(written) : PASTE_CHECK_TOO_COMPLEX;
      result.refused.push({ item: smiles, reason });
      continue;
    }
    // The importer's one reading of the line, checked against the text.
    let pasted: OCL.Molecule | undefined;
    try {
      pasted = OCL.Molecule.fromSmiles(smiles);
    } catch {
      pasted = undefined;
    }
    if (!pasted || pasted.getAllAtoms() === 0) {
      notSmiles++;
      result.refused.push({ item: smiles, reason: PASTE_UNREADABLE });
      continue;
    }
    const refusal = pasteRefusal(pasted, written, shape.graph, writtenNumbers(pasted, written));
    if (refusal) {
      result.refused.push({ item: smiles, reason: refusal });
      continue;
    }
    try {
      const parsed = await deps.depict(smiles, signal);
      if (!parsed) {
        notSmiles++;
        result.refused.push({ item: smiles, reason: PASTE_UNREADABLE });
        continue;
      }
      const molecule = parsed.molecule ?? createSmilesMolecule(holder, { x: 100, y: 100 }, parsed.depiction, smiles,
        { ...SMILES_PASTE_SOURCE, reservedObjectIds: reserved }, SMILES_PASTE_OPTIONS);
      reserved.add(molecule.id);
      // What landed, as the game reads it: checked against the text, then against the importer's reading.
      const landed = landedReading(molecule);
      const landedRefusal = landed ? pasteRefusal(landed, written, shape.graph, undefined) : PASTE_LOSES_CHEMISTRY;
      if (landedRefusal) {
        result.refused.push({ item: smiles, reason: landedRefusal });
        continue;
      }
      // Both readings are the written graph by now (a lost D or T was named at the mass comparison): any
      // difference left between them is reported in general terms.
      if (!readsAs(landed!, pasted)) {
        result.refused.push({ item: smiles, reason: PASTE_LOSES_CHEMISTRY });
        continue;
      }
      result.molecules.push(molecule);
      names.push(name);
      for (const warning of parsed.warnings ?? []) result.notes.push(`${smiles}: ${warning}`);
    } catch (error) {
      if (signal?.aborted) throw error;
      result.refused.push({ item: smiles, reason: (error as Error).message || "It cannot be read." });
    }
  }
  // Nothing in it was SMILES after all: it is another program's text.
  if (notSmiles === lines.length) return refusedImport("The paste", FOREIGN_PASTE);
  if (names.some(name => name !== undefined)) result.names = names;
  return result;
}
