// @vitest-environment jsdom
/**
 * The build zone fragmentCanvas.ts draws around the primary cluster: it stays inside the visible client area with
 * its 'Build here' label where it fits (a fresh deal keeps room when that costs no card size), never reaches another card in a
 * fresh deal, stays (under the cards) while a card is brought over to attach, and follows the match itself: shown
 * until the problem is matched, open valences or not, and gone once it is, distractors or open valences left.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Box, FragmentAssembly, type FragmentView } from "./assembly";
import { BUILD_ZONE_LABEL, renderFragmentCanvas } from "./fragmentCanvas";
import { buildZoneLabelSize } from "./fragmentDeal";
import { fragmentsForProblem, templateFromSmiles } from "./fragments";
import { LEVELS } from "./levels";
import { fakeContext2d } from "./testContext2d";

const EPS = 1e-6;
const overlap = (a: Box, b: Box) => a.minX < b.maxX - EPS && b.minX < a.maxX - EPS && a.minY < b.maxY - EPS && b.minY < a.maxY - EPS;
const view = (width: number, height: number): FragmentView => ({ width, height, pageLeft: 0, pageTop: 0, pageWidth: width });

interface Drawn {
  zone: Box | null;
  label: Box | null;
  /** The label is drawn over the cards (after every card's round rectangle). */
  labelOverCards: boolean;
}

/** Draw `assembly` through a `width` x `height` viewport scrolled to `scroll`; the zone and its label, in world coordinates. */
function draw(assembly: FragmentAssembly, width: number, height: number, scroll = { x: 0, y: 0 }, matched = false,
  client?: { width: number; height: number }): Drawn {
  const recorder = fakeContext2d();
  const canvas = document.createElement("canvas");
  vi.spyOn(canvas, "getContext").mockReturnValue(recorder.context as never);
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}) });
  renderFragmentCanvas(canvas, assembly, { selectedPort: null, hoverPort: null, breakBondMode: false, hoverJoinedBond: null, matched },
    { viewport: { minX: 0, minY: 0, maxX: width, maxY: height }, clientWidth: client?.width ?? 0, clientHeight: client?.height ?? 0, scroll });
  const rects = recorder.calls.map((call, index) => ({ call, index })).filter(({ call }) => call.name === "roundRect");
  const labelIndex = recorder.calls.findIndex(call => call.name === "fillText" && call.args[0] === BUILD_ZONE_LABEL);
  const clusters = assembly.clusters().length;
  // The zone, when drawn, is the round rectangle before the cards'.
  const zoneRect = rects.length === clusters + 1 ? rects[0].call.args as number[] : null;
  const zone = zoneRect ? { minX: zoneRect[0], minY: zoneRect[1], maxX: zoneRect[0] + zoneRect[2], maxY: zoneRect[1] + zoneRect[3] } : null;
  let label: Box | null = null;
  if (labelIndex >= 0) {
    const [, x, y] = recorder.calls[labelIndex].args as [string, number, number];
    const size = buildZoneLabelSize(assembly.scale);
    label = { minX: x, minY: y, maxX: x + BUILD_ZONE_LABEL.length * size * 0.6, maxY: y + size };
  }
  return { zone, label, labelOverCards: labelIndex > (rects.at(-1)?.index ?? -1) };
}

const inside = (box: Box, outer: Box, label: string) => {
  expect(box.minX, label).toBeGreaterThanOrEqual(outer.minX - 1e-6);
  expect(box.minY, label).toBeGreaterThanOrEqual(outer.minY - 1e-6);
  expect(box.maxX, label).toBeLessThanOrEqual(outer.maxX + 1e-6);
  expect(box.maxY, label).toBeLessThanOrEqual(outer.maxY + 1e-6);
};

const otherCards = (assembly: FragmentAssembly) =>
  assembly.clusters().filter(cluster => !assembly.isAnchored(cluster)).map(cluster => assembly.cardBox(cluster));

afterEach(() => vi.restoreAllMocks());

