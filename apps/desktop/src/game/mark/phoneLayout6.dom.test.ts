// @vitest-environment jsdom
/**
 * Round 6 of the phone layout, against the cascade (testCascade.ts): Draw's stereo badge as a one-line pill at
 * the drawing area's bottom left that moves nothing, and the sideways solved bar's single tick.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, type MarkGame } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import { landscapeDrawSwitchLeft } from "./phoneLayout";
import type { MarkPredictor } from "./predictor";
import { cascaded, cascadedPx, pageRules, type Viewport } from "./testCascade";
import { drawnDocument } from "./testMolecules";
import { FakeDrawSurface } from "./testSurface";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

const ETHYL_ACETATE: Parameters<typeof drawnDocument> = [["C", "C", "O", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 2], [3, 5, 1]]];
/** Butan-2-ol: one stereocentre, so Draw shows the stereo badge. */
const BUTAN_2_OL: Parameters<typeof drawnDocument> = [["C", "C", "C", "C", "O"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [1, 4, 1]]];
const rules = pageRules();
const originalSize = { width: window.innerWidth, height: window.innerHeight };
let game: MarkGame | undefined;
let surface: FakeDrawSurface | undefined;

const byId = (id: string) => document.getElementById(id)!;
const resize = (width: number, height: number) => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
  window.dispatchEvent(new Event("resize"));
};
const upright = (viewport: Viewport) => viewport.height >= viewport.width;
const headerHeight = (viewport: Viewport) => upright(viewport) ? 56 : 44;

function mount(viewport: Viewport): MarkGame {
  resize(viewport.width, viewport.height);
  const workspace = byId("workspace-container");
  Object.defineProperty(workspace, "clientWidth", { configurable: true, get: () => window.innerWidth });
  Object.defineProperty(workspace, "clientHeight", { configurable: true, get: () => window.innerHeight - headerHeight({ width: window.innerWidth, height: window.innerHeight }) });
  surface = new FakeDrawSurface();
  const predictor: MarkPredictor = { predict: async () => ({ result: fakeResult([]), atomIds: [] }), close: () => undefined };
  game = mountMarkGame(document, { createDrawSurface: () => surface!, createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false });
  return game;
}

const value = (element: Element, property: string, viewport: Viewport) => cascaded(element, property, viewport, rules);
const px = (element: Element, property: string, viewport: Viewport) => cascadedPx(element, property, viewport, rules);
/** "calc(P% ± Lpx)", "P%" or "Lpx" of a length along `size`. */
const along = (raw: string | undefined, size: number) => {
  if (!raw) return NaN;
  const calc = /^calc\(([\d.]+)% ([+-]) ([\d.]+)px\)$/.exec(raw);
  if (calc) return size * parseFloat(calc[1]) / 100 + (calc[2] === "-" ? -1 : 1) * parseFloat(calc[3]);
  if (/^[\d.]+%$/.test(raw)) return size * parseFloat(raw) / 100;
  return raw === "0" ? 0 : /^[\d.]+px$/.test(raw) ? parseFloat(raw) : NaN;
};

interface Rect { left: number; top: number; right: number; bottom: number }
const disjoint = (a: Rect, b: Rect) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
const inside = (inner: Rect, outer: Rect) =>
  inner.left >= outer.left && inner.right <= outer.right && inner.top >= outer.top && inner.bottom <= outer.bottom;

/**
 * Text widths the cascade cannot give. Inter's advances at 400 in em (as in phoneLayout5's table), with an
 * allowance for heavier weights: "Chiral / diastereotopic" (500) and "Ethyl Acetate" (700). JetBrains Mono is
 * 0.6em at every weight.
 */
const INTER_EM: Record<string, number> = { "Chiral / diastereotopic": 10.6, "Ethyl Acetate": 6.254, "✓": 0.8 };
const interWidth = (text: string, size: number, allowance: number) => INTER_EM[text] * allowance * size;
const monoWidth = (text: string, size: number) => [...text].length * 0.6 * size;

