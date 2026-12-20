/**
 * The SMILES paste's safe subset, through the page's own route (appSmilesPasteDeps: OpenChemLib), and the same
 * valence table for drawn molecules (builderTargetRefusal, readBuilderMolecule):
 * - stated stereo ('/', '\', '@') is refused before any parser reads the line;
 * - the charged atoms that land must be exactly the ones written (no "redrawn with charges" path);
 * - every atom must pass the Problem Setter's own valence table, never OpenChemLib's valence model;
 * - size is judged as written, hydrogens (D, T, [2H], [3H], [H]) counted as hydrogens, and a line of more than 200
 *   written atoms is refused before it is read;
 * - atom numbers appear only when the written-to-parsed mapping is certain; the D/T message only when a D or T was
 *   lost; the [nH] hint survives explicit hydrogens.
 * Every expected atom fact below is written out by hand, never derived from OpenChemLib's reading of the input,
 * and the parser calls for a line are counted in full, so a normalization cannot satisfy both sides of a check.
 */
import { applyPatch, type MoleculeObject } from "@chemdraft/chem-core";
import { createSmilesMolecule, pastedStructureDepictionFromMolfile, SMILES_PASTE_SOURCE } from "@chemdraft/document-workflow-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import * as OCL from "openchemlib";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { emptyGameDocument, readDrawing } from "../../mark/molecule";
import {
  appSmilesPasteDeps, depictSmilesWithOpenChemLib, importPastedText, MAX_PASTE_CHARS, MAX_PASTE_LINES, MAX_PASTE_WRITTEN_ATOMS, PASTE_AROMATIC_RING,
  PASTE_CHARGE, PASTE_CHARGE_NOT_TAKEN, PASTE_CHARGES, PASTE_ELEMENT, PASTE_HYDROGEN_ISOTOPE, PASTE_LOSES_CHEMISTRY, PASTE_NH_HINT, PASTE_RADICAL,
  PASTE_STEREO, PASTE_TOO_LARGE, PASTE_TOO_MANY_ATOMS, PASTE_VALENCE, type SmilesPasteDeps
} from "./importStructures";
import { builderTargetRefusal, CHARGE_NOT_TAKEN_REFUSAL, CHARGE_REFUSAL, ELEMENT_REFUSAL, readBuilderMolecule, VALENCE_REFUSAL } from "./readMolecule";
import { countWrittenAtoms, readWrittenSmiles, writtenCharges, writtenFacts } from "./writtenSmiles";

let deps: SmilesPasteDeps;
beforeAll(async () => {
  deps = await appSmilesPasteDeps();
});
afterEach(() => vi.restoreAllMocks());

/**
 * The atoms of a pasted molecule as the game reads the drawing, one "element+charge (mass) Hn" entry per atom
 * (hydrogens: implicit plus plain hydrogen atoms bonded to it; D and T are atoms of their own), sorted.
 */
function landedAtoms(molecule: MoleculeObject): string[] {
  const document = emptyGameDocument("check");
  const read = readDrawing(applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object: molecule }));
  if (read.status !== "ready") throw new Error(`not read: ${read.message}`);
  const reading = read.molecule;
  reading.ensureHelperArrays(OCL.Molecule.cHelperNeighbours);
  const plain = (atom: number) => reading.getAtomicNo(atom) === 1 && reading.getAtomMass(atom) === 0;
  const atoms: string[] = [];
  for (let atom = 0; atom < reading.getAllAtoms(); atom++) {
    if (plain(atom)) continue;
    let hydrogens = reading.getImplicitHydrogens(atom);
    for (let index = 0; index < reading.getAllConnAtoms(atom); index++) if (plain(reading.getConnAtom(atom, index))) hydrogens++;
    const charge = reading.getAtomCharge(atom);
    const mass = reading.getAtomMass(atom);
    const symbol = reading.getAtomicNo(atom) === 1 ? "H" : reading.getAtomLabel(atom);
    atoms.push(`${symbol}${charge > 0 ? "+".repeat(charge) : "-".repeat(-charge)}${mass ? `(${mass})` : ""} H${hydrogens}`);
  }
  return atoms.sort();
}

