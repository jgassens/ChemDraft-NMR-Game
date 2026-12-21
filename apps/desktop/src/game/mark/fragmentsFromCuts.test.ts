/**
 * fragmentsFromCuts: the one place a target is taken apart along a set of cut bonds. generateFragments was
 * moved onto it with its output unchanged: the SHA-256 below is of generateFragments's output for every
 * built-in target and a few more, taken from the code before the move (main 0f9c6a0).
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { fragmentsFromCuts, generatedCuts, generateFragments, OPEN_VALENCE, preparedTarget, templateFromSmiles } from "./fragments";
import { LEVELS } from "./levels";

const EXTRA = [
  "C1CCCCC1", "CC(C)C=C", "[2H]C([2H])([2H])C(=O)C", "COc1ccc([N+](=O)[O-])cc1", "[13CH3]C(=O)OC", "CC[N+](C)(C)C",
  "c1ccc2ccccc2c1", "C1CC2CCC1C2", "OC(=O)C=CC#N"
];
const PINNED_SHA256 = "261e38845d48c73b83d85fda0ba2f4464bcbe6002179e883c3270dcae5484813";

describe("generateFragments on fragmentsFromCuts", () => {
  it("gives exactly the output it gave before the move, for every built-in target and the extras", () => {
    const smiles = [...LEVELS.flatMap(level => level.problems.map(problem => problem.smiles)), ...EXTRA];
    const output = JSON.stringify(smiles.map(entry => generateFragments(entry)));
    expect(createHash("sha256").update(output).digest("hex")).toBe(PINNED_SHA256);
  });

  it("is fragmentsFromCuts with the generator's cuts, reordered for the deal", () => {
    for (const problem of LEVELS.flatMap(level => level.problems)) {
      const molecule = preparedTarget(problem.smiles);
      const cut = fragmentsFromCuts(molecule, generatedCuts(molecule)).map(template => template.smiles).sort();
      expect(generateFragments(problem.smiles).map(template => template.smiles).sort()).toEqual(cut);
    }
  });
});

describe("fragmentsFromCuts", () => {
  it("writes both open valences of a single ring cut on the one piece that keeps both atoms (the *CCCCCC* card)", () => {
    const molecule = preparedTarget("C1CCCCC1");
    const [piece, ...rest] = fragmentsFromCuts(molecule, new Set([0]));
    expect(rest).toHaveLength(0);
    expect(piece.formula).toBe("C6H12");
    const stars = piece.bonds.filter(bond => piece.atoms[bond.a2].element === OPEN_VALENCE);
    expect(stars.map(bond => bond.source)).toEqual([0, 0]);
    expect(new Set(stars.map(bond => piece.atoms[bond.a1].source))).toEqual(new Set([molecule.getBondAtom(0, 0), molecule.getBondAtom(1, 0)]));
    // Its SMILES reads back as the same card: six CH2 and two open valences.
    const back = templateFromSmiles("ring", piece.smiles);
    expect(back.formula).toBe("C6H12");
    expect(back.atoms.filter(atom => atom.element === OPEN_VALENCE)).toHaveLength(2);
  });

  it("keeps every bond that is not cut and cuts every bond that is, in pieces ordered by their lowest atom", () => {
    const molecule = preparedTarget("CCOC(C)=O");
    const pieces = fragmentsFromCuts(molecule, new Set([2]));
    expect(pieces.map(piece => piece.formula)).toEqual(["C2H5O", "C2H3O"]);
    expect(pieces.map(piece => piece.atoms.filter(atom => atom.element === OPEN_VALENCE).length)).toEqual([1, 1]);
    expect(pieces[0].atoms.find(atom => atom.element === "O" && atom.source === 2)).toBeDefined();
    // The C=O and C–C bonds of the acetyl piece are kept with their orders.
    expect(pieces[1].bonds.filter(bond => bond.source === undefined).map(bond => bond.order).sort()).toEqual([1, 2]);
  });

  it("leaves the target whole with no cuts", () => {
    const [whole, ...rest] = fragmentsFromCuts(preparedTarget("c1ccccc1"), new Set());
    expect(rest).toHaveLength(0);
    expect(whole.formula).toBe("C6H6");
    expect(whole.atoms.some(atom => atom.element === OPEN_VALENCE)).toBe(false);
  });
});
