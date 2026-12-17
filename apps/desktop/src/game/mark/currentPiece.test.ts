// @vitest-environment jsdom
/**
 * Fragments mode with no starting structure: any open valence joins any other, a suggested start changes no
 * joining rule, and what is predicted, checked and carried is the current piece, the one the player last joined into, broke, dragged or
 * tapped. On a join the larger piece stays where it is and the smaller moves to it; on a break the larger part
 * stays (and is the current piece) and the smaller moves off. No build zone is drawn.
 */
import { describe, expect, it, vi } from "vitest";
import { type Box, FragmentAssembly, type PortRef } from "./assembly";
import { renderFragmentCanvas } from "./fragmentCanvas";
import { fragmentsForProblem, templateFromSmiles } from "./fragments";
import { LEVELS } from "./levels";
import { elementCounts, formulaFromCounts } from "./molecule";
import { isSolved } from "./solved";
import { suggestedStartFragment } from "./suggestedStart";
import { fakeContext2d } from "./testContext2d";
import { assembledRead, assembledStructure, pageAt } from "./testMolecules";

const area = pageAt(1280, 800).view;
const port = (fragmentId: number, index: number): PortRef => ({ fragmentId, portId: `port-${fragmentId}-${index}` });
const formula = (assembly: FragmentAssembly) => formulaFromCounts(elementCounts(assembledRead(assembly).molecule));
const centre = (box: Box) => ({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 });
const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
/** Mark's Ethyl Acetate set: 0 CH3*, 1 *CH2*, 2 *O*, 3 *C(=O)*, 4 CH3*. */
const ethylAcetate = () => {
  const assembly = new FragmentAssembly();
  const problem = LEVELS[0].problems[0];
  const templates = fragmentsForProblem(problem);
  assembly.load(templates, area, suggestedStartFragment(problem, templates));
  return assembly;
};