describe("the build zone in the visible viewport", () => {
  it("keeps full-size cards in a short viewport, draws 'Build here' above the panel only where it fits", () => {
    const problem = LEVELS.flatMap(level => level.problems).find(p => p.name === "Methyl Salicylate")!;
    for (const [width, height] of [[1104, 141], [668, 140], [1024, 180], [1024, 200], [1024, 240], [788, 263], [1024, 600]]) {
      const label = `Methyl Salicylate in ${width} x ${height}`;
      const assembly = new FragmentAssembly();
      assembly.load(fragmentsForProblem(problem), view(width, height));
      expect(assembly.scale, label).toBe(width === 668 ? 0.9428571428571427 : 1);
      const drawn = draw(assembly, width, height);
      const visible = { minX: 0, minY: 0, maxX: width, maxY: height };
      expect(drawn.zone, label).not.toBeNull();
      inside(drawn.zone!, visible, label);
      expect(drawn.zone!.minY, label).toBeLessThanOrEqual(assembly.cardBox(assembly.cluster(0)).minY);
      if (height >= 200) {
        expect(drawn.label, label).not.toBeNull();
        inside(drawn.label!, visible, label);
        // Above the panel, clear of it: the reserve fitted at full scale.
        expect(drawn.label!.maxY, label).toBeLessThanOrEqual(drawn.zone!.minY + 1e-6);
      } else {
        expect(drawn.label, label).toBeNull();
      }
    }
  });

  it("keeps the panel and label inside the viewport, clear of every other card, in a fresh deal of every problem", () => {
    for (const [width, height] of [[160, 140], [359, 149], [351.5, 190], [351.5, 236], [788, 263], [1024, 180], [1480, 380]]) {
      for (const problem of LEVELS.flatMap(level => level.problems)) {
        const label = `${problem.name} in ${width} x ${height}`;
        const assembly = new FragmentAssembly();
        assembly.load(fragmentsForProblem(problem), view(width, height));
        const drawn = draw(assembly, width, height);
        const visible = { minX: 0, minY: 0, maxX: width, maxY: height };
        const others = otherCards(assembly);
        expect(others.length, label).toBeGreaterThan(0);
        expect(drawn.zone, label).not.toBeNull();
        inside(drawn.zone!, visible, label);
        for (const other of others) expect(overlap(drawn.zone!, other), `${label}: the zone on another card`).toBe(false);
        if (drawn.label) {
          inside(drawn.label, visible, label);
          expect(drawn.labelOverCards, label).toBe(true);
          const cards = [assembly.cardBox(assembly.cluster(0)), ...others];
          for (const card of cards) expect(overlap(drawn.label, card), `${label}: the label on a card`).toBe(false);
        }
      }
    }
  }, 60_000);

  it("puts the label below or inside the panel, still in view, when the primary cluster is dragged to the top edge", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH3", "C*"), templateFromSmiles("CH2", "C(*)*"), templateFromSmiles("CH3", "C*")], view(1024, 700));
    assembly.moveCluster(0, 0, -10_000);
    const card = assembly.cardBox(assembly.cluster(0));
    expect(card.minY).toBeLessThan(20);
    const drawn = draw(assembly, 1024, 700);
    const visible = { minX: 0, minY: 0, maxX: 1024, maxY: 700 };
    inside(drawn.zone!, visible, "zone");
    inside(drawn.label!, visible, "label");
    expect(drawn.label!.minY).toBeGreaterThan(drawn.zone!.minY);
    for (const other of otherCards(assembly)) expect(overlap(drawn.label!, other)).toBe(false);
  });

  it("keeps the panel and label inside a stubbed client area, clear of classic scrollbars", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH3", "C*"), templateFromSmiles("CH3", "C*")], view(1024, 400));
    const other = assembly.cardBox(assembly.cluster(1));
    assembly.moveCluster(1, 4 - other.minX, 4 - other.minY);
    const primary = assembly.cardBox(assembly.cluster(0));
    assembly.moveCluster(0, 1006 - primary.maxX, 382 - primary.maxY);
    const drawn = draw(assembly, 1024, 400, { x: 0, y: 0 }, false, { width: 1007, height: 383 });
    const visible = { minX: 0, minY: 0, maxX: 1007, maxY: 383 };
    expect(drawn.zone).not.toBeNull();
    inside(drawn.zone!, visible, "zone inside the client area");
    if (drawn.label) inside(drawn.label, visible, "label inside the client area");
  });

  it("keeps the panel and label in the part of the world the viewport is scrolled to", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH3", "C*"), templateFromSmiles("CH3", "C*")], view(1024, 700));
    const card = assembly.cardBox(assembly.cluster(0));
    // Scrolled so the card's top is 2 px below the viewport's top and its left 2 px right of its left edge.
    const scroll = { x: card.minX - 2, y: card.minY - 2 };
    const drawn = draw(assembly, 600, 400, scroll);
    const visible = { minX: scroll.x, minY: scroll.y, maxX: scroll.x + 600, maxY: scroll.y + 400 };
    inside(drawn.zone!, visible, "zone");
    inside(drawn.label!, visible, "label");
  });
});

