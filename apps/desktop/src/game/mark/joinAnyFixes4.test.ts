/**
 * Regression tests for round 4 of the join-any change: after a join, a break, an undo or a resize every card is
 * wholly inside the board, at a smaller scale when they do not fit at this one (as the deal does); cards in view
 * stay put when the others fit around them; only at the deal's smallest scale is a card left below, the current
 * piece then first at the world's top-left corner; the scale grows back once every card fits at a larger one;
 * taps, drags and the open-valence reach stay right at any scale.
 */
import { describe, expect, it } from "vitest";
import { FragmentAssembly, PLACEMENT_GAP, WORLD_MARGIN, type Box, type FragmentView, type PortRef } from "./assembly";
import { SCALE_FLOOR, SCALE_STEPS } from "./fragmentDeal";
import { fragmentsForProblem, templateFromSmiles } from "./fragments";
import { LEVELS } from "./levels";

const EPSILON = 1e-6;
const port = (fragmentId: number, index: number): PortRef => ({ fragmentId, portId: `port-${fragmentId}-${index}` });
const templates = (...smiles: string[]) => smiles.map((entry, index) => templateFromSmiles(`f${index}`, entry));
const problem = (name: string) => LEVELS[0].problems.find(entry => entry.name === name)!;

const cards = (assembly: FragmentAssembly) => new Map(assembly.molecules.map(molecule => [molecule.id, assembly.containerBox(molecule.id)]));
const inside = (box: Box, view: FragmentView) =>
  box.minX >= WORLD_MARGIN - EPSILON && box.minY >= WORLD_MARGIN - EPSILON &&
  box.maxX <= view.width - WORLD_MARGIN + EPSILON && box.maxY <= view.height - WORLD_MARGIN + EPSILON;
const overlapping = (a: Box, b: Box) => a.minX < b.maxX - EPSILON && b.minX < a.maxX - EPSILON && a.minY < b.maxY - EPSILON && b.minY < a.maxY - EPSILON;

/** Every card wholly inside the board, none overlapping another. */
function expectAllInside(assembly: FragmentAssembly, view: FragmentView, label: string): void {
  const boxes = [...cards(assembly).entries()];
  for (const [id, box] of boxes) expect(inside(box, view), `${label}: ${id} ${JSON.stringify(box)} at scale ${assembly.scale}`).toBe(true);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) expect(overlapping(boxes[i][1], boxes[j][1]), `${label}: ${boxes[i][0]} and ${boxes[j][0]} overlap`).toBe(false);
  }
}

/** Move a fragment's card so that its top-left corner is at (x, y). */
function moveTo(assembly: FragmentAssembly, fragmentId: number, x: number, y: number): void {
  const box = assembly.cardBox(assembly.cluster(fragmentId));
  assembly.moveCluster(fragmentId, x - box.minX, y - box.minY);
}