/** One pasted line that lands: its one molecule's atoms as the game reads them. */
async function pastedAtoms(smiles: string): Promise<string[]> {
  const result = await importPastedText(smiles, deps);
  expect(result.refused, smiles).toEqual([]);
  expect(result.molecules, smiles).toHaveLength(1);
  return landedAtoms(result.molecules[0]!);
}

/** A molecule object as a drawing gives it: atoms, bonds and labels from a molfile, no SMILES check on the way. */
function drawn(smiles: string): MoleculeObject {
  return createSmilesMolecule(emptyGameDocument("draw"), { x: 120, y: 120 },
    pastedStructureDepictionFromMolfile(OCL.Molecule.fromSmiles(smiles).toMolfile()), smiles, SMILES_PASTE_SOURCE, {});
}

/** Every SMILES and molfile parse OpenChemLib is asked for, by anyone, while `run` runs. */
async function countParses<T>(run: () => Promise<T>): Promise<{ result: T; smiles: number; molfile: number }> {
  const smiles = vi.spyOn(OCL.Molecule, "fromSmiles");
  const molfile = vi.spyOn(OCL.Molecule, "fromMolfile");
  const result = await run();
  const counts = { result, smiles: smiles.mock.calls.length, molfile: molfile.mock.calls.length };
  smiles.mockRestore();
  molfile.mockRestore();
  return counts;
}

describe("stated stereo is refused before any parser reads the line", () => {
  it.each(["[2H]/C1=C/CCCCC1", "[2H]/C1=C\\CCCCC1", "F/C=C/F", "C[C@H](O)CC", "C[C@@H](O)CC", "F\\C=C\\F"])("%s", async smiles => {
    const { result, smiles: parses, molfile } = await countParses(() => importPastedText(smiles, deps));
    expect(result).toEqual({ molecules: [], refused: [{ item: smiles, reason: PASTE_STEREO }], notes: [] });
    expect(parses + molfile).toBe(0);
  });

  it("states the rule plainly, offering the canvas and the stereo-free paste", () => {
    expect(PASTE_STEREO).toBe("Stated stereo cannot be pasted: draw it on the canvas, where you can choose Play without stereo, or paste it without / \\ @.");
  });
});

describe("charges must be written", () => {
  it.each(["CN(=O)=O", "CN=N#N", "CN(C)=O", "CN(=[OH+])=O", "O=N(=O)c1ccccc1"])("refuses %s, which would be redrawn with other charges, with the hint", async smiles => {
    expect(await importPastedText(smiles, deps)).toEqual({ molecules: [], refused: [{ item: smiles, reason: PASTE_CHARGES }], notes: [] });
  });

  it("names the hint's example in the message", () => {
    expect(PASTE_CHARGES).toContain("write the charges as you mean them, e.g. C[N+](=O)[O-]".replace(/^w/, "W"));
  });

  it("keeps nitromethane, a written azide and tetramethylammonium with exactly the charges written", async () => {
    expect(await pastedAtoms("C[N+](=O)[O-]")).toEqual(["C H3", "N+ H0", "O H0", "O- H0"]);
    expect(await pastedAtoms("CN=[N+]=[N-]")).toEqual(["C H3", "N H0", "N+ H0", "N- H0"]);
    expect(await pastedAtoms("C[N+](C)(C)C")).toEqual(["C H3", "C H3", "C H3", "C H3", "N+ H0"]);
    expect(await pastedAtoms("CC(=O)[O-]")).toEqual(["C H0", "C H3", "O H0", "O- H0"]);
  });

  it("collects the written charges from the text alone", () => {
    expect(writtenCharges(readWrittenSmiles("C[N+](=O)[O-]")!)).toEqual(["N+1", "O-1"]);
    expect(writtenCharges(readWrittenSmiles("CN(=O)=O")!)).toEqual([]);
    expect(writtenCharges(readWrittenSmiles("[O--]C[NH3+2]")!)).toEqual(["N+2", "O-2"]);
  });
});