describe("the build zone's label on a phone", () => {
  it("is never painted over the primary card: inside the panel only clear of it, else left out (Ethyl Acetate)", () => {
    const problem = LEVELS.flatMap(level => level.problems).find(p => p.name === "Ethyl Acetate")!;
    let leftOut = 0;
    for (let width = 300; width <= 420; width += 15) {
      for (let height = 100; height <= 320; height += 10) {
        const label = `Ethyl Acetate in ${width} x ${height}`;
        const assembly = new FragmentAssembly();
        assembly.load(fragmentsForProblem(problem), view(width, height));
        const drawn = draw(assembly, width, height);
        const card = assembly.cardBox(assembly.cluster(0));
        if (drawn.zone && !drawn.label) leftOut++;
        if (drawn.label) expect(overlap(drawn.label, card), `${label}: 'Build here' on the primary card`).toBe(false);
      }
    }
    // Some of these viewports have room for the label nowhere but on the card: the panel is drawn without it.
    expect(leftOut).toBeGreaterThan(0);
  }, 60_000);
});

describe("the build zone scrolled away", () => {
  it("draws no label when the primary cluster is scrolled out of view", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH3", "C*"), templateFromSmiles("CH3", "C*")], view(1024, 700));
    const card = assembly.cardBox(assembly.cluster(0));
    expect(draw(assembly, 1024, 700, { x: card.maxX + 100, y: 0 }).label).toBeNull();
  });
});

describe("the build zone at extreme scales", () => {
  it("never reaches another card in the long-chain grid deal of the least viewport", () => {
    const assembly = new FragmentAssembly();
    assembly.load([...Array.from({ length: 12 }, () => templateFromSmiles("CH3", "C*")), templateFromSmiles("C240", "C".repeat(240))], view(160, 140));
    expect(assembly.scale).toBeLessThan(0.125);
    const drawn = draw(assembly, 160, 140);
    if (drawn.zone) for (const other of otherCards(assembly)) expect(overlap(drawn.zone, other)).toBe(false);
    // The same with the chain as the primary card.
    const chain = new FragmentAssembly();
    chain.load([templateFromSmiles("C240", "C(*)" + "C".repeat(239)), ...Array.from({ length: 12 }, () => templateFromSmiles("CH3", "C*"))], view(160, 140));
    const chainDrawn = draw(chain, 160, 140);
    if (chainDrawn.zone) for (const other of otherCards(chain)) expect(overlap(chainDrawn.zone, other)).toBe(false);
  });

  it("shrinks its padding to stay off a card dragged close to the primary card", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH3", "C*"), templateFromSmiles("CH3", "C*")], view(1024, 700));
    const [primary, other] = assembly.clusters().map(cluster => assembly.cardBox(cluster));
    // The other card 10 px to the primary's side.
    const dx = other.minX > primary.minX ? primary.maxX + 10 - other.minX : primary.minX - 10 - other.maxX;
    assembly.moveCluster(1, dx, primary.minY - other.minY);
    const drawn = draw(assembly, 1024, 700);
    expect(drawn.zone).not.toBeNull();
    expect(overlap(drawn.zone!, assembly.cardBox(assembly.cluster(1)))).toBe(false);
    // Dragged right up against it, and onto it: the panel stays, with its least padding, under the cards.
    const card = assembly.cardBox(assembly.cluster(0));
    for (const step of [other.minX > primary.minX ? -9 : 9, other.minX > primary.minX ? -6 : 6]) {
      assembly.moveCluster(1, step, 0);
      const close = draw(assembly, 1024, 700);
      expect(close.zone).not.toBeNull();
      expect(close.zone!.minX).toBeCloseTo(card.minX - 2, 6);
      expect(close.zone!.minY).toBeCloseTo(card.minY - 2, 6);
    }
  });

  it("stays while a card is brought within 4 px of the primary card to attach", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH3", "C*"), templateFromSmiles("CH3", "C*")], view(1024, 700));
    const [primary, other] = assembly.clusters().map(cluster => assembly.cardBox(cluster));
    assembly.moveCluster(1, primary.maxX + 3 - other.minX, primary.minY - other.minY);
    const drawn = draw(assembly, 1024, 700);
    expect(drawn.zone).not.toBeNull();
    expect(drawn.label).not.toBeNull();
    expect(drawn.labelOverCards).toBe(true);
  });

  it("never paints a label that is not wholly in view (a card just above a primary at the viewport's bottom edge)", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH3", "C*"), templateFromSmiles("CH3", "C*")], view(1024, 700));
    let [primary, other] = assembly.clusters().map(cluster => assembly.cardBox(cluster));
    assembly.moveCluster(0, 450 - primary.minX, 399 - primary.minY);
    primary = assembly.cardBox(assembly.cluster(0));
    assembly.moveCluster(1, primary.minX - other.minX, primary.minY - 6 - other.maxY);
    other = assembly.cardBox(assembly.cluster(1));
    expect(primary.minY).toBeCloseTo(399, 6);
    expect(other.maxY).toBeCloseTo(393, 6);
    for (const height of [400, 700]) {
      const drawn = draw(assembly, 1024, height);
      expect(drawn.zone, `${height}`).not.toBeNull();
      if (drawn.label) inside(drawn.label, { minX: 0, minY: 0, maxX: 1024, maxY: height }, `label in 1024 x ${height}`);
      if (drawn.label) expect(overlap(drawn.label, other), `${height}`).toBe(false);
    }
  });
});