describe("1. every card inside the board after a join, a break, an undo or a resize", () => {
  it("1,4-dioxane at 360x250: join then break 3:0 to 5:1, then join then break 3:1 to 5:0", () => {
    const view = { width: 360, height: 250 };
    const assembly = new FragmentAssembly();
    assembly.load(fragmentsForProblem(problem("1,4-Dioxane")), view);
    expect(assembly.join(port(3, 0), port(5, 1), view)).toBe(true);
    expectAllInside(assembly, view, "first join");
    expect(assembly.breakBond(3, "port-3-0", view)).toBe(true);
    expectAllInside(assembly, view, "first break");
    expect(assembly.join(port(3, 1), port(5, 0), view)).toBe(true);
    expectAllInside(assembly, view, "second join");
    expect(assembly.breakBond(3, "port-3-1", view)).toBe(true);
    expectAllInside(assembly, view, "second break");
    expect(assembly.scale).toBeGreaterThan(SCALE_FLOOR);
  });

  it("a resize: the C* card in view stays put when the two off screen fit beside it", () => {
    const view = { width: 375, height: 165 };
    const assembly = new FragmentAssembly();
    assembly.load(templates("C*", "C*", "C*"), { width: 375, height: 500 });
    expect(assembly.scale).toBe(1);
    // One card in view at the left, two below the 165 px board. Exactly room for both beside it (105 px cards,
    // 10 px apart): only if the first to move does not take the spot nearest to it.
    moveTo(assembly, 0, 30, 45);
    moveTo(assembly, 1, 180, 300);
    moveTo(assembly, 2, 200, 400);
    const visible = assembly.cardBox(assembly.cluster(0));
    expect(inside(visible, view)).toBe(true);
    expect(view.width - WORLD_MARGIN - visible.maxX).toBeGreaterThanOrEqual(2 * (PLACEMENT_GAP + 105.17));
    expect(assembly.relocate(view)).toBe(true);
    expectAllInside(assembly, view, "after the resize");
    expect(assembly.scale).toBe(1);
    expect(assembly.cardBox(assembly.cluster(0))).toEqual(visible);
  });

  it("ethyl acetate: an O-CH3 piece (123 x 75 at full size) dealt at 375x240 stays wholly in view after a resize, and after an Undo, to 375x165", () => {
    const wide = { width: 375, height: 240 };
    const short = { width: 375, height: 165 };
    for (const step of ["resize", "undo"] as const) {
      const assembly = new FragmentAssembly();
      assembly.load(fragmentsForProblem(problem("Ethyl Acetate")), wide);
      expect(assembly.join(port(2, 1), port(4, 0), wide)).toBe(true);
      if (step === "resize") {
        assembly.relocate(short);
      } else {
        expect(assembly.join(port(3, 0), port(0, 0), wide)).toBe(true);
        expect(assembly.undo(short)).toBe(true);
      }
      const piece = assembly.cardBox(assembly.currentCluster()!);
      expect((piece.maxX - piece.minX) / assembly.scale, step).toBeCloseTo(122.7, 0);
      expect((piece.maxY - piece.minY) / assembly.scale, step).toBeCloseTo(75.25, 0);
      expect(inside(piece, short), `${step}: the current piece ${JSON.stringify(piece)}`).toBe(true);
      expectAllInside(assembly, short, step);
    }
  });

  it("a board too small at full scale: the scale goes down, as the deal's does, until the cards fit in rows", () => {
    const assembly = new FragmentAssembly();
    assembly.load(templates("C*", "C(*)*", "O(*)*", "C(*)(=O)*", "C*"), { width: 900, height: 500 });
    expect(assembly.scale).toBe(1);
    const tiny = { width: 120, height: 80 };
    expect(assembly.join(port(0, 0), port(1, 0), tiny)).toBe(true);
    expectAllInside(assembly, tiny, "join in a tiny board");
    expect(assembly.scale).toBeLessThan(1);
    expect(SCALE_STEPS.some(step => Math.abs(step - assembly.scale) < 1e-12)).toBe(true);
    expect(assembly.worldSize(tiny)).toEqual({ width: 120, height: 80 });
  });
});

describe("2. only at the floor scale is a card left below the board", () => {
  it("a board with no room inside its margins: the current piece at the top-left corner, the rest below it", () => {
    const assembly = new FragmentAssembly();
    assembly.load(templates("C*", "C(*)*", "O*", "N*"), { width: 900, height: 500 });
    const none = { width: 6, height: 6 };
    expect(assembly.join(port(1, 0), port(2, 0), none)).toBe(true);
    expect(assembly.scale).toBe(SCALE_FLOOR);
    const piece = assembly.cardBox(assembly.currentCluster()!);
    expect(piece.minX).toBeCloseTo(WORLD_MARGIN, 6);
    expect(piece.minY).toBeCloseTo(WORLD_MARGIN, 6);
    for (const [id, box] of cards(assembly)) {
      if (id === assembly.objectOfFragment(assembly.current!)) continue;
      expect(box.minY, id).toBeGreaterThanOrEqual(piece.maxY + PLACEMENT_GAP - EPSILON);
    }
    expect(assembly.allPlacedSoundly()).toBe(true);
    // A board with room again: every card back in view, at a larger scale.
    const phone = { width: 375, height: 240 };
    expect(assembly.relocate(phone)).toBe(true);
    expectAllInside(assembly, phone, "back on a phone board");
    expect(assembly.scale).toBe(1);
  });
});