describe("valence by the Problem Setter's table", () => {
  const REFUSED: [string, string, number, number[], number][] = [
    ["C[N+](=O)=O", "N+", 5, [4], 2],
    ["FC(F)(F)(F)F", "C", 5, [4], 2],
    ["CO(C)C", "O", 3, [2], 2],
    ["CB(C)(C)C", "B", 4, [3], 2],
    ["CC(C)(C)(C)C(C)C", "C", 5, [4], 2],
    ["O=C=O=C", "O", 4, [2], 3]
  ];

  it.each(REFUSED)("refuses %s at paste, naming written atom %s, and as a target", async (smiles, atom, occupied, allowed, number) => {
    expect((await importPastedText(smiles, deps)).refused).toEqual([{ item: smiles, reason: PASTE_VALENCE(atom, occupied, allowed, number) }]);
    expect(builderTargetRefusal(smiles)).toBe(VALENCE_REFUSAL(atom, occupied, allowed));
  });

  it("refuses a drawn pentavalent carbon and a drawn four-bonded neutral nitrogen on their tiles", () => {
    expect(readBuilderMolecule(drawn("FC(F)(F)(F)F"))).toMatchObject({ status: "refused", reason: VALENCE_REFUSAL("C", 5, [4]) });
    expect(readBuilderMolecule(drawn("CN(C)(C)C"))).toMatchObject({ status: "refused", reason: VALENCE_REFUSAL("N", 4, [3]) });
  });

  it("keeps tetramethylammonium, nitromethane, DMSO, a sulfate ester and a phosphate ester, atom by atom", async () => {
    expect(await pastedAtoms("C[N+](C)(C)C")).toEqual(["C H3", "C H3", "C H3", "C H3", "N+ H0"]);
    expect(await pastedAtoms("C[N+](=O)[O-]")).toEqual(["C H3", "N+ H0", "O H0", "O- H0"]);
    expect(await pastedAtoms("CS(C)=O")).toEqual(["C H3", "C H3", "O H0", "S H0"]);
    expect(await pastedAtoms("COS(=O)(=O)OC")).toEqual(["C H3", "C H3", "O H0", "O H0", "O H0", "O H0", "S H0"]);
    expect(await pastedAtoms("COP(=O)(OC)OC")).toEqual(["C H3", "C H3", "C H3", "O H0", "O H0", "O H0", "O H0", "P H0"]);
    for (const smiles of ["C[N+](C)(C)C", "C[N+](=O)[O-]", "CS(C)=O", "COS(=O)(=O)OC", "COP(=O)(OC)OC"]) {
      expect(builderTargetRefusal(smiles), smiles).toBeUndefined();
      expect(readBuilderMolecule(drawn(smiles)), smiles).toMatchObject({ status: "target" });
    }
  });

  it("refuses an element or a charge the table does not list, at paste and as a target", async () => {
    // An element outside the table is refused from the text, before any parser reads it.
    const { result, smiles: parses } = await countParses(() => importPastedText("CC[Se]C", deps));
    expect(result.refused).toEqual([{ item: "CC[Se]C", reason: PASTE_ELEMENT("Se") }]);
    expect(parses).toBe(0);
    expect((await importPastedText("C[S+](C)C", deps)).refused).toEqual([{ item: "C[S+](C)C", reason: PASTE_CHARGE_NOT_TAKEN("S+", 2) }]);
    expect((await importPastedText("C[B-](C)(C)C", deps)).refused).toEqual([{ item: "C[B-](C)(C)C", reason: PASTE_CHARGE_NOT_TAKEN("B-", 2) }]);
    expect(builderTargetRefusal("C[S+](C)C")).toBe(CHARGE_NOT_TAKEN_REFUSAL("S+"));
    expect(builderTargetRefusal("C[Si](C)(C)C")).toBe(ELEMENT_REFUSAL("Si"));
    expect(readBuilderMolecule(drawn("C[Si](C)(C)C"))).toMatchObject({ status: "refused", reason: ELEMENT_REFUSAL("Si") });
  });

  it("keeps ordinary molecules, aromatic rings and their hydrogens as written", async () => {
    expect(await pastedAtoms("c1ccccc1")).toEqual(Array(6).fill("C H1"));
    expect(await pastedAtoms("c1cc[nH]c1")).toEqual(["C H1", "C H1", "C H1", "C H1", "N H1"]);
    expect(await pastedAtoms("Cn1cccc1")).toEqual(["C H1", "C H1", "C H1", "C H1", "C H3", "N H0"]);
    expect(await pastedAtoms("c1ccsc1")).toEqual(["C H1", "C H1", "C H1", "C H1", "S H0"]);
    expect(await pastedAtoms("CCOC(C)=O")).toEqual(["C H0", "C H2", "C H3", "C H3", "O H0", "O H0"]);
    expect(await pastedAtoms("[13CH3]C(=O)OC")).toEqual(["C H0", "C H3", "C(13) H3", "O H0", "O H0"]);
    expect(await pastedAtoms("CP")).toEqual(["C H3", "P H2"]);
  });

  it("predicts each atom's facts from the text alone", () => {
    expect(writtenFacts(readWrittenSmiles("c1ccccc1")!)).toEqual(Array(6).fill("C q0 m0 h1 d2"));
    expect(writtenFacts(readWrittenSmiles("[H]C([H])([H])C")!)).toEqual(["C q0 m0 h3 d1", "C q0 m0 h3 d1"]);
    expect(writtenFacts(readWrittenSmiles("[2H]C")!)).toEqual(["C q0 m0 h3 d1", "H q0 m2 h0 d1"]);
    expect(writtenFacts(readWrittenSmiles("CS(C)=O")!)).toEqual(["C q0 m0 h3 d1", "C q0 m0 h3 d1", "O q0 m0 h0 d1", "S q0 m0 h0 d3"]);
    // A neutral nitrogen written with five bonds has no valence in the table: no reading can match it.
    expect(writtenFacts(readWrittenSmiles("CN(=O)=O")!)).toContain("N q0 m0 h-1 d3");
  });
});

