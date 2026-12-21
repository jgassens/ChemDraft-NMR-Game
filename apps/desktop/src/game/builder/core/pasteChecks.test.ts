/**
 * The SMILES paste's safe subset, through the page's own route (appSmilesPasteDeps: OpenChemLib), and the same
 * valence table for drawn molecules (builderTargetRefusal, readBuilderMolecule):
 * - stated stereo ('/', '\', '@') is refused before any parser reads the line;
 * - the charged atoms that land must be exactly the ones written (no "redrawn with charges" path);
 * - every atom must pass the Problem Setter's own valence table, never OpenChemLib's valence model;
 * - size is judged as written, hydrogens (D, T, [2H], [3H], [H]) counted as hydrogens, and a line of more than 200
 *   written atoms is refused before it is read;
 * - atom numbers appear only when the written-to-parsed mapping is certain; the D/T message only when a D or T was
 *   lost; the [nH] hint survives explicit hydrogens;
 * - both readings must be the graph the text writes under an atom mapping (adjacency, bond order, aromaticity and
 *   every atom property), so an isomer rewrite, or explicit single bonds landing as benzene, is refused, and a
 *   Kekulé spelling of an aromatic ring is accepted;
 * - S+ with three bonds (a sulfoxide written C[S+](C)[O-]) is in the table;
 * - branches are strict, and a line of more than 2,000 characters is refused before it is tokenized.
 * Every expected atom fact and graph below is written out by hand, never derived from OpenChemLib's reading of the
 * input, and the parser calls for a line are counted in full at SmilesParser.parseMolecule (Molecule.fromSmiles
 * goes through it too), so a normalization cannot satisfy both sides of a check.
 */
import { applyPatch, type MoleculeObject } from "@chemdraft/chem-core";
import { createSmilesMolecule, pastedStructureDepictionFromMolfile, SMILES_PASTE_SOURCE } from "@chemdraft/document-workflow-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import * as OCL from "openchemlib";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { emptyGameDocument, readDrawing } from "../../mark/molecule";
import {
  appSmilesPasteDeps, depictSmilesWithOpenChemLib, FOREIGN_PASTE, importPastedText, MAX_PASTE_CHARS, MAX_PASTE_LINES, MAX_PASTE_WRITTEN_ATOMS,
  PASTE_AROMATIC_MISREAD, PASTE_AROMATIC_OUTSIDE_RING, PASTE_AROMATIC_RING, PASTE_CHARGE, PASTE_CHARGE_NOT_TAKEN, PASTE_CHARGES, PASTE_CHECK_TOO_COMPLEX, PASTE_ELEMENT, PASTE_HYDROGEN_ISOTOPE,
  PASTE_LINE_TOO_LONG, PASTE_LOSES_CHEMISTRY, PASTE_NH_HINT, PASTE_RADICAL, PASTE_STEREO, PASTE_TOO_LARGE, PASTE_TOO_MANY_ATOMS,
  PASTE_UNREADABLE, PASTE_VALENCE, smilesShaped, type SmilesPasteDeps
} from "./importStructures";
import { looksLikeSmilesStrict } from "@chemdraft/clipboard-adapter";
import { defaultCuts } from "./cuts";
import { builderTargetRefusal, CHARGE_NOT_TAKEN_REFUSAL, CHARGE_REFUSAL, ELEMENT_REFUSAL, readBuilderMolecule, VALENCE_REFUSAL } from "./readMolecule";
import { TABLE_CHARGED_NAMES, tableFinding } from "./valenceTable";
import {
  compareGraphs, countWrittenAtoms, MAX_WRITTEN_LINE_CHARS, moleculeGraph, readWrittenSmiles, writtenCharges, writtenGraph, type ComparedGraph
} from "./writtenSmiles";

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

