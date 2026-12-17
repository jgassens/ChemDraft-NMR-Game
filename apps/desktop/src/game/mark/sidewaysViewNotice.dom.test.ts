// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, type MarkGame } from "./app";
import { CARRY_OFFER_NOTICE } from "./fragmentCarry";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import { landscapeDrawRailColumns, landscapeDrawSwitchLeft } from "./phoneLayout";
import type { MarkPredictor } from "./predictor";
import { cascaded, cascadedPx, pageRules, type Viewport } from "./testCascade";
import { drawnDocument } from "./testMolecules";
import { FakeDrawSurface } from "./testSurface";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

const rules = pageRules();
const originalSize = { width: window.innerWidth, height: window.innerHeight };
const viewports: Viewport[] = [
  { width: 667, height: 331 }, { width: 750, height: 230 }, { width: 844, height: 340 },
  { width: 932, height: 380 }, { width: 750, height: 200 }
];
let game: MarkGame | undefined;
let surface: FakeDrawSurface | undefined;

const byId = (id: string) => document.getElementById(id)!;
const value = (element: Element, property: string, viewport: Viewport) => cascaded(element, property, viewport, rules);
const px = (element: Element, property: string, viewport: Viewport) => cascadedPx(element, property, viewport, rules);

beforeEach(() => {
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
  document.body.innerHTML = "";
  localStorage.clear();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: originalSize.width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: originalSize.height });
});

function mount(viewport: Viewport): MarkGame {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: viewport.width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: viewport.height });
  const workspace = byId("workspace-container");
  Object.defineProperty(workspace, "clientWidth", { configurable: true, value: viewport.width });
  Object.defineProperty(workspace, "clientHeight", { configurable: true, value: viewport.height - 44 });
  window.dispatchEvent(new Event("resize"));
  surface = new FakeDrawSurface();
  const predictor: MarkPredictor = { predict: async () => ({ result: fakeResult([]), atomIds: [] }), close: () => undefined };
  game = mountMarkGame(document, {
    createDrawSurface: () => surface!, createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false
  });
  return game;
}

function showOffer(mounted: MarkGame): void {
  surface!.commit(drawnDocument(["C", "O"], [[0, 1, 1]]));
  mounted.setMode("fragments");
  expect(mounted.assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" })).toBe(true);
  mounted.refresh();
  mounted.setMode("draw");
  expect(byId("carry-notice").classList.contains("hidden")).toBe(false);
}

describe.each(viewports)("sideways Draw notices at $width x $height", viewport => {
  it("keeps the carry and bank notices clear of the switch, rail and spectrum", () => {
    const mounted = mount(viewport);
    showOffer(mounted);
    byId("bank-notice").classList.remove("hidden");
    const workspaceHeight = viewport.height - 44;
    const railColumns = landscapeDrawRailColumns(viewport.height);
    const railRight = 4 + railColumns * 32 + 10;
    const switchBottom = 12 + 50;
    const spectrumLeft = viewport.width * 0.55 + 3;

    for (const id of ["carry-notice", "bank-notice"]) {
      const notice = byId(id);
      expect(value(notice, "position", viewport), id).toBe("absolute");
      const hud = byId("hud-right");
      const left = px(hud, "left", viewport) + px(notice, "left", viewport);
      // Tailwind's top-4 supplies the notices column's 16px top; the bottom is 8px.
      const top = 16 + px(notice, "top", viewport);
      const right = viewport.width - (viewport.width * 0.45 + 5);
      const maxHeight = workspaceHeight - 24 - px(notice, "top", viewport);
      expect(left, id).toBeGreaterThanOrEqual(railRight);
      expect(top, id).toBeGreaterThanOrEqual(switchBottom);
      expect(right, id).toBeLessThan(spectrumLeft);
      expect(top + maxHeight, id).toBeLessThanOrEqual(workspaceHeight - 8);
      expect(value(notice, "overflow-y", viewport), id).toBe("auto");
    }
    expect(px(byId("mode-switch"), "left", viewport)).toBe(landscapeDrawSwitchLeft(viewport.height));
  });

  it("keeps the offer compact, its full wording accessible, and both tap targets at least 32px", () => {
    const mounted = mount(viewport);
    showOffer(mounted);
    const notice = byId("carry-notice");
    const replace = byId("btn-carry-replace");
    expect(notice.classList.contains("carry-offer")).toBe(true);
    expect(byId("carry-notice-text").textContent).toBe(CARRY_OFFER_NOTICE);
    expect(replace.textContent).toBe("Replace with Fragments structure");
    expect(replace.getAttribute("aria-label")).toBe("Replace with Fragments structure");
    expect(px(replace, "min-height", viewport)).toBeGreaterThanOrEqual(32);
    expect(px(byId("btn-dismiss-carry-notice"), "min-width", viewport)).toBeGreaterThanOrEqual(32);
    expect(px(byId("btn-dismiss-carry-notice"), "min-height", viewport)).toBeGreaterThanOrEqual(32);
    expect(value(notice, "flex-wrap", viewport)).toBe("wrap");

    const css = document.querySelector("style")!.textContent!;
    expect(css).toContain('content: "Draw kept its own drawing."');
    expect(css).toContain('content: "Use Fragments"');
    expect(value(byId("carry-notice-text"), "font-size", viewport)).toBe("0px");
    expect(value(replace, "font-size", viewport)).toBe("0px");
  });
});

describe("carry notice wording outside sideways phones", () => {
  it("keeps the full visible wording on desktop", () => {
    const viewport = { width: 1280, height: 800 };
    const mounted = mount(viewport);
    showOffer(mounted);
    expect(value(byId("carry-notice-text"), "font-size", viewport)).not.toBe("0px");
    expect(value(byId("btn-carry-replace"), "font-size", viewport)).not.toBe("0px");
  });

  it("does not displace the upright notice", () => {
    const viewport = { width: 390, height: 699 };
    const mounted = mount(viewport);
    // mount's landscape-only workspace stubs are corrected here, as in the existing phone suites.
    Object.defineProperty(byId("workspace-container"), "clientHeight", { configurable: true, value: viewport.height - 56 });
    window.dispatchEvent(new Event("resize"));
    showOffer(mounted);
    expect(px(byId("carry-notice"), "top", viewport)).toBe(108);
    expect(value(byId("carry-notice-text"), "font-size", viewport)).not.toBe("0px");
  });
});