describe("size, counted as written before any parser reads the line", () => {
  it("counts every hydrogen spelling as a hydrogen", () => {
    expect(countWrittenAtoms("[D]CC[T]")).toEqual({ all: 4, heavy: 2 });
    expect(countWrittenAtoms("[2H][3H][H][1H]DTC")).toEqual({ all: 7, heavy: 1 });
    expect(countWrittenAtoms("ClC(Br)[13CH2]c1ccc(cc1)C%10CCC%10")).toEqual({ all: 14, heavy: 14 });
  });

  it("takes [D] or [T] with 40 carbons: 40 heavy atoms", async () => {
    for (const smiles of [`[D]${"C".repeat(40)}`, `[T]${"C".repeat(40)}`, `[D]${"C".repeat(40)}[T]`, `[2H]${"C".repeat(40)}[H]`]) {
      const result = await importPastedText(smiles, deps);
      expect(result.refused, smiles).toEqual([]);
      expect(result.molecules, smiles).toHaveLength(1);
    }
    expect(await pastedAtoms(`[D]${"C".repeat(40)}[T]`)).toEqual(["C H2", "C H2", ...Array(38).fill("C H2"), "H(2) H0", "H(3) H0"].sort());
    expect((await importPastedText(`[D]${"C".repeat(41)}`, deps)).refused[0]!.reason).toBe(PASTE_TOO_LARGE(41));
    // Two-letter symbols, bracket atoms and ring-closure digits count as written: 41 heavy atoms here.
    const counted = `ClC(Br)[13CH2]c1ccc(cc1)C%10CCC%10${"C".repeat(27)}`;
    expect((await importPastedText(counted, deps)).refused[0]!.reason).toBe(PASTE_TOO_LARGE(41));
  });

  it("refuses 999 [2H] at once, without any parse", async () => {
    const line = "[2H]".repeat(999);
    const started = performance.now();
    const { result, smiles, molfile } = await countParses(() => importPastedText(line, deps));
    expect(performance.now() - started).toBeLessThan(250);
    expect(result.refused).toEqual([{ item: line, reason: PASTE_TOO_MANY_ATOMS(999) }]);
    expect(smiles + molfile).toBe(0);
  });

  it("refuses more than 200 written atoms of any kind, and only then the heavy-atom count", async () => {
    expect(MAX_PASTE_WRITTEN_ATOMS).toBe(200);
    expect((await importPastedText("[2H]".repeat(201), deps)).refused[0]!.reason).toBe(PASTE_TOO_MANY_ATOMS(201));
    expect((await importPastedText("[2H]".repeat(200), deps)).refused[0]!.reason).not.toBe(PASTE_TOO_MANY_ATOMS(200));
    expect((await importPastedText("C".repeat(999), deps)).refused[0]!.reason).toBe(PASTE_TOO_MANY_ATOMS(999));
    expect((await importPastedText("C".repeat(41), deps)).refused[0]!.reason).toBe(PASTE_TOO_LARGE(41));
  });

  it("refuses a 100-line paste of 999-carbon lines in well under a second", async () => {
    const lines = Array.from({ length: MAX_PASTE_LINES }, () => "C".repeat(999)).join("\n");
    expect(lines.length).toBeLessThanOrEqual(MAX_PASTE_CHARS);
    const started = performance.now();
    const result = await importPastedText(lines, deps);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(result.refused).toHaveLength(MAX_PASTE_LINES);
    expect(new Set(result.refused.map(refusal => refusal.reason))).toEqual(new Set([PASTE_TOO_MANY_ATOMS(999)]));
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
    expect(ticks).toBeGreaterThanOrEqual(lines.length - 1);
    expect(longest).toBeLessThan(1500);
  }, 60_000);
});

