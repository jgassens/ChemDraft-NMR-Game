/**
 * Regression tests for round 3 of the join-any change: after a join, a break or an undo every card stays in view
 * (round 4: at a smaller scale when they do not fit, see joinAnyFixes4.test.ts), a card that need not move does
 * not, and the piece just made is shown whole; only a card with no open valence becomes current by a tap before any join; Undo puts back the hydrogen
 * auto-fill hold that went with the state it restores.
 */
import { describe, expect, it } from "vitest";
import { FragmentAssembly, PLACEMENT_GAP, WORLD_MARGIN, type Box, type FragmentView, type PortRef } from "./assembly";
import { SCALE_FLOOR } from "./fragmentDeal";
import { fragmentsForProblem, templateFromSmiles } from "./fragments";
import { LEVELS } from "./levels";
import { isSolved } from "./solved";
import { assembledStructure } from "./testMolecules";

const BOARDS: readonly FragmentView[] = [{ width: 375, height: 240 }, { width: 375, height: 165 }, { width: 360, height: 250 }];
/** The boards of the seeded sample: the three above and the smallest phone board. */
const SEEDED_BOARDS: readonly FragmentView[] = [...BOARDS, { width: 320, height: 150 }];
const EPSILON = 1e-6;
const port = (fragmentId: number, index: number): PortRef => ({ fragmentId, portId: `port-${fragmentId}-${index}` });
const templates = (...smiles: string[]) => smiles.map((entry, index) => templateFromSmiles(`f${index}`, entry));

const cards = (assembly: FragmentAssembly) => new Map(assembly.molecules.map(molecule => [molecule.id, assembly.containerBox(molecule.id)]));
const inside = (box: Box, view: FragmentView) =>
  box.minX >= WORLD_MARGIN - EPSILON && box.minY >= WORLD_MARGIN - EPSILON &&
  box.maxX <= view.width - WORLD_MARGIN + EPSILON && box.maxY <= view.height - WORLD_MARGIN + EPSILON;
const overlapping = (a: Box, b: Box) => a.minX < b.maxX - EPSILON && b.minX < a.maxX - EPSILON && a.minY < b.maxY - EPSILON && b.minY < a.maxY - EPSILON;

/**
 * After any change: no two cards overlap; every card wholly inside the board unless the world's scale is at its
 * floor (SCALE_FLOOR, the only time a card may be left for the board to scroll to); the current piece always
 * wholly inside it.
 */
function expectPlaced(assembly: FragmentAssembly, view: FragmentView, label: string): void {
  const boxes = [...cards(assembly).values()];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) expect(overlapping(boxes[i], boxes[j]), `${label}: cards ${i} and ${j} overlap`).toBe(false);
  }
  expect(assembly.scale, `${label}: scale`).toBeLessThanOrEqual(1);
  if (assembly.scale > SCALE_FLOOR) {
    for (const [index, box] of boxes.entries()) expect(inside(box, view), `${label}: card ${index} ${JSON.stringify(box)} out of view at scale ${assembly.scale}`).toBe(true);
  }
  const current = assembly.currentCluster();
  if (current) expect(inside(assembly.cardBox(current), view), `${label}: the current piece out of view`).toBe(true);
}

/** A seeded generator (mulberry32): the same sample every run. */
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

/** Every pair of open valences that could join as far as the chemistry goes. */
function joinablePairs(assembly: FragmentAssembly): [PortRef, PortRef][] {
  const open = assembly.fragments.flatMap(fragment => fragment.ports.filter(entry => !entry.connectedTo));
  const pairs: [PortRef, PortRef][] = [];
  for (let i = 0; i < open.length; i++) {
    for (let j = i + 1; j < open.length; j++) {
      const [a, b] = [open[i], open[j]];
      if (a.bondOrder !== b.bondOrder || a.hostAtomId === b.hostAtomId) continue;
      const molecule = assembly.objectOfAtom(a.hostAtomId);
      if (molecule?.bonds.some(bond => (bond.fromAtomId === a.hostAtomId && bond.toAtomId === b.hostAtomId) ||
        (bond.fromAtomId === b.hostAtomId && bond.toAtomId === a.hostAtomId))) continue;
      pairs.push([{ fragmentId: a.fragmentId, portId: a.id }, { fragmentId: b.fragmentId, portId: b.id }]);
    }
  }
  return pairs;
}

