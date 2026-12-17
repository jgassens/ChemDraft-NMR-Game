// @vitest-environment jsdom
/**
 * The solve's spectrum animation waits for the student's prediction: the predicted trace is drawn on its own
 * track, shown for a beat, and only then does the target glide onto it. A failed or late prediction never
 * holds the animation up; a nucleus switch waits for the new prediction; every way out (unsolve, Next,
 * dispose) cancels the wait; scoring and the congratulations card keep their timing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Nucleus } from "@nmr-game/core";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, SOLVE_PREDICTION_BEAT_MS, SOLVE_PREDICTION_WAIT_MS, type MarkGame } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import type { MarkPredictor, ModelStatus } from "./predictor";
import type { SpectrumView } from "./spectrumRenderer";
import { drawnDocument, predictorReadback } from "./testMolecules";
import { FakeDrawSurface } from "./testSurface";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

/** Every spectrum render, with the time it happened: what was drawn, and how far the glide had gone. */
const renders: { at: number; predicted: number; student: boolean; progress: number }[] = [];

/**
 * The student's (live) prediction has peaks of its own, unlike the target's: a render counts as showing it
 * only when every predicted shift is one of these, so the target's peaks never stand in for it.
 */
const STUDENT_SHIFTS = [4.31, 2.22, 1.37, 168.5, 63.2, 19.8, 12.9];
const isStudentShift = (shift: number) => STUDENT_SHIFTS.some(ppm => Math.abs(ppm - shift) < 0.005);

vi.mock("./spectrumRenderer", async importOriginal => {
  const actual = await importOriginal<typeof import("./spectrumRenderer")>();
  return {
    ...actual,
    renderDualSpectra: (canvas: HTMLCanvasElement, view: SpectrumView) => {
      renders.push({
        at: performance.now(),
        predicted: view.predicted.length,
        student: view.predicted.length > 0 && view.predicted.every(multiplet => isStudentShift(multiplet.shift)),
        progress: view.overlayAnimProgress
      });
      return actual.renderDualSpectra(canvas, view);
    }
  };
});

/** The target's peaks, or (`student`) the student's: different shifts, so the two can be told apart. */
function peaks(nucleus: Nucleus, student = false) {
  const [c, h] = student ? [[168.5, 63.2, 19.8, 12.9], [4.31, 2.22, 1.37]] : [[171.1, 60.4, 21.0, 14.2], [4.12, 2.05, 1.26]];
  const result = nucleus === "13C"
    ? fakeResult([{ nucleus: "13C", peaks: c.map(ppm => ({ ppm, nC: 1 })) }])
    : fakeResult([{ nucleus: "1H", peaks: [
      { ppm: h[0], nH: 2, multiplicity: "q", jHz: [7.1] }, { ppm: h[1], nH: 3, multiplicity: "s" }, { ppm: h[2], nH: 3, multiplicity: "t", jHz: [7.1] }
    ] }]);
  return { ...result, depiction: predictorReadback("CCOC(=O)C") };
}

interface LiveRequest {
  nucleus: Nucleus;
  resolve: () => void;
  reject: () => void;
}

/** A test's hold on the predictor: its status callback, and (`holdTarget`) the target's predictions held back. */
interface PredictorControl {
  report?: (status: ModelStatus) => void;
  holdTarget?: boolean;
  heldTargets: (() => void)[];
}

/**
 * The target's prediction answers at once (unless `control.holdTarget`); the student's (live) predictions
 * wait for the test. `control.report` is the predictor's status callback, so a test can have the model load.
 */
function controllablePredictor(
  live: LiveRequest[], control?: PredictorControl
): (onStatus: (status: ModelStatus) => void) => MarkPredictor {
  return onStatus => {
    if (control) control.report = onStatus;
    onStatus({ state: "unavailable" });
    return {
      predict: (structure, atomIds, _signal, nucleus = "1H") => new Promise((resolve, reject) => {
        const target = atomIds.length === 0;
        const answer = () => resolve({ result: peaks(nucleus, !target), atomIds: [...atomIds] });
        if (target && control?.holdTarget) control.heldTargets.push(answer);
        else if (target) answer();
        else live.push({ nucleus, resolve: answer, reject: () => reject(new Error("no prediction")) });
      }),
      close: vi.fn()
    };
  };
}

