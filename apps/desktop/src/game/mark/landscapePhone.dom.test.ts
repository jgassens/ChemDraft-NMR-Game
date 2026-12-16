// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, type MarkGame } from "./app";
import { fragmentPageLayout } from "./fragmentLayout";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import { isLandscapePhoneSize, isPhoneSize } from "./phoneLayout";
import type { MarkPredictor } from "./predictor";
import { FakeDrawSurface } from "./testSurface";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

const originalSize = { width: window.innerWidth, height: window.innerHeight };
let game: MarkGame | undefined;

const resize = (width: number, height: number) => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
  window.dispatchEvent(new Event("resize"));
};

beforeEach(() => {
  localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  document.body.className = MARK_BODY_CLASS;
  document.body.innerHTML = MARK_BODY_HTML;
});

afterEach(() => {
  game?.dispose();
  game = undefined;
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  localStorage.clear();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: originalSize.width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: originalSize.height });
});

const mountSize = (width: number, height: number) => {
  resize(width, height);
  const workspace = document.getElementById("workspace-container")!;
  Object.defineProperty(workspace, "clientWidth", { configurable: true, get: () => window.innerWidth });
  Object.defineProperty(workspace, "clientHeight", { configurable: true, get: () => window.innerHeight - 44 });
  const predictor: MarkPredictor = { predict: async () => ({ result: fakeResult([]), atomIds: [] }), close: () => undefined };
  game = mountMarkGame(document, {
    createDrawSurface: () => new FakeDrawSurface(), createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false
  });
  return game;
};
const mountAt = (height: number) => mountSize(750, height);

const box = (id: string) => {
  const style = document.getElementById(id)!.style;
  return {
    minX: parseFloat(style.left), minY: parseFloat(style.top),
    maxX: parseFloat(style.left) + parseFloat(style.width), maxY: parseFloat(style.top) + parseFloat(style.height)
  };
};

describe("the sideways-phone media condition", () => {
  it("matches only landscape viewports at most 500 CSS px tall", () => {
    expect(isLandscapePhoneSize(750, 280)).toBe(true);
    expect(isLandscapePhoneSize(750, 326)).toBe(true);
    expect(isLandscapePhoneSize(750, 500)).toBe(true);
    expect(isLandscapePhoneSize(750, 501)).toBe(false);
    expect(isLandscapePhoneSize(950, 500)).toBe(true);
    expect(isLandscapePhoneSize(951, 500)).toBe(false);
    expect(isLandscapePhoneSize(1024, 480)).toBe(false);
    expect(isLandscapePhoneSize(1440, 480)).toBe(false);
    expect(isLandscapePhoneSize(375, 667)).toBe(false);
    expect(isLandscapePhoneSize(1280, 800)).toBe(false);
    expect(isPhoneSize(390, 699)).toBe(true);
    expect(isPhoneSize(844, 390)).toBe(true);
    expect(isPhoneSize(768, 1024)).toBe(false);
    expect(isPhoneSize(1024, 480)).toBe(false);
    expect(isPhoneSize(1440, 480)).toBe(false);
  });
});

describe.each([280, 326])("the mounted game at 750 x %i", height => {
  it("puts the whole fragment board and spectrum side by side without workspace scrolling", () => {
    const mounted = mountAt(height);
    const viewport = box("fragment-viewport");
    const spectrum = box("spectrum-panel");
    const workspaceHeight = height - 44;
    expect(spectrum.minY).toBe(12);
    expect(spectrum.maxY).toBe(workspaceHeight - 8);
    expect(viewport.maxY).toBe(workspaceHeight - 8);
    expect(viewport.maxX).toBeLessThan(spectrum.minX);
    expect(viewport.maxX - viewport.minX).toBeGreaterThan(340);
    expect(viewport.maxY - viewport.minY).toBe(height - 118);
    expect(document.getElementById("workspace-container")!.style.overflowY).toBe("");
    expect(document.getElementById("fragment-canvas")!.style.height).toBe(`${workspaceHeight}px`);
    for (const molecule of mounted.assembly.molecules) {
      const card = mounted.assembly.containerBox(molecule.id);
      expect(card.minX).toBeGreaterThanOrEqual(0);
      expect(card.minY).toBeGreaterThanOrEqual(0);
      expect(card.maxX).toBeLessThanOrEqual(viewport.maxX - viewport.minX);
      expect(card.maxY).toBeLessThanOrEqual(viewport.maxY - viewport.minY);
    }
    expect(mounted.assembly.scale).toBeGreaterThan(0);
  });

  it("keeps Draw's switch and spectrum in the compact geometry, and restores them in portrait", () => {
    const mounted = mountAt(height);
    mounted.setMode("draw");
    const mode = document.getElementById("mode-switch")!;
    expect(mode.style.left).toBe("62px");
    expect(mode.style.top).toBe("12px");
    expect(mode.style.transform).toBe("none");
    expect(document.getElementById("spectrum-panel")!.style.height).toBe("");
    resize(375, 667);
    expect(mode.style.left).toBe("");
    expect(mode.style.top).toBe("");
    expect(mode.style.transform).toBe("");
  });
});

