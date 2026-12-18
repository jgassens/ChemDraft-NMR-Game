// @vitest-environment jsdom
/**
 * Bringing structures onto the builder's canvas: real .cdx, .cdxml and .chemdraft files (written by
 * ChemDraft's own writers, the repository's CDXML fixtures, and a committed .chemdraft fixture), multi-page,
 * malformed, edited and oversize files; pasted SMILES through an injected depiction (the app's is a Worker);
 * ChemDraft's clipboard PNG with and without its drawing; foreign pastes refused with one line.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { applyPatch, applyPatches, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { exportDocumentToCdx, exportDocumentToCdxml } from "@chemdraft/cdx-compat";
import {
  createSmilesMolecule, pastedStructureDepictionFromMolfile, SMILES_PASTE_SOURCE
} from "@chemdraft/document-workflow-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import * as OCL from "openchemlib";
import { describe, expect, it } from "vitest";
import { pngWithChemDraftSelection } from "../../../../../../packages/clipboard-adapter/src/pngSelection";
import { createSelectionClipboardPayload, serializeSelectionClipboardPayload } from "../../../documentWorkflow";
import { emptyGameDocument } from "../../mark/molecule";
import {
  BRACKET_REFUSAL, CXSMILES_REFUSAL, FOREIGN_PASTE, importPastedPng, importPastedText, importStructureFile, MAX_IMPORT_BYTES, MAX_PASTE_CHARS, MAX_PASTE_LINES, PASTE_LOSES_CHEMISTRY,
  pastedSmilesTokens, PNG_WITHOUT_DRAWING, TOO_LARGE, UNATTRIBUTED_WARNING, VISIBLE_LAYER_EDITED, type SmilesPasteDeps
} from "./importStructures";
import { readBuilderMolecule, STEREO_REFUSAL } from "./readMolecule";

// Vitest runs from the repository root (its config is there).
const fixture = (path: string) => readFileSync(resolve(process.cwd(), path));
const bytes = (text: string) => new TextEncoder().encode(text);

const pasted = (smiles: string, id: string): MoleculeObject => ({
  ...createSmilesMolecule(emptyGameDocument("paste"), { x: 120, y: 120 }, depictSmiles2D(smiles, { openUnspecifiedDoubleBonds: true }), smiles,
    SMILES_PASTE_SOURCE, { openUnspecifiedDoubleBonds: true }),
  id
});

function documentOf(...molecules: MoleculeObject[]): ChemDraftDocument {
  let document = emptyGameDocument("file");
  for (const molecule of molecules) document = applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object: molecule });
  return document;
}

const smilesOf = (molecule: MoleculeObject) => {
  const read = readBuilderMolecule(molecule);
  return read.status === "target" ? read.smiles : `refused: ${read.reason}`;
};

/** SMILES paste through OpenChemLib's depiction (it draws no isotope label: that loss is refused). */
const oclDeps: SmilesPasteDeps = {
  async depict(smiles) {
    try {
      OCL.Molecule.fromSmiles(smiles);
    } catch {
      return undefined;
    }
    return { depiction: depictSmiles2D(smiles, { openUnspecifiedDoubleBonds: true }) };
  }
};

/** A depiction that keeps isotope labels, as the app's generated molfile does. */
const molfileDeps: SmilesPasteDeps = {
  async depict(smiles) {
    return { depiction: pastedStructureDepictionFromMolfile(OCL.Molecule.fromSmiles(smiles).toMolfile()) };
  }
};

