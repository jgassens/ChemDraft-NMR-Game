// @vitest-environment jsdom
/**
 * Round 5 of the phone layout, tested against the cascade itself (testCascade.ts): the page's sheets (Tailwind,
 * then the markup's rules) with the media queries that hold at each viewport, winners by importance,
 * specificity and source order. Round 4's tests looked for CSS strings only, and passed while
 * "#draw-toolbar > .grid { display: contents }" outranked the upright "#draw-action-tools" rule.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, type MarkGame } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import { landscapeDrawRailColumns, landscapeDrawSwitchLeft } from "./phoneLayout";
import type { MarkPredictor } from "./predictor";
import { candidates, cascaded, cascadedPx, mediaMatches, pageRules, specificity, tracks, type Viewport } from "./testCascade";
import { drawnDocument } from "./testMolecules";
import { FakeDrawSurface } from "./testSurface";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

const ETHYL_ACETATE: Parameters<typeof drawnDocument> = [["C", "C", "O", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 2], [3, 5, 1]]];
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
const headerHeight = (width: number, height: number) =>
  width <= 600 && height >= width ? 56 : width <= 950 && height <= 500 ? 44 : 52;

function mount(width: number, height: number): MarkGame {
  resize(width, height);
  const workspace = byId("workspace-container");
  Object.defineProperty(workspace, "clientWidth", { configurable: true, get: () => window.innerWidth });
  Object.defineProperty(workspace, "clientHeight", { configurable: true, get: () => window.innerHeight - headerHeight(window.innerWidth, window.innerHeight) });
  surface = new FakeDrawSurface();
  const predictor: MarkPredictor = { predict: async () => ({ result: fakeResult([]), atomIds: [] }), close: () => undefined };
  game = mountMarkGame(document, { createDrawSurface: () => surface!, createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false });
  return game;
}

const value = (element: Element, property: string, viewport: Viewport) => cascaded(element, property, viewport, rules);
const px = (element: Element, property: string, viewport: Viewport) => cascadedPx(element, property, viewport, rules);
/** The first length of a shorthand (padding: 4px, border: 1px solid ...), in px. */
const firstPx = (element: Element, property: string, viewport: Viewport) => {
  const raw = value(element, property, viewport);
  const match = raw ? /(-?[\d.]+)px/.exec(raw) : null;
  return match ? parseFloat(match[1]) : NaN;
};
/** "calc(P% - Lpx)" or "Lpx" of a length along the workspace's width. */
const alongWidth = (raw: string | undefined, width: number) => {
  if (!raw) return NaN;
  const calc = /^calc\(([\d.]+)% ([+-]) ([\d.]+)px\)$/.exec(raw);
  if (calc) return width * parseFloat(calc[1]) / 100 + (calc[2] === "-" ? -1 : 1) * parseFloat(calc[3]);
  return /^[\d.]+px$/.test(raw) ? parseFloat(raw) : NaN;
};
const solveDraw = () => surface!.commit(drawnDocument(...ETHYL_ACETATE));

/**
 * Text widths, for the layouts the cascade alone cannot settle. Measured from the page's own fonts
 * (styles/fonts): Inter's advances at its default weight (400), in em, and a 6% allowance for the semibold
 * (600) the legends and mode buttons use; JetBrains Mono is 0.6em at every weight, less Tailwind's
 * tracking-tight (0.025em).
 */
const INTER_EM: Record<string, number> = {
  "TARGET ¹H": 5.300, "PREDICTED ¹H": 6.901, "TARGET ¹³C": 5.733, "PREDICTED ¹³C": 7.334, "Draw": 2.478, "Fragments": 5.046
};
const SEMIBOLD = 1.06;
const interWidth = (text: string, size: number) => INTER_EM[text] * SEMIBOLD * size;
const monoWidth = (text: string, size: number) => [...text].length * (0.6 - 0.025) * size;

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

describe("the cascade helper", () => {
  it("ranks selectors as a browser does", () => {
    expect(specificity("#draw-toolbar > .grid")).toEqual([1, 1, 0]);
    expect(specificity("#draw-action-tools")).toEqual([1, 0, 0]);
    expect(specificity("#draw-toolbar > #draw-action-tools")).toEqual([2, 0, 0]);
    expect(specificity("#workspace-container:has(#draw-toolbar:not(.hidden)) #mode-switch")).toEqual([3, 1, 0]);
    expect(specificity(".spectrum-header > div:first-child > div")).toEqual([0, 2, 2]);
    expect(specificity(":where(#a) .b")).toEqual([0, 1, 0]);
  });
});

