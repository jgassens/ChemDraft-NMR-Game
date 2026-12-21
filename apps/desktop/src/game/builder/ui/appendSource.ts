/**
 * What the Problem Setter hands the editor's append endpoint for an import: each accepted molecule on a page of
 * its own (so the editor places each clear of the rest), with the charge and radical marks of the page it came
 * from that belong to it (marksOfMolecule), so a native tetramethylammonium drawn with a + mark arrives with its
 * charge, not as a neutral nitrogen.
 *
 * The core's imports (core/importStructures.ts) return the accepted molecules only. The page this file builds
 * comes from the same reader run again on the same input (`importSourceDocument`), and each accepted molecule is
 * found in it in order, by its whole content. If that fails while the input has marks, the import is refused
 * rather than added without them.
 */
import { createEmptyDocument, type ChemDraftDocument, type DocumentPage, type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
import { readChemDraftSelectionFromPng } from "@chemdraft/clipboard-adapter";
import { committedElectronMarkAssignments, openNativeDocument, parseSelectionClipboardPayload } from "../../../documentWorkflow";

/** Said when an import's molecules cannot be matched with the marks drawn on them. */
export const MARKS_NOT_KEPT = "Its charge or radical marks could not be kept with their molecules, so nothing was added. Save it again in ChemDraft and upload that file.";

const CDX_SIGNATURE = "VjCD0100";

function documentOfOpen(open: ReturnType<typeof openNativeDocument>): ChemDraftDocument | undefined {
  return open.document ?? open.conflict?.embeddedDocument;
}

function selectionDocument(json: string): ChemDraftDocument | undefined {
  const payload = parseSelectionClipboardPayload(json);
  if (!payload) return undefined;
  const empty = createEmptyDocument();
  return { ...empty, pages: [{ ...empty.pages[0]!, objects: payload.objects }] };
}

/**
 * The document an import read, read again the way the core reads it: an uploaded file (`bytes` with its name),
 * pasted text (ChemDraft's CDXML or selection JSON; SMILES has no marks), or a clipboard PNG. Undefined when
 * there is none. Never throws.
 */
export function importSourceDocument(input: { file: { name: string; bytes: Uint8Array } } | { text: string } | { png: Uint8Array }): ChemDraftDocument | undefined {
  try {
    if ("file" in input) {
      const { name, bytes } = input.file;
      const binary = /\.cdx$/i.test(name) || String.fromCharCode(...bytes.subarray(0, 8)) === CDX_SIGNATURE;
      if (binary) return documentOfOpen(openNativeDocument(bytes));
      return documentOfOpen(openNativeDocument(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    }
    if ("text" in input) {
      const trimmed = input.text.replace(/^﻿/, "").trim();
      if (trimmed.startsWith("<")) {
        const open = openNativeDocument(trimmed);
        return open.source === "native-payload" ? documentOfOpen(open) : undefined;
      }
      if (trimmed.startsWith("{")) return selectionDocument(trimmed);
      return undefined;
    }
    const read = readChemDraftSelectionFromPng(input.png);
    return read.status === "found" ? selectionDocument(read.json) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The charge and radical marks (and atom-anchored lone pairs) of a page that belong to `moleculeId`, by the app's
 * one owner rule (documentWorkflow's atomOwnedMarksByMoleculeId): an explicitly atom-anchored mark belongs to its
 * atom; any other charge or radical mark to the atom the committed resolver gives it, judged on the whole page as
 * read (refused molecules included). A mark whose owner is not its stored anchor is anchored to that atom, as a
 * copy in the app is, so nothing can resolve it differently on its new page.
 */
export function marksOfMolecule(page: DocumentPage, moleculeId: string): ElectronMarkObject[] {
  let assignments: ReturnType<typeof committedElectronMarkAssignments>["anchorByMarkId"] | undefined;
  const owned: ElectronMarkObject[] = [];
  for (const object of page.objects) {
    if (object.type !== "electron-mark") continue;
    const chargeOrRadical = object.markKind === "charge" || object.markKind === "radical-dot";
    let owner: { objectId?: string; atomId?: string } | undefined;
    let resolved = false;
    if (object.anchor.kind === "atom" && (!chargeOrRadical || object.atomAssociation === "explicit")) {
      owner = object.anchor;
    } else if (chargeOrRadical) {
      assignments ??= committedElectronMarkAssignments(page).anchorByMarkId;
      owner = assignments.get(object.id);
      const anchor = object.anchor as { objectId?: string; atomId?: string };
      resolved = object.anchor.kind !== "atom" || anchor.objectId !== owner?.objectId || anchor.atomId !== owner?.atomId;
    }
    if (owner?.objectId !== moleculeId || owner.atomId === undefined) continue;
    owned.push(resolved ? { ...object, anchor: { kind: "atom", objectId: moleculeId, atomId: owner.atomId } } : object);
  }
  return owned;
}

/** A document holding each molecule on a page of its own (the append source that places each one separately). */
export function oneMoleculePerPage(molecules: readonly MoleculeObject[]): ChemDraftDocument {
  const empty = createEmptyDocument();
  const page = empty.pages[0]!;
  return { ...empty, pages: molecules.map((molecule, index) => ({ ...page, id: `${page.id}-${index + 1}`, objects: [molecule] })) };
}

/**
 * The append source for `molecules` (an import's accepted molecules, in the order the core read them from
 * `source`): one page per molecule, carrying the marks that belong to it on the page it came from
 * (marksOfMolecule). Without a source, or when the source has no marks, the molecules alone. `{ refused:
 * MARKS_NOT_KEPT }` when the source has marks but the molecules cannot all be found in it, in order.
 */
export function appendSourceWithMarks(molecules: readonly MoleculeObject[], source: ChemDraftDocument | undefined): { document: ChemDraftDocument; marks: number } | { refused: string } {
  const hasMarks = !!source?.pages.some(page => page.objects.some(object => object.type === "electron-mark"));
  if (!source || !hasMarks) return { document: oneMoleculePerPage(molecules), marks: 0 };
  const empty = createEmptyDocument();
  const template = empty.pages[0]!;
  const pages: ChemDraftDocument["pages"] = [];
  let next = 0;
  let marks = 0;
  for (const page of source.pages) {
    for (const object of page.objects) {
      if (next >= molecules.length) break;
      if (object.type !== "molecule" || JSON.stringify(object) !== JSON.stringify(molecules[next])) continue;
      const own = marksOfMolecule(page, object.id);
      marks += own.length;
      pages.push({ ...template, id: `${template.id}-${pages.length + 1}`, objects: [molecules[next]!, ...own] });
      next++;
    }
  }
  if (next !== molecules.length) return { refused: MARKS_NOT_KEPT };
  return { document: { ...empty, pages }, marks };
}

const OTHER_OBJECTS_NOTE = /^(.*): (\d+) objects? that (?:is|are) not a molecule \(text, arrows, shapes\) (?:was|were) not added\.$/;

/**
 * The core's note on objects that are not molecules counts charge and radical marks too; the marks carried
 * with their molecules (`carried`) were added, so they are taken off that count (the note goes when none is left).
 */
export function notesWithCarriedMarks(notes: readonly string[], carried: number): string[] {
  if (carried <= 0) return [...notes];
  return notes.flatMap(note => {
    const match = OTHER_OBJECTS_NOTE.exec(note);
    if (!match) return [note];
    const left = Number(match[2]) - carried;
    if (left <= 0) return [];
    return [`${match[1]}: ${left} object${left === 1 ? " that is" : "s that are"} not a molecule (text, arrows, shapes) ${left === 1 ? "was" : "were"} not added.`];
  }).concat(`${carried} charge or radical mark${carried === 1 ? "" : "s"} came with ${carried === 1 ? "its molecule" : "their molecules"}.`);
}