describe("uploaded files", () => {
  it("reads a binary .cdx file, with and without ChemDraft's own document inside", () => {
    const document = documentOf(pasted("CCO", "m1"), pasted("CC(C)=O", "m2"));
    for (const embedNativePayload of [false, true]) {
      const result = importStructureFile("two.cdx", exportDocumentToCdx(document, { embedNativePayload }).bytes);
      expect(result.refused).toEqual([]);
      expect(result.molecules.map(smilesOf)).toEqual(["CCO", "CC(C)=O"]);
      expect(result.notes[0]).toBe("two.cdx: read 1 page, 2 molecules.");
    }
  });

  it("reads an external .cdxml, says what it did not add, and refuses a molecule the reader changed", () => {
    const text = importStructureFile("text-plus-molecule.cdxml", fixture("packages/fixtures/cdxml/text-plus-molecule.cdxml"));
    expect(text.molecules.map(smilesOf)).toEqual(["CCl"]);
    expect(text.notes.join(" ")).toMatch(/2 objects that are not a molecule \(text, arrows, shapes\) were not added/);
    expect(text.notes.join(" ")).toMatch(/external CDXML subset/);
    const invalid = importStructureFile("invalid-element.cdxml", fixture("packages/fixtures/cdxml/invalid-element.cdxml"));
    expect(invalid.molecules).toEqual([]);
    expect(invalid.refused[0].reason).toMatch(/names no element/);
    const dative = importStructureFile("wedge-hash-dash-bold.cdxml", fixture("packages/fixtures/cdxml/wedge-hash-dash-bold.cdxml"));
    expect(dative.molecules).toEqual([]);
    expect(dative.refused[0].reason).toMatch(/dative/);
  });

  it("reads every page of a .chemdraft file and states the page count", () => {
    const one = documentOf(pasted("CCO", "m1"));
    const two: ChemDraftDocument = { ...one, pages: [one.pages[0], { ...one.pages[0], id: "page-2", objects: [pasted("c1ccccc1", "m2")] }] };
    const result = importStructureFile("two-pages.chemdraft", bytes(exportDocumentToCdxml(two).contents));
    expect(result.molecules.map(smilesOf)).toEqual(["CCO", "c1ccccc1"]);
    expect(result.notes[0]).toBe("two-pages.chemdraft: read 2 pages, 2 molecules.");
  });

  it("reads a committed .chemdraft fixture (the JSON document), noting what it does not keep", () => {
    const result = importStructureFile("atom-mapped.chemdraft", fixture("packages/fixtures/open-double-bonds/atom-mapped.chemdraft"));
    expect(result.refused).toEqual([]);
    expect(result.molecules).toHaveLength(1);
    expect(smilesOf(result.molecules[0])).toBe("CC=CC");
    expect(result.notes.join(" ")).toMatch(/atom-map/);
  });

  it("uses the ChemDraft drawing inside a file whose visible layer was edited elsewhere, and says so", () => {
    const envelope = exportDocumentToCdxml(documentOf(pasted("CCO", "m1"))).contents;
    const edited = envelope.replace(/(<n [^>]*Element=")8(")/, "$17$2");
    expect(edited).not.toBe(envelope);
    const result = importStructureFile("edited.chemdraft", bytes(edited));
    expect(result.molecules.map(smilesOf)).toEqual(["CCO"]);
    expect(result.notes).toContain(VISIBLE_LAYER_EDITED);
  });

  it("refuses malformed, empty, non-text and oversize files with a reason, and never throws", () => {
    expect(importStructureFile("bad.cdxml", bytes("<CDXML><page")).refused[0].reason).toMatch(/parse failed|malformed/i);
    expect(importStructureFile("bad.cdx", new Uint8Array([0x56, 0x6a, 0x43, 0x44, 0x30, 0x31, 0x30, 0x30, 1, 2, 3])).molecules).toEqual([]);
    expect(importStructureFile("empty.chemdraft", new Uint8Array()).refused[0].reason).toBe("The file is empty.");
    expect(importStructureFile("x.chemdraft", new Uint8Array([0xff, 0xfe, 0x00, 0xd8])).refused[0].reason).toMatch(/not text/);
    expect(importStructureFile("big.cdxml", new Uint8Array(MAX_IMPORT_BYTES + 1)).refused[0].reason).toBe(TOO_LARGE);
    expect(importStructureFile("page.cdxml", fixture("packages/fixtures/cdxml/empty-page.cdxml")).molecules).toEqual([]);
  });
});

