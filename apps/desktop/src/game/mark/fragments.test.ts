// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { DEFAULT_VIEW, FragmentAssembly, type PortRef } from "./assembly";
import {
  fragmentsForProblem, fragmentsSupportTarget, generateFragments, OPEN_VALENCE, templateFromSmiles, type FragmentTemplate
} from "./fragments";
import { LEVELS } from "./levels";
import { elementCounts, formulaFromCounts } from "./molecule";
import { isSolved } from "./solved";
import { assembledRead, assembledStructure, cutBondPairs } from "./testMolecules";

const problems = LEVELS.flatMap(level => level.problems);
const area = DEFAULT_VIEW;

/** Join generated fragments along the target bonds they were cut from; returns the assembly. */
function reassemble(templates: FragmentTemplate[]): FragmentAssembly {
  const assembly = new FragmentAssembly();
  assembly.load(templates, area);
  for (const ports of cutBondPairs(assembly)) {
    expect(ports).toHaveLength(2);
    expect(assembly.join(ports[0], ports[1], area)).toBe(true);
  }
  return assembly;
}

const formulas = (templates: FragmentTemplate[]) => templates.map(t => t.formula).sort();

describe("generated fragments", () => {
  it.each(problems.map(problem => [problem.name, problem.smiles]))("%s reassembles to exactly its target", (_name, smiles) => {
    const templates = generateFragments(smiles);
    const assembly = reassemble(templates);
    expect(assembly.cluster(0).size).toBe(templates.length);
    expect(assembly.openValencesOnCurrent()).toBe(0);
    expect(assembly.unusedFragments()).toBe(0);
    expect(isSolved(smiles, assembledStructure(assembly))).toBe(true);
  });

  it("puts the first heavy atom's fragment first and shuffles the rest the same way every time", () => {
    for (const problem of problems) {
      const templates = generateFragments(problem.smiles);
      expect(templates[0].atoms.some(atom => atom.source === 0), problem.name).toBe(true);
      expect(generateFragments(problem.smiles).map(t => t.smiles)).toEqual(templates.map(t => t.smiles));
    }
    // The shuffle differs between puzzles: not every puzzle keeps the atom order.
    const unshuffled = problems.filter(problem => {
      const sources = generateFragments(problem.smiles).map(t => Math.min(...t.atoms.filter(a => a.source !== undefined).map(a => a.source!)));
      return sources.every((value, index) => index === 0 || value > sources[index - 1]);
    });
    expect(unshuffled.length).toBeLessThan(problems.length / 2);
  });

  it("splits one heavy atom per fragment and keeps C=O, C≡N, NO2 and benzene rings whole", () => {
    expect(formulas(generateFragments("CCOC(=O)C"))).toEqual(["CH2", "CH3", "CH3", "CO", "O"]);
    expect(formulas(generateFragments("CCC(=O)O"))).toEqual(["CH2", "CH3", "CO", "HO"]);
    expect(formulas(generateFragments("CCc1ccccc1"))).toEqual(["C6H5", "CH2", "CH3"]);
    expect(formulas(generateFragments("COc1ccc([N+](=O)[O-])cc1"))).toEqual(["C6H4", "CH3", "NO2", "O"]);
    expect(formulas(generateFragments("CCC#N"))).toEqual(["CH2", "CH3", "CN"]);
    expect(formulas(generateFragments("CCC=O"))).toEqual(["CH2", "CH3", "CHO"]);
    // An alkene is cut: both halves get a double-bond open valence.
    const butene = generateFragments("CC(C)C=C");
    const doubleCuts = butene.flatMap(t => t.bonds.filter(b => b.source !== undefined && b.order === 2));
    expect(doubleCuts).toHaveLength(2);
  });

  it("names fragments by formula and open valences, with '*' in their SMILES", () => {
    const [primary] = generateFragments("CCOC(=O)C");
    expect(primary.name).toBe("CH3 (1 open valency)");
    expect(primary.smiles).toBe("C*");
    const carbonyl = generateFragments("CCOC(=O)C").find(t => t.formula === "CO")!;
    expect(carbonyl.name).toBe("CO (2 open valencies)");
    expect(carbonyl.smiles.split(OPEN_VALENCE)).toHaveLength(3);
    expect(templateFromSmiles("x", carbonyl.smiles).formula).toBe("CO");
  });
});