/** Draw's drawing area, in the workspace's coordinates. */
function drawArea(viewport: Viewport): Rect {
  const height = viewport.height - headerHeight(viewport);
  const element = byId("draw-surface");
  const left = px(element, "left", viewport);
  const top = px(element, "top", viewport);
  return { left, top, right: left + along(value(element, "width", viewport), viewport.width), bottom: height - px(element, "bottom", viewport) };
}

/** The stereo pill's box, in the workspace's coordinates: placed in #hud-right by its left and bottom. */
function badgeRect(viewport: Viewport): Rect {
  const height = viewport.height - headerHeight(viewport);
  const hud = byId("hud-right");
  const badge = byId("stereo-badge");
  const left = px(hud, "left", viewport) + px(badge, "left", viewport);
  const bottom = height - px(hud, "bottom", viewport) - px(badge, "bottom", viewport);
  const padding = parseFloat((value(badge, "padding", viewport) ?? "").split(/\s+/)[1]);
  const width = interWidth("Chiral / diastereotopic", px(badge, "font-size", viewport), 1.06) + 2 * padding + 2;
  return { left, top: bottom - px(badge, "height", viewport), right: left + width, bottom };
}

const geometry = (viewport: Viewport) => {
  const element = byId("draw-surface");
  return [...["top", "right", "bottom", "left", "width", "height"].map(property => value(element, property, viewport)),
    element.style.cssText, byId("draw-canvas").style.cssText, byId("draw-editor").style.cssText];
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
  localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  document.body.className = MARK_BODY_CLASS;
  document.body.innerHTML = MARK_BODY_HTML;
});

afterEach(() => {
  game?.dispose();
  game = undefined;
  surface = undefined;
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = "";
  localStorage.clear();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: originalSize.width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: originalSize.height });
});

const UPRIGHT: Viewport[] = [{ width: 360, height: 640 }, { width: 390, height: 664 }, { width: 430, height: 739 }];
const SIDEWAYS: Viewport[] = [{ width: 667, height: 280 }, { width: 750, height: 326 }, { width: 750, height: 230 }];