describe.each([280, 326])("phone rotation with Debug and a solved card at 750 x %i", height => {
  it("does not reserve the CSS-hidden Debug panel's height", () => {
    mountAt(height);
    const before = box("fragment-viewport");
    const debug = document.getElementById("debug-mode-checkbox") as HTMLInputElement;
    debug.checked = true;
    debug.dispatchEvent(new Event("change"));
    expect(document.getElementById("debug-panel")!.classList.contains("hidden")).toBe(false);
    expect(box("fragment-viewport")).toEqual(before);
  });

  it("puts the congratulations card on the board, clear of the spectrum and its nucleus selector", () => {
    mountAt(height);
    document.getElementById("congrats-overlay")!.classList.remove("hidden");
    window.dispatchEvent(new Event("resize"));
    const congrats = document.getElementById("congrats-overlay")!.style;
    const spectrum = box("spectrum-panel");
    const viewport = box("fragment-viewport");
    expect(parseFloat(congrats.left) + parseFloat(congrats.width)).toBeLessThan(spectrum.minX);
    expect(parseFloat(congrats.top)).toBeGreaterThanOrEqual(70);
    expect(parseFloat(congrats.height)).toBe(48);
    expect(viewport.minY).toBeGreaterThan(parseFloat(congrats.top));
  });
});

describe("short desktop windows and tablets", () => {
  it.each([1024, 1440])("keeps the ordinary layout at %i x 480", width => {
    mountSize(width, 480);
    const spectrum = box("spectrum-panel");
    expect(spectrum.minX).toBe(12);
    expect(spectrum.maxX).toBe(width - 12);
    expect(document.getElementById("draw-canvas")!.style.width).toBe("");
  });
});

describe("the pure side-by-side layout", () => {
  it.each([280, 326])("uses the full workspace at 750 x %i", height => {
    const workspaceHeight = height - 44;
    const layout = fragmentPageLayout({
      width: 750, height: workspaceHeight, landscapePhone: true,
      toolbar: { width: 50, height: 176 }, modeSwitch: { width: 142, height: 50 }, hud: { width: 0, height: 0 }, spectrumHeight: 315
    });
    expect(layout.contentHeight).toBe(workspaceHeight);
    expect(layout.spectrum.minY).toBe(12);
    expect(layout.spectrum.maxY).toBe(workspaceHeight - 8);
    expect(layout.viewport.maxY).toBe(workspaceHeight - 8);
    expect(layout.viewport.maxX).toBeLessThan(layout.spectrum.minX);
    expect(layout.viewport.maxY - layout.viewport.minY).toBe(height - 118);
  });

  it("keeps the solved card and its pop-in clear of both the board and spectrum", () => {
    const layout = fragmentPageLayout({
      width: 750, height: 326 - 44, landscapePhone: true,
      toolbar: { width: 50, height: 176 }, modeSwitch: { width: 142, height: 50 }, hud: { width: 0, height: 0 },
      congrats: { width: 320, height: 48 }, spectrumHeight: 315
    });
    expect(layout.congrats!.maxX).toBeLessThanOrEqual(layout.spectrum.minX);
    expect(layout.congratsExtent!.maxX).toBeLessThanOrEqual(layout.spectrum.minX);
    expect(layout.viewport.minY).toBeGreaterThanOrEqual(layout.congratsExtent!.maxY);
    expect(layout.congrats!.maxY - layout.congrats!.minY).toBe(48);
  });
});
