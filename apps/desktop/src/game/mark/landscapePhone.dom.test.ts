// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, type MarkGame } from "./app";
import { fragmentPageLayout, isLandscapePhoneSize } from "./fragmentLayout";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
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

const mountAt = (height: number) => {
  resize(750, height);
  const workspace = document.getElementById("workspace-container")!;
  Object.defineProperty(workspace, "clientWidth", { configurable: true, get: () => window.innerWidth });
  Object.defineProperty(workspace, "clientHeight", { configurable: true, get: () => window.innerHeight - 44 });
  const predictor: MarkPredictor = { predict: async () => ({ result: fakeResult([]), atomIds: [] }), close: () => undefined };
  game = mountMarkGame(document, {
    createDrawSurface: () => new FakeDrawSurface(), createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false
  });
  return game;
};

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
    expect(isLandscapePhoneSize(375, 667)).toBe(false);
    expect(isLandscapePhoneSize(1280, 800)).toBe(false);
  });
});

describe.each([280, 326])("the mounted game at 750 x %i", height => {
  it("puts the whole fragment board and spectrum side by side without workspace scrolling", () => {
    const mounted = mountAt(height);
    const viewport = box("fragment-viewport");
    const spectrum = box("spectrum-panel");
    const workspaceHeight = height - 44;
    expect(spectrum.minY).toBe(4);
    expect(spectrum.maxY).toBe(workspaceHeight - 8);
    expect(viewport.maxY).toBe(workspaceHeight - 8);
    expect(viewport.maxX).toBeLessThan(spectrum.minX);
    expect(viewport.maxX - viewport.minX).toBeGreaterThan(340);
    expect(viewport.maxY - viewport.minY).toBe(height - 90);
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
    expect(mode.style.left).toBe("56px");
    expect(mode.style.top).toBe("4px");
    expect(mode.style.transform).toBe("none");
    expect(document.getElementById("spectrum-panel")!.style.height).toBe("");
    resize(375, 667);
    expect(mode.style.left).toBe("");
    expect(mode.style.top).toBe("");
    expect(mode.style.transform).toBe("");
  });
});

describe("the pure side-by-side layout", () => {
  it.each([280, 326])("uses the full workspace at 750 x %i", height => {
    const workspaceHeight = height - 44;
    const layout = fragmentPageLayout({
      width: 750, height: workspaceHeight, landscapePhone: true,
      toolbar: { width: 44, height: 126 }, modeSwitch: { width: 142, height: 30 }, hud: { width: 0, height: 0 }, spectrumHeight: 315
    });
    expect(layout.contentHeight).toBe(workspaceHeight);
    expect(layout.spectrum.minY).toBe(4);
    expect(layout.spectrum.maxY).toBe(workspaceHeight - 8);
    expect(layout.viewport.maxY).toBe(workspaceHeight - 8);
    expect(layout.viewport.maxX).toBeLessThan(layout.spectrum.minX);
    expect(layout.viewport.maxY - layout.viewport.minY).toBe(height - 90);
  });
});
