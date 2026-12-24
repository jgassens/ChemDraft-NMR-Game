import { describe, expect, it } from "vitest";
import { moleculeLayoutLabelBoxes } from "@chemdraft/layout-engine";
import { type Box, FragmentAssembly, LABEL_PAD } from "./assembly";
import { DEAL_GAP, DEAL_MARGIN, dealCards, type DealSize } from "./fragmentDeal";
import { fragmentsForProblem, templateFromSmiles } from "./fragments";
import { FRAGMENT_TOOLBAR_SIZE, fragmentPageLayout } from "./fragmentLayout";
import { LEVELS } from "./levels";
import { pageAt } from "./testMolecules";

const EPS = 1e-6;
const overlap = (a: Box, b: Box, gap = 0) =>
  a.minX < b.maxX + gap - EPS && b.minX < a.maxX + gap - EPS && a.minY < b.maxY + gap - EPS && b.minY < a.maxY + gap - EPS;

/** Cards of the sizes fragments have (a CH3, a ring, a carbonyl ...), cycled. */
const SIZES: DealSize[] = [
  { width: 106, height: 76 }, { width: 124, height: 76 }, { width: 210, height: 190 }, { width: 124, height: 116 },
  { width: 92, height: 92 }, { width: 150, height: 76 }, { width: 106, height: 76 }
];
const cards = (count: number, first = 0) => Array.from({ length: count }, (_, i) => SIZES[(i + first) % SIZES.length]);

const VIEWS = [
  { width: 160, height: 140 }, // the least fragmentLayout gives
  { width: 359, height: 149 }, // a phone
  { width: 788, height: 263 }, // his 960 x 660 page
  { width: 1480, height: 380 }, // a desktop window
  { width: 3500, height: 1500 } // a 4K monitor
];

function expectSound(cardSizes: readonly DealSize[], width: number, height: number) {
  const label = `${cardSizes.length} cards in ${width} x ${height}`;
  const deal = dealCards(cardSizes, width, height);
  expect(deal.scale, label).toBeGreaterThan(0);
  expect(deal.scale, label).toBeLessThanOrEqual(1);
  expect(deal.boxes, label).toHaveLength(cardSizes.length);
  deal.boxes.forEach((box, i) => {
    // Every card wholly inside the viewport, at its size at the deal's scale.
    expect(box.minX, label).toBeGreaterThanOrEqual(DEAL_MARGIN - EPS);
    expect(box.minY, label).toBeGreaterThanOrEqual(DEAL_MARGIN - EPS);
    expect(box.maxX, label).toBeLessThanOrEqual(width - DEAL_MARGIN + EPS);
    expect(box.maxY, label).toBeLessThanOrEqual(height - DEAL_MARGIN + EPS);
    expect(box.maxX - box.minX, label).toBeCloseTo(cardSizes[i].width * deal.scale, 6);
    expect(box.maxY - box.minY, label).toBeCloseTo(cardSizes[i].height * deal.scale, 6);
    // No two cards overlap, nor come closer than the gap.
    for (let j = 0; j < i; j++) expect(overlap(box, deal.boxes[j], DEAL_GAP * deal.scale), `${label}: cards ${j} and ${i}`).toBe(false);
  });
  // The deal as a whole centred in the viewport: no card is special.
  const all = dealBounds(deal.boxes);
  expect((all.minX + all.maxX) / 2, label).toBeCloseTo(width / 2, 6);
  expect((all.minY + all.maxY) / 2, label).toBeCloseTo(height / 2, 6);
  return deal;
}

/** The box around every card. */
function dealBounds(boxes: readonly Box[]): Box {
  return {
    minX: Math.min(...boxes.map(box => box.minX)), minY: Math.min(...boxes.map(box => box.minY)),
    maxX: Math.max(...boxes.map(box => box.maxX)), maxY: Math.max(...boxes.map(box => box.maxY))
  };
}

