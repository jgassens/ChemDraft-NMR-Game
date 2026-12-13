// @vitest-environment jsdom
import * as OCL from "openchemlib";
import { describe, expect, it } from "vitest";
import {
  combinedAtomId, combinedMolecule, elementCounts, formulaFromCounts, fragmentSmiles, readMolecule, stereoCenters, type ReadMolecule
} from "./molecule";
import { drawnDocument, type TestAtom } from "./testMolecules";

const read = (elements: TestAtom[], bonds: [number, number, number][]) => readMolecule(drawnDocument(elements, bonds));
const formula = (result: ReadMolecule) => formulaFromCounts(elementCounts(result.molecule));
const canonical = (result: ReadMolecule) => result.molecule.getIDCode();
const idOf = (smiles: string) => OCL.Molecule.fromSmiles(smiles).getIDCode();
/** A per-drawn-atom property, in drawn atom order (a0, a1, ...). */
function byDrawnAtom<T>(result: ReadMolecule, value: (atom: number) => T): T[] {
  const index = new Map(result.atomIds.map((id, position) => [id, position]));
  return Array.from({ length: result.atomIds.length }, (_, drawn) => value(index.get(combinedAtomId("m", `a${drawn}`))!));
}

describe("ChemDraft drawing read as the classic game reads it", () => {
  it("reads elements, bond orders and hydrogens through readGameDrawing", () => {
    const ethanol = read(["C", "C", "O"], [[0, 1, 1], [1, 2, 1]]);
    expect(ethanol.status).toBe("ready");
    expect(ethanol.structure?.format).toMatch(/^molfile/);
    expect(byDrawnAtom(ethanol, atom => ethanol.molecule.getImplicitHydrogens(atom))).toEqual([3, 2, 1]);
    expect(formula(ethanol)).toBe("C2H6O");
    expect(canonical(ethanol)).toBe(idOf("CCO"));
    expect(canonical(read(["C", "C", "O", "C"], [[0, 1, 1], [1, 2, 2], [1, 3, 1]]))).toBe(idOf("CC(=O)C"));
    expect(canonical(read(["C", "C", "C", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 3]]))).toBe(idOf("CCC#C"));
  });

  it("carries formal charges and writes a drawn neutral nitro group N(=O)=O as [N+](=O)[O-]", () => {
    const charged = read(["C", { element: "N", charge: 1 }, "O", { element: "O", charge: -1 }], [[0, 1, 1], [1, 2, 2], [1, 3, 1]]);
    expect(canonical(charged)).toBe(idOf("C[N+](=O)[O-]"));
    const drawn = drawnDocument(["C", "N", "O", "O"], [[0, 1, 1], [1, 2, 2], [1, 3, 2]]);
    const nitro = readMolecule(drawn);
    expect(canonical(nitro)).toBe(idOf("C[N+](=O)[O-]"));
    expect(formula(nitro)).toBe("CH3NO2");
    // The drawing itself is not changed.
    const molecule = drawn.pages[0].objects[0];
    expect(molecule.type === "molecule" && molecule.atoms.every(atom => atom.formalCharge === 0)).toBe(true);
  });

  it("leaves every other N-O arrangement alone", () => {
    expect(canonical(read(["C", "N", "O"], [[0, 1, 1], [1, 2, 2]]))).toBe(idOf("CN=O"));
    const twoSingles = combinedMolecule(drawnDocument(["C", "N", "O", "O", "C"], [[0, 1, 1], [1, 2, 2], [1, 3, 1], [3, 4, 1]]))!;
    expect(twoSingles.atoms.map(atom => atom.formalCharge)).toEqual([0, 0, 0, 0, 0]);
    const doubleToCarbon = combinedMolecule(drawnDocument(["C", "N", "O", "O"], [[0, 1, 2], [1, 2, 2], [1, 3, 2]]))!;
    expect(doubleToCarbon.atoms.map(atom => atom.formalCharge)).toEqual([0, 0, 0, 0]);
    const nonTerminal = combinedMolecule(drawnDocument(["C", "N", "O", "O", "C"], [[0, 1, 1], [1, 2, 2], [1, 3, 2], [3, 4, 1]]))!;
    expect(nonTerminal.atoms.map(atom => atom.formalCharge)).toEqual([0, 0, 0, 0, 0]);
  });

  it("carries isotope mass numbers", () => {
    const labelled = read([{ element: "C", mass: 13 }, "C", "O"], [[0, 1, 1], [1, 2, 1]]);
    expect(canonical(labelled)).toBe(idOf("[13CH3]CO"));
    expect(canonical(labelled)).not.toBe(idOf("CCO"));
  });

  it("keeps a Kekulé ring aromatic", () => {
    const toluene = read(["C", "C", "C", "C", "C", "C", "C"], [[0, 1, 2], [1, 2, 1], [2, 3, 2], [3, 4, 1], [4, 5, 2], [5, 0, 1], [0, 6, 1]]);
    expect(canonical(toluene)).toBe(idOf("Cc1ccccc1"));
    expect(formula(toluene)).toBe("C7H8");
  });

  it("gives OpenChemLib SMILES per component, its stereocentres, and nothing for an empty page", () => {
    expect(fragmentSmiles(read(["C", "O", "C"], [[0, 1, 1]]).molecule).sort()).toEqual(["C", "CO"]);
    const butanol = read(["C", "C", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [2, 4, 1]]);
    expect([...stereoCenters(butanol.molecule)].map(atom => butanol.atomIds[atom])).toEqual([combinedAtomId("m", "a2")]);
    const empty = read([], []);
    expect(empty.status).toBe("empty");
    expect(empty.molecule.getAllAtoms()).toBe(0);
  });

  it("leaves excluded atoms (open valences) out, so they count as H", () => {
    const document = drawnDocument(["C", "O", "C"], [[0, 1, 1], [1, 2, 1]]);
    expect(canonical(readMolecule(document, new Set(["a2"])))).toBe(idOf("CO"));
  });
});
