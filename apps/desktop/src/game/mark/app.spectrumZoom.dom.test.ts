// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, type MarkGame } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import type { MarkPredictor, ModelStatus } from "./predictor";
import { FakeDrawSurface } from "./testSurface";
import { fakeContext2d, type FakeContext2d } from "./testContext2d";
import { drawnDocument, predictorReadback } from "./testMolecules";
import { TUTORIAL_SEEN_KEY } from "./tutorial";
import { PAD_LEFT, PAD_RIGHT } from "./spectrumRenderer";

const WIDTH = 900;
const HEIGHT = 281;
const PLOT_WIDTH = WIDTH - PAD_LEFT - PAD_RIGHT;
const FULL_RANGE = "12.0 → 0.0 ppm";

function prediction() {
  const result = fakeResult([{ nucleus: "1H", peaks: [
    { ppm: 4.12, nH: 2, multiplicity: "q", jHz: [7.1] },
    { ppm: 2.05, nH: 3, multiplicity: "s" },
    { ppm: 1.26, nH: 3, multiplicity: "t", jHz: [7.1] }
  ] }]);
  const refs = [[1], [5], [0]];
  result.resonances.forEach((resonance, index) => {
    resonance.atomRefs = refs[index].map(sourceAtomIndex => ({ sourceAtomIndex, element: "H" }));
  });
  return { ...result, depiction: predictorReadback("CCOC(=O)C") };
}

function createPredictor(onStatus: (status: ModelStatus) => void): MarkPredictor {
  onStatus({ state: "unavailable" });
  return { predict: async () => ({ result: prediction(), atomIds: [] }), close: vi.fn() };
}

const range = () => {
  const text = document.getElementById("spectrum-conditions")!.textContent!;
  const match = /([\d.]+) → ([\d.]+) ppm$/.exec(text)!;
  return { max: Number(match[1]), min: Number(match[2]), text: match[0] };
};
const resetHidden = () => document.getElementById("spectrum-reset")!.classList.contains("hidden");
const explanationHidden = () => document.querySelector<HTMLElement>('[aria-labelledby="peak-explanation-heading"]')!.hidden;
const xAt = (ppm: number) => PAD_LEFT + (12 - ppm) / 12 * PLOT_WIDTH;