describe("Draw's stereo badge on phones", () => {
  it.each([...UPRIGHT, ...SIDEWAYS])("moves and resizes nothing as it or a notice comes and goes at $width x $height", viewport => {
    mount(viewport).setMode("draw");
    const badge = byId("stereo-badge");
    const before = geometry(viewport);
    const badgeBefore = badgeRect(viewport);
    // The real trigger: a drawing with a stereocentre shows it, and drawing on past it hides it again.
    surface!.commit(drawnDocument(...BUTAN_2_OL));
    expect(badge.classList.contains("hidden")).toBe(false);
    expect(geometry(viewport)).toEqual(before);
    for (const id of ["bank-notice", "carry-notice"]) {
      byId(id).classList.remove("hidden");
      expect(geometry(viewport), id).toEqual(before);
      // The pill keeps its place whatever else the notices column shows.
      expect(badgeRect(viewport), id).toEqual(badgeBefore);
      byId(id).classList.add("hidden");
    }
    surface!.commit(drawnDocument(["C", "C"], [[0, 1, 1]]));
    expect(badge.classList.contains("hidden")).toBe(true);
    expect(geometry(viewport)).toEqual(before);
  });

  it.each([...UPRIGHT, ...SIDEWAYS])("is a one-line, pointer-free pill inside the drawing area's bottom left, clear of every control at $width x $height", viewport => {
    mount(viewport).setMode("draw");
    surface!.commit(drawnDocument(...BUTAN_2_OL));
    const badge = byId("stereo-badge");
    expect(badge.classList.contains("hidden")).toBe(false);
    for (const [property, expected] of [["position", "absolute"], ["pointer-events", "none"], ["white-space", "nowrap"], ["box-sizing", "border-box"], ["top", "auto"]]) {
      expect(value(badge, property, viewport), property).toBe(expected);
    }
    expect(px(badge, "height", viewport)).toBe(20);
    expect(px(badge, "line-height", viewport) + 2 * parseFloat(value(badge, "padding", viewport)!) + 2).toBeLessThanOrEqual(20);

    const height = viewport.height - headerHeight(viewport);
    const area = drawArea(viewport);
    const pill = badgeRect(viewport);
    expect(inside(pill, area), JSON.stringify({ pill, area })).toBe(true);
    // At the bottom left: 4px in from the area's left edge and its bottom.
    expect(pill.left - area.left).toBe(upright(viewport) ? 8 : 4);
    expect(area.bottom - pill.bottom).toBe(4);
    // Its max-width keeps it inside the area too.
    const hud = byId("hud-right");
    const room = upright(viewport) ? along(value(badge, "max-width", viewport)?.replace("100vw", "100%"), viewport.width)
      : along(value(badge, "max-width", viewport), area.right - px(hud, "left", viewport));
    expect(pill.left + room).toBeLessThanOrEqual(area.right);

    // The mode switch and the tools above it.
    const modeSwitch = byId("mode-switch");
    expect(px(modeSwitch, "top", viewport) + px(modeSwitch, "height", viewport)).toBeLessThanOrEqual(pill.top);
    const toolbar = byId("draw-toolbar");
    const notice = byId("draw-tool-notice");
    // The refusal notice: text-xs (16px lines), 8px padding, 1px border; three lines at most.
    const noticeBottom = px(notice, "top", viewport) + 2 * 8 + 2 + 3 * 16;
    if (upright(viewport)) {
      expect(px(toolbar, "top", viewport) + px(toolbar, "height", viewport)).toBeLessThanOrEqual(pill.top);
      // The solved bar takes the tools' row.
      expect(px(byId("congrats-overlay"), "top", viewport) + px(byId("congrats-overlay"), "height", viewport)).toBeLessThanOrEqual(pill.top);
      const panel = byId("spectrum-panel");
      expect(pill.bottom).toBeLessThanOrEqual(height - px(panel, "bottom", viewport) - px(panel, "height", viewport));
      expect(disjoint(pill, { left: px(notice, "left", viewport), top: px(notice, "top", viewport), right: viewport.width - 8, bottom: noticeBottom })).toBe(true);
    } else {
      // Right of the rail, left of the spectrum panel.
      expect(px(toolbar, "left", viewport) + px(toolbar, "width", viewport)).toBeLessThan(pill.left);
      expect(pill.right).toBeLessThanOrEqual(along(value(byId("spectrum-panel"), "left", viewport), viewport.width));
      expect(modeSwitch.style.left).toBe(`${landscapeDrawSwitchLeft(viewport.height)}px`);
      expect(noticeBottom).toBeLessThanOrEqual(pill.top);
    }

    // Short text on the phone, the whole of it in the title.
    expect(badge.title).toBe("Chiral / Diastereotopic ¹H splitting active");
    const short = badge.querySelector(".stereo-short")!;
    const long = badge.querySelector(".stereo-long")!;
    expect(short.textContent).toBe("Chiral / diastereotopic");
    expect(value(short, "display", viewport)).toBe("inline");
    expect(value(long, "display", viewport)).toBe("none");
  });

  it("keeps its place in Draw when the problem is solved, with the solved bar off the drawing area", () => {
    const viewport = { width: 750, height: 230 };
    mount(viewport).setMode("draw");
    const before = badgeRect(viewport);
    surface!.commit(drawnDocument(...ETHYL_ACETATE));
    expect(byId("congrats-overlay").parentElement).toBe(document.querySelector(".hdr-problem-info"));
    expect(badgeRect(viewport)).toEqual(before);
  });

  it("keeps the desktop badge as it was", () => {
    const viewport = { width: 1280, height: 800 };
    mount(viewport).setMode("draw");
    surface!.commit(drawnDocument(...BUTAN_2_OL));
    const badge = byId("stereo-badge");
    expect(badge.classList.contains("hidden")).toBe(false);
    expect(value(badge.querySelector(".stereo-long")!, "display", viewport)).toBeUndefined();
    expect(value(badge.querySelector(".stereo-short")!, "display", viewport)).toBe("none");
    expect(value(badge, "position", viewport)).toBeUndefined();
    expect(value(byId("hud-right"), "bottom", viewport)).toBeUndefined();
  });
});

