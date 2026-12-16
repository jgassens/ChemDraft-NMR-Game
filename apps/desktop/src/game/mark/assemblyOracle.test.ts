// @vitest-environment jsdom
/**
 * The structure Fragments mode predicts and checks, against an independent oracle (testOracle.ts: the
 * fragments' SMILES joined and capped as text, then read by OpenChemLib): same formula, same canonical
 * SMILES, same identity, for custom fragments of every awkward kind and for every built-in puzzle (its
 * production fragments, written for the oracle from their own graphs), after every join, break and undo of
 * seeded random sequences. Neither side carries any stereochemistry.
 */
import { describe, expect, it } from "vitest";
import * as OCL from "openchemlib";
import { predictionInputIdCode } from "@nmr-game/core";
import { FragmentAssembly, type PortRef } from "./assembly";
import { fragmentsForProblem, fragmentsSupportTarget, templateFromSmiles, type FragmentTemplate } from "./fragments";
import { LEVELS } from "./levels";
import { elementCounts, formulaFromCounts } from "./molecule";
import { assembledRead, cutBondPairs } from "./testMolecules";
import { isSolved } from "./solved";
import { oracleMolecule, oracleSmiles, templateText } from "./testOracle";

/** mulberry32 */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const portIndex = (portId: string) => Number(portId.split("-")[2]);

interface Reading {
  formula: string;
  smiles: string;
  idCode: string;
  identity: string | undefined;
}

/**
 * Formula, canonical SMILES (OpenChemLib's, written from the canonical ID code, so a [PH] and a P with the
 * same implicit hydrogen read alike), ID code, and the game's identity.
 */
function reading(molecule: OCL.Molecule, identity: string | undefined): Reading {
  const heavy = molecule.getCompactCopy();
  heavy.removeExplicitHydrogens();
  const idCode = heavy.getIDCode();
  return { formula: formulaFromCounts(elementCounts(molecule)), smiles: OCL.Molecule.fromIDCode(idCode).toIsomericSmiles(), idCode, identity };
}

/**
 * A fragment's text for the oracle: a structures.js fragment's own SMILES (its ports are its '*' in text
 * order), a generated one's graph as production made it (templateText), never re-read from its SMILES.
 */
const oracleText = (template: FragmentTemplate) => (template.atoms.some(atom => atom.source !== undefined) ? templateText(template) : template.smiles);

/** The oracle's reading of the assembly's current piece (only the fragments' text and the joined pairs). */
function oracle(assembly: FragmentAssembly): { smiles: string; reading: Reading } {
  const primary = assembly.currentCluster()!;
  const fragments = new Map([...primary].map(id => [id, oracleText(assembly.fragment(id)!.template)]));
  const joins = assembly.joinedBonds()
    .filter(({ fragment }) => primary.has(fragment.id))
    .map(({ fragment, port, other, otherPort }) => [[fragment.id, portIndex(port.id)], [other.id, portIndex(otherPort.id)]] as const);
  const smiles = oracleSmiles(fragments, joins);
  return { smiles, reading: reading(oracleMolecule(smiles), predictionInputIdCode({ format: "smiles", value: smiles })) };
}

function game(assembly: FragmentAssembly, label?: string): Reading {
  const read = assembledRead(assembly);
  expect(read.status, label).toBe("ready");
  return reading(read.molecule, predictionInputIdCode(read.structure!));
}

let checks = 0;
/** Successful edits across all sessions, so the sessions are known to do something. */
const done = { joins: 0, breaks: 0, undos: 0 };
function expectOracle(assembly: FragmentAssembly, label: string): void {
  // No current piece (a fresh deal, or undone back to one), or one of nothing but hydrogens: nothing is read.
  const piece = assembly.currentCluster();
  const bareHydrogen = (id: number) => assembly.fragment(id)!.template.atoms.every(atom => ["*", "H", "D"].includes(atom.element));
  if (piece === null || [...piece].every(bareHydrogen)) {
    expect(assembledRead(assembly).status, label).toBe("empty");
    checks++;
    return;
  }
  const expected = oracle(assembly);
  expect(game(assembly, label), `${label}: oracle ${expected.smiles}`).toEqual(expected.reading);
  checks++;
}