/** The written graph of a line, by hand-checkable strings: "C q0 m0 h1 ar" per atom, "0-1 2 ar" per bond. */
function graphOf(smiles: string): { atoms: string[]; bonds: string[] } {
  const shape = writtenGraph(readWrittenSmiles(smiles)!);
  if (shape.status !== "graph") throw new Error(`${smiles}: ${shape.status}`);
  return {
    atoms: shape.graph.atoms.map(atom => `${atom.symbol} q${atom.charge} m${atom.mass} h${atom.hydrogens}${atom.aromatic ? " ar" : ""}`),
    bonds: shape.graph.bonds.map(bond => `${bond.a}-${bond.b} ${bond.order}${bond.aromatic ? " ar" : ""}`)
  };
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

/**
 * Every SMILES and molfile parse OpenChemLib is asked for, by anyone, while `run` runs. SMILES parses are counted at
 * SmilesParser.parseMolecule, which every path reaches: Molecule.fromSmiles and a SmilesParser of one's own (the
 * depiction's explicit-hydrogen read) alike.
 */
async function countParses<T>(run: () => Promise<T>): Promise<{ result: T; smiles: number; molfile: number }> {
  const smiles = vi.spyOn(OCL.SmilesParser.prototype, "parseMolecule");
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
    expect((await importPastedText("C[P+](C)(C)C", deps)).refused).toEqual([{ item: "C[P+](C)(C)C", reason: PASTE_CHARGE_NOT_TAKEN("P+", 2) }]);
    expect((await importPastedText("C[B-](C)(C)C", deps)).refused).toEqual([{ item: "C[B-](C)(C)C", reason: PASTE_CHARGE_NOT_TAKEN("B-", 2) }]);
    expect(builderTargetRefusal("C[P+](C)(C)C")).toBe(CHARGE_NOT_TAKEN_REFUSAL("P+"));
    expect(TABLE_CHARGED_NAMES).toBe("C+, C-, N+, N-, O+, O- and S+");
    expect(PASTE_CHARGE_NOT_TAKEN("P+", 2)).toContain("(only C+, C-, N+, N-, O+, O- and S+)");
    expect(CHARGE_NOT_TAKEN_REFUSAL("P+")).toContain("(only C+, C-, N+, N-, O+, O- and S+)");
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

  it("predicts each atom and bond from the text alone", () => {
    expect(graphOf("c1ccccc1")).toEqual({
      atoms: Array(6).fill("C q0 m0 h1 ar"),
      bonds: ["0-1 2 ar", "1-2 1 ar", "2-3 2 ar", "3-4 1 ar", "4-5 2 ar", "0-5 1 ar"]
    });
    expect(graphOf("[H]C([H])([H])C")).toEqual({ atoms: ["C q0 m0 h3", "C q0 m0 h3"], bonds: ["0-1 1"] });
    expect(graphOf("[2H]C")).toEqual({ atoms: ["H q0 m2 h0", "C q0 m0 h3"], bonds: ["0-1 1"] });
    expect(graphOf("CS(C)=O")).toEqual({ atoms: ["C q0 m0 h3", "S q0 m0 h0", "C q0 m0 h3", "O q0 m0 h0"], bonds: ["0-1 1", "1-2 1", "1-3 2"] });
    expect(graphOf("c1cc[nH]c1")).toEqual({
      atoms: ["C q0 m0 h1 ar", "C q0 m0 h1 ar", "C q0 m0 h1 ar", "N q0 m0 h1 ar", "C q0 m0 h1 ar"],
      // Pyrrole's one Kekulé form: C2=C3 and C1=C5, the nitrogen's two bonds single.
      bonds: ["0-1 1 ar", "1-2 2 ar", "2-3 1 ar", "3-4 1 ar", "0-4 2 ar"]
    });
    // A neutral nitrogen written with five bonds has no valence in the table: no reading can match it.
    expect(graphOf("CN(=O)=O").atoms).toContain("N q0 m0 h-1");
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

  it("refuses 499 [2H] at once, and 999 for its length, without any parse", async () => {
    for (const [line, reason] of [["[2H]".repeat(499), PASTE_TOO_MANY_ATOMS(499)], ["[2H]".repeat(999), PASTE_LINE_TOO_LONG(3996)]] as const) {
      const started = performance.now();
      const { result, smiles, molfile } = await countParses(() => importPastedText(line, deps));
      expect(performance.now() - started).toBeLessThan(250);
      expect(result.refused).toEqual([{ item: line, reason }]);
      expect(smiles + molfile).toBe(0);
    }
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

  it("judges a near-limit batch's shape in one linear pass and yields before any line's own checks", async () => {
    // 50 lines of 1,999 characters each (99,999 in all): bracket-heavy lines that a backtracking pattern scans
    // quadratically, and lines that pass the shape test so every line's own checks run after it.
    const batches = [`C${"[C".repeat(999)}`, `${"[C".repeat(999)}]`, `[${"c".repeat(1998)}`, "C".repeat(1999), `C${"(C".repeat(999)}`];
    for (const line of batches) {
      const text = Array.from({ length: 50 }, () => line).join("\n");
      expect(text.length).toBe(99_999);
      let yielded = false;
      setTimeout(() => {
        yielded = true;
      }, 0);
      const started = performance.now();
      const pending = importPastedText(text, deps);
      // Everything before the first yield runs synchronously inside the call.
      const beforeFirstYield = performance.now() - started;
      expect(yielded).toBe(false);
      expect(beforeFirstYield, line.slice(0, 12)).toBeLessThan(25);
      const result = await pending;
      expect(result.molecules, line.slice(0, 12)).toEqual([]);
    }
  });

  it("decides shape exactly as the clipboard adapter's strict SMILES test does", () => {
    const fixed = ["CCO", "c1ccccc1", "[nH]1cccc1", "ClCCBr", "[Na+].[Cl-]", "the", "aspirin", "Caffeine", "[Se]CC", "[se]1cccc1", "C[Xe]", "[[C]", "[C",
      "C]", "]C[", "CC]x", "Cl", "C", "InChI=1S/CH4/h1H4", "CCO!", "c", "cc", "Brc1ccccc1", "[13CH3]C(=O)OC", "a[]b", "[]", "C[a]", "CBrr", "CCll"];
    let seed = 7;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const alphabet = "CcNnOolrBbhxSs[]()=#1%+-@./\\:*";
    const generated = Array.from({ length: 5000 }, () => Array.from({ length: 1 + Math.floor(random() * 12) }, () => alphabet[Math.floor(random() * alphabet.length)]).join(""));
    for (const text of [...fixed, ...generated]) {
      const expected = looksLikeSmilesStrict(text) || /^(?:[BCNOPSFI]|Cl|Br)$/.test(text);
      expect(smilesShaped(text), text).toBe(expected);
    }
  });
});

describe("every parser call for a line is counted", () => {
  // A line that lands: the importer's one SMILES parse, the depiction's, the game's reading of the drawing (one
  // molfile), and the read-back of the game's reading. A line with bracket atoms costs one more SMILES parse in the
  // depiction (its bracket check reads the line again with atom maps), and one more again when a bracket atom is a
  // hydrogen ([2H], [H]: the depiction reads it once more with explicit hydrogens, through a SmilesParser of its own).
  it.each([
    ["OCC", 3, 1],
    ["c1ccccc1", 3, 1],
    ["[13CH3]C(=O)OC", 4, 1],
    ["C[N+](=O)[O-]", 4, 1],
    ["[2H]C(C)=O", 5, 1]
  ])("%s: %i SMILES parses and %i molfile parse in all", async (smiles, expectedSmiles, expectedMolfile) => {
    const { result, smiles: parses, molfile } = await countParses(() => importPastedText(smiles, deps));
    expect(result.molecules).toHaveLength(1);
    expect(parses).toBe(expectedSmiles);
    expect(molfile).toBe(expectedMolfile);
  });

  it("a line refused by the checks is parsed once and never drawn; one refused from its text, never", async () => {
    for (const smiles of ["CO(C)C", "CN(=O)=O", "C[P+](C)(C)C"]) {
      const { smiles: parses, molfile } = await countParses(() => importPastedText(smiles, deps));
      expect([smiles, parses, molfile]).toEqual([smiles, 1, 0]);
    }
    for (const smiles of ["C[C@H](O)CC", "CC[Se]C", "C".repeat(41), "CCO.CC", "C1CC", "c1-c-c-c-c-c-1", "c1cccc1", "C()C", "C".repeat(2001)]) {
      const { smiles: parses, molfile } = await countParses(() => importPastedText(smiles, deps));
      expect([smiles, parses, molfile]).toEqual([smiles, 0, 0]);
    }
  });

  it("refuses a parser that normalizes the line, even when the drawing agrees with it", async () => {
    // OpenChemLib is made to read the text as something else everywhere (importer, depiction, game reading), at
    // SmilesParser.parseMolecule, which every path reaches: its readings agree with each other, so only the
    // comparison with the text can refuse them.
    const original = OCL.SmilesParser.prototype.parseMolecule;
    const swap = (from: string, to: string) => vi.spyOn(OCL.SmilesParser.prototype, "parseMolecule")
      .mockImplementation(function (this: OCL.SmilesParser, smiles: string, options?: OCL.SmilesParserParseMoleculeOptions) {
        return original.call(this, smiles === from ? to : smiles, options);
      });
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

/** OpenChemLib's reading of a SMILES as a compared graph. */
const oclGraph = (smiles: string): ComparedGraph => moleculeGraph(OCL.Molecule.fromSmiles(smiles));
/** The written graph of a line. */
function written(smiles: string): ComparedGraph {
  const shape = writtenGraph(readWrittenSmiles(smiles)!);
  if (shape.status !== "graph") throw new Error(`${smiles}: ${shape.status}`);
  return shape.graph;
}

describe("the written graph is compared with each reading under an atom mapping", () => {
  it("refuses an isomer rewrite that keeps every atom's summary (2-methylpentane read as 3-methylpentane)", async () => {
    // Both have three CH3, two CH2 and one CH with the same neighbour counts: only the graph tells them apart.
    expect(compareGraphs(written("CC(C)CCC"), oclGraph("CCC(C)CC"))).toBe("differs");
    expect(compareGraphs(written("CC(C)CCC"), oclGraph("CCC(C)CC"), { orderCertain: true })).toBe("differs");
    expect(compareGraphs(written("CC(C)CCC"), oclGraph("CC(C)CCC"), { orderCertain: true })).toBe("same");
    // The same molecule in another atom order is found by the search.
    expect(compareGraphs(written("CC(C)CCC"), oclGraph("CCCC(C)C"))).toBe("same");
    // Through the page's route, with OpenChemLib made to rewrite it everywhere.
    const original = OCL.SmilesParser.prototype.parseMolecule;
    vi.spyOn(OCL.SmilesParser.prototype, "parseMolecule").mockImplementation(function (this: OCL.SmilesParser, smiles: string, options?: OCL.SmilesParserParseMoleculeOptions) {
      return original.call(this, smiles === "CC(C)CCC" ? "CCC(C)CC" : smiles, options);
    });
    expect((await importPastedText("CC(C)CCC", deps)).refused).toEqual([{ item: "CC(C)CCC", reason: PASTE_LOSES_CHEMISTRY }]);
    vi.restoreAllMocks();
    expect((await importPastedText("CC(C)CCC", deps)).molecules).toHaveLength(1);
  });

  it("refuses a bond order moved along a chain, a ring closed elsewhere, and a saturated ring read as aromatic", () => {
    expect(compareGraphs(written("C=CCC=O"), oclGraph("CC=CC=O"))).toBe("differs");
    expect(compareGraphs(written("C1CCC1C"), oclGraph("C1CC1CC"))).toBe("differs");
    expect(compareGraphs(written("C1CCCCC1"), oclGraph("c1ccccc1"))).toBe("differs");
  });

  it("refuses explicit single bonds between aromatic atoms, which OpenChemLib would read as benzene", async () => {
    // OpenChemLib itself reads c1-c-c-c-c-c-1 as benzene; the text writes six single bonds no ring double bond can join.
    expect(OCL.Molecule.fromSmiles("c1-c-c-c-c-c-1").getIDCode()).toBe(OCL.Molecule.fromSmiles("c1ccccc1").getIDCode());
    expect(writtenGraph(readWrittenSmiles("c1-c-c-c-c-c-1")!)).toEqual({ status: "kekule" });
    expect((await importPastedText("c1-c-c-c-c-c-1", deps)).refused).toEqual([{ item: "c1-c-c-c-c-c-1", reason: PASTE_AROMATIC_RING }]);
    // A ring nitrogen with no '=' and no H written beside two carbons that each have their own '=': no partner is left.
    expect((await importPastedText("c1=cc=cn1", deps)).refused[0]!.reason).toBe(`${PASTE_AROMATIC_RING} ${PASTE_NH_HINT}`);
    // A ':' bond written between atoms that are not both aromatic is outside the subset.
    expect(readWrittenSmiles("C1:C:C:C:C:C1")).toBeUndefined();
  });

  it("keeps the bond between two aromatic rings single, written or not (biphenyl)", async () => {
    expect(graphOf("c1ccccc1c1ccccc1").bonds).toContain("5-6 1");
    expect(graphOf("c1ccccc1-c1ccccc1").bonds).toContain("5-6 1");
    for (const smiles of ["c1ccccc1c1ccccc1", "c1ccccc1-c1ccccc1"]) expect((await importPastedText(smiles, deps)).molecules, smiles).toHaveLength(1);
  });


  it("names a lost D or T at the mass comparison, and a lost 13C in general terms", () => {
    expect(compareGraphs(written("[2H]C(C)=O"), oclGraph("CC=O"))).toBe("hydrogenIsotope");
    expect(compareGraphs(written("[2H]C(C)=O"), oclGraph("[H]C(C)=O"))).toBe("hydrogenIsotope");
    expect(compareGraphs(written("[13CH3]C=O"), oclGraph("CC=O"))).toBe("differs");
    // A D kept but moved to another carbon is a graph difference, not a lost label.
    expect(compareGraphs(written("[2H]CC(C)=O"), oclGraph("[2H]C(=O)CC"))).toBe("differs");
  });

  it("bounds both searches and refuses when one cannot finish", () => {
    expect(writtenGraph(readWrittenSmiles("c1ccccc1")!, 0)).toEqual({ status: "tooComplex" });
    expect(compareGraphs(written("CC(C)CCC"), oclGraph("CCCC(C)C"), { maxSteps: 1 })).toBe("tooComplex");
    expect(PASTE_CHECK_TOO_COMPLEX).toBe("It could not be checked against the text quickly enough, so it was not added. Draw it on the canvas instead.");
  });

  it("maps 40-atom symmetric molecules quickly", () => {
    const lines = [
      "CC(C)(C)C(C(C)(C)C)(C(C)(C)C)C(C)(C)CC(C)(C)C(C(C)(C)C)(C(C)(C)C)C(C)(C)C",
      "C1CCC(CC1)C1CCC(CC1)C1CCC(CC1)C1CCC(CC1)C1CCC(CC1)C1CCC(CC1)CC",
      "c1ccc2cc3cc4cc5cc6cc7cc8cc9ccccc9cc8cc7cc6cc5cc4cc3cc2c1"
    ];
    for (const smiles of lines) {
      const started = performance.now();
      expect(compareGraphs(written(smiles), oclGraph(smiles)), smiles).toBe("same");
      expect(performance.now() - started, smiles).toBeLessThan(250);
    }
  });
});

describe("Kekulé spellings of aromatic rings", () => {
  it.each([
    ["benzene", ["c1ccccc1", "C1=CC=CC=C1", "c1=cc=cc=c1", "c1=c-c=c-c=c-1"], Array(6).fill("C H1")],
    ["pyridine", ["c1ccncc1", "C1=CC=NC=C1", "N1=CC=CC=C1", "C1=C-C=N-C=C-1"], [...Array(5).fill("C H1"), "N H0"]],
    ["pyrrole", ["c1cc[nH]c1", "C1=CNC=C1", "c1=c[nH]c=c1", "c1=c-[nH]-c=c-1"], [...Array(4).fill("C H1"), "N H1"]]
  ])("takes %s written aromatic and written with alternating bonds", async (_, spellings, atoms) => {
    const idcodes = new Set<string>();
    for (const smiles of spellings) {
      expect(await pastedAtoms(smiles), smiles).toEqual(atoms);
      idcodes.add(OCL.Molecule.fromSmiles(smiles).getIDCode());
    }
    expect(idcodes.size).toBe(1);
  });

  it("refuses lowercase pyridine written with '=', which OpenChemLib misreads with an unpaired electron, saying how to write it", async () => {
    // The text is a valid Kekulé structure (every atom has its own '='), but OpenChemLib's reading loses two hydrogens.
    expect(graphOf("c1=cc=nc=c1").atoms).toEqual(["C q0 m0 h1 ar", "C q0 m0 h1 ar", "C q0 m0 h1 ar", "N q0 m0 h0 ar", "C q0 m0 h1 ar", "C q0 m0 h1 ar"]);
    for (const smiles of ["c1=cc=nc=c1", "c1=c-c=n-c=c-1"]) {
      expect((await importPastedText(smiles, deps)).refused, smiles).toEqual([{ item: smiles, reason: PASTE_AROMATIC_MISREAD }]);
    }
  });

  it.each([
    // Each written aromatic, then with alternating bonds; the atoms as the game reads them are written out by hand.
    ["2-pyridone", ["O=c1cccc[nH]1", "O=C1C=CC=CN1"], ["C H0", "C H1", "C H1", "C H1", "C H1", "N H1", "O H0"]],
    ["caffeine", ["Cn1c(=O)c2c(ncn2C)n(C)c1=O", "CN1C(=O)C2=C(N=CN2C)N(C)C1=O"],
      ["C H0", "C H0", "C H0", "C H0", "C H1", "C H3", "C H3", "C H3", "N H0", "N H0", "N H0", "N H0", "O H0", "O H0"]],
    ["theobromine", ["Cn1cnc2c1c(=O)[nH]c(=O)n2C", "CN1C=NC2=C1C(=O)NC(=O)N2C"],
      ["C H0", "C H0", "C H0", "C H0", "C H1", "C H3", "C H3", "N H0", "N H0", "N H0", "N H1", "O H0", "O H0"]],
    ["uracil", ["O=c1cc[nH]c(=O)[nH]1", "O=C1C=CNC(=O)N1"], ["C H0", "C H0", "C H1", "C H1", "N H1", "N H1", "O H0", "O H0"]],
    ["naphthalene", ["c1ccc2ccccc2c1", "C1=CC2=CC=CC=C2C=C1", "C1=CC=C2C=CC=CC2=C1", "C1=CC=C2C(=C1)C=CC=C2", "c1ccc2c(c1)cccc2"],
      [...Array(8).fill("C H1"), "C H0", "C H0"].sort()],
    ["quinoline", ["c1ccc2ncccc2c1", "C1=CC=C2N=CC=CC2=C1"], [...Array(7).fill("C H1"), "C H0", "C H0", "N H0"].sort()],
    ["anthracene", ["c1ccc2cc3ccccc3cc2c1", "C1=CC=C2C=C3C=CC=CC3=CC2=C1"], [...Array(10).fill("C H1"), ...Array(4).fill("C H0")].sort()]
  ])("takes %s whether OpenChemLib holds the ring written aromatic as aromatic or as single and double bonds", async (_, spellings, atoms) => {
    const idcodes = new Set<string>();
    for (const smiles of spellings) {
      expect(await pastedAtoms(smiles), smiles).toEqual(atoms);
      idcodes.add(OCL.Molecule.fromSmiles(smiles).getIDCode());
    }
    expect(idcodes.size).toBe(1);
  });

  it("accepts aromaticity flags alone differing only when the bonds are an allowed Kekulé assignment of the written ring", () => {
    // OpenChemLib holds 2-pyridone non-aromatic: the flags differ, the bonds are the written ring's one assignment.
    const pyridone = oclGraph("O=c1cccc[nH]1");
    expect(pyridone.atoms.some(atom => atom.aromatic)).toBe(false);
    expect(compareGraphs(written("O=c1cccc[nH]1"), pyridone, { aromatic: "strict" })).toBe("differs");
    expect(compareGraphs(written("O=c1cccc[nH]1"), pyridone)).toBe("same");
    // A written aromatic bond that lands with no order never fits.
    const unordered = { ...pyridone, bonds: pyridone.bonds.map(bond => ({ ...bond, order: bond.order === 2 && bond.a !== 0 && bond.b !== 0 ? 0 : bond.order })) };
    expect(compareGraphs(written("O=c1cccc[nH]1"), unordered)).toBe("differs");
    // The other tautomer (the H moved to O), or the ring double bonds moved so one carbon has two: atoms, orders or H differ.
    expect(compareGraphs(written("O=c1cccc[nH]1"), oclGraph("OC1=NC=CC=C1"))).toBe("differs");
    expect(compareGraphs(written("O=c1cccc[nH]1"), oclGraph("O=C1C=CCC=N1"))).toBe("differs");
    expect(compareGraphs(written("c1ccccc1"), oclGraph("C1=CCC=CC1"))).toBe("differs");
    expect(compareGraphs(written("c1ccccc1"), oclGraph("C1=CC=CCC1"))).toBe("differs");
    // A hand-made landing of benzene with the double bonds as a perfect matching, but no aromatic flags: the same.
    const kekule = moleculeGraph(OCL.Molecule.fromSmiles("C1=CC=CC=C1"));
    const flat = { atoms: kekule.atoms.map(atom => ({ ...atom, aromatic: false })), bonds: kekule.bonds.map(bond => ({ ...bond, aromatic: false })) };
    expect(compareGraphs(written("c1ccccc1"), flat)).toBe("same");
    // Two double bonds at one carbon and none at another keep the sums of neither: refused.
    const doubled = { ...flat, bonds: flat.bonds.map((bond, index) => ({ ...bond, order: index === 0 || index === 1 ? 2 : index === 2 ? 1 : bond.order })) };
    expect(compareGraphs(written("c1ccccc1"), doubled)).toBe("differs");
  });

  it("refuses a parser that rewrites a ring written aromatic into another tautomer, even when every reading agrees", async () => {
    const original = OCL.SmilesParser.prototype.parseMolecule;
    vi.spyOn(OCL.SmilesParser.prototype, "parseMolecule").mockImplementation(function (this: OCL.SmilesParser, smiles: string, options?: OCL.SmilesParserParseMoleculeOptions) {
      return original.call(this, smiles === "O=c1cccc[nH]1" ? "Oc1ccccn1" : smiles, options);
    });
    expect((await importPastedText("O=c1cccc[nH]1", deps)).refused).toEqual([{ item: "O=c1cccc[nH]1", reason: PASTE_LOSES_CHEMISTRY }]);
  });

  it("derives the hydrogens of a lowercase Kekulé spelling from the written bonds", () => {
    expect(graphOf("c1=c-c=c-c=c-1")).toEqual({
      atoms: Array(6).fill("C q0 m0 h1 ar"),
      bonds: ["0-1 2", "1-2 1", "2-3 2", "3-4 1", "4-5 2", "0-5 1"]
    });
  });
});

describe("aromatic notation outside a ring", () => {
  it.each([
    // OpenChemLib reads each as a plain molecule (the strict comparison refused these; the relaxed one would not).
    ["c:c", "ethene"],
    ["c#n", "hydrogen cyanide"],
    ["c1ccccc1:c:c", "styrene"],
    ["cc", "ethene"],
    ["c1ccccc1c", "toluene"],
    ["Cc(C)C", "isobutane"]
  ])("refuses %s (OpenChemLib would land %s) before any parser reads it", async smiles => {
    const { result, smiles: parses, molfile } = await countParses(() => importPastedText(smiles, deps));
    expect(result).toEqual({ molecules: [], refused: [{ item: smiles, reason: PASTE_AROMATIC_OUTSIDE_RING }], notes: [] });
    expect(parses + molfile).toBe(0);
  });

  it("names the first aromatic atom on no ring", () => {
    expect(writtenGraph(readWrittenSmiles("c:c")!)).toEqual({ status: "aromaticOutsideRing", atom: 0 });
    expect(writtenGraph(readWrittenSmiles("c1ccccc1:c:c")!)).toEqual({ status: "aromaticOutsideRing", atom: 6 });
    expect(writtenGraph(readWrittenSmiles("C(=O)c1ccccc1")!).status).toBe("graph");
  });

  it("says plainly what to write instead", () => {
    expect(PASTE_AROMATIC_OUTSIDE_RING).toBe(
      "It writes an atom aromatic (lowercase) outside a ring, so it was not added. Only ring atoms can be aromatic: write a chain in capitals with its bonds, e.g. C=C or C#N.");
  });

  it("takes the same molecules written with capitals and ring-only aromatic atoms", async () => {
    expect(await pastedAtoms("C=C")).toEqual(["C H2", "C H2"]);
    expect(await pastedAtoms("C#N")).toEqual(["C H1", "N H0"]);
    expect(await pastedAtoms("C=Cc1ccccc1")).toEqual([...Array(5).fill("C H1"), "C H0", "C H1", "C H2"].sort());
  });

  it("gives the Kekulé relaxation only to ring bonds between atoms written aromatic", async () => {
    // A ':' written between two rings is not a ring bond: OpenChemLib lands biphenyl's single bond, refused.
    const smiles = "c1ccccc1:c1ccccc1";
    expect((await importPastedText(smiles, deps)).refused).toEqual([{ item: smiles, reason: PASTE_LOSES_CHEMISTRY }]);
    expect(written(smiles).bonds.filter(bond => bond.aromatic && !bond.ring)).toHaveLength(1);
    // The same ring bonds, marked as if they were on no ring: the flat landing no longer fits.
    const kekule = moleculeGraph(OCL.Molecule.fromSmiles("C1=CC=CC=C1"));
    const flat = { atoms: kekule.atoms.map(atom => ({ ...atom, aromatic: false })), bonds: kekule.bonds.map(bond => ({ ...bond, aromatic: false })) };
    expect(compareGraphs(written("c1ccccc1"), flat)).toBe("same");
    const offRing = written("c1ccccc1");
    expect(compareGraphs({ ...offRing, bonds: offRing.bonds.map(bond => ({ ...bond, ring: false })) }, flat)).toBe("differs");
  });
});

describe("S+ with three bonds (a sulfoxide written with charges)", () => {
  it("survives paste and target creation unchanged", async () => {
    expect(await pastedAtoms("C[S+](C)[O-]")).toEqual(["C H3", "C H3", "O- H0", "S+ H0"]);
    const pasted = (await importPastedText("C[S+](C)[O-]", deps)).molecules[0]!;
    const target = readBuilderMolecule(pasted);
    expect(target).toMatchObject({ status: "target", smiles: "C[S+](C)[O-]", formula: "C2H6OS" });
    expect(builderTargetRefusal("C[S+](C)[O-]")).toBeUndefined();
    expect(readBuilderMolecule(drawn("C[S+](C)[O-]"))).toMatchObject({ status: "target", smiles: "C[S+](C)[O-]" });
    expect(defaultCuts("C[S+](C)[O-]")?.cuts.length).toBeGreaterThan(0);
    // A sulfonium is the same valence.
    expect(builderTargetRefusal("C[S+](C)C")).toBeUndefined();
  });

  it("keeps refusing genuinely impossible S+ valences", async () => {
    expect(tableFinding(OCL.Molecule.fromSmiles("C[S+](C)(C)C"))).toMatchObject({ kind: "valence", name: "S+", occupied: 4, allowed: [3] });
    // OpenChemLib reads a four-bonded S+ with an unpaired electron: refused for the charge, at paste and as a target.
    expect((await importPastedText("C[S+](C)(C)C", deps)).refused).toEqual([{ item: "C[S+](C)(C)C", reason: PASTE_CHARGE("S+", 2) }]);
    expect(builderTargetRefusal("C[S+](C)(C)C")).toBe(CHARGE_REFUSAL("S+"));
    expect(builderTargetRefusal("C[S-]")).toBe(CHARGE_NOT_TAKEN_REFUSAL("S-"));
  });
});

describe("strict branches and a line length limit, before OpenChemLib runs", () => {
  it.each(["C()C", "C((C))", "C(=)C", "C(C", "C)C", "(C)C", "C(C))", "C(1)CC1", "C(=1)CC1", "CC(=C", "C=(C)C", "C(-)", "C()", "C(())", "C()1CC1"])(
    "refuses %s from its text alone", async smiles => {
      expect(readWrittenSmiles(smiles), smiles).toBeUndefined();
      const { result, smiles: parses, molfile } = await countParses(() => importPastedText(`${smiles}\nCCO`, deps));
      expect(result.refused).toEqual([{ item: smiles, reason: PASTE_UNREADABLE }]);
      expect(result.molecules).toHaveLength(1);
      // CCO only: three SMILES parses and one molfile.
      expect([parses, molfile]).toEqual([3, 1]);
    });

  it("keeps ordinary branches, a bond symbol opening a branch, and ring closures straight after their atom", () => {
    for (const smiles of ["CC(C)C", "CC(=O)OC", "C(C)(C)C", "C1CC(C)CC1", "C=1CCCCC=1", "CC(C)(C)C1CCCCC1", "C%10CC%10"]) expect(readWrittenSmiles(smiles), smiles).toBeDefined();
  });

  it("takes a ring label on the atom a non-empty branch closes back to (C(C)1CC1 is methylcyclopropane)", async () => {
    // Hand-written: the ring closure joins the restored atom 0, not the branch's atom 1.
    expect(graphOf("C(C)1CC1")).toEqual({ atoms: ["C q0 m0 h1", "C q0 m0 h3", "C q0 m0 h2", "C q0 m0 h2"], bonds: ["0-1 1", "0-2 1", "2-3 1", "0-3 1"] });
    expect(await pastedAtoms("C(C)1CC1")).toEqual(["C H1", "C H2", "C H2", "C H3"]);
    expect(await pastedAtoms("C(C)(C)1CC1")).toEqual(["C H0", "C H2", "C H2", "C H3", "C H3"]);
    expect(await pastedAtoms("CC(C)1CC1")).toEqual(["C H0", "C H2", "C H2", "C H3", "C H3"]);
    // The same molecule as its ordinary spelling.
    expect(OCL.Molecule.fromSmiles("C(C)1CC1").getIDCode()).toBe(OCL.Molecule.fromSmiles("CC1CC1").getIDCode());
    // A bond symbol before the ring label after a branch: C(C)=1CCC=1 is 1-methylcyclobutene.
    expect(await pastedAtoms("C(C)=1CCC=1")).toEqual(["C H0", "C H1", "C H2", "C H2", "C H3"]);
  });

  it("refuses a line of more than 2,000 characters before it is tokenized", async () => {
    expect(MAX_WRITTEN_LINE_CHARS).toBe(2000);
    expect(readWrittenSmiles("C".repeat(2001))).toBeUndefined();
    const line = `C${"(C)".repeat(700)}`;
    const { result, smiles, molfile } = await countParses(() => importPastedText(line, deps));
    expect(result.refused).toEqual([{ item: line, reason: PASTE_LINE_TOO_LONG(line.length) }]);
    expect(smiles + molfile).toBe(0);
    expect(PASTE_LINE_TOO_LONG(2101)).toBe("It is 2,101 characters long; a pasted line may be at most 2,000, so it was not added.");
  });

  it("finishes hostile lines fast, without any parse", async () => {
    const hostile = [
      "(".repeat(1999), `C${"(".repeat(1998)}`, `C${"(C".repeat(999)}`, "[".repeat(1999), `[${"C".repeat(1998)}`, "C%".repeat(999),
      `C${"1".repeat(1999)}`, "C(".repeat(MAX_PASTE_CHARS / 2), "[".repeat(MAX_PASTE_CHARS - 1), `C${")".repeat(1999)}`, "=".repeat(1999) + "C"
    ];
    for (const line of hostile) {
      const started = performance.now();
      const { result, smiles, molfile } = await countParses(() => importPastedText(line, deps));
      expect(performance.now() - started, line.slice(0, 20)).toBeLessThan(250);
      expect(result.molecules, line.slice(0, 20)).toEqual([]);
      expect(smiles + molfile, line.slice(0, 20)).toBe(0);
      expect([FOREIGN_PASTE, PASTE_UNREADABLE, PASTE_LINE_TOO_LONG(line.length), PASTE_TOO_MANY_ATOMS(countWrittenAtoms(line).all)]).toContain(result.refused[0]!.reason);
    }
  });
});
