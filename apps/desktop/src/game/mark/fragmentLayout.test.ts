// @vitest-environment jsdom
/**
 * Fragments mode's page layout at the reviewers' sizes (1280 x 800, 1024 x 700, 680 x 550, 680 x 400 and
 * 375 x 667 and 320 x 568 phones), with and without the notices, the Debug panel, the congratulations card
 * (as far as its pop-in animation reaches) and a toolbar widened by a long file name: nothing overlays the
 * fragment viewport, everything is on the workspace, and every built-in puzzle's deal has every atom and
 * port in the world, apart, and reachable.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FragmentAssembly } from "./assembly";
import { fragmentsForProblem } from "./fragments";
import { CONGRATS_POP, fragmentPageLayout, isLandscapePhoneSize, MIN_SPECTRUM_HEIGHT, MIN_VIEW_HEIGHT, MIN_VIEW_WIDTH, popExtent } from "./fragmentLayout";
import { LEVELS } from "./levels";
import { pageAt, PAGE_UI } from "./testMolecules";
import { expectReachable, overlap, SIZES, uiBoxes } from "./testReachability";

const problems = LEVELS.flatMap(level => level.problems);
/** The page's states at a window width: his Debug panel is w-80 (320 px) below 640 px, w-96 above; the card max-w-md inside px-4. */
const states = (width: number) => {
  const debug = width >= 640 ? PAGE_UI.debug : { ...PAGE_UI.debug, width: 320 };
  const congrats = { width: Math.min(PAGE_UI.congrats.width, width - 32), height: PAGE_UI.congrats.height };
  return {
    plain: {},
    notice: { hud: PAGE_UI.notice },
    debug: { hud: debug },
    "notice and debug": { hud: { width: debug.width, height: PAGE_UI.notice.height + 6 + debug.height } },
    congratulations: { congrats },
    "congratulations and debug": { hud: debug, congrats },
    // A loaded structures file with a long unbroken name, before the page's cap on the toolbar applies.
    "long file name": { toolbar: { width: 640, height: PAGE_UI.toolbar.height }, hud: debug }
  };
};
const STATE_NAMES = Object.keys(states(1280)) as (keyof ReturnType<typeof states>)[];

describe.each(SIZES)("the Fragments page at %i x %i", (width, height) => {
  it.each(STATE_NAMES)("leaves the fragment viewport uncovered (%s)", state => {
    const { layout } = pageAt(width, height, states(width)[state]);
    const { viewport } = layout;
    expect(viewport.maxX - viewport.minX).toBeGreaterThanOrEqual(MIN_VIEW_WIDTH);
    expect(viewport.maxY - viewport.minY).toBeGreaterThanOrEqual(MIN_VIEW_HEIGHT);
    const boxes = uiBoxes(layout);
    for (const box of [viewport, ...boxes]) {
      expect(box.minX).toBeGreaterThanOrEqual(0);
      expect(box.maxX).toBeLessThanOrEqual(width);
      expect(box.minY).toBeGreaterThanOrEqual(0);
      expect(box.maxY).toBeLessThanOrEqual(layout.contentHeight);
    }
    for (const box of boxes) expect(overlap(viewport, box), JSON.stringify(box)).toBe(false);
    // The page's own UI does not cover itself either (the spectrum panel never hides the toolbar).
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i], boxes[j]), `${i}/${j}`).toBe(false);
  });

  it("deals every built-in puzzle with every atom and port in the world, apart and reachable", () => {
    for (const state of ["plain", "debug"] as const) {
      const page = pageAt(width, height, states(width)[state]);
      for (const problem of problems) {
        const assembly = new FragmentAssembly();
        assembly.load(fragmentsForProblem(problem), page.view);
        expect(assembly.notice, problem.name).toBeNull();
        expectReachable(assembly, page, `${problem.name} (${state})`);
      }
    }
  });
});

describe("Mark's look at desktop sizes", () => {
  it("keeps his free area at 1280 x 800: right of the toolbar, under the mode switch, 12 px above the spectrum panel", () => {
    const { layout } = pageAt(1280, 800);
    const workspace = 800 - 72;
    // His v17.7 panel: h-[315px] at this width.
    expect(layout.spectrum).toEqual({ minX: 12, minY: workspace - 12 - 315, maxX: 1268, maxY: workspace - 12 });
    expect(layout.contentHeight).toBe(workspace);
    // The clusters keep 4 px inside the viewport, so their boxes span his 8 px from the toolbar to 12 px from the edges.
    expect(layout.viewport).toEqual({ minX: 12 + 152 + 4, minY: 52, maxX: 1272, maxY: workspace - 12 - 315 - 8 });
    expect(layout.modeSwitch.minX).toBe((1280 - 142) / 2);
  });
});