describe("every parser call for a line is counted", () => {
  // A line that lands: the importer's one SMILES parse, the depiction's, the game's reading of the drawing (a
  // molfile, plus a SMILES parse when the drawing has bracket atoms), and the read-back of the game's reading.
  it.each([
    ["OCC", 3, 1],
    ["c1ccccc1", 3, 1],
    ["[13CH3]C(=O)OC", 4, 1],
    ["C[N+](=O)[O-]", 4, 1],
    ["[2H]C(C)=O", 4, 1]
  ])("%s: %i SMILES parses and %i molfile parse in all", async (smiles, expectedSmiles, expectedMolfile) => {
    const { result, smiles: parses, molfile } = await countParses(() => importPastedText(smiles, deps));
    expect(result.molecules).toHaveLength(1);
    expect(parses).toBe(expectedSmiles);
    expect(molfile).toBe(expectedMolfile);
  });

  it("a line refused by the checks is parsed once and never drawn; one refused from its text, never", async () => {
    for (const smiles of ["CO(C)C", "CN(=O)=O", "C[S+](C)C"]) {
      const { smiles: parses, molfile } = await countParses(() => importPastedText(smiles, deps));
      expect([smiles, parses, molfile]).toEqual([smiles, 1, 0]);
    }
    for (const smiles of ["C[C@H](O)CC", "CC[Se]C", "C".repeat(41), "CCO.CC", "C1CC"]) {
      const { smiles: parses, molfile } = await countParses(() => importPastedText(smiles, deps));
      expect([smiles, parses, molfile]).toEqual([smiles, 0, 0]);
    }
  });

  it("refuses a parser that normalizes the line, even when the drawing agrees with it", async () => {
    // OpenChemLib is made to read the text as something else everywhere (importer, depiction, game reading):
    // its two readings agree with each other, so only the comparison with the text can refuse them.
    const original = OCL.Molecule.fromSmiles.bind(OCL.Molecule);
    const swap = (from: string, to: string) => vi.spyOn(OCL.Molecule, "fromSmiles").mockImplementation((smiles, options) => original(smiles === from ? to : smiles, options));
    swap("CC(C)=O", "CC(C)O");
    expect((await importPastedText("CC(C)=O", deps)).refused).toEqual([{ item: "CC(C)=O", reason: PASTE_LOSES_CHEMISTRY }]);
    vi.restoreAllMocks();
    swap("C[N+](C)(C)C", "CN(C)C");
    expect((await importPastedText("C[N+](C)(C)C", deps)).refused).toEqual([{ item: "C[N+](C)(C)C", reason: PASTE_CHARGES }]);
  });

  it("refuses a drawing that does not land as written, whatever the importer read", async () => {
    // The depiction draws another molecule: the landed drawing is compared with the text, not only with OpenChemLib.
    const other: SmilesPasteDeps = { depict: async () => depictSmilesWithOpenChemLib("CCN") };
    expect((await importPastedText("CCO", other)).refused).toEqual([{ item: "CCO", reason: PASTE_LOSES_CHEMISTRY }]);
    const charged: SmilesPasteDeps = { depict: async () => depictSmilesWithOpenChemLib("C[N+](=O)[O-]") };
    expect((await importPastedText("CN=O", charged)).refused).toEqual([{ item: "CN=O", reason: PASTE_CHARGES }]);
  });
});

