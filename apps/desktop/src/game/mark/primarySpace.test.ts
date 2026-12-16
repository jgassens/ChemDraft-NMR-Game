// @vitest-environment jsdom
/**
 * The primary card's own space (fragmentDeal.ts PRIMARY_MARGIN) and the build zone fragmentCanvas.ts draws in
 * it: the co-author asked for the primary structure to stand apart, in a 'special' space.
 */
import { describe, expect, it, vi } from "vitest";
import { type Box, FragmentAssembly, type FragmentView } from "./assembly";
import { renderFragmentCanvas } from "./fragmentCanvas";
import { DEAL_GAP, DEAL_MARGIN, dealCards, type DealSize, MIN_PRIMARY_MARGIN, PRIMARY_MARGIN, primaryMargin } from "./fragmentDeal";
import { fragmentsForProblem, templateFromSmiles } from "./fragments";
import { LEVELS } from "./levels";
import { fakeContext2d } from "./testContext2d";

const EPS = 1e-6;
const overlap = (a: Box, b: Box, gap = 0) =>
  a.minX < b.maxX + gap - EPS && b.minX < a.maxX + gap - EPS && a.minY < b.maxY + gap - EPS && b.minY < a.maxY + gap - EPS;

const SIZES: DealSize[] = [
  { width: 106, height: 76 }, { width: 124, height: 76 }, { width: 210, height: 190 }, { width: 124, height: 116 },
  { width: 92, height: 92 }, { width: 150, height: 76 }, { width: 106, height: 76 }
];
const cards = (count: number, first = 0) => Array.from({ length: count }, (_, i) => SIZES[(i + first) % SIZES.length]);
const VIEWS = [{ width: 1024, height: 700 }, { width: 1440, height: 900 }];
const view = (width: number, height: number): FragmentView => ({ width, height, pageLeft: 0, pageTop: 0, pageWidth: width });

function expectPrimarySpace(boxes: readonly Box[], width: number, height: number, margin: number, label: string) {
  boxes.forEach((box, i) => {
    expect(box.minX, label).toBeGreaterThanOrEqual(DEAL_MARGIN - 1e-3);
    expect(box.minY, label).toBeGreaterThanOrEqual(DEAL_MARGIN - 1e-3);
    expect(box.maxX, label).toBeLessThanOrEqual(width - DEAL_MARGIN + 1e-3);
    expect(box.maxY, label).toBeLessThanOrEqual(height - DEAL_MARGIN + 1e-3);
    for (let j = 1; j < i; j++) expect(overlap(box, boxes[j]), `${label}: cards ${j} and ${i}`).toBe(false);
    if (i > 0) expect(overlap(box, boxes[0], margin - 1e-3), `${label}: card ${i} within ${margin} px of the primary`).toBe(false);
  });
}

describe("the primary card's space", () => {
  it("keeps every other card at least the primary margin from the primary card, all inside the viewport", () => {
    for (const { width, height } of VIEWS) {
      for (let count = 6; count <= 12; count++) {
        for (const first of [0, 2, 5]) {
          const label = `${count} cards from ${first} in ${width} x ${height}`;
          const deal = dealCards(cards(count, first), width, height);
          expect(deal.boxes, label).toHaveLength(count);
          const margin = primaryMargin(deal.scale);
          expect(margin, label).toBeGreaterThanOrEqual(MIN_PRIMARY_MARGIN);
          expect(margin, label).toBeGreaterThan(DEAL_GAP * deal.scale);
          expectPrimarySpace(deal.boxes, width, height, margin, label);
          // Ordinary cards may still sit at the ordinary gap from each other.
          for (let i = 1; i < count; i++) for (let j = 1; j < i; j++) expect(overlap(deal.boxes[i], deal.boxes[j], DEAL_GAP * deal.scale), label).toBe(false);
          expect(deal.centres[0].x, label).toBeCloseTo(width / 2, 6);
          expect(deal.centres[0].y, label).toBeCloseTo(height / 2, 6);
        }
      }
    }
  });

  it("deals at full size with the full 48 px margin when the cards fit", () => {
    for (const { width, height } of VIEWS) {
      const deal = dealCards(cards(6), width, height);
      expect(deal.scale).toBe(1);
      expectPrimarySpace(deal.boxes, width, height, PRIMARY_MARGIN, `6 cards in ${width} x ${height}`);
    }
  });

  it("leaves the space around the primary cluster in a real fresh deal of every level 5 problem", () => {
    for (const { width, height } of VIEWS) {
      for (const problem of LEVELS[4].problems) {
        const assembly = new FragmentAssembly();
        assembly.load(fragmentsForProblem(problem), view(width, height));
        const primary = assembly.objectOfFragment(0)!;
        const others = assembly.molecules.map(molecule => molecule.id).filter(id => id !== primary);
        const boxes = [primary, ...others].map(id => assembly.containerBox(id));
        expectPrimarySpace(boxes, width, height, primaryMargin(assembly.scale), `${problem.name} in ${width} x ${height}`);
      }
    }
  });
});