const ETHYL_ACETATE: Parameters<typeof drawnDocument> = [["C", "C", "O", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 2], [3, 5, 1]]];
const ETHANE: Parameters<typeof drawnDocument> = [["C", "C"], [[0, 1, 1]]];
const ETHANOL: Parameters<typeof drawnDocument> = [["C", "C", "O"], [[0, 1, 1], [1, 2, 1]]];
const ETHANE_BANK = JSON.stringify({ defaultTimeLimit: 30, levels: [{ title: "L", problems: [
  { name: "Ethane", smiles: "CC", hint: "two methyls", fragments: [
    { smiles: "C(*)(*)*" }, { smiles: "C(*)(*)*" }, { smiles: "[H]*" }, { smiles: "[H]*" }, { smiles: "[H]*" }, { smiles: "[H]*" }
  ] },
  { name: "Ethyl Acetate", smiles: "CCOC(=O)C", hint: "an ester" }
] }] });

const hidden = (id: string) => document.getElementById(id)!.classList.contains("hidden");
const settle = () => vi.advanceTimersByTimeAsync(0);
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const glided = (from = 0) => renders.slice(from).some(render => render.progress > 0);
const drawnPrediction = (from = 0) => renders.slice(from).some(render => render.student);
const firstIndex = (test: (render: (typeof renders)[number]) => boolean) => renders.findIndex(test);

/**
 * The glide's wait timers (SOLVE_PREDICTION_WAIT_MS and SOLVE_PREDICTION_BEAT_MS; no other timer has either
 * delay) still due: set and neither fired nor cleared.
 */
const waitTimers = new Set<unknown>();
function trackWaitTimers(): void {
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((callback: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    if (ms !== SOLVE_PREDICTION_WAIT_MS && ms !== SOLVE_PREDICTION_BEAT_MS) return realSet(callback, ms, ...args);
    const id: ReturnType<typeof setTimeout> = realSet(() => {
      waitTimers.delete(id);
      callback(...args);
    }, ms);
    waitTimers.add(id);
    return id;
  }) as typeof setTimeout);
  vi.spyOn(globalThis, "clearTimeout").mockImplementation(((id?: ReturnType<typeof setTimeout>) => {
    waitTimers.delete(id);
    realClear(id);
  }) as typeof clearTimeout);
}

beforeEach(() => {
  waitTimers.clear();
  localStorage.clear();
  localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
  renders.length = 0;
});

