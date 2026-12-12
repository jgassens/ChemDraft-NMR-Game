import { describe, expect, it } from "vitest";
import { LEVELS } from "./levels";
import { graphToMolecule, type DrawGraph } from "./molecule";
import { isSolved } from "./solved";

function chain(elements: string[], bonds: [number, number, number][]): DrawGraph {
  return {
    atoms: elements.map((element, id) => ({ id, element, x: id * 46, y: (id % 2) * 23 })),
    bonds: bonds.map(([a1, a2, order], id) => ({ id, a1, a2, order }))
  };
}

const problem = (name: string) => LEVELS.flatMap(level => level.problems).find(entry => entry.name === name)!;

describe("solved by identity", () => {
  const ethylAcetate = chain(["C", "C", "O", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 2], [3, 5, 1]]);

  it("accepts a drawing of the answer, however it is drawn", () => {
    expect(isSolved(problem("Ethyl Acetate").smiles, graphToMolecule(ethylAcetate))).toBe(true);
    const ethylbenzene = chain(["C", "C", "C", "C", "C", "C", "C", "C"],
      [[0, 1, 1], [1, 2, 1], [2, 3, 2], [3, 4, 1], [4, 5, 2], [5, 6, 1], [6, 7, 2], [7, 2, 1]]);
    expect(isSolved(problem("Ethylbenzene").smiles, graphToMolecule(ethylbenzene))).toBe(true);
  });

  it("rejects an isomer with the same formula, an empty canvas and a fragment too many", () => {
    const methylPropanoate = chain(["C", "C", "C", "O", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 2], [2, 4, 1], [4, 5, 1]]);
    expect(isSolved(problem("Ethyl Acetate").smiles, graphToMolecule(methylPropanoate))).toBe(false);
    expect(isSolved(problem("Methyl Propanoate").smiles, graphToMolecule(methylPropanoate))).toBe(true);
    expect(isSolved(problem("Ethyl Acetate").smiles, graphToMolecule({ atoms: [], bonds: [] }))).toBe(false);
    const extra = { atoms: [...ethylAcetate.atoms, { id: 6, element: "O", x: 400, y: 0 }], bonds: ethylAcetate.bonds };
    expect(isSolved(problem("Ethyl Acetate").smiles, graphToMolecule(extra))).toBe(false);
  });

  it("accepts either configuration for a target with one stereocentre", () => {
    const butanol = chain(["C", "C", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [2, 4, 1]]);
    expect(isSolved(problem("2-Butanol").smiles, graphToMolecule(butanol))).toBe(true);
  });

  it("solves both nitro puzzles from a drawn N(=O)=O, and not their isomers", () => {
    // Kekulé benzene ring 2-7 as the ring tool draws it; the nitro group drawn with two double bonds.
    const ring: [number, number, number][] = [[2, 3, 2], [3, 4, 1], [4, 5, 2], [5, 6, 1], [6, 7, 2], [7, 2, 1]];
    const anisole = (nitroAt: number) => chain(["C", "O", "C", "C", "C", "C", "C", "C", "N", "O", "O"],
      [[0, 1, 1], [1, 2, 1], ...ring, [nitroAt, 8, 1], [8, 9, 2], [8, 10, 2]]);
    const nitroanisole = problem("4-Nitroanisole").smiles;
    expect(isSolved(nitroanisole, graphToMolecule(anisole(5)))).toBe(true);
    expect(isSolved(nitroanisole, graphToMolecule(anisole(3)))).toBe(false); // 2-nitroanisole
    expect(isSolved(nitroanisole, graphToMolecule(anisole(4)))).toBe(false); // 3-nitroanisole

    const benzoateRing: [number, number, number][] = [[4, 5, 2], [5, 6, 1], [6, 7, 2], [7, 8, 1], [8, 9, 2], [9, 4, 1]];
    const benzoate = (nitroAt: number) => chain(["C", "O", "C", "O", "C", "C", "C", "C", "C", "C", "N", "O", "O"],
      [[0, 1, 1], [1, 2, 1], [2, 3, 2], [2, 4, 1], ...benzoateRing, [nitroAt, 10, 1], [10, 11, 2], [10, 12, 2]]);
    const nitrobenzoate = problem("Methyl 3-nitrobenzoate").smiles;
    expect(isSolved(nitrobenzoate, graphToMolecule(benzoate(6)))).toBe(true);
    expect(isSolved(nitrobenzoate, graphToMolecule(benzoate(5)))).toBe(false); // methyl 2-nitrobenzoate
    expect(isSolved(nitrobenzoate, graphToMolecule(benzoate(7)))).toBe(false); // methyl 4-nitrobenzoate
  });

  it("still accepts the charge-separated nitro group [N+](=O)[O-]", () => {
    const charged = {
      atoms: [
        ...["C", "O", "C", "C", "C", "C", "C", "C"].map((element, id) => ({ id, element, x: id * 46, y: (id % 2) * 23 })),
        { id: 8, element: "N", charge: 1, x: 8 * 46, y: 0 },
        { id: 9, element: "O", x: 9 * 46, y: 23 },
        { id: 10, element: "O", charge: -1, x: 10 * 46, y: 0 }
      ],
      bonds: ([[0, 1, 1], [1, 2, 1], [2, 3, 2], [3, 4, 1], [4, 5, 2], [5, 6, 1], [6, 7, 2], [7, 2, 1], [5, 8, 1], [8, 9, 2], [8, 10, 1]] as const)
        .map(([a1, a2, order], id) => ({ id, a1, a2, order }))
    };
    expect(isSolved(problem("4-Nitroanisole").smiles, graphToMolecule(charged))).toBe(true);
  });
});