/**
 * Every pair of open ports a join could take: on different atoms (of different fragments, or of one: a
 * ring closure), the same order. Pairs whose atoms are already bonded are included; the join refuses them.
 */
function joinablePairs(assembly: FragmentAssembly): [PortRef, PortRef][] {
  const open = assembly.fragments.flatMap(fragment => fragment.ports.filter(port => !port.connectedTo)
    .map(port => ({ ref: { fragmentId: fragment.id, portId: port.id }, order: port.bondOrder, host: port.hostAtomId })));
  const pairs: [PortRef, PortRef][] = [];
  for (let i = 0; i < open.length; i++) {
    for (let j = i + 1; j < open.length; j++) {
      if (open[i].host !== open[j].host && open[i].order === open[j].order) pairs.push([open[i].ref, open[j].ref]);
    }
  }
  return pairs;
}

/**
 * A seeded random session: joins (mostly), breaks and undos, the structure checked against the oracle
 * after each; then joins until none is left (a full assembly), checked again.
 */
function randomSession(templates: readonly FragmentTemplate[], seed: number, label: string, steps = 8): void {
  const random = seeded(seed);
  const assembly = new FragmentAssembly();
  assembly.load(templates);
  expectOracle(assembly, `${label} dealt`);
  for (let step = 0; step < steps; step++) {
    const roll = random();
    const joined = assembly.joinedBonds();
    if (roll < 0.15 && joined.length > 0) {
      const pick = joined[Math.floor(random() * joined.length)];
      if (assembly.breakBond(pick.fragment.id, pick.port.id)) done.breaks++;
    } else if (roll < 0.25) {
      if (assembly.undo()) done.undos++;
    } else {
      const pairs = joinablePairs(assembly);
      if (pairs.length === 0) break;
      const [a, b] = pairs[Math.floor(random() * pairs.length)];
      if (assembly.join(a, b)) done.joins++;
    }
    expectOracle(assembly, `${label} step ${step}`);
  }
  for (let guard = 0; guard < 40; guard++) {
    const pairs = joinablePairs(assembly);
    if (pairs.length === 0) break;
    const [a, b] = pairs[Math.floor(random() * pairs.length)];
    if (assembly.join(a, b)) done.joins++;
  }
  expectOracle(assembly, `${label} full`);
}

/** Custom fragments of every kind the redesign is about. */
const MATRIX = [
  "C*", "O(*)*", "N(*)*", "[NH2+]*", "[CH2]*", "[CH]*", "[2H]C*", "[1H]C*", "C[P](C)(C)*", "P(C)(C)(C)(*)*", "C[S](C)*",
  "FC(C)=[N+]*", "C#*", "C(=O)(*)*", "c1ccccc1*", "C1CC(*)CC1", "[O-]*", "C[N+](C)(C)*", "[13CH3]*", "[15NH](*)*",
  "C/C=C/*", "F/C=C\\*", "*/C=C/*", "C/C(F)=C(/*)C", "F/C(C)=[N+]/*", "F/C(C)=[N+]\\*", "C[C@H](F)*", "F[C@@](Cl)(*)*",
  "CC=C*", "*C=C*", "FC=C*", "C=*", "N#*", "O=*", "*=C=*", "Cl*", "[Si](C)(C)(*)*"
] as const;

/** Whether a SMILES writes any configuration. */
const writesStereo = (smiles: string) => /[/\\@]/.test(smiles);