describe("the build zone", () => {
  const draw = (assembly: FragmentAssembly) => {
    const recorder = fakeContext2d();
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "getContext").mockReturnValue(recorder.context as never);
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 1024, height: 700, right: 1024, bottom: 700, x: 0, y: 0, toJSON: () => ({}) });
    renderFragmentCanvas(canvas, assembly, { selectedPort: null, hoverPort: null, breakBondMode: false, hoverJoinedBond: null, matched: false },
      { viewport: { minX: 0, minY: 0, maxX: 1024, maxY: 700 }, scroll: { x: 0, y: 0 } });
    return recorder.calls;
  };

  it("is drawn under the cards, a little larger than the primary card, labelled 'Build here' above it", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH3", "C*"), templateFromSmiles("CH2", "C(*)*"), templateFromSmiles("CH3", "C*")], view(1024, 700));
    const calls = draw(assembly);
    const rects = calls.filter(call => call.name === "roundRect").map(call => call.args as number[]);
    // The zone, then one card per cluster.
    expect(rects).toHaveLength(1 + assembly.clusters().length);
    const card = assembly.cardBox(assembly.clusters()[0]);
    const [x, y, w, h] = rects[0];
    expect(x).toBeLessThan(card.minX);
    expect(y).toBeLessThan(card.minY);
    expect(x + w).toBeGreaterThan(card.maxX);
    expect(y + h).toBeGreaterThan(card.maxY);
    expect(rects[1]).toEqual([card.minX, card.minY, card.maxX - card.minX, card.maxY - card.minY, expect.any(Number)]);
    // Inside the deal's margin, so no other card sits on it.
    for (const other of assembly.clusters().slice(1)) {
      expect(overlap({ minX: x, minY: y, maxX: x + w, maxY: y + h }, assembly.cardBox(other))).toBe(false);
    }
    const label = calls.find(call => call.name === "fillText" && call.args[0] === "Build here");
    expect(label).toBeDefined();
    expect(label!.args[2] as number).toBeLessThan(y);
  });

  it("follows the primary cluster when it moves", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH3", "C*"), templateFromSmiles("CH3", "C*")], view(1024, 700));
    const before = draw(assembly).find(call => call.name === "roundRect")!.args as number[];
    // Away from the other card, so its padding stays the same.
    const [primary, other] = assembly.clusters().map(cluster => assembly.cardBox(cluster));
    const dx = other.minX > primary.minX ? -40 : 40;
    assembly.moveCluster(0, dx, -20);
    const after = draw(assembly).find(call => call.name === "roundRect")!.args as number[];
    expect(after[0] - before[0]).toBeCloseTo(dx, 6);
    expect(after[1] - before[1]).toBeCloseTo(-20, 6);
  });

  it("is gone once every piece is joined into one molecule", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH3", "C*"), templateFromSmiles("CH3", "C*")], view(1024, 700));
    expect(assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" }, view(1024, 700))).toBe(true);
    const calls = draw(assembly);
    expect(calls.some(call => call.name === "fillText" && call.args[0] === "Build here")).toBe(false);
    expect(calls.filter(call => call.name === "roundRect")).toHaveLength(1);
  });
});