describe("fragments from SMILES with open valences", () => {
  it("reads Mark's fragment SMILES with OpenChemLib hydrogens", () => {
    const ch2 = templateFromSmiles("CH2", "C(*)*");
    expect(ch2.atoms.map(atom => atom.element)).toEqual(["C", OPEN_VALENCE, OPEN_VALENCE]);
    expect(ch2.atoms[0].hCount).toBe(2);
    expect(ch2.formula).toBe("CH2");
    expect(templateFromSmiles("CO", "C(*)(=O)*").formula).toBe("CO");
    expect(templateFromSmiles("Ph", "*c1ccccc1").formula).toBe("C6H5");
    expect(templateFromSmiles("nitro", "*[N+](=O)[O-]").atoms.filter(atom => atom.charge !== 0)).toHaveLength(2);
    expect(templateFromSmiles("bracket", "[*]CC").formula).toBe("C2H5");
  });

  it("rejects malformed fragment SMILES", () => {
    expect(() => templateFromSmiles("x", "C(*")).toThrow(/Unclosed/);
    expect(() => templateFromSmiles("x", "C*)")).toThrow(/Unmatched/);
    expect(() => templateFromSmiles("x", "[Xe]C")).toThrow(/xenon/);
    expect(() => templateFromSmiles("x", "C1CC")).toThrow();
  });

  it("uses Mark's lists for Ethyl Acetate and Diethyl Ether and assembles them to the target", () => {
    const [ethylAcetate, diethylEther] = LEVELS[0].problems;
    const acetate = fragmentsForProblem(ethylAcetate);
    expect(acetate.map(t => t.name)).toEqual(ethylAcetate.fragments!.map(f => f.name));
    const assembly = new FragmentAssembly();
    assembly.load([...acetate, templateFromSmiles("CH3 (1 open valency)", "C*")], area);
    // CH3(0) - CH2(1) - O(2) - C(=O)(3) - CH3(4); CH3(5) is the distractor.
    const port = (fragmentId: number, index: number): PortRef => ({ fragmentId, portId: `port-${fragmentId}-${index}` });
    expect(assembly.join(port(0, 0), port(1, 0))).toBe(true);
    expect(assembly.join(port(1, 1), port(2, 0))).toBe(true);
    expect(assembly.join(port(2, 1), port(3, 0))).toBe(true);
    expect(assembly.join(port(3, 1), port(4, 0))).toBe(true);
    expect(assembly.unusedFragments()).toBe(1);
    expect(isSolved(ethylAcetate.smiles, assembledStructure(assembly))).toBe(true);
    expect(fragmentsForProblem(diethylEther).map(t => t.formula)).toEqual(["CH3", "CH3", "CH2", "CH2", "O"]);
    expect(formulaFromCounts(elementCounts(assembledRead(assembly).molecule))).toBe("C4H8O2");
  });
});

describe("isotope labels and stereochemistry in Fragments mode", () => {
  it("keeps an isotope label through generation and assembly, so [13CH3]CO can be solved", () => {
    const templates = generateFragments("[13CH3]CO");
    const labelled = templates.flatMap(t => t.atoms).filter(atom => atom.mass !== undefined);
    expect(labelled).toEqual([expect.objectContaining({ element: "C", mass: 13, hCount: 3 })]);
    expect(templates.find(t => t.atoms.some(atom => atom.mass === 13))!.smiles).toContain("[13CH3]");
    const molecule = assembledStructure(reassemble(templates));
    expect(isSolved("[13CH3]CO", molecule)).toBe(true);
    expect(isSolved("CCO", molecule)).toBe(false);
    expect(fragmentsSupportTarget("[13CH3]CO")).toBe(true);
  });

  it("keeps an isotope label written in a structures.js fragment", () => {
    const methyl = templateFromSmiles("13CH3", "[13CH3]*");
    expect(methyl.atoms[0]).toMatchObject({ element: "C", mass: 13, hCount: 3 });
    const assembly = new FragmentAssembly();
    assembly.load([methyl, templateFromSmiles("CH2", "C(*)*"), templateFromSmiles("OH", "O*")], area);
    const port = (fragmentId: number, index: number): PortRef => ({ fragmentId, portId: `port-${fragmentId}-${index}` });
    expect(assembly.join(port(0, 0), port(1, 0))).toBe(true);
    expect(assembly.join(port(1, 1), port(2, 0))).toBe(true);
    expect(isSolved("[13CH3]CO", assembledStructure(assembly))).toBe(true);
  });

  it("supports exactly the targets that state no stereochemistry", () => {
    // Stated E/Z or a configured stereocentre: Draw-only.
    for (const smiles of ["F/C=C/F", "F/C=C\\F", "C/C=C/C", "C[C@H](O)CC", "C[C@H](O)[C@@H](C)Cl", "C/C=N/O"]) {
      expect(fragmentsSupportTarget(smiles), smiles).toBe(false);
    }
    // Nothing stated, stereogenic or not; a mark that states nothing (a ring double bond, a non-stereocentre).
    for (const smiles of ["CC=CC", "FC=CF", "CC(O)CC", "CC(C)C=C", "C1=CCCCC1", "C1/C=C\\CCCC1", "[C@H](C)(C)C"]) {
      expect(fragmentsSupportTarget(smiles), smiles).toBe(true);
    }
    expect(fragmentsSupportTarget("not a smiles")).toBe(false);
    expect(isSolved("C1=CCCCC1", assembledStructure(reassemble(generateFragments("C1=CCCCC1"))))).toBe(true);
    for (const problem of problems) expect(fragmentsSupportTarget(problem.smiles), problem.name).toBe(true);
  });

  it("reads a structures.js fragment's stereo marks as nothing, and says it ignored them", () => {
    const marked = templateFromSmiles("marked", "F/C=C/*");
    const plain = templateFromSmiles("plain", "FC=C*");
    expect(marked.statedStereo).toBe(true);
    expect(plain.statedStereo).toBeUndefined();
    expect({ atoms: marked.atoms, bonds: marked.bonds }).toEqual({ atoms: plain.atoms, bonds: plain.bonds });
    expect(templateFromSmiles("centre", "C[C@H](F)*").statedStereo).toBe(true);
    expect(generateFragments("CC=CC").some(template => template.statedStereo)).toBe(false);
  });
});