describe("dealCards: every card together, centred, none of them special", () => {
  it("never overlaps and keeps every card inside the viewport, for 3 to 12 cards in small and large viewports", () => {
    for (const view of VIEWS) {
      for (let count = 3; count <= 12; count++) {
        for (const first of [0, 2]) expectSound(cards(count, first), view.width, view.height);
      }
    }
  });

  it("deals at full size when the cards fit, and scales down only when they do not", () => {
    expect(expectSound(cards(12), 3500, 1500).scale).toBe(1);
    expect(expectSound(cards(3), 1480, 380).scale).toBe(1);
    const small = expectSound(cards(12), 359, 149);
    expect(small.scale).toBeLessThan(1);
    // Not needlessly small: a deal at a noticeably larger scale would not fit the viewport's area.
    const area = cards(12).reduce((sum, card) => sum + card.width * card.height, 0);
    expect(small.scale).toBeLessThanOrEqual(Math.sqrt((359 * 149) / area) + EPS);
    expect(small.scale).toBeGreaterThan(0.15);
  });

  it("spreads the cards out on both sides of the centre, not in one row off to the right", () => {
    const deal = expectSound(cards(8), 1480, 380);
    const cx = 1480 / 2;
    expect(deal.centres.some(centre => centre.x < cx - 106)).toBe(true);
    expect(deal.centres.some(centre => centre.x > cx + 106)).toBe(true);
    // In a tall viewport the ring closes above and below as well.
    const tall = expectSound(cards(8), 1200, 1000);
    expect(tall.centres.some(centre => centre.y < 500 - 76)).toBe(true);
    expect(tall.centres.some(centre => centre.y > 500 + 76)).toBe(true);
  });

  it("gives no card a place for being first: the same cards in another order are dealt to the same places", () => {
    const sizes = [{ width: 106, height: 76 }, { width: 210, height: 190 }, { width: 124, height: 116 }, { width: 150, height: 76 }];
    for (const view of VIEWS) {
      const deal = expectSound(sizes, view.width, view.height);
      const order = [2, 0, 3, 1];
      const other = expectSound(order.map(i => sizes[i]), view.width, view.height);
      expect(other.scale).toBeCloseTo(deal.scale, 12);
      order.forEach((i, k) => {
        expect(other.centres[k].x, `${view.width} x ${view.height} card ${i}`).toBeCloseTo(deal.centres[i].x, 6);
        expect(other.centres[k].y, `${view.width} x ${view.height} card ${i}`).toBeCloseTo(deal.centres[i].y, 6);
      });
    }
    // No reserve around any card: two cards side by side just the gap apart fit at full size.
    const two = expectSound([{ width: 100, height: 60 }, { width: 100, height: 60 }], 2 * DEAL_MARGIN + 216, 2 * DEAL_MARGIN + 60);
    expect(two.scale).toBe(1);
  });

  it("deals a grid, never a stack, when even the smallest ring does not fit (a card far wider than the rest)", () => {
    const expectGrid = (sizes: readonly DealSize[], width: number, height: number, inside: boolean) => {
      const deal = dealCards(sizes, width, height);
      const label = `${sizes.length} cards in ${width} x ${height}`;
      expect(deal.scale, label).toBeGreaterThan(0);
      deal.boxes.forEach((box, i) => {
        expect(box.maxX - box.minX, label).toBeCloseTo(sizes[i].width * deal.scale, 9);
        expect(box.maxY - box.minY, label).toBeCloseTo(sizes[i].height * deal.scale, 9);
        expect(box.minX, label).toBeGreaterThanOrEqual(DEAL_MARGIN - EPS);
        expect(box.minY, label).toBeGreaterThanOrEqual(DEAL_MARGIN - EPS);
        if (inside) {
          expect(box.maxX, label).toBeLessThanOrEqual(width - DEAL_MARGIN + EPS);
          expect(box.maxY, label).toBeLessThanOrEqual(height - DEAL_MARGIN + EPS);
        }
        for (let j = 0; j < i; j++) expect(overlap(box, deal.boxes[j]), `${label}: cards ${j} and ${i}`).toBe(false);
      });
      expect(new Set(deal.centres.map(c => `${c.x},${c.y}`)).size, label).toBe(sizes.length);
      return deal;
    };
    // Twelve CH3 cards and a 240-carbon chain, as the assembly measures them, in the least viewport.
    const methyl = { width: 105.1744, height: 75.25 };
    const chain = { width: 8024.7335, height: 75.25 };
    const sizes = [...Array.from({ length: 12 }, () => methyl), chain];
    const deal = expectGrid(sizes, 160, 140, true);
    expect(deal.scale).toBeLessThan(0.02);
    expectGrid([chain, ...Array.from({ length: 12 }, () => methyl)], 160, 140, true);
    // No room inside the margins at all: still a grid, row by row, which the viewport scrolls over.
    expectGrid(sizes, 6, 6, false);
    expectGrid(sizes, 0, 0, false);
  });

  it("deals every problem on a phone at a scale its cards can be read at", () => {
    const view = pageAt(375, 667).view;
    const problems = LEVELS.flatMap(level => level.problems);
    expect(problems).toHaveLength(60);
    for (const problem of problems) {
      const assembly = new FragmentAssembly();
      assembly.load(fragmentsForProblem(problem), view);
      expect(assembly.scale, problem.name).toBeGreaterThan(0.4);
      expect(assembly.scale, problem.name).toBeLessThanOrEqual(1);
    }
  });

  it("deals cards of the same area in the order given, however the float noise in their sizes falls", () => {
    // A CH2 and an O card measured to the same area but for ~1e-13 px of float noise, either way round.
    const primary = { width: 106, height: 76 };
    const a = { width: 92, height: 92 };
    const b = { width: 92 + 1e-13, height: 92 };
    const c = { width: 92 - 1e-13, height: 92 };
    for (const [width, height] of [[788, 263], [359, 149]]) {
      const one = dealCards([primary, a, b, a], width, height);
      const other = dealCards([primary, a, c, a], width, height);
      one.centres.forEach((centre, i) => {
        expect(other.centres[i].x, `${width} x ${height} card ${i}`).toBeCloseTo(centre.x, 6);
        expect(other.centres[i].y, `${width} x ${height} card ${i}`).toBeCloseTo(centre.y, 6);
      });
    }
  });

  it("deals nothing for no cards and one card at the centre", () => {
    expect(dealCards([], 500, 300)).toEqual({ scale: 1, centres: [], boxes: [] });
    const one = expectSound([{ width: 100, height: 60 }], 500, 300);
    expect(one.boxes[0]).toEqual({ minX: 200, minY: 120, maxX: 300, maxY: 180 });
    const edge = expectSound([{ width: 100, height: 60 }], 108, 68);
    expect(edge.scale).toBe(1);
    expect(edge.boxes[0]).toEqual({ minX: 4, minY: 4, maxX: 104, maxY: 64 });
  });
});