describe("the current piece", () => {
  it("is none after a deal: nothing is read, predicted or checked until the player acts", () => {
    const assembly = ethylAcetate();
    expect(assembly.current).toBeNull();
    expect(assembly.currentCluster()).toBeNull();
    expect(assembly.structureGraph()).toBeNull();
    expect(assembledRead(assembly).status).toBe("empty");
    expect(assembly.currentHasJoin()).toBe(false);
    expect(assembly.openValencesOnCurrent()).toBe(0);
    expect(assembly.unusedFragments()).toBe(5);
  });

  it("follows each join: card to card, then piece to piece", () => {
    const assembly = ethylAcetate();
    expect(assembly.join(port(1, 0), port(3, 0), area)).toBe(true);
    expect(assembly.currentCluster()).toEqual(new Set([1, 3]));
    expect(assembly.currentHasJoin()).toBe(true);
    expect(assembly.join(port(2, 0), port(4, 0), area)).toBe(true);
    expect(assembly.currentCluster()).toEqual(new Set([2, 4]));
    expect(formula(assembly)).toBe("CH4O");
    expect(assembly.join(port(1, 1), port(2, 1), area)).toBe(true);
    expect(assembly.currentCluster()).toEqual(new Set([1, 2, 3, 4]));
  });

  it("is a tapped or dragged piece (makeCurrent) once something is joined, a bare hydrogen included", () => {
    const assembly = ethylAcetate();
    expect(assembly.join(port(1, 0), port(3, 0), area)).toBe(true);
    expect(assembly.makeCurrent(0)).toBe(true);
    expect(assembly.currentCluster()).toEqual(new Set([0]));
    expect(formula(assembly)).toBe("CH4");
    // The same piece again: no change.
    expect(assembly.makeCurrent(0)).toBe(false);
    expect(assembly.makeCurrent(3)).toBe(true);
    expect(assembly.currentCluster()).toEqual(new Set([1, 3]));

    const withHydrogen = new FragmentAssembly();
    withHydrogen.load([templateFromSmiles("C", "C(*)*"), templateFromSmiles("H", "[H]*"), templateFromSmiles("H", "[H]*")], area);
    // Before any join a tap changes nothing.
    expect(withHydrogen.makeCurrent(1)).toBe(false);
    expect(withHydrogen.current).toBeNull();
    // Two hydrogens joined: the piece the player made is current, with no structure.
    expect(withHydrogen.join(port(1, 0), port(2, 0), area)).toBe(true);
    expect(withHydrogen.currentCluster()).toEqual(new Set([1, 2]));
    expect(withHydrogen.structureGraph()).toBeNull();
    expect(withHydrogen.makeCurrent(0)).toBe(true);
    expect(withHydrogen.join(port(1, 0), port(2, 0), area)).toBe(false);
  });

  it("after a break is the larger part, which stayed in place; the smaller part moved off", () => {
    const assembly = ethylAcetate();
    // A piece without fragment 0: CH3(4)-O(2)-C(=O)(3)-CH2(1).
    expect(assembly.join(port(2, 0), port(4, 0), area)).toBe(true);
    expect(assembly.join(port(3, 0), port(2, 1), area)).toBe(true);
    expect(assembly.join(port(1, 0), port(3, 1), area)).toBe(true);
    expect(assembly.makeCurrent(0)).toBe(true);
    const bond = assembly.joinedBonds().find(({ fragment, other }) => new Set([fragment.id, other.id]).has(1) && new Set([fragment.id, other.id]).has(3))!;
    const stayed = assembly.atomPosition("f3a0")!;
    const moved = assembly.atomPosition("f1a0")!;
    // Break a Bond works anywhere, not only on a piece holding fragment 0.
    expect(assembly.breakBond(bond.fragment.id, bond.port.id, area)).toBe(true);
    expect(assembly.cluster(1)).toEqual(new Set([1]));
    expect(assembly.currentCluster()).toEqual(new Set([2, 3, 4]));
    expect(formula(assembly)).toBe("C2H4O2");
    expect(distance(assembly.atomPosition("f3a0")!, stayed)).toBeLessThan(1e-6);
    expect(distance(assembly.atomPosition("f1a0")!, moved)).toBeGreaterThan(1);
    // Undo puts back the piece and the current piece it had.
    expect(assembly.undo()).toBe(true);
    expect(assembly.currentCluster()).toEqual(new Set([0]));
  });

  it("after a break into equal parts is the part that held the current piece's fragment", () => {
    const assembly = ethylAcetate();
    // A join elsewhere, so a joined bond is left after the break (else no piece is current: predicting).
    expect(assembly.join(port(1, 0), port(3, 0), area)).toBe(true);
    expect(assembly.join(port(4, 0), port(0, 0), area)).toBe(true);
    const bond = assembly.joinedBonds().find(({ fragment, other }) => new Set([fragment.id, other.id]).has(0))!;
    // Ethane cut in two: one CH3 each side. The current fragment is 4 (the valence clicked first), so 4 stays.
    expect(assembly.current).toBe(4);
    expect(assembly.breakBond(0, bond.fragment.id === 0 ? bond.port.id : bond.otherPort.id, area)).toBe(true);
    expect(assembly.currentCluster()).toEqual(new Set([4]));
  });

  it("is a ring opened by Break a Bond, while a joined bond is left anywhere", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH3", "C*"), templateFromSmiles("chain", "*CCCCCC*"), templateFromSmiles("O", "O*"), templateFromSmiles("CH3", "C*")], area);
    expect(assembly.join(port(2, 0), port(3, 0), area)).toBe(true);
    expect(assembly.join(port(1, 0), port(1, 1), area)).toBe(true);
    expect(assembly.currentCluster()).toEqual(new Set([1]));
    expect(assembly.makeCurrent(0)).toBe(true);
    const ring = assembly.joinedBonds().find(({ fragment }) => fragment.id === 1)!;
    expect(assembly.breakBond(ring.fragment.id, ring.port.id, area)).toBe(true);
    expect(assembly.currentCluster()).toEqual(new Set([1]));
    expect(formula(assembly)).toBe("C6H14");
  });

  it("is none once a ring is opened and no joined bond is left (the empty trace again)", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH3", "C*"), templateFromSmiles("chain", "*CCCCCC*")], area);
    expect(assembly.join(port(1, 0), port(1, 1), area)).toBe(true);
    const [ring] = assembly.joinedBonds();
    expect(assembly.breakBond(ring.fragment.id, ring.port.id, area)).toBe(true);
    expect(assembly.current).toBeNull();
    expect(assembly.structureGraph()).toBeNull();
  });
});