describe("reader warnings and brackets", () => {
  /** A binary .cdx of [13CH3]CO whose carbon-13 isotope property is malformed (3 bytes where ChemDraft writes 2). */
  function malformedIsotopeCdx(): Uint8Array {
    const molecule = { ...createSmilesMolecule(emptyGameDocument("paste"), { x: 120, y: 120 },
      pastedStructureDepictionFromMolfile(OCL.Molecule.fromSmiles("[13CH3]CO").toMolfile()), "[13CH3]CO", SMILES_PASTE_SOURCE, {}), id: "m1" };
    const cdx = Buffer.from(exportDocumentToCdx(documentOf(molecule), { embedNativePayload: false }).bytes);
    // Property 0x0420 (isotope), length 2, value 13.
    const at = cdx.indexOf(Buffer.from([0x20, 0x04, 0x02, 0x00, 0x0d, 0x00]));
    expect(at).toBeGreaterThan(0);
    return new Uint8Array(Buffer.concat([cdx.subarray(0, at), Buffer.from([0x20, 0x04, 0x03, 0x00, 0x0d, 0x00, 0x00]), cdx.subarray(at + 6)]));
  }

  it("refuses the file when a chemistry warning names a part it cannot tie to a molecule (a skipped isotope on a CDX atom node)", () => {
    const result = importStructureFile("isotope.cdx", malformedIsotopeCdx());
    expect(result.molecules).toEqual([]);
    expect(result.refused).toHaveLength(1);
    expect(result.refused[0].reason).toBe(UNATTRIBUTED_WARNING("CDX import: property 0x0420 in object 2 has unsupported or invalid i16 data (3 bytes); skipped"));
  });

  it("refuses a molecule inside a repeat-unit or a multiple-group bracket, with the reason", () => {
    const sru = importStructureFile("brackets-native-sru.cdxml", fixture("packages/fixtures/cdxml/brackets-native-sru.cdxml"));
    expect(sru.molecules).toEqual([]);
    expect(sru.refused).toEqual([{ item: "brackets-native-sru.cdxml: molecule cdxml_molecule_1_1", reason: BRACKET_REFUSAL("a repeat-unit (polymer) bracket (x-y)") }]);
    const multiple = importStructureFile("brackets-native-multiple.cdxml", fixture("packages/fixtures/cdxml/brackets-native-multiple.cdxml"));
    expect(multiple.molecules).toEqual([]);
    expect(multiple.refused).toEqual([{ item: "brackets-native-multiple.cdxml: molecule cdxml_molecule_1_1", reason: BRACKET_REFUSAL("a multiple-group bracket (x3)") }]);
  });
});