describe("spectrum touch zoom", () => {
  let game: MarkGame;
  let canvas: HTMLCanvasElement;
  let recorder: FakeContext2d;

  const send = (type: string, pointerId: number, x: number, y = 150, options: { pointerType?: string; timeStamp?: number } = {}) => {
    const event = new PointerEvent(type, {
      bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId,
      pointerType: options.pointerType ?? "touch", button: 0, buttons: type === "pointerup" ? 0 : 1
    });
    if (options.timeStamp !== undefined) Object.defineProperty(event, "timeStamp", { value: options.timeStamp });
    canvas.dispatchEvent(event);
    return event;
  };
  const click = (x: number, y = 150) => canvas.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  const pinch = (before: [number, number], after: [number, number]) => {
    send("pointerdown", 1, before[0]);
    send("pointerdown", 2, before[1]);
    send("pointermove", 1, after[0]);
    send("pointermove", 2, after[1]);
    send("pointerup", 1, after[0]);
    send("pointerup", 2, after[1]);
  };
  const solve = async () => {
    (game.surface as FakeDrawSurface).commit(drawnDocument(
      ["C", "C", "O", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 2], [3, 5, 1]]
    ));
    await vi.advanceTimersByTimeAsync(1800);
  };
  const pill = (text: string) => {
    const call = recorder.calls.filter(call => call.name === "fillText" && call.args[0] === text).at(-1);
    if (!call) throw new Error(`No drawn pill ${text}`);
    return { x: Number(call.args[1]), y: Number(call.args[2]) };
  };

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    localStorage.clear();
    localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
    recorder = fakeContext2d();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(recorder.context as never);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    game = mountMarkGame(document, { createDrawSurface: () => new FakeDrawSurface(), createPredictor, debounceMs: 0, autoDismissSplash: false });
    game.setMode("draw");
    game.dismissSplashScreen();
    canvas = document.getElementById("nmr-canvas") as HTMLCanvasElement;
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: WIDTH, height: HEIGHT, right: WIDTH, bottom: HEIGHT, x: 0, y: 0, toJSON: () => ({}) });
    canvas.setPointerCapture = vi.fn();
    canvas.releasePointerCapture = vi.fn();
    canvas.hasPointerCapture = vi.fn(() => false);
    await vi.advanceTimersByTimeAsync(0);
    game.refresh();
  });

  afterEach(() => {
    game.dispose();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("pinches horizontally while keeping the ppm under both fingers", () => {
    const oldFirst = 12 - (300 - PAD_LEFT) / PLOT_WIDTH * 12;
    const oldSecond = 12 - (600 - PAD_LEFT) / PLOT_WIDTH * 12;
    pinch([300, 600], [200, 700]);
    expect(resetHidden()).toBe(false);
    expect(range().max - range().min).toBeCloseTo(7.2, 1);
    for (const [x, ppm] of [[200, oldFirst], [700, oldSecond]] as const) {
      send("pointermove", 9, x, HEIGHT - 20, { pointerType: "mouse" });
      expect(document.getElementById("hover-ppm-readout")!.textContent).toBe(`δ ${ppm.toFixed(2)} ppm`);
    }
    expect(explanationHidden()).toBe(true);
    expect(document.getElementById("nmr-canvas")!.style.touchAction).toBe("none");
  });

  it("positions the whole-spectrum button as soon as the first pinch makes it visible", () => {
    const button = document.getElementById("spectrum-reset") as HTMLButtonElement;
    send("pointerdown", 1, 300);
    send("pointerdown", 2, 600);
    send("pointermove", 1, 250);
    send("pointermove", 2, 650);
    expect(resetHidden()).toBe(false);
    const visibleCorner = `${button.style.left}/${button.style.right}`;
    expect(["6px/", "/6px"]).toContain(visibleCorner);
    send("pointerup", 1, 250);
    send("pointerup", 2, 650);
    expect(`${button.style.left}/${button.style.right}`).toBe(visibleCorner);
  });

  it("reanchors a vertically stacked pinch to pan while close and zoom after separating", () => {
    pinch([300, 600], [250, 650]);
    const initial = range();
    send("pointerdown", 1, 400, 100);
    send("pointerdown", 2, 406, 200);
    send("pointermove", 1, 350, 100);
    send("pointermove", 2, 356, 200);
    const panned = range();
    expect(initial.max - panned.max).toBeCloseTo(50 * (initial.max - initial.min) / PLOT_WIDTH, 1);
    expect(panned.max - panned.min).toBeCloseTo(initial.max - initial.min, 1);

    send("pointermove", 1, 300, 100);
    const separated = range();
    expect(separated.max - separated.min).toBeCloseTo(panned.max - panned.min, 1);
    send("pointermove", 1, 290, 100);
    expect(range().max - range().min).toBeLessThan(separated.max - separated.min);
    send("pointerup", 1, 290, 100);
    send("pointerup", 2, 356, 200);
  });

  it("computes each move from the pinch anchor, without limit clamping accumulating between fingers", () => {
    send("pointerdown", 1, 200);
    send("pointerdown", 2, 700);
    send("pointermove", 1, 300);
    send("pointermove", 2, 800);
    expect(range().text).toBe(FULL_RANGE);
    send("pointerup", 1, 300);
    send("pointerup", 2, 800);
  });

  it("hands a pinch over to one-finger panning without a jump", () => {
    send("pointerdown", 1, 300);
    send("pointerdown", 2, 500);
    send("pointermove", 1, 250);
    send("pointermove", 2, 550);
    send("pointerup", 1, 250);
    const before = range();
    send("pointermove", 2, 600);
    const after = range();
    expect(after.max - before.max).toBeCloseTo(50 * (before.max - before.min) / PLOT_WIDTH, 1);
    expect(after.max - after.min).toBeCloseTo(before.max - before.min, 1);
    send("pointerup", 2, 600);
    expect(explanationHidden()).toBe(true);
  });

  it("ignores a third finger during a pinch", () => {
    send("pointerdown", 1, 300);
    send("pointerdown", 2, 600);
    send("pointerdown", 3, 450);
    send("pointermove", 1, 250);
    const before = range();
    send("pointermove", 3, 800);
    expect(range()).toEqual(before);
    send("pointerup", 3, 800);
    send("pointermove", 2, 650);
    expect(range().max - range().min).toBeLessThan(before.max - before.min);
    send("pointerup", 1, 250);
    send("pointerup", 2, 650);
    expect(explanationHidden()).toBe(true);
  });

  it("pans with one finger only while zoomed", () => {
    send("pointerdown", 1, 400);
    send("pointermove", 1, 500);
    send("pointerup", 1, 500);
    expect(range().text).toBe(FULL_RANGE);

    pinch([300, 600], [250, 650]);
    const before = range();
    send("pointerdown", 4, 400);
    send("pointermove", 4, 550);
    send("pointerup", 4, 550);
    expect(range().max, JSON.stringify({ before, after: range(), readout: document.getElementById("hover-ppm-readout")!.textContent })).toBeGreaterThan(before.max);
    expect(range().max - range().min).toBeCloseTo(before.max - before.min, 1);
  });

  it("opens the right visible peak with a tap after zooming, but never at a pinch's end", async () => {
    await solve();
    pinch([xAt(2.05) - 75, xAt(2.05) + 75], [xAt(2.05) - 150, xAt(2.05) + 150]);
    recorder.reset();
    game.refresh();
    const hb = pill("Hb · 3H (s)");
    send("pointerdown", 7, hb.x, hb.y);
    send("pointerup", 7, hb.x, hb.y);
    expect(explanationHidden()).toBe(true);
    click(hb.x, hb.y);
    expect(explanationHidden()).toBe(false);
    expect(document.querySelector('[aria-labelledby="peak-explanation-heading"]')!.textContent).toContain("Predicted Hb:");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    send("pointerdown", 8, hb.x, hb.y);
    send("pointerdown", 9, hb.x + 30, hb.y);
    send("pointerup", 8, hb.x, hb.y);
    send("pointerup", 9, hb.x + 30, hb.y);
    click(hb.x, hb.y);
    expect(explanationHidden()).toBe(true);
  });

  it("keeps zoomed hit testing inside the plot while preserving structure-card priority", async () => {
    await solve();
    pinch([xAt(2.05) - 75, xAt(2.05) + 75], [xAt(2.05) - 150, xAt(2.05) + 150]);
    click(400, 35);
    recorder.reset();
    game.refresh();
    const hb = pill("Hb · 3H (s)");

    click(hb.x, HEIGHT - 8);
    expect(explanationHidden()).toBe(true);
    click(2, hb.y);
    expect(explanationHidden()).toBe(true);

    const badge = document.querySelector("#spectrum-structure g[data-atom='5'] rect")!;
    const x = Number(badge.getAttribute("x")) + Number(badge.getAttribute("width")) / 2;
    const y = Number(badge.getAttribute("y")) + Number(badge.getAttribute("height")) / 2;
    click(x, y);
    expect(explanationHidden()).toBe(false);
    expect(document.querySelector('[aria-labelledby="peak-explanation-heading"]')!.textContent).toContain("Predicted Hb:");
  });

  it("lets the next mouse pointerdown clear a cancelled touch's click suppression", async () => {
    await solve();
    recorder.reset();
    game.refresh();
    const hb = pill("Hb · 3H (s)");
    send("pointerdown", 1, hb.x, hb.y);
    send("pointercancel", 1, hb.x, hb.y);
    send("pointerdown", 2, hb.x, hb.y, { pointerType: "mouse" });
    send("pointerup", 2, hb.x, hb.y, { pointerType: "mouse" });
    click(hb.x, hb.y);
    expect(explanationHidden()).toBe(false);
  });

  it("uses the gesture's furthest travel, including there-and-back movement, for its own click and double-tap test", async () => {
    await solve();
    recorder.reset();
    game.refresh();
    const hb = pill("Hb · 3H (s)");
    send("pointerdown", 1, hb.x, hb.y);
    send("pointermove", 1, hb.x + 30, hb.y);
    send("pointermove", 1, hb.x, hb.y);
    send("pointerup", 1, hb.x, hb.y);
    expect(explanationHidden()).toBe(true);
    click(hb.x, hb.y);
    expect(explanationHidden()).toBe(true);

    pinch([300, 600], [200, 700]);
    send("pointerdown", 2, 60, 35, { timeStamp: 100 });
    send("pointerup", 2, 60, 35, { timeStamp: 110 });
    send("pointerdown", 3, 60, 35, { timeStamp: 200 });
    send("pointermove", 3, 90, 35, { timeStamp: 205 });
    send("pointermove", 3, 60, 35, { timeStamp: 208 });
    send("pointerup", 3, 60, 35, { timeStamp: 210 });
    expect(resetHidden()).toBe(false);
  });

  it("resets with the whole-spectrum button and with a double tap away from a peak", () => {
    pinch([300, 600], [200, 700]);
    const button = document.getElementById("spectrum-reset") as HTMLButtonElement;
    expect(button.getAttribute("aria-label")).toBe("Show the whole spectrum");
    expect(button.title).toBe("Show the whole spectrum");
    button.click();
    expect(range().text).toBe(FULL_RANGE);
    expect(resetHidden()).toBe(true);

    pinch([300, 600], [200, 700]);
    send("pointerdown", 1, 60, 35, { timeStamp: 100 });
    send("pointerup", 1, 60, 35, { timeStamp: 110 });
    send("pointerdown", 2, 62, 35, { timeStamp: 200 });
    send("pointerup", 2, 62, 35, { timeStamp: 210 });
    expect(range().text).toBe(FULL_RANGE);
    expect(resetHidden()).toBe(true);
  });

  it("uses only visible peaks for the reset corner and holds that corner until the gesture ends", async () => {
    await solve();
    const button = document.getElementById("spectrum-reset") as HTMLButtonElement;
    pinch([xAt(1.2) - 40, xAt(1.2) + 40], [xAt(1.2) - 160, xAt(1.2) + 160]);
    expect(range().min).toBeCloseTo(0.9, 1);
    expect(range().max).toBeCloseTo(3.9, 1);
    expect(button.style.left).toBe("6px");
    expect(button.style.right).toBe("");

    send("pointerdown", 1, 400);
    send("pointermove", 1, 600);
    expect(range().min).toBeGreaterThan(1);
    expect(button.style.left).toBe("6px");
    expect(button.style.right).toBe("");
    send("pointerup", 1, 600);
    expect(button.style.left).toBe("");
    expect(button.style.right).toBe("6px");
  });

  it("resets on a new problem and on a nucleus change", () => {
    pinch([300, 600], [200, 700]);
    game.loadProblem(1);
    expect(range().text).toBe(FULL_RANGE);
    expect(resetHidden()).toBe(true);

    pinch([300, 600], [200, 700]);
    document.querySelector<HTMLButtonElement>('.nucleus-btn[data-nucleus="13C"]')!.click();
    expect(range().text).toBe("220 → 0 ppm");
    expect(resetHidden()).toBe(true);
  });

  it("keeps the axis whole and ignores touches until the solve glide and letters finish", async () => {
    send("pointerdown", 1, 300);
    send("pointerdown", 2, 600);
    send("pointermove", 1, 200);
    send("pointermove", 2, 700);
    expect(resetHidden()).toBe(false);
    (game.surface as FakeDrawSurface).commit(drawnDocument(
      ["C", "C", "O", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 2], [3, 5, 1]]
    ));
    await vi.advanceTimersByTimeAsync(0);
    expect(range().text).toBe(FULL_RANGE);
    send("pointermove", 1, 100);
    send("pointermove", 2, 800);
    pinch([300, 600], [200, 700]);
    expect(range().text).toBe(FULL_RANGE);

    await vi.advanceTimersByTimeAsync(500);
    pinch([300, 600], [200, 700]);
    expect(range().text).toBe(FULL_RANGE);
    await vi.advanceTimersByTimeAsync(1300);
    pinch([300, 600], [200, 700]);
    expect(resetHidden()).toBe(false);
  });

  it("clears cancellation and lost capture without a stuck pan or an accidental tap", () => {
    send("pointerdown", 1, 300);
    send("pointerdown", 2, 600);
    send("pointermove", 1, 250);
    send("pointercancel", 1, 250);
    send("pointerup", 2, 600);
    click(250);
    expect(explanationHidden()).toBe(true);
    const before = range();
    send("pointerdown", 3, 400);
    send("pointermove", 3, 400);
    send("lostpointercapture", 3, 400);
    send("pointermove", 3, 550);
    expect(range()).toEqual(before);

    send("pointerdown", 4, 300);
    send("pointerdown", 5, 600);
    send("lostpointercapture", 4, 300);
    send("pointerup", 5, 600);
    expect(explanationHidden()).toBe(true);
  });

  it("keeps the window through refresh and resize, and arrow keys reveal a selected off-window peak", async () => {
    pinch([300, 600], [200, 700]);
    const before = range();
    game.refresh();
    window.dispatchEvent(new Event("resize"));
    expect(range()).toEqual(before);

    await solve();
    pinch([xAt(4.12) - 40, xAt(4.12) + 40], [xAt(4.12) - 150, xAt(4.12) + 150]);
    const zoomed = range();
    expect(zoomed.min).toBeGreaterThan(2.05);
    canvas.focus();
    const right = () => canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    right();
    expect(range()).toEqual(zoomed);
    right();
    expect(range().min).toBeLessThanOrEqual(2.05);
    expect(resetHidden()).toBe(false);
  });

  it("does not add pinch, pan, or double-tap gestures for a mouse", () => {
    send("pointerdown", 1, 300, 150, { pointerType: "mouse" });
    send("pointerdown", 2, 600, 150, { pointerType: "mouse" });
    send("pointermove", 1, 200, 150, { pointerType: "mouse" });
    send("pointerup", 1, 200, 150, { pointerType: "mouse" });
    send("pointerup", 2, 600, 150, { pointerType: "mouse" });
    expect(range().text).toBe(FULL_RANGE);
    expect(document.getElementById("hover-ppm-readout")!.textContent).toMatch(/^δ /);
  });
});