describe("a sideways-phone deal", () => {
  it.each([280, 326])("fits and scales every card in the board at 750 x %i", height => {
    const layout = fragmentPageLayout({
      width: 750, height: height - 44, landscapePhone: true,
      toolbar: FRAGMENT_TOOLBAR_SIZE.landscapePhone, modeSwitch: { width: 142, height: 30 }, hud: { width: 0, height: 0 }, spectrumHeight: 315
    });
    const width = layout.viewport.maxX - layout.viewport.minX;
    const boardHeight = layout.viewport.maxY - layout.viewport.minY;
    const deal = expectSound(cards(12), width, boardHeight);
    expect(deal.scale).toBeGreaterThan(0.15);
    expect(deal.scale).toBeLessThan(1);
    const assembly = new FragmentAssembly();
    assembly.load(Array.from({ length: 12 }, () => templateFromSmiles("CH3", "C*")), {
      width, height: boardHeight, pageLeft: layout.viewport.minX, pageTop: layout.viewport.minY, pageWidth: 750
    });
    expect(assembly.zoom).toBeCloseTo(1.75 * assembly.scale, 9);
    expect(assembly.badgeRadius).toBeCloseTo(11 * assembly.scale, 9);
    expectInViewForTest(assembly, width, boardHeight);
  });
});