describe("the assembled structure matches the text oracle", () => {
  it("caps each custom fragment alone with exactly the hydrogens its SMILES and open valences give", () => {
    const expected: Record<string, string> = {
      "C*": "CH4", "O(*)*": "H2O", "[NH2+]*": "H3N", "[CH2]*": "CH3", "[CH]*": "CH2", "[2H]C*": "CH4",
      "[1H]C*": "CH4", "C[P](C)(C)*": "C3H10P", "P(C)(C)(C)(*)*": "C3H11P", "C[S](C)*": "C2H7S", "FC(C)=[N+]*": "C2H4FN", "C=*": "CH4", "N#*": "H3N"
    };
    for (const smiles of MATRIX) {
      const assembly = new FragmentAssembly();
      assembly.load([templateFromSmiles("primary", smiles)]);
      // The card alone as the current piece (a tap cannot make a card with open valences current before a join).
      assembly.current = 0;
      expectOracle(assembly, smiles);
      const formula = game(assembly).formula;
      if (smiles in expected) expect(formula, smiles).toBe(expected[smiles]);
      // No hydrogen atom, and no configuration, whatever the fragment wrote.
      const read = assembledRead(assembly);
      expect(read.atomIds.every(id => id !== null), smiles).toBe(true);
      expect(writesStereo(game(assembly).smiles), smiles).toBe(false);
    }
  });

  it("keeps a genuine [1H] label: the oracle adds no label of its own", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("labelled", "[1H]C*")]);
    assembly.current = 0;
    const expected = oracle(assembly);
    expect(expected.smiles).toContain("[1H]");
    expect(expected.reading.idCode).not.toBe(reading(OCL.Molecule.fromSmiles("C"), undefined).idCode);
    expect(game(assembly)).toEqual(expected.reading);
  });

  it("matches the oracle for ring closures: a chain closing on itself, and a ring fused onto a ring fragment", () => {
    const cases: [string[], [PortRef, PortRef][], string][] = [
      [["*CCCCCC*"], [[{ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 0, portId: "port-0-1" }]], "C1CCCCC1"],
      [["*C=CC=CC=C*"], [[{ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 0, portId: "port-0-1" }]], "c1ccccc1"],
      [["*c1ccccc1*", "*C=CC=C*"], [
        [{ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" }],
        [{ fragmentId: 0, portId: "port-0-1" }, { fragmentId: 1, portId: "port-1-1" }]
      ], "c1ccc2ccccc2c1"],
      // A ring closed within one fragment after another fragment joined it: 3-methyloxolane.
      [["*CC(*)COC*", "C*"], [
        [{ fragmentId: 0, portId: "port-0-1" }, { fragmentId: 1, portId: "port-1-0" }],
        [{ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 0, portId: "port-0-2" }]
      ], "CC1CCOC1"]
    ];
    for (const [smiles, joins, target] of cases) {
      const assembly = new FragmentAssembly();
      assembly.load(smiles.map((text, index) => templateFromSmiles(`r${index}`, text)));
      for (const [a, b] of joins) {
        expect(assembly.join(a, b), `${smiles.join(" + ")}: ${a.portId}/${b.portId}`).toBe(true);
        expectOracle(assembly, `${smiles.join(" + ")} after ${a.portId}/${b.portId}`);
      }
      expect(isSolved(target, assembledRead(assembly).structure), smiles.join(" + ")).toBe(true);
    }
  });

  /** Fragments loaded and joined in order: each later piece's first port to the first open port of the cluster so far. */
  function chained(pieces: readonly string[]): FragmentAssembly {
    const assembly = new FragmentAssembly();
    assembly.load(pieces.map((smiles, index) => templateFromSmiles(`f${index}`, smiles)));
    for (let other = 1; other < pieces.length; other++) {
      const host = [...assembly.cluster(0)].flatMap(id => assembly.fragment(id)!.ports.filter(port => !port.connectedTo)
        .map(port => ({ fragmentId: id, portId: port.id })))[0];
      expect(assembly.join(host, { fragmentId: other, portId: `port-${other}-0` }), pieces.join(" + ")).toBe(true);
    }
    return assembly;
  }

  it("builds no configuration from fragments that write one: the three-piece polyene and both C=N pieces", () => {
    // F/C=C/* + *C=C* + */C=C/F: the triene, every double bond unspecified (never F/C=C/C=C/C=C/F).
    const triene = chained(["F/C=C/*", "*C=C*", "*/C=C/F"]);
    expectOracle(triene, "polyene");
    expect(writesStereo(game(triene).smiles)).toBe(false);
    expect(isSolved("FC=CC=CC=CF", assembledRead(triene).structure)).toBe(true);
    expect(isSolved("F/C=C/C=C/C=C/F", assembledRead(triene).structure)).toBe(false);
    // F/C(C)=[N+]/* and F/C(C)=[N+]\* with a methyl: one structure, neither configuration.
    const [one, other] = [chained(["F/C(C)=[N+]/*", "C*"]), chained(["F/C(C)=[N+]\\*", "C*"])];
    expectOracle(one, "C=N /");
    expectOracle(other, "C=N \\");
    expect(game(one)).toEqual(game(other));
    expect(writesStereo(game(one).smiles)).toBe(false);
  });

  it("allows and solves a target that states no stereo, stereogenic or not; declines one that states some", () => {
    expect(fragmentsSupportTarget("CC=CC")).toBe(true);
    const problem = { smiles: "CC=CC", fragments: [{ smiles: "CC=C*" }, { smiles: "C*" }] };
    const assembly = new FragmentAssembly();
    assembly.load(fragmentsForProblem(problem));
    expect(assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" })).toBe(true);
    expect(isSolved(problem.smiles, assembledRead(assembly).structure)).toBe(true);
    for (const stated of ["C/C=C/C", "C/C=C\\C", "C[C@H](O)CC", "F/C=C/C=CF"]) expect(fragmentsSupportTarget(stated), stated).toBe(false);
  });

  it("matches the oracle for random sessions over the custom matrix", () => {
    const random = seeded(20261212);
    for (let primary = 0; primary < MATRIX.length; primary++) {
      const others = Array.from({ length: 3 }, () => MATRIX[Math.floor(random() * MATRIX.length)]);
      const set = [MATRIX[primary], ...others];
      randomSession(set.map((smiles, index) => templateFromSmiles(`m${index}`, smiles)), 1000 + primary, set.join(" "));
    }
    expect(checks).toBeGreaterThan(MATRIX.length * 5);
    expect(done.joins).toBeGreaterThan(MATRIX.length * 2);
    expect(done.breaks + done.undos).toBeGreaterThan(MATRIX.length / 2);
  });
});

describe("hydrogen fragments (his v17.7 [H]*) match the text oracle", () => {
  it("for random sessions of every custom primary with H fragments dealt beside it, auto-filled where it matches", () => {
    const random = seeded(20261213);
    const before = { ...done };
    for (let primary = 0; primary < MATRIX.length; primary++) {
      const set = [MATRIX[primary], MATRIX[Math.floor(random() * MATRIX.length)], "[H]*", "*[H]", "[H](*)"];
      const templates = set.map((smiles, index) => templateFromSmiles(`h${index}`, smiles));
      randomSession(templates, 5000 + primary, `${set.join(" ")} (H)`, 6);
      // Mark's auto-fill on the same deal: the first card alone as the current piece (a tap cannot make it one
      // before a join), every open single valence filled by an H fragment.
      const assembly = new FragmentAssembly();
      assembly.load(templates);
      assembly.current = 0;
      if (assembly.fillOpenValencesWithHydrogens()) expectOracle(assembly, `${set.join(" ")} filled`);
    }
    expect(done.joins - before.joins).toBeGreaterThan(MATRIX.length * 2);
  }, 30_000);
});

const problems = LEVELS.flatMap(level => level.problems);

describe.each(LEVELS.map((level, index) => [index + 1, level] as const))("built-in puzzles of level %i match the text oracle", (_, level) => {
  it("for seeded random partial and full sessions of every puzzle's fragments", () => {
    for (const problem of level.problems) {
      // The production fragments themselves: the oracle writes a generated one from its own graph.
      const templates = fragmentsForProblem(problem);
      const before = done.joins;
      randomSession(templates, problems.indexOf(problem) + 1, problem.name, 10);
      expect(done.joins - before, problem.name).toBeGreaterThanOrEqual(templates.length > 1 ? 2 : 0);
    }
  });

  it("assembles every generated set to its target in seeded random join orders", () => {
    for (const problem of level.problems) {
      if (problem.fragments) continue;
      const random = seeded(7 * (problems.indexOf(problem) + 1));
      const assembly = new FragmentAssembly();
      assembly.load(fragmentsForProblem(problem));
      const pairs = cutBondPairs(assembly).sort(() => random() - 0.5);
      for (const [a, b] of pairs) assembly.join(a, b);
      const target = OCL.Molecule.fromSmiles(problem.smiles);
      expect(game(assembly), problem.name).toEqual(reading(target, predictionInputIdCode({ format: "smiles", value: problem.smiles })));
    }
  });
});