describe("phone widths", () => {
  it.each([[375, 667], [320, 568]] as const)("keeps the mode switch, a long toolbar and the Debug panel on a %i px screen", (width, height) => {
    const { layout, view } = pageAt(width, height, { toolbar: { width: 900, height: PAGE_UI.toolbar.height }, hud: { ...PAGE_UI.debug, width: 320 } });
    const { toolbar, modeSwitch, hud, viewport } = layout;
    for (const box of [toolbar, modeSwitch, hud!, viewport]) {
      expect(box.minX).toBeGreaterThanOrEqual(0);
      expect(box.maxX).toBeLessThanOrEqual(width);
    }
    // No room beside the full-width toolbar: the switch goes under it.
    expect(modeSwitch.minY).toBeGreaterThanOrEqual(toolbar.maxY);
    expect(modeSwitch.maxX - modeSwitch.minX).toBe(PAGE_UI.modeSwitch.width);
    // The 320 px Debug panel is narrowed to the workspace less its insets.
    expect(hud!.minX).toBeGreaterThanOrEqual(12);
    expect(hud!.maxX).toBeLessThanOrEqual(width - 12);
    // The assembly packs into what is on screen.
    expect(view.pageLeft! + view.width).toBeLessThanOrEqual(width);
  });

  it("keeps the mode switch beside the toolbar wherever it fits (375 px)", () => {
    const { layout } = pageAt(375, 667);
    expect(layout.modeSwitch.minY).toBe(layout.toolbar.minY);
    expect(layout.modeSwitch.maxX).toBeLessThanOrEqual(375 - 12);
  });
});

describe("the congratulations card's pop-in", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "styles", "mark.css"), "utf8");

  it("is the animation mark.css plays", () => {
    const keyframes = /@keyframes popBounce\s*{([\s\S]*?)}\s*@keyframes/.exec(css)![1];
    const frames = [...keyframes.matchAll(/scale\(([\d.]+)\)\s*translateY\((-?[\d.]+)(?:px)?\)/g)]
      .map(match => ({ scale: Number(match[1]), translateY: Number(match[2]) }));
    expect(frames).toEqual(CONGRATS_POP);
  });

  it("never reaches the fragment viewport at 1024 x 700, even at its 1.04x overshoot", () => {
    const congrats = { width: 448, height: 170 };
    const { layout } = pageAt(1024, 700, { congrats });
    const card = layout.congrats!;
    expect(card.maxX - card.minX).toBe(congrats.width);
    // The 60% keyframe, scale(1.04) translateY(-4px) about the card's centre.
    const cx = (card.minX + card.maxX) / 2;
    const cy = (card.minY + card.maxY) / 2 - 4 * 1.04;
    const peak = { minX: cx - 1.04 * 224, maxX: cx + 1.04 * 224, minY: cy - 1.04 * 85, maxY: cy + 1.04 * 85 };
    const extent = layout.congratsExtent!;
    expect(extent.minX).toBeLessThanOrEqual(peak.minX);
    expect(extent.maxX).toBeGreaterThanOrEqual(peak.maxX);
    expect(extent.minY).toBeLessThanOrEqual(peak.minY);
    expect(extent.maxY).toBeGreaterThanOrEqual(peak.maxY);
    expect(overlap(peak, layout.viewport)).toBe(false);
    expect(overlap(extent, layout.viewport)).toBe(false);
    // A small card is covered at its lowest too (scale 0.75, 16 px down, reaching below its resting box).
    const small = popExtent({ minX: 0, minY: 0, maxX: 40, maxY: 20 });
    expect(small.maxY).toBeGreaterThanOrEqual(10 + 0.75 * 16 + 0.75 * 10);
  });
});

describe("the solved spectrum panel on a small screen", () => {
  it("keeps the panel's growth for the structure card at 375 x 667 with the congratulations card (the workspace scrolls instead)", () => {
    const grown = 107;
    const input = {
      width: 375, height: 667 - 88, toolbar: { width: 152, height: 136 }, modeSwitch: { width: 142, height: 30 }, hud: { width: 0, height: 0 },
      congrats: { width: 343, height: 170 }, spectrumHeight: 290 + grown
    };
    const squeezed = fragmentPageLayout(input);
    expect(squeezed.spectrum.maxY - squeezed.spectrum.minY).toBe(MIN_SPECTRUM_HEIGHT);
    const kept = fragmentPageLayout({ ...input, minSpectrumHeight: MIN_SPECTRUM_HEIGHT + grown });
    expect(kept.spectrum.maxY - kept.spectrum.minY).toBe(MIN_SPECTRUM_HEIGHT + grown);
    expect(kept.contentHeight).toBeGreaterThan(input.height);
    // Nothing covers the fragments either way.
    const apart = (a: { minX: number; minY: number; maxX: number; maxY: number }, b: typeof a) =>
      a.maxX <= b.minX || b.maxX <= a.minX || a.maxY <= b.minY || b.maxY <= a.minY;
    for (const layout of [squeezed, kept]) {
      expect(apart(layout.viewport, layout.spectrum)).toBe(true);
      expect(apart(layout.viewport, layout.congratsExtent!)).toBe(true);
    }
  });
});