describe("joins with no starting structure", () => {
  it("joins any two cards and any two pieces, including two unmarked cards first, and solves", () => {
    const assembly = ethylAcetate();
    expect(assembly.suggestedStart).toBe(3);
    // A three-card piece built from cards 1, 2, 3, then the lone card 0 joined to it.
    expect(assembly.join(port(1, 1), port(2, 0), area)).toBe(true);
    expect(assembly.join(port(2, 1), port(3, 0), area)).toBe(true);
    const big = centre(assembly.cardBox(assembly.cluster(1)));
    const small = centre(assembly.cardBox(assembly.cluster(0)));
    // The smaller piece's valence clicked first: the larger still stays.
    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
    const joined = centre(assembly.cardBox(assembly.cluster(1)));
    expect(assembly.cluster(1)).toEqual(new Set([0, 1, 2, 3]));
    expect(distance(joined, big)).toBeLessThan(distance(joined, small));
    // Piece to piece, then the last card: the answer.
    expect(assembly.join(port(3, 1), port(4, 0), area)).toBe(true);
    expect(assembly.currentCluster()).toEqual(new Set([0, 1, 2, 3, 4]));
    expect(isSolved("CCOC(C)=O", assembledStructure(assembly))).toBe(true);
    expect(assembly.unusedFragments()).toBe(0);
    expect(assembly.allPlacedSoundly()).toBe(true);
  });

  it("refuses only what the chemistry forces, on any piece (same atom, different bond orders)", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH2", "C(*)*"), templateFromSmiles("CH", "C(*)(*)*"), templateFromSmiles("CH=", "C(=*)*")], area);
    // Two loose cards, neither of them fragment 0: allowed.
    expect(assembly.join(port(1, 0), port(2, 1), area)).toBe(true);
    expect(assembly.notice).toBeNull();
    // Same atom, different orders, already bonded: refused with their notices.
    expect(assembly.join(port(1, 1), port(1, 2), area)).toBe(false);
    expect(assembly.notice).toMatch(/same atom/);
    expect(assembly.join(port(0, 0), port(2, 0), area)).toBe(false);
    expect(assembly.notice).toMatch(/different bond orders/);
    expect(assembly.join(port(1, 1), port(2, 0), area)).toBe(false);
    expect(assembly.notice).toMatch(/different bond orders/);
  });

  it("knows when no join is possible at all (the dead end's first condition)", () => {
    const stuck = new FragmentAssembly();
    stuck.load([templateFromSmiles("CC", "CC"), templateFromSmiles("O", "O*"), templateFromSmiles("C=", "C=*")], area);
    expect(stuck.canJoinAny()).toBe(false);
    const open = ethylAcetate();
    expect(open.canJoinAny()).toBe(true);
  });
});

describe("the suggested start and no build zone", () => {
  it("marks one card before the first join, then draws only plain cards: no dashed panel or 'Build here' label", () => {
    const assembly = ethylAcetate();
    const recorder = fakeContext2d();
    // The stroke style in force at each stroke (the recorder keeps only the calls).
    const strokes: unknown[] = [];
    const context = new Proxy(recorder.context, {
      get(target, key) {
        if (key === "stroke") return () => { strokes.push(Reflect.get(target, "strokeStyle")); };
        return Reflect.get(target, key);
      },
      set: (target, key, value) => Reflect.set(target, key, value)
    });
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "getContext").mockReturnValue(context as never);
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });
    const paint = () => {
      recorder.reset();
      strokes.length = 0;
      renderFragmentCanvas(canvas, assembly, { selectedPort: null, hoverPort: null, breakBondMode: false, hoverJoinedBond: null }, {
        viewport: { minX: 0, minY: 0, maxX: area.width, maxY: area.height }, scroll: { x: 0, y: 0 }
      });
    };

    paint();
    expect(recorder.calls.filter(call => call.name === "fillText" && call.args[0] === "Start here")).toHaveLength(1);
    expect(strokes.filter(style => style === "#4f46e5")).toHaveLength(1);
    expect(recorder.calls.filter(call => call.name === "setLineDash" && (call.args[0] as number[]).length > 0)).toEqual([]);

    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
    paint();
    expect(recorder.calls.filter(call => call.name === "fillText")).toEqual([]);
    expect(recorder.calls.filter(call => call.name === "setLineDash" && (call.args[0] as number[]).length > 0)).toEqual([]);
    expect(recorder.calls.filter(call => call.name === "roundRect")).toHaveLength(assembly.clusters().length);
    const cardStrokes = strokes.filter(style => style !== "rgba(203, 213, 225, 0.35)");
    expect(cardStrokes).toHaveLength(assembly.clusters().length);
    expect(new Set(cardStrokes).size).toBe(1);
  });
});
