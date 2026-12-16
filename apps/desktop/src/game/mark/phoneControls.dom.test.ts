// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, type MarkGame } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import { LANDSCAPE_PHONE_MEDIA_QUERY, UPRIGHT_PHONE_MEDIA_QUERY } from "./phoneLayout";
import type { MarkPredictor } from "./predictor";
import { FakeDrawSurface } from "./testSurface";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

const originalSize = { width: window.innerWidth, height: window.innerHeight };
let game: MarkGame | undefined;
let surface: FakeDrawSurface | undefined;

const resize = (width: number, height: number) => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
  window.dispatchEvent(new Event("resize"));
};

function mount(width: number, height: number) {
  resize(width, height);
  const workspace = document.getElementById("workspace-container")!;
  Object.defineProperty(workspace, "clientWidth", { configurable: true, get: () => window.innerWidth });
  Object.defineProperty(workspace, "clientHeight", {
    configurable: true,
    get: () => window.innerHeight - (window.innerWidth <= 600 && window.innerHeight >= window.innerWidth ? 56 : 44)
  });
  surface = new FakeDrawSurface();
  const predictor: MarkPredictor = { predict: async () => ({ result: fakeResult([]), atomIds: [] }), close: () => undefined };
  game = mountMarkGame(document, {
    createDrawSurface: () => surface!, createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false
  });
  return game;
}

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

describe("phone headers", () => {
  it("keeps one fixed-height, non-wrapping row in both orientations", () => {
    const css = document.querySelector("style")!.textContent!;
    for (const [query, height] of [[UPRIGHT_PHONE_MEDIA_QUERY, 56], [LANDSCAPE_PHONE_MEDIA_QUERY, 44]] as const) {
      const block = css.slice(css.indexOf(`@media ${query}`));
      expect(block).toContain(`height: ${height}px; min-height: ${height}px; max-height: ${height}px;`);
      expect(block).toContain("flex-wrap: nowrap;");
      expect(block).toContain("#match-text { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }");
    }
  });

  it("keeps the complete Time's Up status as the pill's accessible name", () => {
    mount(390, 699).dismissSplashScreen();
    vi.advanceTimersByTime(31000);
    const text = document.getElementById("match-text")!;
    expect(text.textContent).toBe("Time's Up (Solve for 500 pts)");
    expect(document.getElementById("match-pill")!.getAttribute("aria-label")).toBe(text.textContent);
    expect(text.title).toBe(text.textContent);
  });
});

describe("phone-only controls and notices", () => {
  it("shows a Draw refusal briefly, without using the hidden permanent hint", () => {
    mount(390, 699).setMode("draw");
    surface!.notice = "That bond would exceed the atom's valence";
    surface!.selectTool("bond-1");
    const notice = document.getElementById("draw-tool-notice")!;
    expect(notice.classList.contains("hidden")).toBe(false);
    expect(notice.textContent).toBe(surface!.notice);
    expect(document.getElementById("draw-hint")!.classList.contains("hidden")).toBe(false);
    vi.advanceTimersByTime(2399);
    expect(notice.classList.contains("hidden")).toBe(false);
    vi.advanceTimersByTime(1);
    expect(notice.classList.contains("hidden")).toBe(true);
    surface!.selectTool("bond-2");
    window.dispatchEvent(new Event("resize"));
    expect(notice.classList.contains("hidden")).toBe(true);
  });

  it("reserves no Fragments space for Debug on an upright phone", () => {
    mount(390, 699);
    const before = document.getElementById("fragment-viewport")!.style.cssText;
    const debug = document.getElementById("debug-mode-checkbox") as HTMLInputElement;
    debug.checked = true;
    debug.dispatchEvent(new Event("change"));
    expect(document.getElementById("fragment-viewport")!.style.cssText).toBe(before);
    const css = document.querySelector("style")!.textContent!;
    expect(css.slice(css.indexOf(`@media ${UPRIGHT_PHONE_MEDIA_QUERY}`))).toContain(".hdr-status > label[for=\"debug-mode-checkbox\"]");
    expect(css.slice(css.indexOf(`@media ${UPRIGHT_PHONE_MEDIA_QUERY}`))).toContain("#debug-panel { display: none !important; }");
  });

  it("lays out the upright solved bar at its full height with the board below it", () => {
    mount(390, 699);
    document.getElementById("congrats-overlay")!.classList.remove("hidden");
    document.getElementById("next-problem-cta-wrap")!.classList.remove("hidden");
    window.dispatchEvent(new Event("resize"));
    const overlay = document.getElementById("congrats-overlay")!.style;
    const viewport = document.getElementById("fragment-viewport")!.style;
    expect(parseFloat(overlay.height)).toBe(48);
    expect(parseFloat(viewport.top)).toBeGreaterThan(parseFloat(overlay.top) + parseFloat(overlay.height));
    expect(document.getElementById("btn-congrats-next")!.textContent).toContain("Next Problem");
  });
});