describe("messages", () => {
  it("numbers an atom only when the written-to-parsed mapping is certain, else names its element", async () => {
    // No hydrogen atoms of their own: OpenChemLib keeps the written order, checked element by element.
    expect((await importPastedText("CO(C)C", deps)).refused[0]!.reason).toBe(PASTE_VALENCE("O", 3, [2], 2));
    // A hydrogen atom of its own is moved (or dropped) by OpenChemLib: the element is named, not a number.
    expect((await importPastedText("[H]C(F)(F)(F)F", deps)).refused[0]!.reason).toBe(PASTE_VALENCE("C", 5, [4]));
    expect((await importPastedText("[2H]C(F)(F)(F)F", deps)).refused[0]!.reason).toBe(PASTE_VALENCE("C", 5, [4]));
    expect(PASTE_VALENCE("C", 5, [4])).toMatch(/^Its C atom makes 5 bonds/);
    expect(PASTE_VALENCE("O", 3, [2], 2)).toMatch(/^Its atom 2 \(O\) makes 3 bonds/);
    expect((await importPastedText("[Cl-]C", deps)).refused).toEqual([{ item: "[Cl-]C", reason: PASTE_CHARGE("Cl-", 1) }]);
    expect((await importPastedText("[2H]C[Cl-]", deps)).refused).toEqual([{ item: "[2H]C[Cl-]", reason: PASTE_CHARGE("Cl-") }]);
  });

  it("keeps deuterium and tritium as written, and uses the D/T message only when a D or T was lost", async () => {
    expect(await pastedAtoms("[2H]C(C)=O")).toEqual(["C H0", "C H3", "H(2) H0", "O H0"]);
    expect(await pastedAtoms("[2H]C([2H])([2H])C(C)=O")).toEqual(["C H0", "C H0", "C H3", "H(2) H0", "H(2) H0", "H(2) H0", "O H0"]);
    expect(await pastedAtoms("[3H]CC")).toEqual(["C H2", "C H3", "H(3) H0"]);
    // A depiction that drops the label (an H atom with no isotope): refused, saying what would be lost.
    const dropping: SmilesPasteDeps = { depict: async smiles => ({ depiction: depictSmiles2D(smiles, { openUnspecifiedDoubleBonds: true }) }) };
    expect((await importPastedText("[2H]C(C)=O", dropping)).refused).toEqual([{ item: "[2H]C(C)=O", reason: PASTE_HYDROGEN_ISOTOPE }]);
    // A depiction that keeps the D but drops a carbon-13: what is lost is not a D or T label.
    const losing13C: SmilesPasteDeps = { depict: async () => depictSmilesWithOpenChemLib("[2H]CC(C)=O") };
    expect((await importPastedText("[2H][13CH2]C(C)=O", losing13C)).refused).toEqual([{ item: "[2H][13CH2]C(C)=O", reason: PASTE_LOSES_CHEMISTRY }]);
  });

  it("gives an aromatic ring that needs [nH] its hint, explicit hydrogens or not, and a radical its own message", async () => {
    for (const smiles of ["c1ccnc1", "c1ncc[n]1", "[H]c1ccnc1", "[2H]c1ccnc1"]) {
      expect((await importPastedText(smiles, deps)).refused, smiles).toEqual([{ item: smiles, reason: `${PASTE_AROMATIC_RING} ${PASTE_NH_HINT}` }]);
    }
    expect((await importPastedText("c1cccc1", deps)).refused).toEqual([{ item: "c1cccc1", reason: PASTE_AROMATIC_RING }]);
    expect((await importPastedText("C[CH2]", deps)).refused).toEqual([{ item: "C[CH2]", reason: PASTE_RADICAL }]);
    // Written correctly, with [nH] or an explicit hydrogen on the nitrogen, they are taken.
    expect(await pastedAtoms("c1cc[nH]c1")).toEqual(["C H1", "C H1", "C H1", "C H1", "N H1"]);
    expect(await pastedAtoms("c1ccn([H])c1")).toEqual(["C H1", "C H1", "C H1", "C H1", "N H1"]);
    // A drawn chloride bonded to carbon: the same rule on the tile.
    expect(builderTargetRefusal("C[Cl-]")).toBe(CHARGE_REFUSAL("Cl-"));
  });
});