describe("1. cards after a join, a break or an undo", () => {
  it("diethyl ether: joining the lower-left CH3 to the first CH2 leaves the O card where it was, in view", () => {
    const problem = LEVELS[0].problems[1];
    expect(problem.name).toBe("Diethyl Ether");
    for (const view of BOARDS) {
      for (const methyl of [0, 1]) {
        for (const methyleneSide of [0, 1]) {
          const assembly = new FragmentAssembly();
          assembly.load(fragmentsForProblem(problem), view);
          const before = cards(assembly);
          const dealtScale = assembly.scale;
          const label = `${view.width}x${view.height} CH3 ${methyl} to CH2 port ${methyleneSide}`;
          expect(assembly.join(port(methyl, 0), port(2, methyleneSide), view), label).toBe(true);
          expectPlaced(assembly, view, label);
          // Every card the joined piece does not now cover stays exactly where it was (the O card among them). On
          // the shortest board the piece covers the O card and no gap is wide enough for it, so others make way.
          // A deal shrunk to fit five cards grows back once the four left fit at a larger scale (round 4): then
          // every card is drawn larger, and none stays where it was.
          expect(assembly.scale, label).toBeGreaterThanOrEqual(dealtScale);
          const piece = assembly.cardBox(assembly.currentCluster()!);
          for (const [id, box] of view.height < 200 || assembly.scale !== dealtScale ? [] : cards(assembly)) {
            const was = before.get(id);
            if (!was || assembly.objectOfFragment(assembly.current!) === id) continue;
            if (!overlapping({ minX: was.minX - PLACEMENT_GAP, minY: was.minY - PLACEMENT_GAP, maxX: was.maxX + PLACEMENT_GAP, maxY: was.maxY + PLACEMENT_GAP }, piece)) {
              expect(box, `${label}: ${id} moved`).toEqual(was);
            }
          }
          const oxygen = assembly.cardBox(assembly.cluster(4));
          expect(inside(oxygen, view), `${label}: the O card`).toBe(true);
        }
      }
    }
  });

  it("ethyl acetate: joining O to C=O leaves every card in view", () => {
    const problem = LEVELS[0].problems[0];
    for (const view of BOARDS) {
      for (const [o, co] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
        const assembly = new FragmentAssembly();
        assembly.load(fragmentsForProblem(problem), view);
        expect(assembly.join(port(2, o), port(3, co), view)).toBe(true);
        const label = `${view.width}x${view.height} O ${o} to CO ${co}`;
        expectPlaced(assembly, view, label);
        for (const [id, box] of cards(assembly)) expect(inside(box, view), `${label}: ${id}`).toBe(true);
      }
    }
  });

  it("a card a resize leaves out of view goes to the nearest free place in view; cards in view stay put", () => {
    const assembly = new FragmentAssembly();
    assembly.load(templates("C*", "O*", "N*"), { width: 700, height: 240 });
    // Move N far to the right, then show the board at phone width.
    assembly.moveCluster(2, 700 - 4 - assembly.cardBox(assembly.cluster(2)).maxX, 0);
    const view = { width: 375, height: 400 };
    const before = cards(assembly);
    const outside = [...before].filter(([, box]) => !inside(box, view)).map(([id]) => id);
    expect(outside.length).toBeGreaterThan(0);
    expect(assembly.relocate(view)).toBe(true);
    for (const [id, box] of cards(assembly)) {
      expect(inside(box, view), id).toBe(true);
      if (!outside.includes(id)) expect(box, id).toEqual(before.get(id));
    }
    // The undo of a join drawn on the wider board is brought into view too.
    const wide = { width: 700, height: 240 };
    const other = new FragmentAssembly();
    other.load(templates("CC(C)(C)C*", "C*", "O*", "N*", "S*"), wide);
    expect(other.join(port(0, 0), port(1, 0), wide)).toBe(true);
    expect(other.undo(view)).toBe(true);
    expectPlaced(other, view, "undo at phone width");
    expect([...cards(other).values()].every(box => inside(box, view))).toBe(true);
  });

  for (const [problemIndex, problem] of LEVELS[0].problems.entries()) {
    it(`level 1 problem ${problemIndex + 1} (${problem.name}): a seeded sample of join orders, with breaks, undos and resizes, at phone board sizes`, () => {
      const random = seeded(1009 * (problemIndex + 1));
      let checked = 0;
      for (const view of SEEDED_BOARDS) {
        for (let game = 0; game < 6; game++) {
          const assembly = new FragmentAssembly();
          assembly.load(fragmentsForProblem(problem), view);
          for (let step = 0; step < 16; step++) {
            const pairs = joinablePairs(assembly);
            const roll = random();
            const label = `${view.width}x${view.height} game ${game} step ${step}`;
            if (roll < 0.12 && assembly.undoStack.length > 0) {
              expect(assembly.undo(view), label).toBe(true);
            } else if (roll < 0.18) {
              // A resize: the board shown at another phone size and back, every card checked at each.
              const other = SEEDED_BOARDS[Math.floor(random() * SEEDED_BOARDS.length)];
              assembly.relocate(other);
              expectPlaced(assembly, other, `${problem.name} ${label} resized to ${other.width}x${other.height}`);
              assembly.relocate(view);
            } else if (roll < 0.24 && assembly.hasJoinedBonds()) {
              const bonds = assembly.joinedBonds();
              const bond = bonds[Math.floor(random() * bonds.length)];
              assembly.breakBond(bond.fragment.id, bond.port.id, view);
            } else if (pairs.length > 0) {
              const [a, b] = pairs[Math.floor(random() * pairs.length)];
              assembly.join(a, b, view);
            } else {
              break;
            }
            expectPlaced(assembly, view, `${problem.name} ${label}`);
            checked++;
          }
        }
      }
      expect(checked).toBeGreaterThan(0);
    });
  }
});