describe("the solve's spectrum animation waits for the student's prediction", () => {
  let game: MarkGame | undefined;
  let live: LiveRequest[];
  let control: PredictorControl;

  const mount = async (bank?: string) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    trackWaitTimers();
    live = [];
    control = { heldTargets: [] };
    game = mountMarkGame(document, {
      createDrawSurface: () => new FakeDrawSurface(), createPredictor: controllablePredictor(live, control), debounceMs: 250, autoDismissSplash: false,
      ...(bank === undefined ? {} : { loadBankText: async () => bank })
    });
    await game.bankLoaded;
    game.dismissSplashScreen();
    if (bank === undefined) game.setMode("draw");
    await settle();
    return game;
  };
  const draw = (molecule: Parameters<typeof drawnDocument>) => (game!.surface as FakeDrawSurface).commit(drawnDocument(...molecule));
  /** Solve in Draw mode; the live prediction is asked without the debounce. */
  const solve = async () => {
    draw(ETHYL_ACETATE);
    await settle();
    expect(document.getElementById("match-text")!.textContent).toBe("Matched!");
    return live[live.length - 1];
  };

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("draws the prediction first, shows it for a beat, then glides; the card, score and Next keep their timing", async () => {
    await mount();
    const scoreBefore = document.getElementById("score-display")!.textContent;
    const request = await solve();
    // Asked at once, not after the 250 ms debounce.
    expect(request?.nucleus).toBe("1H");
    // The card and the score are there at once; Next follows at 450 ms, prediction or not.
    expect(hidden("congrats-overlay")).toBe(false);
    expect(document.getElementById("score-display")!.textContent).not.toBe(scoreBefore);
    await advance(450);
    expect(hidden("next-problem-cta-wrap")).toBe(false);
    await advance(550);
    expect(glided()).toBe(false);

    request.resolve();
    await settle();
    const landed = performance.now();
    expect(drawnPrediction()).toBe(true);
    await advance(SOLVE_PREDICTION_BEAT_MS - 1);
    expect(glided()).toBe(false);
    await advance(40);
    expect(glided()).toBe(true);
    const drawnAt = firstIndex(render => render.predicted > 0);
    const glideAt = firstIndex(render => render.progress > 0);
    expect(drawnAt).toBeLessThan(glideAt);
    expect(renders[glideAt].at - landed).toBeGreaterThanOrEqual(SOLVE_PREDICTION_BEAT_MS);
    // The trace stays drawn through the glide.
    expect(renders.slice(glideAt).every(render => render.student)).toBe(true);
  });

  it("runs the animation at once when the prediction fails", async () => {
    await mount();
    const request = await solve();
    await advance(200);
    expect(glided()).toBe(false);
    request.reject();
    await settle();
    await advance(40);
    expect(glided()).toBe(true);
  });

  it("waits a bounded time for the prediction, then animates; a late prediction is still drawn", async () => {
    await mount();
    const request = await solve();
    await advance(SOLVE_PREDICTION_WAIT_MS - 1);
    expect(glided()).toBe(false);
    await advance(40);
    expect(glided()).toBe(true);
    await advance(2_000);
    // The glide finished and the panel grew for the structure card, without the prediction.
    expect(renders[renders.length - 1].progress).toBe(1);
    expect(Number.parseFloat(document.getElementById("spectrum-panel")!.style.height)).toBeGreaterThan(315);
    expect(drawnPrediction()).toBe(false);
    request.resolve();
    await settle();
    await advance(20);
    expect(drawnPrediction()).toBe(true);
  });

  it("a nucleus switch while waiting waits for the new prediction, never the dropped one", async () => {
    await mount();
    const first = await solve();
    document.querySelector<HTMLButtonElement>('.nucleus-btn[data-nucleus="13C"]')!.click();
    await settle();
    const carbon = live[live.length - 1];
    expect(carbon).not.toBe(first);
    expect(carbon.nucleus).toBe("13C");
    first.resolve();
    await settle();
    await advance(1_000);
    expect(glided()).toBe(false);
    carbon.resolve();
    await settle();
    // Switched back during the beat: the beat waits for the ¹H prediction again.
    document.querySelector<HTMLButtonElement>('.nucleus-btn[data-nucleus="1H"]')!.click();
    await settle();
    const proton = live[live.length - 1];
    expect(proton.nucleus).toBe("1H");
    await advance(1_000);
    expect(glided()).toBe(false);
    proton.resolve();
    await settle();
    await advance(SOLVE_PREDICTION_BEAT_MS + 40);
    expect(glided()).toBe(true);

    // Once the glide has run, a switch does not replay it.
    await advance(2_000);
    const from = renders.length;
    document.querySelector<HTMLButtonElement>('.nucleus-btn[data-nucleus="13C"]')!.click();
    await settle();
    live[live.length - 1].resolve();
    await settle();
    await advance(1_000);
    expect(renders.slice(from).every(render => render.progress === 1)).toBe(true);
  });

  it("unsolving while waiting cancels the wait; solving again animates again", async () => {
    await mount();
    const first = await solve();
    draw(ETHANOL);
    await settle();
    expect(hidden("congrats-overlay")).toBe(true);
    first.resolve();
    await settle();
    await advance(SOLVE_PREDICTION_WAIT_MS + 500);
    for (const request of live) request.resolve();
    await settle();
    await advance(1_000);
    expect(glided()).toBe(false);

    // Undo back to the answer: solved again, and the animation waits for its prediction again.
    (game!.surface as FakeDrawSurface).undo();
    await settle();
    expect(hidden("congrats-overlay")).toBe(false);
    const again = live[live.length - 1];
    await advance(500);
    expect(glided()).toBe(false);
    again.resolve();
    await settle();
    await advance(SOLVE_PREDICTION_BEAT_MS + 40);
    expect(glided()).toBe(true);
  });

  it("Next while waiting cancels the wait", async () => {
    await mount();
    const request = await solve();
    await advance(100);
    expect(glided()).toBe(false);
    expect(waitTimers.size).toBe(1);
    (document.getElementById("btn-congrats-next") as HTMLButtonElement).click();
    await settle();
    expect(waitTimers.size).toBe(0);
    request.resolve();
    await settle();
    await advance(SOLVE_PREDICTION_WAIT_MS + 1_000);
    expect(glided()).toBe(false);
    expect(waitTimers.size).toBe(0);
  });

  it("dispose while waiting leaves nothing behind", async () => {
    await mount();
    const request = await solve();
    await advance(100);
    expect(glided()).toBe(false);
    expect(waitTimers.size).toBe(1);
    game!.dispose();
    expect(waitTimers.size).toBe(0);
    const from = renders.length;
    request.resolve();
    await settle();
    await advance(SOLVE_PREDICTION_WAIT_MS + 1_000);
    expect(renders.length).toBe(from);
    expect(waitTimers.size).toBe(0);
    game = undefined;
  });

  it("a recompute while solved neither restarts the glide nor drops the trace", async () => {
    await mount();
    const request = await solve();
    request.resolve();
    await settle();
    await advance(SOLVE_PREDICTION_BEAT_MS - 100);
    expect(glided()).toBe(false);
    await advance(400);
    expect(glided()).toBe(true);
    expect(waitTimers.size).toBe(0);
    const progress = renders[renders.length - 1].progress;
    const from = renders.length;
    const asked = live.length;
    game!.refresh();
    await settle();
    await advance(20);
    expect(renders.slice(from).every(render => render.student && render.progress >= progress)).toBe(true);
    // The unchanged answer is not predicted again, and no wait is started.
    await advance(1_000);
    expect(live.length).toBe(asked);
    expect(waitTimers.size).toBe(0);
  });

  it("a recompute while the solved prediction is pending leaves it under way, and the glide waits for it", async () => {
    await mount();
    const request = await solve();
    const asked = live.length;
    await advance(100);
    game!.refresh();
    await settle();
    await advance(500);
    // Neither aborted nor asked again.
    expect(live.length).toBe(asked);
    expect(glided()).toBe(false);
    request.resolve();
    await settle();
    expect(drawnPrediction()).toBe(true);
    await advance(SOLVE_PREDICTION_BEAT_MS - 1);
    expect(glided()).toBe(false);
    await advance(40);
    expect(glided()).toBe(true);
    expect(waitTimers.size).toBe(0);
  });

  it("a switch between two solved modes during the beat waits for the new mode's prediction", async () => {
    await mount(ETHANE_BANK);
    game!.setMode("draw");
    await settle();
    draw(ETHANE);
    await settle();
    expect(document.getElementById("match-text")!.textContent).toBe("Matched!");
    live[live.length - 1].resolve();
    await settle();
    await advance(SOLVE_PREDICTION_BEAT_MS + 3_000);
    expect(glided()).toBe(true);

    // Solved again in Fragments: its prediction lands, and the beat starts with the celebration.
    game!.setMode("fragments");
    await settle();
    expect(game!.assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" })).toBe(true);
    game!.refresh();
    expect(document.getElementById("match-text")!.textContent).toBe("Spectrum Matched!");
    await settle();
    live[live.length - 1].resolve();
    await settle();
    await advance(380 + SOLVE_PREDICTION_BEAT_MS - 100);
    expect(hidden("congrats-overlay")).toBe(false);
    const from = renders.length;
    expect(glided(from)).toBe(false);

    // Late in the beat, back to Draw's page, solved too: its peaks are dropped until its own prediction lands.
    game!.setMode("draw");
    await settle();
    expect(document.getElementById("match-text")!.textContent).toBe("Matched!");
    const asked = live.length;
    await advance(1_000);
    expect(glided(from)).toBe(false);
    expect(drawnPrediction(from)).toBe(false);
    // Asked after the debounce (the drawing is still solved).
    expect(live.length).toBe(asked + 1);
    live[live.length - 1].resolve();
    await settle();
    await advance(SOLVE_PREDICTION_BEAT_MS - 1);
    expect(glided(from)).toBe(false);
    await advance(40);
    const glideAt = from + renders.slice(from).findIndex(render => render.progress > 0);
    expect(glideAt).toBeGreaterThanOrEqual(from);
    expect(renders.slice(glideAt).every(render => render.student)).toBe(true);
  });

  it("the model finishing its download during the beat: the glide waits for the new prediction", async () => {
    await mount();
    const request = await solve();
    request.resolve();
    await settle();
    await advance(SOLVE_PREDICTION_BEAT_MS - 100);
    expect(glided()).toBe(false);
    // The target's own prediction with the model takes a while: it lands after the student's.
    control.holdTarget = true;
    control.report!({ state: "loaded" });
    await settle();
    expect(control.heldTargets.length).toBe(1);
    const again = live[live.length - 1];
    expect(again).not.toBe(request);
    await advance(1_000);
    expect(glided()).toBe(false);
    again.resolve();
    await settle();
    await advance(SOLVE_PREDICTION_BEAT_MS - 1);
    expect(glided()).toBe(false);
    await advance(40);
    control.heldTargets[0]();
    await settle();
    const glideAt = firstIndex(render => render.progress > 0);
    expect(glideAt).toBeGreaterThanOrEqual(0);
    expect(renders.slice(glideAt).every(render => render.student)).toBe(true);
    expect(waitTimers.size).toBe(0);
  });

  it("Fragments with auto-filled hydrogens: the celebration at 380 ms, the glide after the prediction's beat", async () => {
    await mount(ETHANE_BANK);
    game!.setMode("fragments");
    await settle();
    expect(game!.assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" })).toBe(true);
    game!.refresh();
    expect(document.getElementById("match-text")!.textContent).toBe("Spectrum Matched!");
    await settle();
    await advance(380);
    expect(hidden("congrats-overlay")).toBe(false);
    await advance(600);
    expect(glided()).toBe(false);
    live[live.length - 1].resolve();
    await settle();
    expect(drawnPrediction()).toBe(true);
    await advance(SOLVE_PREDICTION_BEAT_MS - 1);
    expect(glided()).toBe(false);
    await advance(40);
    expect(glided()).toBe(true);
  });
});
