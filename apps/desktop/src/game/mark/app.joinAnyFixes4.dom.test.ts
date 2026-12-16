// @vitest-environment jsdom
/**
 * On the page, round 4 of the join-any change: after Undo and after a new viewport size, as after a join or a
 * break, the fragment viewport scrolls the current piece wholly into view; the empty predicted spectrum says a
 * finished card can be tapped on a deal that has one.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { JOIN_TO_PREDICT_TEXT, mountMarkGame, TAP_FINISHED_TEXT, type MarkGame } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import type { MarkPredictor } from "./predictor";
import { fakeContext2d, type FakeContext2d } from "./testContext2d";
import { FakeDrawSurface } from "./testSurface";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

vi.mock("./structuresFile", async importOriginal => {
  const actual = await importOriginal<typeof import("./structuresFile")>();
  return {
    ...actual,
    parseStructuresFile: (source: string, bounds: Parameters<typeof actual.parseStructuresFile>[1] = {}) =>
      actual.parseStructuresFile(source, { ...bounds, checkMs: 0 })
  };
});

const bank = (name: string, smiles: string, fragments: string[]) =>
  JSON.stringify({ levels: [{ title: "L", problems: [{ name, smiles, hint: name, fragments: fragments.map(entry => ({ smiles: entry })) }] }] });
const PROPANE = bank("Propane", "CCC", ["C*", "C(*)*", "C*"]);
const FINISHED = bank("Ethane", "CC", ["CC", "O*"]);

const originalSize = { width: window.innerWidth, height: window.innerHeight };
const pointer = (target: EventTarget, type: string, x: number, y: number) => {
  const Ctor = (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
  const event = new Ctor(type, { clientX: x, clientY: y, bubbles: true });
  Object.defineProperty(event, "pointerId", { value: 1 });
  target.dispatchEvent(event);
};
const resize = (width: number, height: number) => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
  window.dispatchEvent(new Event("resize"));
};

describe("the fragment viewport after Undo and a resize, and the empty-spectrum hint", () => {
  let game: MarkGame | undefined;
  let canvas2d: FakeContext2d | undefined;
  /** The viewport's scroll, which jsdom does not keep. */
  let scroll: { left: number; top: number };

  afterEach(() => {
    game?.dispose();
    game = undefined;
    canvas2d = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
    localStorage.clear();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalSize.width });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: originalSize.height });
  });

  const mount = async (text: string, width = 375, height = 700) => {
    localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    canvas2d = fakeContext2d();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(canvas2d.context as never);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    resize(width, height);
    const workspace = document.getElementById("workspace-container")!;
    Object.defineProperty(workspace, "clientWidth", { configurable: true, get: () => window.innerWidth });
    Object.defineProperty(workspace, "clientHeight", { configurable: true, get: () => window.innerHeight - 56 });
    // The viewport's client area is the size the page lays it out at; its scroll is kept here.
    const viewport = document.getElementById("fragment-viewport")!;
    scroll = { left: 0, top: 0 };
    Object.defineProperty(viewport, "clientWidth", { configurable: true, get: () => Number.parseFloat(viewport.style.width) || 0 });
    Object.defineProperty(viewport, "clientHeight", { configurable: true, get: () => Number.parseFloat(viewport.style.height) || 0 });
    Object.defineProperty(viewport, "scrollLeft", { configurable: true, get: () => scroll.left, set: value => { scroll.left = Math.max(0, value); } });
    Object.defineProperty(viewport, "scrollTop", { configurable: true, get: () => scroll.top, set: value => { scroll.top = Math.max(0, value); } });
    const predictor: MarkPredictor = {
      predict: async () => ({ result: fakeResult([{ nucleus: "1H", peaks: [{ ppm: 0.9, nH: 6, multiplicity: "t" }] }]), atomIds: [] }),
      close: () => undefined
    };
    game = mountMarkGame(document, {
      createDrawSurface: () => new FakeDrawSurface(), createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false,
      loadBankText: async () => text
    });
    // The spectrum canvas has a size to draw in (jsdom lays nothing out).
    const canvas = document.getElementById("nmr-canvas")!;
    vi.spyOn(canvas, "getBoundingClientRect").mockImplementation(() => ({ left: 0, top: 0, width: 360, height: 200, right: 360, bottom: 200, x: 0, y: 0, toJSON: () => ({}) }));
    await game.bankLoaded;
    game.dismissSplashScreen();
    game.setMode("fragments");
    await vi.advanceTimersByTimeAsync(100);
    return game;
  };
  const clickPort = (fragmentId: number, index = 0) => {
    const fragment = game!.assembly.fragments[fragmentId];
    const point = game!.assembly.portPosition({ fragmentId, portId: fragment.ports[index].id })!;
    pointer(document.getElementById("fragment-viewport")!, "pointerdown", point.x - scroll.left, point.y - scroll.top);
    pointer(window, "pointerup", point.x - scroll.left, point.y - scroll.top);
  };
  /** Whether the viewport, scrolled as it is, shows the current piece's card whole. */
  const showsCurrentPiece = () => {
    const viewport = document.getElementById("fragment-viewport")!;
    const box = game!.assembly.cardBox(game!.assembly.currentCluster()!);
    return box.minX >= scroll.left - 1e-6 && box.maxX <= scroll.left + viewport.clientWidth + 1e-6 &&
      box.minY >= scroll.top - 1e-6 && box.maxY <= scroll.top + viewport.clientHeight + 1e-6;
  };
  const shownTexts = () => canvas2d!.calls.filter(call => call.name === "fillText").map(call => String(call.args[0]));

  it("Undo scrolls the current piece back into view", async () => {
    const loaded = await mount(PROPANE);
    clickPort(0);
    clickPort(1, 0);
    clickPort(1, 1);
    clickPort(2);
    await vi.advanceTimersByTimeAsync(100);
    expect(loaded.assembly.joinedBonds()).toHaveLength(2);
    // The player has panned far away from every card.
    scroll = { left: 900, top: 900 };
    document.getElementById("btn-frag-undo")!.click();
    await vi.advanceTimersByTimeAsync(100);
    expect(loaded.assembly.joinedBonds()).toHaveLength(1);
    expect(loaded.assembly.current).not.toBeNull();
    expect(showsCurrentPiece(), JSON.stringify(scroll)).toBe(true);
  });

  it("a new viewport size scrolls the current piece back into view", async () => {
    const loaded = await mount(PROPANE);
    clickPort(0);
    clickPort(1, 0);
    await vi.advanceTimersByTimeAsync(100);
    expect(loaded.assembly.current).not.toBeNull();
    scroll = { left: 900, top: 900 };
    resize(360, 640);
    await vi.advanceTimersByTimeAsync(100);
    expect(showsCurrentPiece(), JSON.stringify(scroll)).toBe(true);
  });

  it("says a finished card can be tapped on a deal that has one, and to join fragments on one that has none", async () => {
    await mount(FINISHED);
    // Only what is drawn from here: the default bank's deal was drawn before this one loaded.
    canvas2d!.reset();
    game!.refresh();
    await vi.advanceTimersByTimeAsync(100);
    expect(shownTexts()).toContain(TAP_FINISHED_TEXT);
    expect(shownTexts()).not.toContain(JOIN_TO_PREDICT_TEXT);
    // No longer than the hint it replaces, which fits one line at 360 px.
    expect(TAP_FINISHED_TEXT.length).toBeLessThanOrEqual(JOIN_TO_PREDICT_TEXT.length);
    game!.dispose();
    game = undefined;
    document.body.innerHTML = "";
    await mount(PROPANE);
    // Only what is drawn from here: the default bank's deal was drawn before this one loaded.
    canvas2d!.reset();
    game!.refresh();
    await vi.advanceTimersByTimeAsync(100);
    expect(shownTexts()).toContain(JOIN_TO_PREDICT_TEXT);
    expect(shownTexts()).not.toContain(TAP_FINISHED_TEXT);
  });
});
