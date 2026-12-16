import { describe, expect, it } from "vitest";
import { moleculeLayoutLabelBoxes } from "@chemdraft/layout-engine";
import { type Box, FragmentAssembly, LABEL_PAD } from "./assembly";
import { buildZoneReserve, DEAL_GAP, DEAL_MARGIN, dealCards, type DealSize, MIN_PRIMARY_MARGIN, PRIMARY_MARGIN, primaryMargin } from "./fragmentDeal";
import { fragmentsForProblem, templateFromSmiles } from "./fragments";
import { fragmentPageLayout } from "./fragmentLayout";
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
    // No two cards overlap, nor come closer than the gap (the primary margin is never narrower than the gap).
    for (let j = 0; j < i; j++) expect(overlap(box, deal.boxes[j], DEAL_GAP * deal.scale), `${label}: cards ${j} and ${i}`).toBe(false);
  });
  // The primary card at the centre.
  expect(deal.centres[0].x, label).toBeCloseTo(width / 2, 6);
  expect(deal.centres[0].y, label).toBeCloseTo(height / 2, 6);
  return deal;
}

describe("dealCards: the primary card at the centre, the others around it", () => {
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

  it("puts the others around the primary card on both sides, not in one row off to the right", () => {
    const deal = expectSound(cards(8), 1480, 380);
    const cx = 1480 / 2;
    const centres = deal.centres.slice(1);
    expect(centres.some(centre => centre.x < cx)).toBe(true);
    expect(centres.some(centre => centre.x > cx)).toBe(true);
    // In a tall viewport the ring closes above and below as well.
    const tall = expectSound(cards(8), 1200, 1000);
    expect(tall.centres.slice(1).some(centre => centre.y < 500 - 76)).toBe(true);
    expect(tall.centres.slice(1).some(centre => centre.y > 500 + 76)).toBe(true);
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
        // The primary card in a row of its own, the scaled primary margin clear around it.
        if (i > 0) expect(overlap(box, deal.boxes[0], PRIMARY_MARGIN * deal.scale), `${label}: card ${i} in the primary's space`).toBe(false);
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

  it("keeps the full primary margin, with its floor, when the cards fit with it at full size", () => {
    expect(primaryMargin(1)).toBe(PRIMARY_MARGIN);
    expect(primaryMargin(0.1)).toBe(MIN_PRIMARY_MARGIN);
    for (const view of [VIEWS[3], VIEWS[4]]) {
      for (let count = 2; count <= 12; count++) {
        const deal = expectSound(cards(count), view.width, view.height);
        deal.boxes.slice(1).forEach((box, i) =>
          expect(overlap(box, deal.boxes[0], primaryMargin(deal.scale) - 1e-3), `${count} cards in ${view.width} x ${view.height}: card ${i + 1}`).toBe(false));
      }
    }
  });

  it("prefers card size to the primary margin: the margin narrows with the cards rather than shrink them", () => {
    // Two 100 x 60 cards: the 32 px floor would fit only at a smaller scale. The widest margin that costs no
    // size may be an intermediate step (24 times the scale here) or the ordinary gap.
    const two = [{ width: 100, height: 60 }, { width: 100, height: 60 }];
    for (const [width, height, margin] of [[100, 60, 24], [78, 60, DEAL_GAP], [36, 36, DEAL_GAP]] as const) {
      const deal = expectSound(two, width, height);
      const label = `${width} x ${height}`;
      expect(deal.scale, label).toBeGreaterThan(0.1);
      expect(overlap(deal.boxes[1], deal.boxes[0], margin * deal.scale - 1e-3), label).toBe(false);
      if (margin > DEAL_GAP) expect(overlap(deal.boxes[1], deal.boxes[0], (margin + 1) * deal.scale), label).toBe(true);
    }
  });

  it("does not shrink a phone's deal for the primary margin or build zone: as large as before them, every problem", () => {
    // Each problem's scale at 375 x 667 with no primary margin or build-zone reserve, in bank order.
    const expected = [
      0.479540451288975, 0.491617474447698, 0.540360087662637, 0.568800092276460, 0.568800092276460,
      0.773780937500000, 0.598736939238379, 0.598736939238379, 0.491509226339743, 0.458719914041098,
      0.568800092276460, 0.500152268159587, 0.484804454743757, 0.530888829732735, 0.491509226339743,
      0.491509226339743, 0.494776539340484, 0.479540451288975, 0.529319579082945, 0.484580105836798,
      0.491617474447698, 0.526348752048501, 0.478642590833846, 0.484804454743757, 0.540360087662637,
      0.550472671672203, 0.484012597886584, 0.479007492560822, 0.524591271211960, 0.568800092276460,
      0.499069034899232, 0.540360087662637, 0.475442527947938, 0.498959972920121, 0.499069034899232,
      0.490506546655949, 0.528051141650792, 0.530888829732735, 0.535397759574488, 0.489498415646226,
      0.482179001052738, 0.477632021963928, 0.489319058174751, 0.484336642132947, 0.484804454743757,
      0.562950411299958, 0.479337881896450, 0.465707153068893, 0.517734478051949, 0.461014178818474,
      0.429057889871769, 0.489135612550949, 0.499036692938655, 0.465344872849597, 0.456934241392898,
      0.464249204844974, 0.446390983813294, 0.471133365313556, 0.453702802918806, 0.489135612550949
    ];
    const view = pageAt(375, 667).view;
    const problems = LEVELS.flatMap(level => level.problems);
    expect(problems).toHaveLength(60);
    problems.forEach((problem, index) => {
      const assembly = new FragmentAssembly();
      assembly.load(fragmentsForProblem(problem), view);
      expect(assembly.scale, problem.name).toBeCloseTo(expected[index], 12);
    });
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

  it("keeps room for the build zone and its label when it fits at the scale chosen without it", () => {
    for (const view of VIEWS.slice(2)) {
      for (let count = 2; count <= 12; count++) {
        const label = `${count} cards in ${view.width} x ${view.height}`;
        const deal = dealCards(cards(count), view.width, view.height);
        const reserve = buildZoneReserve(deal.scale);
        const primary = deal.boxes[0];
        expect(primary.minX, label).toBeGreaterThanOrEqual(DEAL_MARGIN + reserve.x - EPS);
        expect(primary.minY, label).toBeGreaterThanOrEqual(DEAL_MARGIN + reserve.y - EPS);
        expect(primary.maxX, label).toBeLessThanOrEqual(view.width - DEAL_MARGIN - reserve.x + EPS);
        expect(primary.maxY, label).toBeLessThanOrEqual(view.height - DEAL_MARGIN - reserve.y + EPS);
      }
    }
  });

  it("never shrinks cards for the build-zone reserve in a short viewport, even with the primary against DEAL_MARGIN", () => {
    const problem = LEVELS.flatMap(level => level.problems).find(p => p.name === "Methyl Salicylate")!;
    for (const [width, height, scale] of [[1104, 141, 1], [668, 140, 0.942857142857143]] as const) {
      const assembly = new FragmentAssembly();
      assembly.load(fragmentsForProblem(problem), { width, height, pageLeft: 0, pageTop: 0, pageWidth: width });
      expect(assembly.scale, `${width} x ${height}`).toBeCloseTo(scale, 12);
      const primary = assembly.containerBox(assembly.objectOfFragment(0)!);
      expect(primary.minY).toBeGreaterThanOrEqual(DEAL_MARGIN - EPS);
      expect(primary.maxY).toBeLessThanOrEqual(height - DEAL_MARGIN + EPS);
      if (scale === 1) {
        expect(primary.minY).toBeCloseTo(DEAL_MARGIN, 6);
        expect(primary.maxY).toBeCloseTo(height - DEAL_MARGIN, 6);
      }
    }
  });

  it("deals nothing for no cards and one card at the centre, with no build-zone reserve", () => {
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
      toolbar: { width: 44, height: 126 }, modeSwitch: { width: 142, height: 30 }, hud: { width: 0, height: 0 }, spectrumHeight: 315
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
    const primary = assembly.containerBox(assembly.objectOfFragment(0)!);
    expect((primary.minX + primary.maxX) / 2, label).toBeCloseTo(view.width / 2, 3);
    expect((primary.minY + primary.maxY) / 2, label).toBeCloseTo(view.height / 2, 3);
  };

  it("deals every level 5 problem inside the viewport, primary centred, at a phone and a desktop size", () => {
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
