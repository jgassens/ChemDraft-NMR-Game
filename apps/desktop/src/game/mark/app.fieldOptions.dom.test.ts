// @vitest-environment jsdom
/**
 * The options panel on the page: the magnet field strength redraws both spectra at the slider's field (at most
 * once an animation frame), asks the predictor nothing and keeps the score, the timer, the drawing, a solved
 * problem, the zoom, the hover and the pills; the panel keeps keys from the game's shortcuts and closes when the
 * tutorial opens; and the build area's choice is read as the window allows it now.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Nucleus } from "@nmr-game/core";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import type { WorkerPrediction } from "../predictionProtocol";
import { mountMarkGame, type MarkGame } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import { BUILD_AREA_STORAGE_KEY, FIELD_STORAGE_KEY } from "./options";
import type { MarkPredictor, ModelStatus } from "./predictor";
import { xAtPpm } from "./spectrumRenderer";
import { fakeContext2d, type FakeContext2d } from "./testContext2d";
import { drawnDocument, predictorReadback } from "./testMolecules";
import { FakeDrawSurface } from "./testSurface";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

const WIDTH = 900;
const HEIGHT = 281;

function ethylAcetate(nucleus: Nucleus): WorkerPrediction["result"] {
  const result = fakeResult([{ nucleus: "1H", peaks: [
    { ppm: 4.12, nH: 2, multiplicity: "q", jHz: [7.1] }, { ppm: 2.05, nH: 3, multiplicity: "s" }, { ppm: 1.26, nH: 3, multiplicity: "t", jHz: [7.1] }
  ] }]);
  [[1], [5], [0]].forEach((refs, index) => {
    result.resonances[index].atomRefs = refs.map(sourceAtomIndex => ({ sourceAtomIndex, element: "H" }));
  });
  expect(nucleus).toBe("1H");
  return { ...result, depiction: predictorReadback("CCOC(=O)C") };
}

interface Request {
  format: string;
  resolve: () => void;
}

function recordingPredictor(requests: Request[], hold: boolean): (onStatus: (status: ModelStatus) => void) => MarkPredictor {
  return onStatus => {
    onStatus({ state: "unavailable" });
    return {
      predict: (structure, _atomIds, _signal, nucleus = "1H") => new Promise(resolve => {
        const answer = () => resolve({ result: ethylAcetate(nucleus), atomIds: [] });
        requests.push({ format: structure.format, resolve: answer });
        if (!hold) answer();
      }),
      close: vi.fn()
    };
  };
}

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const text = (id: string) => byId(id).textContent?.trim();
const settle = () => vi.advanceTimersByTimeAsync(0);
const frame = () => vi.advanceTimersByTimeAsync(16);
const solveEthylAcetate = (game: MarkGame) =>
  (game.surface as FakeDrawSurface).commit(drawnDocument(["C", "C", "O", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 2], [3, 5, 1]]));
const slide = (field: number) => {
  const slider = byId<HTMLInputElement>("options-field");
  slider.value = String(field);
  slider.dispatchEvent(new Event("input", { bubbles: true }));
};
const key = (target: EventTarget, name: string) => target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
});

describe("the options panel on the page", () => {
  let game: MarkGame | undefined;
  let canvas2d: FakeContext2d;
  let requests: Request[];

  const mount = (hold = false) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    canvas2d = fakeContext2d();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(canvas2d.context as never);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    requests = [];
    game = mountMarkGame(document, {
      createDrawSurface: () => new FakeDrawSurface(), createPredictor: recordingPredictor(requests, hold), debounceMs: 0, autoDismissSplash: false
    });
    game.setMode("draw");
    const canvas = byId<HTMLCanvasElement>("nmr-canvas");
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: WIDTH, height: HEIGHT, right: WIDTH, bottom: HEIGHT, x: 0, y: 0, toJSON: () => ({}) });
    canvas.setPointerCapture = vi.fn();
    canvas.releasePointerCapture = vi.fn();
    canvas.hasPointerCapture = vi.fn(() => false);
    return game;
  };
  /** The spectrum frames drawn since the record was last cleared (renderDualSpectra clears the whole canvas once a frame). */
  const frames = () => canvas2d.calls.filter(call => call.name === "clearRect" && call.args[2] === WIDTH && call.args[3] === HEIGHT).length;
  /** How many drawn trace points lie exactly (to 1e-6 px) at `ppm`. */
  const pointsAt = (ppm: number) => canvas2d.calls.filter(call => call.name === "lineTo" && Math.abs(Number(call.args[0]) - xAtPpm(ppm, WIDTH)) < 1e-6).length;

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("starts at the stored field, or at 400 MHz for junk", async () => {
    localStorage.setItem(FIELD_STORAGE_KEY, "650");
    mount();
    await settle();
    expect(byId<HTMLInputElement>("options-field").value).toBe("650");
    expect(text("options-field-value")).toBe("650 MHz");
    expect(text("spectrum-conditions")).toBe("650 MHz • CDCl₃ • 12.0 → 0.0 ppm");
    expect(byId("splash-screen").textContent!.replace(/\s+/g, " ")).toContain("Calibrating 650 MHz magnet...");
    game!.dispose();
    game = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.setItem(FIELD_STORAGE_KEY, "625");
    mount();
    await settle();
    expect(byId<HTMLInputElement>("options-field").value).toBe("400");
    expect(text("spectrum-conditions")).toBe("400 MHz • CDCl₃ • 12.0 → 0.0 ppm");
  });

  it("redraws at most once an animation frame while the slider moves, and asks the predictor nothing", async () => {
    const loaded = mount();
    loaded.dismissSplashScreen();
    await settle();
    (loaded.surface as FakeDrawSurface).commit(drawnDocument(["C", "C", "O"], [[0, 1, 1], [1, 2, 1]]));
    await settle();
    await frame();
    const asked = requests.length;
    byId("btn-options").click();
    canvas2d.reset();
    for (let field = 450; field <= 1000; field += 50) slide(field);
    expect(frames()).toBe(0);
    expect(text("spectrum-conditions")).toBe("1000 MHz • CDCl₃ • 12.0 → 0.0 ppm");
    await frame();
    expect(frames()).toBe(1);
    await frame();
    expect(frames()).toBe(1);
    expect(requests.length).toBe(asked);
    expect(localStorage.getItem(FIELD_STORAGE_KEY)).toBe("1000");
  });

  it("draws both spectra at the field set, a prediction landing mid-drag included, and on the 400 MHz grid again back at 400", async () => {
    const loaded = mount(true);
    loaded.dismissSplashScreen();
    await settle();
    // The target's prediction is still out when the slider moves.
    slide(700);
    await frame();
    requests.find(request => request.format === "smiles")!.resolve();
    await settle();
    solveEthylAcetate(loaded);
    await settle();
    const live = requests.find(request => request.format !== "smiles")!;
    slide(950);
    live.resolve();
    slide(1000);
    await settle();
    canvas2d.reset();
    await frame();
    // The triplet's outer lines at 1.26 ± 7.1/1000 ppm and the quartet's at 4.12 ± 3 x 3.55/1000 are sampled
    // exactly, in the target's trace and the prediction's.
    for (const ppm of [1.26 - 0.0071, 1.26 + 0.0071, 4.12 - 0.01065, 4.12 + 0.01065]) {
      expect(pointsAt(ppm), `${ppm}`).toBeGreaterThanOrEqual(2);
    }
    expect(requests.length).toBe(2);
    // At 400 MHz the full view samples only its 4,800-point grid, as it always did.
    canvas2d.reset();
    slide(400);
    await frame();
    expect(frames()).toBeGreaterThan(0);
    for (const ppm of [1.26 - 0.0071, 1.26 + 0.0071, 1.26 - 0.01775, 1.26 + 0.01775]) expect(pointsAt(ppm), `${ppm}`).toBe(0);
    expect(requests.length).toBe(2);
  });

  it("keeps the score, the timer, the drawing, the solve, the zoom, the hover and the pills", async () => {
    const loaded = mount();
    loaded.dismissSplashScreen();
    await settle();
    const drawing = drawnDocument(["C", "C", "O", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 2], [3, 5, 1]]);
    (loaded.surface as FakeDrawSurface).commit(drawing);
    await settle();
    await vi.advanceTimersByTimeAsync(1_800);
    expect(text("match-text")).toBe("Matched!");
    const canvas = byId("nmr-canvas");
    // A pinch zoom, then the pointer over the spectrum.
    const pointer = (type: string, pointerId: number, x: number, pointerType = "touch") => canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, clientX: x, clientY: 150, pointerId, pointerType, button: 0, buttons: type === "pointerup" ? 0 : 1
    }));
    pointer("pointerdown", 1, 300);
    pointer("pointerdown", 2, 600);
    pointer("pointermove", 1, 200);
    pointer("pointermove", 2, 700);
    pointer("pointerup", 1, 200);
    pointer("pointerup", 2, 700);
    pointer("pointermove", 9, 450, "mouse");
    const range = /([\d.]+) → ([\d.]+) ppm$/.exec(text("spectrum-conditions")!)![0];
    expect(range).not.toBe("12.0 → 0.0 ppm");
    const hover = text("hover-ppm-readout");
    expect(hover).toMatch(/^δ /);
    const score = text("score-display");
    const timer = text("timer-display");
    const asked = requests.length;

    byId("btn-options").click();
    slide(900);
    await frame();
    canvas2d.reset();
    await frame();
    expect(requests.length).toBe(asked);
    expect(text("match-text")).toBe("Matched!");
    expect(byId("congrats-overlay").classList.contains("hidden")).toBe(false);
    expect(text("score-display")).toBe(score);
    expect(text("timer-display")).toBe(timer);
    expect((loaded.surface as FakeDrawSurface).document).toBe(drawing);
    expect(text("spectrum-conditions")).toBe(`900 MHz • CDCl₃ • ${range}`);
    expect(text("hover-ppm-readout")).toBe(hover);
    const texts = canvas2d.calls.filter(call => call.name === "fillText").map(call => String(call.args[0]));
    expect(texts.filter(entry => /^H[a-c] · /.test(entry)).length).toBeGreaterThan(0);
    // The hover line is still drawn.
    expect(canvas2d.calls.some(call => call.name === "setLineDash" && JSON.stringify(call.args[0]) === "[4,3]")).toBe(true);
  });

  it("keeps keys in the panel from the game's shortcuts, and the tutorial closes it", async () => {
    const loaded = mount();
    loaded.dismissSplashScreen();
    await settle();
    const surface = loaded.surface as FakeDrawSurface;
    const gear = byId<HTMLButtonElement>("btn-options");
    gear.click();
    const panel = byId("options-panel");
    expect(document.activeElement).toBe(panel);
    key(panel, "2");
    key(byId("options-build"), "e");
    expect(surface.selected).toEqual([]);
    key(panel, "Escape");
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(gear);
    key(document.body, "2");
    expect(surface.selected).toEqual(["bond-2"]);

    gear.click();
    expect(panel.hidden).toBe(false);
    byId<HTMLButtonElement>("btn-how-to-play").click();
    expect(byId("tutorial-overlay").hidden).toBe(false);
    expect(panel.hidden).toBe(true);
    expect(gear.getAttribute("aria-expanded")).toBe("false");
  });

  it("wants the build area only when chosen and offered at the window's size now", async () => {
    const width = window.innerWidth;
    try {
      window.innerWidth = 1300;
      let loaded = mount();
      await settle();
      expect(loaded.buildAreaWanted()).toBe(false);
      loaded.dispose();
      game = undefined;
      vi.useRealTimers();
      vi.restoreAllMocks();
      localStorage.setItem(BUILD_AREA_STORAGE_KEY, "on");
      loaded = mount();
      await settle();
      expect(loaded.buildAreaWanted()).toBe(true);
      window.innerWidth = 1100;
      window.dispatchEvent(new Event("resize"));
      expect(loaded.buildAreaWanted()).toBe(false);
      window.innerWidth = 1300;
      window.dispatchEvent(new Event("resize"));
      expect(loaded.buildAreaWanted()).toBe(true);
      // Until Fragments mode can show it, the panel has no switch for it.
      byId("btn-options").click();
      expect(byId("options-build-row").hidden).toBe(true);
    } finally {
      window.innerWidth = width;
    }
  });
});
