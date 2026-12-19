/**
 * The SMILES paste's chemistry checks through the page's own route (appSmilesPasteDeps: OpenChemLib), and the
 * same rules for drawn molecules (builderTargetRefusal, readBuilderMolecule):
 * - an atom with more bonds than its element can make is refused, named; charged and hypervalent molecules pass;
 * - a line too large for a problem is refused, counted as written, before OpenChemLib reads it; each line is read
 *   once, and the page gets a turn between lines;
 * - a nitro or azide written without charges is kept, with a note that it was redrawn with charges;
 * - deuterium is kept (or refused with its own message), and a ring nitrogen missing its H, a bonded chloride and
 *   a radical each get their own message.
 */
import { applyPatch, type MoleculeObject } from "@chemdraft/chem-core";
import { createSmilesMolecule, pastedStructureDepictionFromMolfile, SMILES_PASTE_SOURCE } from "@chemdraft/document-workflow-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import * as OCL from "openchemlib";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { emptyGameDocument, readDrawing } from "../../mark/molecule";
import {
  appSmilesPasteDeps, importPastedText, MAX_PASTE_CHARS, MAX_PASTE_LINES, PASTE_AROMATIC_RING, PASTE_CHARGE, PASTE_HYDROGEN_ISOTOPE, PASTE_NH_HINT,
  PASTE_RADICAL, PASTE_TOO_LARGE, PASTE_VALENCE, REDRAWN_WITH_CHARGES_NOTE, type SmilesPasteDeps
} from "./importStructures";
import { builderTargetRefusal, CHARGE_REFUSAL, readBuilderMolecule, VALENCE_REFUSAL } from "./readMolecule";

let deps: SmilesPasteDeps;
beforeAll(async () => {
  deps = await appSmilesPasteDeps();
});
afterEach(() => vi.restoreAllMocks());

const canonical = (smiles: string) => OCL.Molecule.fromSmiles(smiles).toIsomericSmiles();

/** The game's own reading of a pasted molecule, as isomeric canonical SMILES. */
function gameReading(molecule: MoleculeObject): string {
  const document = emptyGameDocument("check");
  const read = readDrawing(applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object: molecule }));
  if (read.status !== "ready") throw new Error(`not read: ${read.message}`);
  return read.molecule.toIsomericSmiles();
}

/** A molecule object as a drawing gives it: atoms, bonds and labels from a molfile, no SMILES check on the way. */
function drawn(smiles: string): MoleculeObject {
  return createSmilesMolecule(emptyGameDocument("draw"), { x: 120, y: 120 },
    pastedStructureDepictionFromMolfile(OCL.Molecule.fromSmiles(smiles).toMolfile()), smiles, SMILES_PASTE_SOURCE, {});
}

describe("impossible valences", () => {
  const IMPOSSIBLE: [string, number, string][] = [
    ["FC(F)(F)(F)F", 2, "C"],
    ["CC(C)(C)(C)C(C)C", 2, "C"],
    ["CO(C)C", 2, "O"],
    ["CN(C)(C)C", 2, "N"],
    ["O=C=O=C", 3, "O"],
    ["CB(C)(C)C", 2, "B"]
  ];

  it.each(IMPOSSIBLE)("refuses %s at paste, naming atom %i (%s), and as a target", async (smiles, number, atom) => {
    const result = await importPastedText(smiles, deps);
    expect(result.molecules).toEqual([]);
    expect(result.refused).toEqual([{ item: smiles, reason: PASTE_VALENCE(atom, number) }]);
    expect(builderTargetRefusal(smiles)).toBe(VALENCE_REFUSAL(atom));
  });

  it("refuses a drawn pentavalent carbon and a drawn four-bonded neutral nitrogen on their tiles", () => {
    expect(readBuilderMolecule(drawn("FC(F)(F)(F)F"))).toMatchObject({ status: "refused", reason: VALENCE_REFUSAL("C") });
    expect(readBuilderMolecule(drawn("CN(C)(C)C"))).toMatchObject({ status: "refused", reason: VALENCE_REFUSAL("N") });
  });

  it("keeps tetramethylammonium, nitromethane, acetate and ordinary and hypervalent molecules", async () => {
    for (const smiles of ["C[N+](C)(C)C", "C[N+](=O)[O-]", "CC(=O)[O-]", "CCO", "c1ccccc1", "CS(C)(=O)=O", "CP(O)(O)=O", "C[S+](C)C", "C[B-](C)(C)C", "CC(=O)OCC"]) {
      const result = await importPastedText(smiles, deps);
      expect(result.refused, smiles).toEqual([]);
      expect(result.molecules.map(gameReading), smiles).toEqual([canonical(smiles)]);
      expect(builderTargetRefusal(canonical(smiles)) ?? "", smiles).not.toMatch(/more bonds than/);
    }
    expect(readBuilderMolecule(drawn("C[N+](C)(C)C"))).toMatchObject({ status: "target", smiles: canonical("C[N+](C)(C)C") });
    expect(readBuilderMolecule(drawn("C[N+](=O)[O-]"))).toMatchObject({ status: "target" });
  });
});