describe("pasted text", () => {
  it("refuses a SMILES with a CXSMILES extension block before reading it, and still takes a name after a plain SMILES", async () => {
    const radical = await importPastedText("CC |^1:0|", molfileDeps);
    expect(radical.molecules).toEqual([]);
    expect(radical.refused).toEqual([{ item: "CC", reason: CXSMILES_REFUSAL }]);
    const mixed = await importPastedText("CC\tethane\nCCO |$;;OH$|", molfileDeps);
    expect(mixed.molecules.map(smilesOf)).toEqual(["CC"]);
    expect(mixed.refused).toEqual([{ item: "CCO", reason: CXSMILES_REFUSAL }]);
  });

  it("adds one molecule per SMILES line (a name may follow it), read as the game reads it", async () => {
    const result = await importPastedText("CCO ethanol\r\nCC(C)=O\n\n  c1ccccc1  ", oclDeps);
    expect(result.refused).toEqual([]);
    expect(result.molecules.map(smilesOf)).toEqual(["CCO", "CC(C)=O", "c1ccccc1"]);
    expect(new Set(result.molecules.map(molecule => molecule.id)).size).toBe(3);
  });

  it("keeps an unstated E/Z unstated, keeps a stated one (refused later as a target), and keeps an isotope when the depiction does", async () => {
    const [open] = (await importPastedText("CC=CC", oclDeps)).molecules;
    expect(smilesOf(open)).toBe("CC=CC");
    const [stated] = (await importPastedText("C/C=C/C", oclDeps)).molecules;
    expect(readBuilderMolecule(stated)).toMatchObject({ status: "refused", reason: STEREO_REFUSAL });
    const [labelled] = (await importPastedText("[13CH3]C(=O)OC", molfileDeps)).molecules;
    expect(smilesOf(labelled)).toBe(OCL.Molecule.fromSmiles("[13CH3]C(=O)OC").toIsomericSmiles());
  });

  it("refuses a paste whose molecule would lose an isotope, and a radical", async () => {
    const lost = await importPastedText("[13CH3]C(=O)OC", oclDeps);
    expect(lost.molecules).toEqual([]);
    expect(lost.refused).toEqual([{ item: "[13CH3]C(=O)OC", reason: PASTE_LOSES_CHEMISTRY }]);
    const radical = await importPastedText("C[CH2]", oclDeps);
    expect(radical.molecules).toEqual([]);
    expect(radical.refused).toHaveLength(1);
  });

  it("passes the app's identity verification and refuses what it refuses", async () => {
    const verifying: SmilesPasteDeps = { ...oclDeps, verify: async (_depiction, smiles) => { if (smiles === "CCN") throw new Error("not the same structure"); } };
    const result = await importPastedText("CCO\nCCN", verifying);
    expect(result.molecules.map(smilesOf)).toEqual(["CCO"]);
    expect(result.refused).toEqual([{ item: "CCN", reason: "not the same structure" }]);
  });

  it("refuses other programs' pastes with one plain line: prose, a molfile, a foreign CDXML", async () => {
    expect((await importPastedText("hello world", oclDeps)).refused).toEqual([{ item: "The paste", reason: FOREIGN_PASTE }]);
    const molfile = OCL.Molecule.fromSmiles("CCO").toMolfile();
    expect((await importPastedText(molfile, oclDeps)).refused[0].reason).toBe(FOREIGN_PASTE);
    const foreign = fixture("packages/fixtures/cdxml/text-plus-molecule.cdxml").toString("utf8");
    expect((await importPastedText(foreign, oclDeps)).refused[0].reason).toBe(FOREIGN_PASTE);
    expect((await importPastedText("{\"kind\":\"other\"}", oclDeps)).refused[0].reason).toBe(FOREIGN_PASTE);
  });

  it("reads ChemDraft's own CDXML and selection JSON when they are pasted as text", async () => {
    const document = documentOf(pasted("CCO", "m1"));
    const cdxml = await importPastedText(exportDocumentToCdxml(document).contents, oclDeps);
    expect(cdxml.molecules.map(smilesOf)).toEqual(["CCO"]);
    const selected = applyPatches(document, [{ op: "setSelection", pageId: document.pages[0].id, objectIds: ["m1"] }]);
    const json = serializeSelectionClipboardPayload(createSelectionClipboardPayload(selected)!);
    expect((await importPastedText(json, oclDeps)).molecules.map(smilesOf)).toEqual(["CCO"]);
  });

  it("is bounded: length and line count", async () => {
    expect((await importPastedText("C".repeat(MAX_PASTE_CHARS + 1), oclDeps)).refused[0].reason).toMatch(/longer than/);
    expect((await importPastedText(Array(MAX_PASTE_LINES + 1).fill("CCO").join("\n"), oclDeps)).refused[0].reason).toMatch(/at most 100/);
    expect((await importPastedText("   ", oclDeps)).refused[0].reason).toBe("The paste is empty.");
    expect(pastedSmilesTokens("C\nO")).toEqual(["C", "O"]);
    expect(pastedSmilesTokens("the cat")).toBeUndefined();
  });
});

describe("a pasted ChemDraft PNG", () => {
  const png = new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><path d="M1 1L39 19" stroke="black"/></svg>').render().asPng();

  it("adds the drawing embedded in it", () => {
    const document = documentOf(pasted("CCO", "m1"), pasted("CC(C)=O", "m2"));
    const selected = applyPatches(document, [{ op: "setSelection", pageId: document.pages[0].id, objectIds: ["m1", "m2"] }]);
    const json = serializeSelectionClipboardPayload(createSelectionClipboardPayload(selected)!);
    const result = importPastedPng(pngWithChemDraftSelection(png, json));
    expect(result.refused).toEqual([]);
    expect(result.molecules.map(smilesOf)).toEqual(["CCO", "CC(C)=O"]);
  });

  it("says to use Copy As SMILES or upload when the browser dropped the drawing, or the picture is damaged", () => {
    expect(importPastedPng(png).refused).toEqual([{ item: "The picture", reason: PNG_WITHOUT_DRAWING }]);
    expect(importPastedPng(png.subarray(0, 30)).refused[0].reason).toContain(PNG_WITHOUT_DRAWING);
    expect(importPastedPng(pngWithChemDraftSelection(png, "{not json")).refused[0].reason).toContain(PNG_WITHOUT_DRAWING);
    expect(importPastedPng(new Uint8Array(MAX_IMPORT_BYTES + 1)).refused[0].reason).toBe(TOO_LARGE);
  });
});