/** Mode switch width estimate: its two buttons (10px semibold, 6px padding, 1px border), 2px gap, 2px padding, 1px border. */
const modeSwitchWidth = () => (interWidth("Draw", 10) + 14) + (interWidth("Fragments", 10) + 14) + 2 + 2 * (2 + 1);

describe("upright Draw: Erase, Undo and Clear in a row-1 pill, ten tools in row 2", () => {
  it.each([360, 375, 390, 430])("lays out all thirteen buttons on screen at %i px", width => {
    mount(width, 699).setMode("draw");
    const viewport = { width, height: 699 };
    const toolbar = byId("draw-toolbar");
    const pill = byId("draw-action-tools");
    // The pill renders: its own box, out of the row.
    expect(value(pill, "display", viewport)).toBe("flex");
    expect(value(pill, "position", viewport)).toBe("absolute");
    for (const id of ["draw-bond-tools", "draw-atom-tools"]) expect(value(byId(id), "display", viewport)).toBe("contents");

    // Row 2: the ten drawing tools share the toolbar's content width.
    const rowTools = [...toolbar.querySelectorAll<HTMLButtonElement>("#draw-bond-tools > button, #draw-atom-tools > button")];
    expect(rowTools).toHaveLength(10);
    const pillTools = [...pill.querySelectorAll<HTMLButtonElement>("button")];
    expect(pillTools.map(button => button.dataset.tool ?? button.id)).toEqual(["erase", "btn-undo", "btn-clear"]);
    const left = px(toolbar, "left", viewport);
    const right = px(toolbar, "right", viewport);
    const top = px(toolbar, "top", viewport);
    const border = firstPx(toolbar, "border-width", viewport);
    const padding = firstPx(toolbar, "padding", viewport);
    const gap = px(toolbar, "gap", viewport);
    expect([left, right, top, border, padding, gap].every(Number.isFinite)).toBe(true);
    const content = width - left - right - 2 * border - 2 * padding;
    for (const button of [...rowTools, ...pillTools]) {
      expect(value(button, "display", viewport)).not.toBe("none");
      expect(px(button, "min-width", viewport)).toBeGreaterThanOrEqual(32);
      expect(px(button, "height", viewport)).toBeGreaterThanOrEqual(40);
      expect(value(button, "flex", viewport)).toBe("1 1 32px");
    }
    expect(10 * 32 + 9 * gap).toBeLessThanOrEqual(content);
    expect((content - 9 * gap) / 10).toBeGreaterThanOrEqual(32);
    expect(left + border + padding).toBeGreaterThanOrEqual(0);
    expect(left + border + padding + content).toBeLessThanOrEqual(width);

    // Row 1: the pill at the left, its three buttons at least 32 x 40 inside it.
    const pillLeft = left + px(pill, "left", viewport);
    const pillTop = top + px(pill, "top", viewport);
    const pillWidth = px(pill, "width", viewport);
    const pillHeight = px(pill, "height", viewport);
    const pillBorder = firstPx(pill, "border", viewport);
    const pillPadding = firstPx(pill, "padding", viewport);
    const pillGap = px(pill, "gap", viewport);
    expect(value(pill, "box-sizing", viewport)).toBe("border-box");
    expect((pillWidth - 2 * pillBorder - 2 * pillPadding - 2 * pillGap) / 3).toBeGreaterThanOrEqual(32);
    expect(pillHeight - 2 * pillBorder - 2 * pillPadding).toBeGreaterThanOrEqual(40);
    expect(pillLeft).toBeGreaterThanOrEqual(0);
    expect(pillTop).toBeGreaterThanOrEqual(0);
    expect(pillTop + pillHeight).toBeLessThanOrEqual(top);

    // Level with the mode switch, which sits at the right, and clear of it.
    const modeSwitch = byId("mode-switch");
    expect(modeSwitch.style.left).toBe("");
    expect(value(modeSwitch, "right", viewport)).toBe("12px");
    expect(value(modeSwitch, "left", viewport)).toBe("auto");
    expect(px(modeSwitch, "top", viewport)).toBe(pillTop);
    expect(px(modeSwitch, "height", viewport)).toBe(pillHeight);
    expect(pillLeft + pillWidth + 4).toBeLessThanOrEqual(width - 12 - modeSwitchWidth());
  });

  it("leaves no phone id rule on a toolbar's .grid child outranked", () => {
    mount(390, 699).setMode("draw");
    const phoneViewports: Viewport[] = [{ width: 390, height: 699 }, { width: 750, height: 326 }, { width: 750, height: 230 }];
    const groups = [...document.querySelectorAll("#draw-toolbar > .grid, #fragment-toolbar > .grid")];
    expect(groups.length).toBeGreaterThanOrEqual(4);
    let checked = 0;
    for (const viewport of phoneViewports) {
      for (const element of groups) {
        for (const rule of rules) {
          if (!rule.media?.includes("orientation") || !mediaMatches(rule.media, viewport)) continue;
          if (!rule.selectors.some(selector => selector.includes("#") && element.matches(selector))) continue;
          for (const declaration of rule.declarations) {
            checked++;
            expect(candidates(element, declaration.property, viewport, rules)[0]?.value, `${rule.selectors.join(", ")} ${declaration.property} at ${viewport.width} x ${viewport.height}`)
              .toBe(declaration.value);
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe("upright Draw solved", () => {
  it("replaces row 2 only: the pill stays visible and usable, and the drawing does not move", () => {
    mount(390, 699).setMode("draw");
    const viewport = { width: 390, height: 699 };
    const drawSurface = byId("draw-surface");
    const geometry = () => ["top", "bottom", "height", "left", "right"].map(property => value(drawSurface, property, viewport))
      .concat(["draw-surface", "draw-canvas", "draw-editor"].map(id => byId(id).style.cssText));
    const before = geometry();
    solveDraw();
    const overlay = byId("congrats-overlay");
    expect(overlay.classList.contains("hidden")).toBe(false);
    const toolbar = byId("draw-toolbar");
    const pill = byId("draw-action-tools");
    // The solved bar takes row 2's place exactly.
    expect(value(overlay, "top", viewport)).toBe(value(toolbar, "top", viewport));
    expect(value(overlay, "height", viewport)).toBe(value(toolbar, "height", viewport));
    for (const id of ["draw-bond-tools", "draw-atom-tools"]) expect(value(byId(id), "visibility", viewport)).toBe("hidden");
    // Row 1 is untouched and above the bar.
    expect(value(pill, "display", viewport)).toBe("flex");
    expect(value(pill, "position", viewport)).toBe("absolute");
    expect(value(pill, "visibility", viewport)).toBeUndefined();
    expect(px(toolbar, "top", viewport) + px(pill, "top", viewport) + px(pill, "height", viewport)).toBeLessThanOrEqual(px(overlay, "top", viewport));
    expect(geometry()).toEqual(before);
    // Erase, Undo and Clear still work.
    const buttons = [...pill.querySelectorAll<HTMLButtonElement>("button")];
    expect(buttons.map(button => button.disabled)).toEqual([false, false, false]);
    buttons[0].click();
    expect(surface!.selected).toContain("erase");
    byId("btn-undo").click();
    expect(overlay.classList.contains("hidden")).toBe(true);
    expect(geometry()).toEqual(before);
    solveDraw();
    expect(overlay.classList.contains("hidden")).toBe(false);
    byId("btn-clear").click();
    expect(overlay.classList.contains("hidden")).toBe(true);
    expect(geometry()).toEqual(before);
  });
});

describe("sideways Draw rail", () => {
  it.each([[750, 326], [750, 280], [750, 230], [667, 230], [750, 200]])("keeps every tool on its own track inside the rail at %i x %i", (width, height) => {
    mount(width, height).setMode("draw");
    const viewport = { width, height };
    const workspaceHeight = height - 44;
    const toolbar = byId("draw-toolbar");
    expect(value(toolbar, "display", viewport)).toBe("grid");
    expect(value(toolbar, "box-sizing", viewport)).toBe("border-box");
    const columns = tracks(value(toolbar, "grid-template-columns", viewport));
    const rows = tracks(value(toolbar, "grid-auto-rows", viewport));
    expect(columns).toHaveLength(landscapeDrawRailColumns(height));
    expect(rows).toHaveLength(1);
    const buttons = [...toolbar.querySelectorAll<HTMLButtonElement>("button")];
    expect(buttons).toHaveLength(13);
    for (const button of buttons) {
      const buttonWidth = px(button, "width", viewport);
      const buttonHeight = px(button, "height", viewport);
      expect(buttonWidth).toBeGreaterThanOrEqual(32);
      expect(px(button, "min-width", viewport)).toBeLessThanOrEqual(buttonWidth);
      for (const track of columns) expect(track).toBe(buttonWidth);
      expect(rows[0]).toBe(buttonHeight);
    }
    // Every group is display: contents, so all thirteen are grid items of the rail.
    for (const group of toolbar.querySelectorAll(".grid")) expect(value(group, "display", viewport)).toBe("contents");
    expect(px(toolbar, "gap", viewport)).toBe(0);
    const left = px(toolbar, "left", viewport);
    const top = px(toolbar, "top", viewport);
    const railWidth = px(toolbar, "width", viewport);
    const railHeight = px(toolbar, "height", viewport);
    const padding = firstPx(toolbar, "padding", viewport);
    const border = firstPx(toolbar, "border-width", viewport);
    expect(padding).toBeGreaterThanOrEqual(4);
    expect(railWidth).toBe(columns.reduce((sum, track) => sum + track, 0) + 2 * (padding + border));
    expect(railHeight).toBeGreaterThanOrEqual(Math.ceil(13 / columns.length) * rows[0] + 2 * (padding + border));
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top + railHeight).toBeLessThanOrEqual(workspaceHeight);
    // The mode switch, the drawing surface and its notice start to the rail's right; the board still ends at 55% - 5px.
    const railRight = left + railWidth;
    const modeSwitch = byId("mode-switch");
    expect(modeSwitch.style.left).toBe(`${landscapeDrawSwitchLeft(height)}px`);
    expect(candidates(modeSwitch, "left", viewport, rules).find(candidate => !candidate.inline)?.value).toBe(modeSwitch.style.left);
    expect(landscapeDrawSwitchLeft(height)).toBeGreaterThanOrEqual(railRight + 4);
    for (const id of ["draw-surface", "draw-tool-notice"]) {
      const element = byId(id);
      const elementLeft = px(element, "left", viewport);
      expect(elementLeft, id).toBeGreaterThanOrEqual(railRight + 4);
      expect(elementLeft + alongWidth(value(element, "width", viewport), width), id).toBeLessThanOrEqual(width * 0.55 - 5);
    }
    expect(px(byId("draw-surface"), "left", viewport) + alongWidth(value(byId("draw-surface"), "width", viewport), width)).toBeCloseTo(width * 0.55 - 5);
  });

  it("keeps the Draw-only switch rule out of Fragments", () => {
    const mounted = mount(750, 280);
    mounted.setMode("draw");
    expect(byId("mode-switch").style.left).toBe("84px");
    mounted.setMode("fragments");
    expect(byId("draw-toolbar").classList.contains("hidden")).toBe(true);
    // In Fragments the Draw-only rule does not apply.
    expect(candidates(byId("mode-switch"), "left", { width: 750, height: 280 }, rules).some(candidate => candidate.selector?.includes(":has(#draw-toolbar"))).toBe(false);
  });
});

describe("sideways spectrum header", () => {
  it.each([667, 750, 950])("shows the short legends on one line and the whole atoms chip at %i px", width => {
    mount(width, 326).setMode("draw");
    const viewport = { width, height: 326 };
    const header = document.querySelector<HTMLElement>(".spectrum-header")!;
    const labels = [...header.querySelectorAll<HTMLElement>("[data-nucleus-label]")];
    expect(labels).toHaveLength(2);
    for (const label of labels) {
      const legend = label.parentElement!;
      const long = label.nextElementSibling!;
      expect(long.textContent).toMatch(/^ NMR/);
      expect(value(long, "display", viewport)).toBe("none");
      expect(value(legend, "white-space", viewport)).toBe("nowrap");
      expect(value(legend.previousElementSibling!, "display", viewport)).toBe("none");
    }
    const card = byId("remaining-formula-card");
    expect(card.parentElement).toBe(byId("spectrum-atoms-slot"));
    expect(value(byId("spectrum-atoms-slot"), "display", viewport)).toBe("contents");
    expect(value(card, "flex", viewport)).toBe("0 0 auto");

    // The header's room: the panel from 55% + 3px to 8px from the right, its 1px border, its padding.
    const panel = byId("spectrum-panel");
    const panelLeft = alongWidth(value(panel, "left", viewport), width);
    const panelWidth = width - panelLeft - px(panel, "right", viewport) - 2;
    const room = panelWidth - 2 * (parseFloat(value(header, "padding", viewport)!.split(/\s+/)[1]));
    const row = header.firstElementChild!;
    const gap = px(row, "gap", viewport);
    const nucleusSwitch = byId("nucleus-switch");
    const switchWidth = 2 * (1 + px(nucleusSwitch, "padding", viewport)) + 2 * px(document.querySelector(".nucleus-btn")!, "min-width", viewport) + px(nucleusSwitch, "gap", viewport);
    const legendSize = px(row.children[1], "font-size", viewport);
    const display = byId("remaining-formula-display");
    const chipSize = px(display, "font-size", viewport);
    const chipPadding = parseFloat(value(card, "padding", viewport)!.split(/\s+/)[1]);
    const chip = (text: string) => Math.min(px(card, "max-width", viewport), monoWidth(text, chipSize) + 2 * chipPadding + 2);
    expect(chip("C +4 H +8 O +2")).toBeLessThan(px(card, "max-width", viewport));
    // The chip never shrinks, and with the legends given up entirely it still fits.
    expect(switchWidth + 3 * gap + chip("C +4 H +8 O +2")).toBeLessThanOrEqual(room);
    // The remaining atoms and both legends fit whole from 667px.
    expect(switchWidth + 3 * gap + interWidth("TARGET ¹H", legendSize) + interWidth("PREDICTED ¹H", legendSize) + chip("C4 H8 O2")).toBeLessThanOrEqual(room);
    // From 750px, the excess and the ¹³C legends too.
    if (width >= 750) {
      expect(switchWidth + 3 * gap + interWidth("TARGET ¹³C", legendSize) + interWidth("PREDICTED ¹³C", legendSize) + chip("C +4 H +8 O +2")).toBeLessThanOrEqual(room);
    }
  });

  it("keeps the upright header's legends as they were", () => {
    mount(390, 699).setMode("draw");
    const viewport = { width: 390, height: 699 };
    const label = document.querySelector(".spectrum-header [data-nucleus-label]")!;
    expect(value(label.nextElementSibling!, "display", viewport)).toBe("none");
    expect(value(label.parentElement!.previousElementSibling!, "display", viewport)).toBe("inline-block");
  });
});

describe("the short desktop spectrum cap", () => {
  it("applies in Draw only, not to the Fragments layout", () => {
    const mounted = mount(1000, 500);
    const viewport = { width: 1000, height: 500 };
    const panel = byId("spectrum-panel");
    const fromCap = () => candidates(panel, "max-height", viewport, rules).filter(candidate => candidate.rule?.media?.includes("min-width: 951px"));
    mounted.setMode("draw");
    expect(fromCap()).toHaveLength(1);
    expect(value(panel, "max-height", viewport)).toBe("calc(100% - 124px)");
    mounted.setMode("fragments");
    expect(byId("draw-toolbar").classList.contains("hidden")).toBe(true);
    expect(fromCap()).toHaveLength(0);
    expect(candidates(panel, "height", viewport, rules).some(candidate => candidate.rule?.media?.includes("min-width: 951px"))).toBe(false);
  });
});

describe("the Draw refusal notice", () => {
  it("shows every new refusal, even one repeating the dismissed text within the editor's notice time", () => {
    mount(390, 699).setMode("draw");
    const notice = byId("draw-tool-notice");
    const text = "That bond would exceed the atom's valence";
    surface!.refuse(text);
    expect(notice.classList.contains("hidden")).toBe(false);
    expect(notice.textContent).toBe(text);
    vi.advanceTimersByTime(2400);
    expect(notice.classList.contains("hidden")).toBe(true);
    // The same refusal is still the editor's (no new one): the dismissed notice stays dismissed.
    surface!.selectTool("bond-2");
    expect(notice.classList.contains("hidden")).toBe(true);
    // A second refusal with the same text, inside the editor's 5 s: shown.
    vi.advanceTimersByTime(1000);
    surface!.refuse(text);
    expect(notice.classList.contains("hidden")).toBe(false);
    expect(notice.textContent).toBe(text);
    // While shown, a third refusal keeps it up and restarts its time.
    vi.advanceTimersByTime(2000);
    surface!.refuse(text);
    vi.advanceTimersByTime(2000);
    expect(notice.classList.contains("hidden")).toBe(false);
    vi.advanceTimersByTime(400);
    expect(notice.classList.contains("hidden")).toBe(true);
    surface!.clearNotice();
    expect(notice.classList.contains("hidden")).toBe(true);
  });
});
