// @vitest-environment jsdom
/**
 * Mark's v17.7 hydrogen fragments and autoFillRemainingValencesWithHydrogens on ChemDraft molecules: an H
 * fragment ([H]*) joins like any fragment and is then a hydrogen of the atom it joined (the fixed hydrogen
 * count, never an atom of the structure); a matched assembly with enough free H fragments gets them on all
 * its open single valences, as one change with no undo step of its own. Checked against the text oracle
 * (testOracle.ts) and the identity check, for custom sets and for every built-in puzzle dealt with
 * hydrogen fragments.
 */
import { describe, expect, it } from "vitest";
import * as OCL from "openchemlib";
import { predictionInputIdCode } from "@nmr-game/core";
import { FragmentAssembly, UNDO_LIMIT, type PortRef } from "./assembly";
import { fragmentsForProblem, fragmentsSupportTarget, isHydrogenFragmentSmiles, isHydrogenTemplate, templateFromSmiles, type FragmentTemplate } from "./fragments";
import { LEVELS } from "./levels";
import { elementCounts, formulaFromCounts } from "./molecule";
import { isSolved } from "./solved";
import { assembledRead, cutBondPairs } from "./testMolecules";
import { oracleMolecule, oracleSmiles, templateText } from "./testOracle";

const portIndex = (portId: string) => Number(portId.split("-")[2]);
const oracleText = (template: FragmentTemplate) => (template.atoms.some(atom => atom.source !== undefined) ? templateText(template) : template.smiles);

function reading(molecule: OCL.Molecule, identity: string | undefined) {
  const heavy = molecule.getCompactCopy();
  heavy.removeExplicitHydrogens();
  const idCode = heavy.getIDCode();
  return { formula: formulaFromCounts(elementCounts(molecule)), smiles: OCL.Molecule.fromIDCode(idCode).toIsomericSmiles(), idCode, identity };
}

function expectOracle(assembly: FragmentAssembly, label: string): void {
  if (assembly.currentCluster() === null) {
    expect(assembledRead(assembly).status, label).toBe("empty");
    return;
  }
  const primary = assembly.currentCluster()!;
  const fragments = new Map([...primary].map(id => [id, oracleText(assembly.fragment(id)!.template)]));
  const joins = assembly.joinedBonds().filter(({ fragment }) => primary.has(fragment.id))
    .map(({ fragment, port, other, otherPort }) => [[fragment.id, portIndex(port.id)], [other.id, portIndex(otherPort.id)]] as const);
  const smiles = oracleSmiles(fragments, joins);
  const read = assembledRead(assembly);
  expect(read.status, label).toBe("ready");
  expect(reading(read.molecule, predictionInputIdCode(read.structure!)), `${label}: oracle ${smiles}`)
    .toEqual(reading(oracleMolecule(smiles), predictionInputIdCode({ format: "smiles", value: smiles })));
}

/** The open valences of fragment 0's piece. */
const openOnPrimary = (assembly: FragmentAssembly) =>
  [...assembly.cluster(0)].flatMap(id => assembly.fragment(id)!.ports.filter(port => !port.connectedTo));

