import * as OCL from "openchemlib";
import { describe, expect, it } from "vitest";
import {
  elementCounts, formulaFromCounts, fragmentSmiles, graphToMolecule, implicitHydrogens, stereoCenters,
  type DrawAtom, type DrawBond, type DrawGraph
} from "./molecule";

/** A graph from element labels and [a1, a2, order] bonds; coordinates are irrelevant here. */
function graph(elements: (string | Partial<DrawAtom> & { element: string })[], bonds: [number, number, number][]): DrawGraph {
  const atoms: DrawAtom[] = elements.map((entry, id) => ({
    id, x: id * 40, y: (id % 2) * 20, ...(typeof entry === "string" ? { element: entry } : entry)
  }));
  return {
    atoms,
    bonds: bonds.map(([a1, a2, order], id): DrawBond => ({ id, a1, a2, order }))
  };
}

const formula = (g: DrawGraph) => formulaFromCounts(elementCounts(graphToMolecule(g)));
const canonical = (g: DrawGraph) => graphToMolecule(g).getIDCode();
const idOf = (smiles: string) => OCL.Molecule.fromSmiles(smiles).getIDCode();

describe("drawing graph to OpenChemLib Molecule", () => {
  it("keeps atom order, elements and OpenChemLib's implicit hydrogens", () => {
    const ethanol = graph(["C", "C", "O"], [[0, 1, 1], [1, 2, 1]]);
    const molecule = graphToMolecule(ethanol);
    expect(molecule.getAllAtoms()).toBe(3);
    expect([0, 1, 2].map(atom => molecule.getAtomLabel(atom))).toEqual(["C", "C", "O"]);
    expect(implicitHydrogens(molecule)).toEqual([3, 2, 1]);
    expect(formula(ethanol)).toBe("C2H6O");
    expect(canonical(ethanol)).toBe(idOf("CCO"));
  });

  it("converts double and triple bonds", () => {
    const acetone = graph(["C", "C", "O", "C"], [[0, 1, 1], [1, 2, 2], [1, 3, 1]]);
    expect(implicitHydrogens(graphToMolecule(acetone))).toEqual([3, 0, 0, 3]);
    expect(canonical(acetone)).toBe(idOf("CC(=O)C"));
    const butyne = graph(["C", "C", "C", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 3]]);
    expect(implicitHydrogens(graphToMolecule(butyne))).toEqual([3, 2, 0, 1]);
    expect(canonical(butyne)).toBe(idOf("CCC#C"));
  });

  it("carries formal charges (nitro group) with the right hydrogens", () => {
    const nitromethane = graph(
      ["C", { element: "N", charge: 1 }, "O", { element: "O", charge: -1 }],
      [[0, 1, 1], [1, 2, 2], [1, 3, 1]]
    );
    const molecule = graphToMolecule(nitromethane);
    expect(molecule.getAtomCharge(1)).toBe(1);
    expect(molecule.getAtomCharge(3)).toBe(-1);
    expect(implicitHydrogens(molecule)).toEqual([3, 0, 0, 0]);
    expect(formula(nitromethane)).toBe("CH3NO2");
    expect(canonical(nitromethane)).toBe(idOf("C[N+](=O)[O-]"));
  });

  it("writes a drawn neutral nitro group N(=O)=O as [N+](=O)[O-]", () => {
    const nitromethane = graph(["C", "N", "O", "O"], [[0, 1, 1], [1, 2, 2], [1, 3, 2]]);
    const molecule = graphToMolecule(nitromethane);
    expect([1, 2, 3].map(atom => molecule.getAtomCharge(atom))).toEqual([1, 0, -1]);
    expect(implicitHydrogens(molecule)).toEqual([3, 0, 0, 0]);
    expect(formula(nitromethane)).toBe("CH3NO2");
    expect(canonical(nitromethane)).toBe(idOf("C[N+](=O)[O-]"));
    // The graph itself is not changed.
    expect(nitromethane.atoms.every(atom => atom.charge === undefined)).toBe(true);
    expect(nitromethane.bonds.map(bond => bond.order)).toEqual([1, 2, 2]);
  });

  it("leaves every other N-O arrangement alone", () => {
    // Nitroso C-N=O, an oxime-like N(=O) with two other neighbours, and N=O with a non-terminal O.
    expect(canonical(graph(["C", "N", "O"], [[0, 1, 1], [1, 2, 2]]))).toBe(idOf("CN=O"));
    const twoSingles = graph(["C", "N", "O", "O", "C"], [[0, 1, 1], [1, 2, 2], [1, 3, 1], [3, 4, 1]]);
    expect(graphToMolecule(twoSingles).getAtomCharge(1)).toBe(0);
    const doubleToCarbon = graph(["C", "N", "O", "O"], [[0, 1, 2], [1, 2, 2], [1, 3, 2]]);
    expect([1, 2, 3].map(atom => graphToMolecule(doubleToCarbon).getAtomCharge(atom))).toEqual([0, 0, 0]);
    const nonTerminal = graph(["C", "N", "O", "O", "C"], [[0, 1, 1], [1, 2, 2], [1, 3, 2], [3, 4, 1]]);
    expect([1, 2, 3].map(atom => graphToMolecule(nonTerminal).getAtomCharge(atom))).toEqual([0, 0, 0]);
  });

  it("carries isotope mass numbers", () => {
    const labelled = graph([{ element: "C", mass: 13 }, "C", "O"], [[0, 1, 1], [1, 2, 1]]);
    const molecule = graphToMolecule(labelled);
    expect(molecule.getAtomMass(0)).toBe(13);
    expect(canonical(labelled)).toBe(idOf("[13CH3]CO"));
    expect(canonical(labelled)).not.toBe(idOf("CCO"));
  });

  it("keeps a Kekulé ring drawn with the ring tool aromatic", () => {
    const toluene = graph(["C", "C", "C", "C", "C", "C", "C"], [[0, 1, 2], [1, 2, 1], [2, 3, 2], [3, 4, 1], [4, 5, 2], [5, 0, 1], [0, 6, 1]]);
    expect(canonical(toluene)).toBe(idOf("Cc1ccccc1"));
    expect(formula(toluene)).toBe("C7H8");
  });

  it("gives OpenChemLib SMILES per fragment and its stereocentres", () => {
    const twoFragments = graph(["C", "O", "C"], [[0, 1, 1]]);
    expect(fragmentSmiles(graphToMolecule(twoFragments)).sort()).toEqual(["C", "CO"]);
    const butanol = graph(["C", "C", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [2, 4, 1]]);
    expect([...stereoCenters(graphToMolecule(butanol))]).toEqual([2]);
    expect(graphToMolecule({ atoms: [], bonds: [] }).getAllAtoms()).toBe(0);
  });
});