describe("hydrogen-only fragments", () => {
  it("declines a set of nothing but hydrogen, rather than dealing what cannot be read back; a hydrogen first is no longer special", () => {
    expect(() => fragmentsForProblem({ smiles: "[H][H]", fragments: [{ smiles: "[H][H]" }] })).toThrow(/no atom but hydrogen/);
    expect(() => fragmentsForProblem({ smiles: "[2H][2H]", fragments: [{ smiles: "[2H]*" }, { smiles: "[2H]*" }] })).toThrow(/no atom but hydrogen/);
    expect(fragmentsForProblem({ smiles: "[2H]C(Cl)(Cl)Cl", fragments: [{ smiles: "[2H]*" }, { smiles: "ClC(Cl)(Cl)*" }] })).toHaveLength(2);
    expect(() => fragmentsForProblem({ smiles: "[H][H]" })).toThrow();
  });

  it("deals a plain [H]* as his v17.7 hydrogen fragment (read from its text: OpenChemLib would fold it away)", () => {
    const templates = fragmentsForProblem({ smiles: "Cl", fragments: [{ smiles: "Cl*" }, { smiles: "[H]*" }] });
    expect(templates.map(template => template.atoms.map(atom => atom.element))).toEqual([["Cl", "*"], ["H", "*"]]);
    const assembly = new FragmentAssembly();
    assembly.load(templates, area);
    expect(assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" }, area)).toBe(true);
    expect(isSolved("Cl", assembledStructure(assembly))).toBe(true);
  });

  it("supports a deuterium fragment joined to another: CDCl3 from ClC(Cl)(Cl)* and [2H]*", () => {
    for (const [target, pieces] of [["[2H]C(Cl)(Cl)Cl", ["ClC(Cl)(Cl)*", "[2H]*"]]] as const) {
      const assembly = new FragmentAssembly();
      assembly.load(fragmentsForProblem({ smiles: target, fragments: pieces.map(smiles => ({ smiles })) }), area);
      expect(assembledRead(assembly).status, target).toBe("empty");
      expect(assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" }, area)).toBe(true);
      expect(assembledRead(assembly).status, target).toBe("ready");
      expect(isSolved(target, assembledStructure(assembly)), target).toBe(true);
    }
  });
});

describe("Mark's Methyl Salicylate fragments", () => {
  it("deals his hand-made set and reassembles it to the target", () => {
    const problem = problems.find(entry => entry.name === "Methyl Salicylate")!;
    const templates = fragmentsForProblem(problem);
    expect(templates.map(t => t.smiles)).toEqual(["C1(*)=CC=CC=C1*", "C*", "O(*)*", "C(*)(=O)*", "O*"]);
    expect(templates.map(t => t.formula)).toEqual(["C6H4", "CH3", "O", "CO", "HO"]);
    const assembly = new FragmentAssembly();
    assembly.load(templates, area);
    const port = (fragmentId: number, index: number): PortRef => ({ fragmentId, portId: `port-${fragmentId}-${index}` });
    // Ring–C(=O)–O–CH3, and the ring's other (ortho) valence to OH.
    expect(assembly.join(port(0, 0), port(3, 0), area)).toBe(true);
    expect(assembly.join(port(3, 1), port(2, 0), area)).toBe(true);
    expect(assembly.join(port(2, 1), port(1, 0), area)).toBe(true);
    expect(isSolved(problem.smiles, assembledStructure(assembly))).toBe(false);
    expect(assembly.join(port(0, 1), port(4, 0), area)).toBe(true);
    expect(assembly.unusedFragments()).toBe(0);
    expect(isSolved(problem.smiles, assembledStructure(assembly))).toBe(true);
  });
});