describe("3. the scale grows back, never past 1, only when every card fits", () => {
  it("a join that frees room, a bigger board, Reset and a new deal grow the scale back; nothing changes when nothing would fit", () => {
    const board = { width: 320, height: 150 };
    const assembly = new FragmentAssembly();
    const set = templates("C*", "C*", "C*", "C*", "C*", "C*", "C*", "C*");
    assembly.load(set, board);
    const dealt = assembly.scale;
    expect(dealt).toBeLessThan(1);
    // Join the CH3 cards in pairs: four cards of two atoms fit at a larger scale than eight.
    let scale = dealt;
    for (const [a, b] of [[0, 1], [2, 3], [4, 5], [6, 7]]) {
      expect(assembly.join(port(a, 0), port(b, 0), board)).toBe(true);
      expectAllInside(assembly, board, `join ${a}-${b}`);
      expect(assembly.scale).toBeLessThanOrEqual(1);
      expect(assembly.scale).toBeGreaterThanOrEqual(scale * (1 - 1e-12));
      scale = assembly.scale;
    }
    expect(assembly.scale).toBeGreaterThan(dealt);
    // Settled: the same board again moves nothing and changes no scale.
    const before = cards(assembly);
    expect(assembly.relocate(board)).toBe(false);
    expect(cards(assembly)).toEqual(before);
    // A bigger board: back to full size, never past it.
    expect(assembly.relocate({ width: 900, height: 500 })).toBe(true);
    expect(assembly.scale).toBe(1);
    expect(assembly.relocate({ width: 2000, height: 1200 })).toBe(false);
    expect(assembly.scale).toBe(1);
    // A smaller board shrinks it; Reset (a new deal of the same set) on a bigger one grows it back.
    assembly.relocate({ width: 160, height: 90 });
    expect(assembly.scale).toBeLessThan(1);
    assembly.load(set, { width: 900, height: 500 });
    expect(assembly.scale).toBe(1);
  });

  it("a shrunk world does not grow while the cards would not all fit at the next larger step", () => {
    const tiny = { width: 120, height: 80 };
    const assembly = new FragmentAssembly();
    assembly.load(templates("C*", "C(*)*", "O(*)*", "C(*)(=O)*", "C*"), { width: 900, height: 500 });
    expect(assembly.join(port(0, 0), port(1, 0), tiny)).toBe(true);
    const shrunk = assembly.scale;
    const before = cards(assembly);
    for (let i = 0; i < 3; i++) expect(assembly.relocate(tiny)).toBe(false);
    expect(assembly.scale).toBe(shrunk);
    expect(cards(assembly)).toEqual(before);
    // Undo puts back the scale the earlier state was drawn at.
    expect(assembly.undo()).toBe(true);
    expect(assembly.scale).toBe(1);
  });
});

describe("4. taps, drags and the open-valence reach at any scale", () => {
  for (const view of [{ width: 120, height: 80 }, { width: 6, height: 6 }]) {
    it(`at the scale a ${view.width}x${view.height} board settles to`, () => {
      const assembly = new FragmentAssembly();
      assembly.load(templates("C*", "C(*)*", "O(*)*", "C(*)(=O)*", "C*"), { width: 900, height: 500 });
      expect(assembly.join(port(0, 0), port(1, 0), view)).toBe(true);
      expect(assembly.scale).toBeLessThan(0.5);
      // Every open valence is hit at its badge, and from 7.9 px away on screen, whatever the scale.
      for (const fragment of assembly.fragments) {
        for (const entry of fragment.ports.filter(candidate => !candidate.connectedTo)) {
          const at = assembly.portPosition({ fragmentId: fragment.id, portId: entry.id })!;
          const others = assembly.fragments.flatMap(other => other.ports.filter(candidate => !candidate.connectedTo && candidate !== entry)
            .map(candidate => assembly.portPosition({ fragmentId: other.id, portId: candidate.id })!));
          expect(assembly.hitTestOpenPort(at.x, at.y)).toEqual({ fragmentId: fragment.id, portId: entry.id });
          // From 7.9 px off, only where no other valence is nearer.
          const off = { x: at.x + 7.9, y: at.y };
          if (others.every(point => Math.hypot(point.x - off.x, point.y - off.y) > 7.9)) {
            expect(assembly.hitTestOpenPort(off.x, off.y), "7.9 px off").toEqual({ fragmentId: fragment.id, portId: entry.id });
          }
        }
      }
      // The joined bond is hit at its midpoint, and each card at its centre.
      const [bond] = assembly.joinedBonds();
      const a = assembly.atomPosition(bond.port.hostAtomId)!;
      const b = assembly.atomPosition(bond.otherPort.hostAtomId)!;
      expect(assembly.hitTestJoinedBond((a.x + b.x) / 2, (a.y + b.y) / 2)?.fragAId).toBe(bond.fragment.id);
      for (const cluster of assembly.clusters()) {
        const box = assembly.cardBox(cluster);
        const hit = assembly.hitTestCluster((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2);
        expect(hit !== null && cluster.has(hit)).toBe(true);
      }
      // A drag moves a card by exactly the pointer's movement on screen.
      const before = assembly.cardBox(assembly.cluster(3));
      assembly.moveCluster(3, 13, 7);
      const after = assembly.cardBox(assembly.cluster(3));
      expect(after.minX - before.minX).toBeCloseTo(13, 6);
      expect(after.minY - before.minY).toBeCloseTo(7, 6);
    });
  }
});