describe("hydrogen fragments", () => {
  it("reads every way his banks write one, and nothing else as one", () => {
    for (const smiles of ["[H]*", "[H](*)", "*[H]", "[H][*:1]", "[H]-*", "H*", "H(*)", " [H]* "]) {
      expect(isHydrogenFragmentSmiles(smiles), smiles).toBe(true);
      const template = templateFromSmiles("H", smiles);
      expect(template.atoms.map(atom => atom.element), smiles).toEqual(["H", "*"]);
      expect(template.formula, smiles).toBe("H");
      expect(isHydrogenTemplate(template), smiles).toBe(true);
    }
    for (const smiles of ["[2H]*", "[H]C*", "[H]**", "*[H]*", "[H]=*", "O*", "[H+]*"]) {
      expect(isHydrogenFragmentSmiles(smiles) && isHydrogenTemplate(templateFromSmiles("x", smiles)), smiles).toBe(false);
    }
    // Deuterium is never a filler hydrogen.
    expect(isHydrogenTemplate(templateFromSmiles("D", "[2H]*"))).toBe(false);
    // No fragment is special: a hydrogen may be listed first; only a set of nothing but hydrogen is declined.
    expect(fragmentsForProblem({ smiles: "C", fragments: [{ smiles: "[H]*" }, { smiles: "C(*)(*)(*)*" }] })).toHaveLength(2);
    expect(() => fragmentsForProblem({ smiles: "[H][H]", fragments: [{ smiles: "[H]*" }, { smiles: "*[H]" }] })).toThrow(/no atom but hydrogen/);
  });

  it("joins like any fragment and is then a hydrogen of its atom, never an atom of the structure", () => {
    const assembly = new FragmentAssembly();
    assembly.load(["C(*)(*)*", "[H]*", "*[H]"].map((smiles, index) => templateFromSmiles(`f${index}`, smiles)));
    expect(assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" })).toBe(true);
    expectOracle(assembly, "CH + H");
    const graph = assembly.structureGraph()!;
    expect(graph.atoms.map(atom => [atom.element, atom.hydrogens])).toEqual([["C", 4]]);
    expect(graph.bonds).toEqual([]);
    // Drawn: the H is a ChemDraft atom bonded to the carbon.
    expect(assembly.molecules.find(molecule => molecule.atoms.some(atom => atom.id === "f1a0"))!.atoms.find(atom => atom.id === "f1a0")!.element).toBe("H");
    expect(isSolved("C", assembledRead(assembly).structure)).toBe(true);
    expect(assembly.breakBond(0, "port-0-0")).toBe(true);
    expectOracle(assembly, "broken");
  });

  it("auto-fills every open single valence once matched, when there are enough free H fragments (his rule)", () => {
    const deal = (hydrogens: number) => {
      const assembly = new FragmentAssembly();
      assembly.load(["C(*)(*)*", "C(*)(*)*", ...Array<string>(hydrogens).fill("[H]*"), "Cl*"].map((smiles, index) => templateFromSmiles(`f${index}`, smiles)));
      expect(assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" })).toBe(true);
      expect(isSolved("CC", assembledRead(assembly).structure)).toBe(true);
      return assembly;
    };
    // Three H fragments for four open valences: nothing is filled.
    const short = deal(3);
    expect(short.fillOpenValencesWithHydrogens()).toBe(false);
    expect(openOnPrimary(short)).toHaveLength(4);

    const assembly = deal(5);
    const undoDepth = assembly.undoStack.length;
    expect(assembly.fillOpenValencesWithHydrogens()).toBe(true);
    expect(openOnPrimary(assembly)).toHaveLength(0);
    // One H fragment and the distractor are left over.
    expect(assembly.unusedFragments()).toBe(2);
    expect(assembly.structureGraph()!.atoms.map(atom => atom.hydrogens)).toEqual([3, 3]);
    expect(isSolved("CC", assembledRead(assembly).structure)).toBe(true);
    expectOracle(assembly, "ethane filled");
    expect(assembly.fillOpenValencesWithHydrogens()).toBe(false);
    // No undo step of its own: undo goes back to before the join that matched.
    expect(assembly.undoStack.length).toBe(undoDepth);
    expect(assembly.undo()).toBe(true);
    expect(assembly.hasJoinedBonds()).toBe(false);
    expect(assembly.cluster(0).size).toBe(1);
  });

  it("keeps the undo history whole when the stack is already at its limit, filled or not", () => {
    const fresh = (hydrogens: number) => {
      const assembly = new FragmentAssembly();
      assembly.load(["C(*)(*)*", "C(*)(*)*", ...Array<string>(hydrogens).fill("[H]*")].map((smiles, index) => templateFromSmiles(`f${index}`, smiles)));
      // Fill the history past UNDO_LIMIT with joins and breaks of the distractor-free pair.
      for (let i = 0; i < UNDO_LIMIT + 4; i++) {
        expect(assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" })).toBe(true);
        expect(assembly.breakBond(0, "port-0-0")).toBe(true);
      }
      expect(assembly.undoStack.length).toBe(UNDO_LIMIT);
      expect(assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" })).toBe(true);
      expect(assembly.undoStack.length).toBe(UNDO_LIMIT);
      return assembly;
    };
    for (const hydrogens of [6, 3]) {
      const assembly = fresh(hydrogens);
      const history = [...assembly.undoStack];
      // Six H fragments fill; three are too few, so the fill is refused and nothing changes.
      expect(assembly.fillOpenValencesWithHydrogens(), `${hydrogens} H`).toBe(hydrogens === 6);
      expect(assembly.undoStack, `${hydrogens} H`).toEqual(history);
      expect(assembly.undoStack.every((entry, index) => entry === history[index]), `${hydrogens} H`).toBe(true);
      // One undo reverts the join that matched, the next the break before it.
      expect(assembly.undo()).toBe(true);
      expect(assembly.hasJoinedBonds()).toBe(false);
      expect(openOnPrimary(assembly)).toHaveLength(3);
      expect(assembly.undo()).toBe(true);
      expect(assembly.cluster(0).size).toBe(2);
    }
  });

  it("restores the undo history when a fill join fails part-way", () => {
    const assembly = new FragmentAssembly();
    assembly.load(["C(*)(*)*", "C(*)(*)*", ...Array<string>(6).fill("[H]*")].map((smiles, index) => templateFromSmiles(`f${index}`, smiles)));
    for (let i = 0; i < UNDO_LIMIT + 2; i++) {
      assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" });
      assembly.breakBond(0, "port-0-0");
    }
    expect(assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" })).toBe(true);
    const history = [...assembly.undoStack];
    const document = assembly.document;
    // The fourth fill join fails (as a layout refusal would): everything is put back.
    const join = assembly.join.bind(assembly);
    let calls = 0;
    assembly.join = (a, b, view) => (++calls === 4 ? false : join(a, b, view));
    expect(assembly.fillOpenValencesWithHydrogens()).toBe(false);
    expect(calls).toBe(4);
    expect(assembly.document).toBe(document);
    expect(assembly.undoStack).toEqual(history);
    expect(openOnPrimary(assembly)).toHaveLength(4);
    expect(assembly.undo()).toBe(true);
    expect(assembly.hasJoinedBonds()).toBe(false);
  });

  it("matches the oracle through random joins, breaks and undos with hydrogen fragments in the deal", () => {
    let state = 20261213;
    const random = () => {
      state = (state * 1103515245 + 12345) >>> 0;
      return state / 4294967296;
    };
    const sets = [["C(*)(*)*", "[H]*", "*[H]", "O(*)*", "C*"], ["c1ccccc1*", "[H]*", "C(*)(*)*", "[H](*)"], ["*C(=O)*", "[H]*", "C*", "O(*)*", "[H]*"]];
    for (const set of sets) {
      const assembly = new FragmentAssembly();
      assembly.load(set.map((smiles, index) => templateFromSmiles(`r${index}`, smiles)));
      for (let step = 0; step < 12; step++) {
        const open = assembly.fragments.flatMap(fragment => fragment.ports.filter(port => !port.connectedTo)
          .map(port => ({ ref: { fragmentId: fragment.id, portId: port.id } as PortRef, order: port.bondOrder, host: port.hostAtomId })));
        const roll = random();
        const joined = assembly.joinedBonds();
        if (roll < 0.2 && joined.length > 0) {
          const pick = joined[Math.floor(random() * joined.length)];
          assembly.breakBond(pick.fragment.id, pick.port.id);
        } else if (roll < 0.3) {
          assembly.undo();
        } else {
          const pairs = open.flatMap((a, i) => open.slice(i + 1).filter(b => b.host !== a.host && b.order === a.order).map(b => [a.ref, b.ref] as const));
          if (pairs.length > 0) {
            const [a, b] = pairs[Math.floor(random() * pairs.length)];
            assembly.join(a, b);
          }
        }
        expectOracle(assembly, `${set.join(" ")} step ${step}`);
        if (assembly.fillOpenValencesWithHydrogens()) expectOracle(assembly, `${set.join(" ")} step ${step} filled`);
      }
    }
  });
});

describe.each(LEVELS.map((level, index) => [index + 1, level] as const))("built-in puzzles of level %i with hydrogen fragments", (_, level) => {
    it("solves each puzzle dealt with hydrogen fragments: assembled, auto-filled, oracle and identity", () => {
      let filled = 0;
      let eligible = 0;
      for (const problem of level.problems) {
        if (problem.fragments || !fragmentsSupportTarget(problem.smiles)) continue;
        const generated = fragmentsForProblem(problem);
        // Spare H fragments in the deal: every cut bond joined leaves nothing open, so nothing is filled
        // and the H fragments stay free.
        const templates = [...generated, ...Array.from({ length: 3 }, (_, index) => templateFromSmiles(`H${index}`, "[H]*"))];
        const assembly = new FragmentAssembly();
        assembly.load(templates);
        for (const [a, b] of cutBondPairs(assembly, true)) expect(assembly.join(a, b), problem.name).toBe(true);
        expect(isSolved(problem.smiles, assembledRead(assembly).structure), problem.name).toBe(true);
        expect(assembly.fillOpenValencesWithHydrogens(), problem.name).toBe(false);
        expectOracle(assembly, problem.name);

        // The same puzzle with a hydrogen as a fragment: a one-carbon piece written with an open valence in
        // place of one of its hydrogens, and an H fragment to fill it.
        const target = OCL.Molecule.fromSmiles(problem.smiles);
        expect(target.getAllAtoms(), problem.name).toBeGreaterThan(0);
        const piece = generated.findIndex(template => template.atoms.some(atom => atom.element === "C" && atom.hCount > 0) &&
          template.atoms.filter(atom => atom.element !== "*").length === 1);
        eligible++;
        if (piece < 0) continue;
        const host = generated[piece].atoms.findIndex(atom => atom.element !== "*");
        // One of its hydrogens becomes an open valence (all of them would crowd a CMe3 past what ChemDraft lays out).
        const hydrogens = 1;
        const stripped = {
          ...generated[piece],
          atoms: [...generated[piece].atoms.map((atom, index) => (index === host ? { ...atom, hCount: atom.hCount - hydrogens } : atom)),
            ...Array.from({ length: hydrogens }, () => ({ element: "*", charge: 0, hCount: 0 }))],
          bonds: [...generated[piece].bonds, ...Array.from({ length: hydrogens }, (_, k) => ({ a1: host, a2: generated[piece].atoms.length + k, order: 1 }))]
        };
        const withH = [...generated.map((template, index) => (index === piece ? stripped : template)),
          ...Array.from({ length: hydrogens }, (_, index) => templateFromSmiles(`H${index}`, "[H]*"))];
        const filledAssembly = new FragmentAssembly();
        filledAssembly.load(withH);
        for (const [a, b] of cutBondPairs(filledAssembly, true)) expect(filledAssembly.join(a, b), `${problem.name} with H: ${filledAssembly.notice}`).toBe(true);
        expect(isSolved(problem.smiles, assembledRead(filledAssembly).structure), `${problem.name} with H`).toBe(true);
        expect(filledAssembly.fillOpenValencesWithHydrogens(), `${problem.name} with H`).toBe(true);
        expect(openOnPrimary(filledAssembly), `${problem.name} with H`).toHaveLength(0);
        expect(isSolved(problem.smiles, assembledRead(filledAssembly).structure), `${problem.name} filled`).toBe(true);
        expectOracle(filledAssembly, `${problem.name} filled`);
        const read = assembledRead(filledAssembly);
        expect(reading(read.molecule, undefined).idCode, problem.name).toBe(reading(target, undefined).idCode);
        filled++;
      }
      expect(filled).toBeGreaterThanOrEqual(eligible - 2);
      expect(filled).toBeGreaterThan(0);
    }, 30_000);
});

/** His three hand-authored lists (levels.ts), each assembled by its joins: [fragment, port index] pairs. */
const HAND_AUTHORED_JOINS: Record<string, [[number, number], [number, number]][]> = {
  "Ethyl Acetate": [[[0, 0], [1, 0]], [[1, 1], [2, 0]], [[2, 1], [3, 0]], [[3, 1], [4, 0]]],
  "Diethyl Ether": [[[0, 0], [2, 0]], [[2, 1], [4, 0]], [[4, 1], [3, 0]], [[3, 1], [1, 0]]],
  "Methyl Salicylate": [[[0, 0], [3, 0]], [[0, 1], [4, 0]], [[3, 1], [2, 0]], [[2, 1], [1, 0]]]
};

describe("the hand-authored lists with hydrogen fragments", () => {
  const problems = LEVELS.flatMap(level => level.problems).filter(problem => problem.fragments);
  it("covers all three of his lists", () => {
    expect(problems.map(problem => problem.name).sort()).toEqual(Object.keys(HAND_AUTHORED_JOINS).sort());
  });

  it.each(problems.map(problem => [problem.name, problem] as const))("%s: assembled as written, then with an H fragment filled in, against the oracle", (_, problem) => {
    const joins = HAND_AUTHORED_JOINS[problem.name];
    const ref = ([fragmentId, index]: [number, number]): PortRef => ({ fragmentId, portId: `port-${fragmentId}-${index}` });
    const templates = fragmentsForProblem(problem);
    const plain = new FragmentAssembly();
    plain.load(templates);
    for (const [a, b] of joins) expect(plain.join(ref(a), ref(b)), `${problem.name}: ${plain.notice}`).toBe(true);
    expect(isSolved(problem.smiles, assembledRead(plain).structure), problem.name).toBe(true);
    expectOracle(plain, problem.name);

    // A CH3 piece written as *CH2* (one hydrogen made an open valence, port 1), and an H fragment to fill it.
    const piece = templates.findIndex(template => template.smiles === "C*");
    expect(piece, problem.name).toBeGreaterThanOrEqual(0);
    const withH = [...templates.map((template, index) => (index === piece ? templateFromSmiles("CH2", "C(*)*") : template)), templateFromSmiles("H", "[H]*")];
    const filled = new FragmentAssembly();
    filled.load(withH);
    for (const [a, b] of joins) expect(filled.join(ref(a), ref(b)), `${problem.name} with H: ${filled.notice}`).toBe(true);
    expect(isSolved(problem.smiles, assembledRead(filled).structure), `${problem.name} with H`).toBe(true);
    expectOracle(filled, `${problem.name} with H, open`);
    expect(filled.fillOpenValencesWithHydrogens(), problem.name).toBe(true);
    expect(openOnPrimary(filled), problem.name).toHaveLength(0);
    expect(isSolved(problem.smiles, assembledRead(filled).structure), `${problem.name} filled`).toBe(true);
    expectOracle(filled, `${problem.name} filled`);
  }, 30_000);
});