describe("size and pace", () => {
  it("refuses a 999-carbon line for its size well under a second, before OpenChemLib reads it", async () => {
    const parse = vi.spyOn(OCL.Molecule, "fromSmiles");
    const started = performance.now();
    const result = await importPastedText("C".repeat(999), deps);
    expect(performance.now() - started).toBeLessThan(250);
    expect(result.refused).toEqual([{ item: "C".repeat(999), reason: PASTE_TOO_LARGE(999) }]);
    expect(parse).not.toHaveBeenCalled();
    // 41 heavy atoms is one too many; hydrogens and deuterium are not counted; 40 is taken.
    expect((await importPastedText("C".repeat(41), deps)).refused[0]!.reason).toBe(PASTE_TOO_LARGE(41));
    expect((await importPastedText(`[2H]${"C".repeat(40)}[H]`, deps)).refused).toEqual([]);
    // Two-letter symbols, bracket atoms and ring-closure digits count as written: 41 heavy atoms here.
    const counted = `ClC(Br)[13CH2]c1ccc(cc1)C%10CCC%10${"C".repeat(27)}`;
    expect((await importPastedText(counted, deps)).refused[0]!.reason).toBe(PASTE_TOO_LARGE(41));
  });

  it("refuses a 100-line paste of 999-carbon lines in well under a second", async () => {
    const lines = Array.from({ length: MAX_PASTE_LINES }, () => "C".repeat(999)).join("\n");
    expect(lines.length).toBeLessThanOrEqual(MAX_PASTE_CHARS);
    const started = performance.now();
    const result = await importPastedText(lines, deps);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(result.refused).toHaveLength(MAX_PASTE_LINES);
    expect(new Set(result.refused.map(refusal => refusal.reason))).toEqual(new Set([PASTE_TOO_LARGE(999)]));
  });

  it("gives the page a turn between lines: a paste of large molecules never blocks for long", async () => {
    // 40 heavy atoms each, the most a problem may have: each is read, drawn and checked.
    const large = ["C".repeat(40), "c1ccc(cc1)C(c1ccccc1)(c1ccccc1)CCCCCCCCCCCCCCCCCCCCC", "CC(C)(C)C(C)(C)C(C)(C)C(C)(C)C(C)(C)C(C)(C)C(C)(C)C(C)(C)C(C)(C)C(C)(C)C"];
    const lines = Array.from({ length: 12 }, (_, index) => large[index % large.length]!);
    let ticks = 0;
    let last = performance.now();
    let longest = 0;
    let running = true;
    const tick = () => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
      ticks++;
      if (running) setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
    const result = await importPastedText(lines.join("\n"), deps);
    running = false;
    expect(result.refused).toEqual([]);
    expect(result.molecules).toHaveLength(lines.length);
    // The page got a turn between every two lines, and none of them held it for long.
    expect(ticks).toBeGreaterThanOrEqual(lines.length - 1);
    expect(longest).toBeLessThan(1500);
  }, 60_000);

  it("reads each line once: one OpenChemLib parse of the line by the importer, one by the depiction", async () => {
    const parse = vi.spyOn(OCL.Molecule, "fromSmiles");
    // "OCC" is not canonical ("CCO"), so the read-back's parse of the game's reading is not counted.
    const result = await importPastedText("OCC", deps);
    expect(result.molecules).toHaveLength(1);
    expect(parse.mock.calls.filter(([smiles]) => smiles === "OCC")).toHaveLength(2);
    parse.mockClear();
    // A line refused by the importer's checks is read once and never drawn.
    await importPastedText("CO(C)C", deps);
    expect(parse.mock.calls.filter(([smiles]) => smiles === "CO(C)C")).toHaveLength(1);
  });
});

