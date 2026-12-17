import * as OCL from "openchemlib";
import { describe, expect, it } from "vitest";
import { LEVELS, problemTimeLimit } from "./levels";
import { fragmentsForProblem } from "./fragments";
import { elementCounts, formulaFromCounts } from "./molecule";

describe("Mark's question bank", () => {
  const problems = LEVELS.flatMap(level => level.problems);

  it("has five levels of twelve problems with names, hints and time limits", () => {
    expect(LEVELS).toHaveLength(5);
    expect(LEVELS.map(level => level.problems.length)).toEqual([12, 12, 12, 12, 12]);
    expect(new Set(problems.map(problem => problem.name)).size).toBe(60);
    for (const problem of problems) {
      expect(problem.hint).toMatch(/^Target: /);
      expect(problemTimeLimit(problem)).toBeGreaterThanOrEqual(20);
    }
  });

  it("parses every SMILES with OpenChemLib", () => {
    for (const problem of problems) {
      const molecule = OCL.Molecule.fromSmiles(problem.smiles);
      expect(molecule.getAllAtoms(), problem.name).toBeGreaterThan(0);
    }
    expect(new Set(problems.map(problem => OCL.Molecule.fromSmiles(problem.smiles).getIDCode())).size).toBe(60);
  });

  it("deals exactly the target formula for every built-in problem with its own fragments", () => {
    for (const problem of problems.filter(problem => problem.fragments)) {
      const counts: Record<string, number> = {};
      for (const fragment of fragmentsForProblem(problem)) {
        for (const atom of fragment.atoms) {
          if (atom.element === "*") continue;
          counts[atom.element] = (counts[atom.element] ?? 0) + 1;
          counts.H = (counts.H ?? 0) + atom.hCount;
        }
      }
      const target = OCL.Molecule.fromSmiles(problem.smiles);
      expect(formulaFromCounts(counts), problem.name).toBe(formulaFromCounts(elementCounts(target)));
    }
  });

  it("has diethyl malonate, not ethyl methyl malonate", () => {
    const malonate = problems.find(problem => problem.name === "Diethyl Malonate")!;
    expect(malonate.smiles).toBe("CCOC(=O)CC(=O)OCC");
    const molecule = OCL.Molecule.fromSmiles(malonate.smiles);
    expect(formulaFromCounts(elementCounts(molecule))).toBe("C7H12O4");
    expect(molecule.getIDCode()).not.toBe(OCL.Molecule.fromSmiles("CCOC(=O)CC(=O)OC").getIDCode());
  });
});