describe("the build zone follows the match", () => {
  it("stays in the dead end of a primary with no open valence left, unmatched; goes once matched", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH3", "C*"), templateFromSmiles("CH3", "C*"), templateFromSmiles("CH3", "C*")], view(1024, 700));
    expect(draw(assembly, 1024, 700).zone).not.toBeNull();
    expect(assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" }, view(1024, 700))).toBe(true);
    expect(assembly.clusters()).toHaveLength(2);
    expect(assembly.openValencesOnPrimary()).toBe(0);
    const deadEnd = draw(assembly, 1024, 700);
    expect(deadEnd.zone).not.toBeNull();
    expect(deadEnd.label).not.toBeNull();
    const matched = draw(assembly, 1024, 700, { x: 0, y: 0 }, true);
    expect(matched.zone).toBeNull();
    expect(matched.label).toBeNull();
  });

  it("is gone once Ethyl Acetate is matched, its spare CH3 left over, and only then", () => {
    const problem = LEVELS.flatMap(level => level.problems).find(p => p.name === "Ethyl Acetate")!;
    const v = view(1024, 700);
    const assembly = new FragmentAssembly();
    assembly.load(fragmentsForProblem(problem), v);
    expect(assembly.fragments.map(fragment => fragment.ports.length)).toEqual([1, 2, 2, 2, 1, 1]);
    // CH3-CH2-O-C(=O)-CH3, the last CH3 a distractor.
    const joins: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 4]];
    for (const [a, b] of joins) {
      const portA = assembly.fragments[a].ports.find(port => !port.connectedTo)!;
      const portB = assembly.fragments[b].ports.find(port => !port.connectedTo)!;
      expect(assembly.join({ fragmentId: a, portId: portA.id }, { fragmentId: b, portId: portB.id }, v), `${a}-${b}`).toBe(true);
      expect(draw(assembly, 1024, 700).zone, `after ${a}-${b}`).not.toBeNull();
    }
    expect(assembly.clusters()).toHaveLength(2);
    expect(assembly.unusedFragments()).toBe(1);
    const drawn = draw(assembly, 1024, 700, { x: 0, y: 0 }, true);
    expect(drawn.zone).toBeNull();
    expect(drawn.label).toBeNull();
  });

  it("is gone once matched with an open valence (counted as H) and a distractor left (CC from C*, C(*)*, O*)", () => {
    const v = view(1024, 700);
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH3", "C*"), templateFromSmiles("CH2", "C(*)*"), templateFromSmiles("OH", "O*")], v);
    expect(assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" }, v)).toBe(true);
    expect(assembly.openValencesOnPrimary()).toBe(1);
    expect(draw(assembly, 1024, 700).zone).not.toBeNull();
    const drawn = draw(assembly, 1024, 700, { x: 0, y: 0 }, true);
    expect(drawn.zone).toBeNull();
    expect(drawn.label).toBeNull();
  });
});