describe("conversions and specific messages", () => {
  it("keeps a nitro or azide written without charges as the same molecule, with a note that it was redrawn with charges", async () => {
    for (const [smiles, as] of [["CN(=O)=O", "C[N+](=O)[O-]"], ["CN=N#N", "C[N-][N+]#N"], ["O=N(=O)c1ccccc1", "[O-][N+](=O)c1ccccc1"]] as const) {
      const result = await importPastedText(smiles, deps);
      expect(result.refused, smiles).toEqual([]);
      expect(result.molecules, smiles).toHaveLength(1);
      expect(result.notes, smiles).toContain(`${smiles}: ${REDRAWN_WITH_CHARGES_NOTE}`);
      // The same molecule, drawn in the charge-separated form OpenChemLib reads it as.
      expect(gameReading(result.molecules[0]!), smiles).toBe(canonical(as));
    }
    for (const smiles of ["C[N+](=O)[O-]", "CN=[N+]=[N-]", "C[N-][N+]#N", "CCO", "CC(=O)[O-]"]) {
      expect((await importPastedText(smiles, deps)).notes.join(" "), smiles).not.toContain(REDRAWN_WITH_CHARGES_NOTE);
    }
  });

  it("keeps deuterium and tritium as written, and refuses a lost label with its own message", async () => {
    for (const smiles of ["[2H]C", "[2H]C(C)=O", "[2H]C([2H])([2H])C(C)=O", "[3H]CC"]) {
      const result = await importPastedText(smiles, deps);
      expect(result.refused, smiles).toEqual([]);
      expect(gameReading(result.molecules[0]!), smiles).toBe(canonical(smiles));
      expect(readBuilderMolecule(result.molecules[0]!), smiles).toMatchObject({ status: "target", smiles: canonical(smiles) });
    }
    // A depiction that drops the label (an H atom with no isotope): refused, saying what would be lost.
    const dropping: SmilesPasteDeps = { depict: async smiles => ({ depiction: depictSmiles2D(smiles, { openUnspecifiedDoubleBonds: true }) }) };
    expect((await importPastedText("[2H]C(C)=O", dropping)).refused).toEqual([{ item: "[2H]C(C)=O", reason: PASTE_HYDROGEN_ISOTOPE }]);
  });

  it("gives an aromatic ring that needs [nH], a bonded chloride and a radical each their own message", async () => {
    for (const smiles of ["c1ccnc1", "c1ncc[n]1"]) {
      expect((await importPastedText(smiles, deps)).refused, smiles).toEqual([{ item: smiles, reason: `${PASTE_AROMATIC_RING} ${PASTE_NH_HINT}` }]);
    }
    expect((await importPastedText("c1cccc1", deps)).refused).toEqual([{ item: "c1cccc1", reason: PASTE_AROMATIC_RING }]);
    expect((await importPastedText("[Cl-]C", deps)).refused).toEqual([{ item: "[Cl-]C", reason: PASTE_CHARGE("Cl-", 1) }]);
    expect((await importPastedText("C[CH2]", deps)).refused).toEqual([{ item: "C[CH2]", reason: PASTE_RADICAL }]);
    // Written correctly, they are taken.
    expect((await importPastedText("c1cc[nH]c1", deps)).molecules).toHaveLength(1);
    // A drawn chloride bonded to carbon: the same rule on the tile.
    expect(builderTargetRefusal("C[Cl-]")).toBe(CHARGE_REFUSAL("Cl-"));
  });
});