describe("2. what a tap makes current before any join", () => {
  it("a card with no open valence (ethane dealt as CC with O*): it becomes current and solves the puzzle", () => {
    const assembly = new FragmentAssembly();
    assembly.load(templates("CC", "O*"), BOARDS[0]);
    expect(assembly.makeCurrent(1)).toBe(false);
    expect(assembly.current).toBeNull();
    expect(assembly.makeCurrent(0)).toBe(true);
    expect(isSolved("CC", assembledStructure(assembly))).toBe(true);
  });

  it("a lone card with open valences (cyclohexane dealt as one *CCCCCC* card): nothing until the ring is closed, nothing again once it is broken", () => {
    const assembly = new FragmentAssembly();
    assembly.load(templates("*CCCCCC*"), BOARDS[0]);
    expect(assembly.makeCurrent(0)).toBe(false);
    expect(assembly.structureGraph()).toBeNull();
    expect(assembly.join(port(0, 0), port(0, 1), BOARDS[0])).toBe(true);
    expect(isSolved("C1CCCCC1", assembledStructure(assembly))).toBe(true);
    const [ring] = assembly.joinedBonds();
    expect(assembly.breakBond(ring.fragment.id, ring.port.id, BOARDS[0])).toBe(true);
    expect(assembly.current).toBeNull();
    expect(assembly.structureGraph()).toBeNull();
    expect(assembly.makeCurrent(0)).toBe(false);
  });
});

describe("3. Undo and the hydrogen auto-fill hold", () => {
  const area = { width: 1100, height: 500 };
  /** Ethane with six H cards, joined and filled. */
  const filledEthane = () => {
    const assembly = new FragmentAssembly();
    assembly.load(templates("C(*)(*)(*)*", "C(*)(*)(*)*", "[H]*", "[H]*", "[H]*", "[H]*", "[H]*", "[H]*"), area);
    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
    expect(assembly.fillOpenValencesWithHydrogens(area)).toBe(true);
    expect(assembly.joinedBonds()).toHaveLength(7);
    return assembly;
  };

  it("break a C-H bond, rejoin it, Undo: the bond stays broken (the hold comes back with the state); Undo again: filled", () => {
    const assembly = filledEthane();
    const bond = assembly.joinedBonds().find(({ other }) => other.id >= 2)!;
    const hydrogen = bond.other.id;
    expect(assembly.breakBond(bond.fragment.id, bond.port.id, area)).toBe(true);
    expect(assembly.fillHeld).toBe(true);
    // Rejoin the same hydrogen; the match refresh's fill has nothing to do.
    expect(assembly.join({ fragmentId: bond.fragment.id, portId: bond.port.id }, port(hydrogen, 0), area)).toBe(true);
    expect(assembly.fillHeld).toBe(false);
    assembly.fillOpenValencesWithHydrogens(area);
    expect(assembly.joinedBonds()).toHaveLength(7);
    // Undo: back to just after the break, held, so the refresh does not reattach the hydrogen.
    expect(assembly.undo(area)).toBe(true);
    expect(assembly.fillHeld).toBe(true);
    expect(assembly.fillOpenValencesWithHydrogens(area)).toBe(false);
    expect(assembly.joinedBonds()).toHaveLength(6);
    // Undo again: before the break, filled and not held.
    expect(assembly.undo(area)).toBe(true);
    expect(assembly.fillHeld).toBe(false);
    expect(assembly.joinedBonds()).toHaveLength(7);
    // And again: before the C-C join.
    expect(assembly.undo(area)).toBe(true);
    expect(assembly.fillHeld).toBe(false);
    expect(assembly.hasJoinedBonds()).toBe(false);
  });

  it("Reset and a new problem clear the hold", () => {
    for (const next of [
      templates("C(*)(*)(*)*", "C(*)(*)(*)*", "[H]*", "[H]*", "[H]*", "[H]*", "[H]*", "[H]*"),
      templates("C*", "O*")
    ]) {
      const assembly = filledEthane();
      const bond = assembly.joinedBonds().find(({ other }) => other.id >= 2)!;
      expect(assembly.breakBond(bond.fragment.id, bond.port.id, area)).toBe(true);
      expect(assembly.fillHeld).toBe(true);
      assembly.load(next, area);
      expect(assembly.fillHeld).toBe(false);
      expect(assembly.undoStack).toHaveLength(0);
    }
  });
});