describe("the sideways solved bar", () => {
  it.each([{ width: 750, height: 326 }, { width: 750, height: 230 }])("shows one tick and the whole of \"Ethyl Acetate\" at $width x $height", viewport => {
    mount(viewport).setMode("draw");
    surface!.commit(drawnDocument(...ETHYL_ACETATE));
    vi.advanceTimersByTime(450);
    const overlay = byId("congrats-overlay");
    expect(overlay.classList.contains("header-solved")).toBe(true);
    const card = overlay.firstElementChild!;
    const summary = byId("congrats-compact-summary");
    const name = byId("congrats-compact-name");
    expect(name.textContent).toBe("Ethyl Acetate");
    // The second, larger tick in a circle is hidden; the summary's own tick stays.
    const circle = summary.nextElementSibling!;
    expect(circle.querySelector("svg")).not.toBeNull();
    expect(value(circle, "display", viewport)).toBe("none");
    expect(value(summary.firstElementChild!, "display", viewport)).toBeUndefined();
    expect(summary.firstElementChild!.textContent).toBe("✓");

    // The bar's room in the header: the header less its padding, gaps, Help button, timer and match pills, and
    // the level menu and arrows beside the bar. The timer pill: 5px padding and a 1px border each side, the
    // timer checkbox (13px and its 3-4px margins), its clock (14px) and "20.0s" (12px mono), a divider and
    // "SCORE 1000"; 4px gaps.
    const header = document.querySelector(".hdr-bar")!;
    const headerPadding = parseFloat(value(header, "padding", viewport)!.split(/\s+/)[1]);
    const headerGap = px(header, "gap", viewport);
    const timerPill = 2 * (5 + 1) + 20 + (14 + 4 + monoWidth("20.0s", 12)) + 1 + (37 + 4 + monoWidth("1000", 12)) + 3 * 4;
    const status = timerPill + px(document.querySelector(".hdr-status")!, "gap", viewport) + px(byId("match-pill"), "max-width", viewport);
    const problem = document.querySelector(".hdr-problem")!;
    const problemGap = px(problem, "gap", viewport);
    const besideBar = px(byId("level-select"), "width", viewport) + px(byId("btn-prev-problem"), "width", viewport) + px(byId("btn-next-problem"), "width", viewport) + 3 * problemGap;
    const barWidth = viewport.width - 2 * headerPadding - 2 * headerGap - px(byId("btn-how-to-play"), "width", viewport) - status - besideBar;
    const cardPadding = parseFloat(value(card, "padding", viewport)!.split(/\s+/)[1]);
    const content = barWidth - 2 * cardPadding - 2;
    // The summary gives way to nothing but its own cap, which leaves Next its 40px and the gap.
    expect(value(summary, "flex", viewport)).toBe("1 0 auto");
    expect(value(summary, "max-width", viewport)).toBe("calc(100% - 46px)");
    expect(px(byId("btn-congrats-next"), "min-width", viewport) + px(card, "gap", viewport)).toBeLessThanOrEqual(46);
    const gap = px(summary, "gap", viewport);
    const needed = interWidth("✓", px(summary.firstElementChild!, "font-size", viewport), 1) + gap +
      interWidth("Ethyl Acetate", px(name, "font-size", viewport), 1.08) + gap + monoWidth("+1000 pts", 10);
    expect(needed, JSON.stringify({ barWidth, content })).toBeLessThanOrEqual(content - 46);
  });
});