function expectInViewForTest(assembly: FragmentAssembly, width: number, height: number) {
  for (const molecule of assembly.molecules) {
    const box = assembly.containerBox(molecule.id);
    expect(box.minX).toBeGreaterThanOrEqual(DEAL_MARGIN - EPS);
    expect(box.minY).toBeGreaterThanOrEqual(DEAL_MARGIN - EPS);
    expect(box.maxX).toBeLessThanOrEqual(width - DEAL_MARGIN + EPS);
    expect(box.maxY).toBeLessThanOrEqual(height - DEAL_MARGIN + EPS);
  }
}

describe("a fresh deal in the fragment world", () => {
  const problems = LEVELS.flatMap(level => level.problems);
  const level5 = LEVELS[4].problems;

  const expectInView = (assembly: FragmentAssembly, view: { width: number; height: number }, label: string) => {
    const boxes = assembly.molecules.map(molecule => assembly.containerBox(molecule.id));
    boxes.forEach((box, i) => {
      expect(box.minX, label).toBeGreaterThanOrEqual(DEAL_MARGIN - 1e-3);
      expect(box.minY, label).toBeGreaterThanOrEqual(DEAL_MARGIN - 1e-3);
      expect(box.maxX, label).toBeLessThanOrEqual(view.width - DEAL_MARGIN + 1e-3);
      expect(box.maxY, label).toBeLessThanOrEqual(view.height - DEAL_MARGIN + 1e-3);
      for (let j = 0; j < i; j++) expect(overlap(box, boxes[j]), `${label}: ${j} and ${i}`).toBe(false);
    });
    expect(assembly.worldSize(view), label).toEqual({ width: Math.ceil(view.width), height: Math.ceil(view.height) });
    // Every card together, centred in the viewport.
    const all = dealBounds(boxes);
    expect((all.minX + all.maxX) / 2, label).toBeCloseTo(view.width / 2, 3);
    expect((all.minY + all.maxY) / 2, label).toBeCloseTo(view.height / 2, 3);
  };

  it("deals every level 5 problem inside the viewport, all cards centred together, at a phone and a desktop size", () => {
    for (const view of [pageAt(375, 667).view, pageAt(1280, 800).view, pageAt(2560, 1300).view]) {
      for (const problem of level5) {
        const assembly = new FragmentAssembly();
        assembly.load(fragmentsForProblem(problem), view);
        expectInView(assembly, view, `${problem.name} in ${view.width} x ${view.height}`);
      }
    }
  });

  it("scales the drawing, the card padding and the badges together when it scales the world down", () => {
    const view = pageAt(375, 667).view;
    const assembly = new FragmentAssembly();
    assembly.load(Array.from({ length: 12 }, () => templateFromSmiles("CH3", "C*")), view);
    expect(assembly.scale).toBeLessThan(1);
    expect(assembly.zoom).toBeCloseTo(1.75 * assembly.scale, 9);
    expect(assembly.clusterPad).toBeCloseTo(28 * assembly.scale, 9);
    expect(assembly.badgeRadius).toBeCloseTo(11 * assembly.scale, 9);
    expectInView(assembly, view, "12 CH3");
  });

  it("deals twelve CH3 and a 240-carbon distractor into the least viewport without stacking them", () => {
    const view = { width: 160, height: 140, pageLeft: 0, pageTop: 0, pageWidth: 160 };
    const assembly = new FragmentAssembly();
    assembly.load([...Array.from({ length: 12 }, () => templateFromSmiles("CH3", "C*")), templateFromSmiles("C240", "C".repeat(240))], view);
    const boxes = assembly.molecules.map(molecule => assembly.containerBox(molecule.id));
    expect(boxes).toHaveLength(13);
    boxes.forEach((box, i) => {
      expect(box.minX).toBeGreaterThanOrEqual(DEAL_MARGIN - 1e-3);
      expect(box.minY).toBeGreaterThanOrEqual(DEAL_MARGIN - 1e-3);
      expect(box.maxX).toBeLessThanOrEqual(view.width - DEAL_MARGIN + 1e-3);
      expect(box.maxY).toBeLessThanOrEqual(view.height - DEAL_MARGIN + 1e-3);
      for (let j = 0; j < i; j++) expect(overlap(box, boxes[j]), `${j} and ${i}`).toBe(false);
    });
    expect(assembly.worldSize(view)).toEqual({ width: 160, height: 140 });
  });

  it("gives each card room around its atom labels (CH3 with its subscript)", () => {
    for (const problem of problems.slice(0, 20)) {
      const assembly = new FragmentAssembly();
      assembly.load(fragmentsForProblem(problem), pageAt(1280, 800).view);
      for (const molecule of assembly.molecules) {
        const card = assembly.containerBox(molecule.id);
        const pad = LABEL_PAD * assembly.scale;
        for (const label of moleculeLayoutLabelBoxes(molecule)) {
          const z = assembly.zoom;
          expect(label.x * z - card.minX, problem.name).toBeGreaterThanOrEqual(pad - 1e-6);
          expect(label.y * z - card.minY, problem.name).toBeGreaterThanOrEqual(pad - 1e-6);
          expect(card.maxX - (label.x + label.width) * z, problem.name).toBeGreaterThanOrEqual(pad - 1e-6);
          expect(card.maxY - (label.y + label.height) * z, problem.name).toBeGreaterThanOrEqual(pad - 1e-6);
        }
      }
    }
  });

  it("deals again for a new viewport size until the player moves, joins or breaks anything", () => {
    const wide = pageAt(1280, 800).view;
    const narrow = pageAt(375, 667).view;
    const ethylAcetate = fragmentsForProblem(problems.find(problem => problem.name === "Ethyl Acetate")!);

    const assembly = new FragmentAssembly();
    assembly.load(ethylAcetate, wide);
    expect(assembly.refit(narrow)).toBe(true);
    expectInView(assembly, narrow, "refit to narrow");
    expect(assembly.refit(wide)).toBe(true);
    expectInView(assembly, wide, "refit to wide");

    // Moved: never dealt again.
    assembly.moveCluster(2, 30, 0);
    const moved = assembly.document;
    expect(assembly.refit(narrow)).toBe(false);
    expect(assembly.document).toBe(moved);

    // Joined, and still after Undo takes the join back: never dealt again.
    const joined = new FragmentAssembly();
    joined.load(ethylAcetate, wide);
    expect(joined.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" }, wide)).toBe(true);
    expect(joined.refit(narrow)).toBe(false);
    expect(joined.undo()).toBe(true);
    expect(joined.refit(narrow)).toBe(false);

    // A drag that goes nowhere moves nothing, so the deal still follows the viewport.
    const still = new FragmentAssembly();
    still.load(ethylAcetate, wide);
    still.moveCluster(2, 0, 0);
    expect(still.refit(narrow)).toBe(true);

    // Nothing dealt: nothing to refit.
    const empty = new FragmentAssembly();
    empty.load([], wide);
    expect(empty.refit(narrow)).toBe(false);
  });
});

describe("a deal capped at a scale (the build area's tray)", () => {
  it("never deals above the cap, and deals as before without one", () => {
    const cards: DealSize[] = [{ width: 80, height: 60 }, { width: 60, height: 60 }, { width: 100, height: 40 }];
    expect(dealCards(cards, 800, 400)).toEqual(dealCards(cards, 800, 400, 1));
    expect(dealCards(cards, 800, 400).scale).toBe(1);
    const capped = dealCards(cards, 800, 400, 0.5);
    expect(capped.scale).toBeLessThanOrEqual(0.5);
    expect(capped.scale).toBeGreaterThan(0.45);
    for (let i = 0; i < capped.boxes.length; i++) {
      for (let j = i + 1; j < capped.boxes.length; j++) expect(overlap(capped.boxes[i], capped.boxes[j])).toBe(false);
    }
    expect(dealCards([], 800, 400, 0.5).scale).toBe(0.5);
  });
});
