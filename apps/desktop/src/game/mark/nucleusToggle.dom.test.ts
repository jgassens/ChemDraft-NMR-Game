// @vitest-environment jsdom
/**
 * The ¹H | ¹³C toggle on the page: it switches the nucleus asked for both the target and the live
 * prediction (Draw and Fragments modes), never shows an answer for the other nucleus, remembers the choice
 * (a throwing localStorage breaks nothing), and keeps the drawing, the timer, the score and a solved problem.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Nucleus } from "@nmr-game/core";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import type { WorkerPrediction } from "../predictionProtocol";
import { mountMarkGame, type MarkGame } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import { NUCLEUS_STORAGE_KEY } from "./nucleus";
import type { MarkPredictor, ModelStatus } from "./predictor";
import { fakeContext2d, type FakeContext2d } from "./testContext2d";
import { drawnDocument, predictorReadback } from "./testMolecules";
import { FakeDrawSurface } from "./testSurface";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

/** Ethyl acetate (CCOC(=O)C) as the predictor gives it for one nucleus, its peaks tied to the target's atoms. */
function ethylAcetate(nucleus: Nucleus): WorkerPrediction["result"] {
  const result = nucleus === "13C"
    ? fakeResult([{ nucleus: "13C", peaks: [{ ppm: 171.1, nC: 1 }, { ppm: 60.4, nC: 1 }, { ppm: 21.0, nC: 1 }, { ppm: 14.2, nC: 1 }] }])
    : fakeResult([{ nucleus: "1H", peaks: [
      { ppm: 4.12, nH: 2, multiplicity: "q", jHz: [7.1] }, { ppm: 2.05, nH: 3, multiplicity: "s" }, { ppm: 1.26, nH: 3, multiplicity: "t", jHz: [7.1] }
    ] }]);
  const refs = nucleus === "13C" ? [[3], [1], [5], [0]] : [[1], [5], [0]];
  result.resonances.forEach((resonance, index) => {
    resonance.atomRefs = refs[index].map(sourceAtomIndex => ({ sourceAtomIndex, element: nucleus === "13C" ? "C" : "H" }));
  });
  return { ...result, depiction: predictorReadback("CCOC(=O)C") };
}

interface Request {
  format: string;
  nucleus: Nucleus;
  resolve: () => void;
}

/** A predictor that records each request's nucleus; with `hold`, answers only when the test resolves it. */
function recordingPredictor(requests: Request[], hold = false): (onStatus: (status: ModelStatus) => void) => MarkPredictor {
  return onStatus => {
    onStatus({ state: "unavailable" });
    return {
      predict: (structure, _atomIds, _signal, nucleus = "1H") => new Promise(resolve => {
        const answer = () => resolve({ result: ethylAcetate(nucleus), atomIds: [] });
        requests.push({ format: structure.format, nucleus, resolve: answer });
        if (!hold) answer();
      }),
      close: vi.fn()
    };
  };
}

const text = (id: string) => document.getElementById(id)?.textContent?.trim();
const hidden = (id: string) => document.getElementById(id)!.classList.contains("hidden");
const button = (nucleus: Nucleus) => document.querySelector<HTMLButtonElement>(`.nucleus-btn[data-nucleus="${nucleus}"]`)!;
const settle = () => vi.advanceTimersByTimeAsync(0);
const debugLines = () => [...document.querySelectorAll("#debug-multiplet-diff div")].map(row => row.textContent);
const solveEthylAcetate = (game: MarkGame) =>
  (game.surface as FakeDrawSurface).commit(drawnDocument(["C", "C", "O", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 2], [3, 5, 1]]));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
});

describe("the ¹H | ¹³C toggle", () => {
  let game: MarkGame | undefined;
  let canvas2d: FakeContext2d | undefined;
  let requests: Request[];

  const mount = (options: { hold?: boolean; context2d?: boolean; bank?: string; predictor?: (onStatus: (status: ModelStatus) => void) => MarkPredictor } = {}) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    canvas2d = options.context2d ? fakeContext2d() : undefined;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue((canvas2d?.context ?? null) as never);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    requests = [];
    game = mountMarkGame(document, {
      createDrawSurface: () => new FakeDrawSurface(), createPredictor: options.predictor ?? recordingPredictor(requests, options.hold), debounceMs: 0, autoDismissSplash: false,
      ...(options.bank === undefined ? {} : { loadBankText: async () => options.bank! })
    });
    // Fragments is the starting mode; these tests begin in Draw.
    game.setMode("draw");
    const canvas = document.getElementById("nmr-canvas")!;
    const panel = document.getElementById("spectrum-panel")!;
    vi.spyOn(canvas, "getBoundingClientRect").mockImplementation(() => {
      const height = (Number.parseFloat(panel.style.height) || 315) - 34;
      return { left: 0, top: 0, width: 900, height, right: 900, bottom: height, x: 0, y: 0, toJSON: () => ({}) };
    });
    return game;
  };

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("starts on ¹H with the page's texts unchanged", async () => {
    mount();
    await settle();
    expect(button("1H").getAttribute("aria-pressed")).toBe("true");
    expect(button("13C").getAttribute("aria-pressed")).toBe("false");
    const legend = document.getElementById("spectrum-panel")!.textContent!;
    expect(legend).toContain("TARGET ¹H NMR");
    expect(legend).toContain("PREDICTED ¹H NMR (LIVE)");
    expect(legend).toContain("400 MHz • CDCl₃ • 12.0 → 0.0 ppm");
    expect(requests.map(request => [request.format, request.nucleus])).toEqual([["smiles", "1H"]]);
  });

  it("switches both spectra to ¹³C, remembers it, and keeps the solved problem, its score, timer and drawing", async () => {
    const loaded = mount({ context2d: true });
    loaded.dismissSplashScreen();
    await settle();
    solveEthylAcetate(loaded);
    await settle();
    expect(text("match-text")).toBe("Matched!");
    await vi.advanceTimersByTimeAsync(1_400);
    const score = text("score-display");
    const timer = text("timer-display");
    const card = document.getElementById("spectrum-structure")!;
    expect(card.textContent).toContain("¹H Peak Assignments");
    const before = requests.length;

    button("13C").click();
    expect(button("13C").getAttribute("aria-pressed")).toBe("true");
    expect(button("1H").getAttribute("aria-pressed")).toBe("false");
    expect(localStorage.getItem(NUCLEUS_STORAGE_KEY)).toBe("13C");
    const legend = document.getElementById("spectrum-panel")!.textContent!;
    expect(legend).toContain("TARGET ¹³C NMR");
    expect(legend).toContain("PREDICTED ¹³C NMR (LIVE)");
    expect(text("spectrum-conditions")).toBe("101 MHz • CDCl₃ • ¹H-decoupled • 220 → 0 ppm");
    await settle();
    // The target (from its SMILES) and the live drawing are both asked again, for ¹³C only.
    expect(requests.slice(before).map(request => [request.format, request.nucleus]).sort()).toEqual([["molfile-v2000", "13C"], ["smiles", "13C"]]);

    // Solved, scored and timed exactly as before; the drawing is untouched.
    expect(text("match-text")).toBe("Matched!");
    expect(hidden("congrats-overlay")).toBe(false);
    expect(text("score-display")).toBe(score);
    expect(text("timer-display")).toBe(timer);
    expect((loaded.surface as FakeDrawSurface).document).toBeDefined();
    (document.getElementById("debug-mode-checkbox") as HTMLInputElement).click();
    expect(text("debug-drawn-smiles")).toBe("CCOC(C)=O");
    expect(debugLines()).toContain("T: ≈171.1 · rule estimate");
    expect(debugLines()).toContain("D: 60.4 · GNN");
    expect(document.getElementById("debug-panel")!.textContent).toContain("ChemDraft ¹³C Peaks (Target vs Drawn):");

    // The solved card and its pills are lettered on the carbons.
    expect(card.textContent).toContain("✓ Ethyl Acetate — ¹³C Peak Assignments");
    expect(card.textContent).toContain("Hover a carbon label or peak to highlight");
    const badges = [...card.querySelectorAll("g[data-atom]")].map(group => [group.getAttribute("data-atom"), group.textContent]);
    expect(badges.sort()).toEqual([["0", "Cd"], ["1", "Cb"], ["3", "Ca"], ["5", "Cc"]]);
    expect([...card.querySelectorAll("text[data-multiplet]")].map(line => line.textContent)).toEqual([
      "Ca: ≈171.1 ppm (1C)", "Cb: 60.4 ppm (1C)", "Cc: 21.0 ppm (1C)", "Cd: 14.2 ppm (1C)"
    ]);
    canvas2d!.reset();
    const canvas = document.getElementById("nmr-canvas")!;
    canvas.dispatchEvent(new MouseEvent("pointermove", { clientX: 2, clientY: 2, bubbles: true }));
    const texts = canvas2d!.calls.filter(call => call.name === "fillText").map(call => String(call.args[0]));
    // The rule-estimate line's pill carries the ≈ (on a phone, the legend and readout that mark it are hidden).
    expect(texts.filter(entry => /^≈?C[a-d] · /.test(entry)).sort()).toEqual(["Cb · 1C", "Cc · 1C", "Cd · 1C", "≈Ca · 1C"]);
    expect(texts).toContain("200");
    expect(text("hover-ppm-readout")).toMatch(/^δ 2\d\d\.\d\d ppm$/);

    // Back to ¹H: the ¹H letters return, still solved.
    button("1H").click();
    await settle();
    expect(localStorage.getItem(NUCLEUS_STORAGE_KEY)).toBe("1H");
    expect(card.textContent).toContain("¹H Peak Assignments");
    expect([...card.querySelectorAll("g[data-atom]")].map(group => group.textContent).sort()).toEqual(["Ha", "Hb", "Hc"]);
    expect(text("match-text")).toBe("Matched!");
    expect(text("score-display")).toBe(score);

    // A fresh visit starts on the nucleus chosen last.
    button("13C").click();
    loaded.dispose();
    game = mount();
    await settle();
    expect(button("13C").getAttribute("aria-pressed")).toBe("true");
    expect(requests.map(request => [request.format, request.nucleus])).toEqual([["smiles", "13C"]]);
  });

  it("never shows an answer that arrives for the other nucleus", async () => {
    mount({ hold: true });
    (document.getElementById("debug-mode-checkbox") as HTMLInputElement).click();
    await settle();
    const stale = requests[0];
    expect(stale.nucleus).toBe("1H");
    button("13C").click();
    await settle();
    // The ¹H target answer arrives after the switch: it is dropped.
    stale.resolve();
    await settle();
    expect(debugLines()).toContain("T: predicting...");
    expect(debugLines().some(line => line?.includes("(q, 2H)"))).toBe(false);
    const current = requests.find(request => request.nucleus === "13C" && request.format === "smiles")!;
    current.resolve();
    await settle();
    expect(debugLines()).toContain("T: ≈171.1 · rule estimate");
  });

  it("closes the old explanation and opens a carbon pill after switching", async () => {
    const loaded = mount({ context2d: true });
    loaded.dismissSplashScreen();
    await settle();
    solveEthylAcetate(loaded);
    await settle();
    await vi.advanceTimersByTimeAsync(1_400);
    const canvas = document.getElementById("nmr-canvas")!;
    const key = (value: string) => canvas.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true }));
    key("ArrowRight"); key("Enter");
    const popover = document.querySelector<HTMLElement>('[aria-labelledby="peak-explanation-heading"]')!;
    expect(popover.hidden).toBe(false);
    expect(popover.textContent).toContain("Which protons");
    button("13C").click();
    expect(popover.hidden).toBe(true);
    await settle();
    key("ArrowLeft");
    expect(text("hover-ppm-readout")).toContain("Cd:");
    canvas2d!.reset();
    canvas.dispatchEvent(new Event("pointerleave"));
    const pill = canvas2d!.calls.find(call => call.name === "fillText" && call.args[0] === "Cb · 1C")!;
    expect(pill).toBeDefined();
    canvas.dispatchEvent(new MouseEvent("click", { clientX: Number(pill.args[1]), clientY: Number(pill.args[2]), bubbles: true }));
    expect(popover.hidden).toBe(false);
    expect(popover.textContent).toContain("Which carbon");
    expect(popover.textContent).toContain("singlet (proton-decoupled)");
    expect(popover.textContent).not.toContain("n+1");
  });

  it("follows the toggle in Fragments mode too", async () => {
    const loaded = mount({ context2d: true });
    await settle();
    loaded.setMode("fragments");
    await settle();
    const before = requests.length;
    button("13C").click();
    await settle();
    const after = requests.slice(before);
    expect(after.some(request => request.format === "smiles")).toBe(true);
    expect(after.every(request => request.nucleus === "13C")).toBe(true);
    canvas2d!.reset();
    loaded.refresh();
    await settle();
    const texts = canvas2d!.calls.filter(call => call.name === "fillText").map(call => String(call.args[0]));
    // Either the assembled piece's ¹³C lines or the ¹³C empty-track hint: never a ¹H one.
    expect(texts.some(entry => entry.includes("¹H NMR"))).toBe(false);
    if (requests.slice(before).every(request => request.format === "smiles")) {
      expect(texts).toContain("Assemble fragments above to see live ¹³C NMR prediction");
    }
  });

  it("says a carbon-free target or drawing has no ¹³C peaks, never 'loading' or 'draw a molecule'", async () => {
    // The predictor gives a carbon-free structure no ¹³C lines at all, and one ¹H line.
    const carbonFree: (onStatus: (status: ModelStatus) => void) => MarkPredictor = onStatus => {
      onStatus({ state: "unavailable" });
      return {
        predict: async (_structure, _atomIds, _signal, nucleus = "1H") => ({
          result: nucleus === "13C" ? fakeResult([]) : fakeResult([{ nucleus: "1H", peaks: [{ ppm: 1.6, nH: 2, multiplicity: "s" }] }]), atomIds: []
        }),
        close: vi.fn()
      };
    };
    const loaded = mount({ context2d: true, predictor: carbonFree, bank: JSON.stringify({ levels: [{ title: "L", problems: [
      { name: "Water", smiles: "O", hint: "Water" }, { name: "Ethane", smiles: "CC", hint: "Ethane" }
    ] }] }) });
    await loaded.bankLoaded;
    await settle();
    expect(text("problem-hint-label")).toBe("Water");
    // Repainted by a pointer leaving the spectrum (refresh() would ask for the live prediction again).
    const shown = () => {
      canvas2d!.reset();
      document.getElementById("nmr-canvas")!.dispatchEvent(new Event("pointerleave"));
      return canvas2d!.calls.filter(call => call.name === "fillText").map(call => String(call.args[0]));
    };
    button("13C").click();
    await settle();
    expect(shown()).toContain("No carbons in the target, so no ¹³C peaks");
    expect(shown()).not.toContain("Loading target spectrum...");

    // Ammonia drawn: predicted, with no carbons, so no ¹³C lines; said so, not "draw a molecule".
    (loaded.surface as FakeDrawSurface).commit(drawnDocument(["N"], []));
    await settle();
    const texts = shown();
    expect(texts).toContain("No carbons in your drawing, so no ¹³C peaks");
    expect(texts.some(entry => entry.startsWith("Draw a molecule"))).toBe(false);

    // Cleared: back to the hint to draw one.
    (loaded.surface as FakeDrawSurface).clear();
    await settle();
    expect(shown()).toContain("Draw a molecule above to see live ¹³C NMR prediction");
  });

  it("keeps working when localStorage throws", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
    mount();
    await settle();
    expect(button("1H").getAttribute("aria-pressed")).toBe("true");
    button("13C").click();
    await settle();
    expect(button("13C").getAttribute("aria-pressed")).toBe("true");
    expect(requests.at(-1)!.nucleus).toBe("13C");
  });

  it("mentions the toggle in the How to play guide's controls step", () => {
    mount();
    (document.getElementById("btn-how-to-play") as HTMLButtonElement).click();
    for (let step = 0; step < 8; step++) (document.getElementById("tutorial-next") as HTMLButtonElement).click();
    expect(text("tutorial-counter")).toBe("Step 9 of 9");
    expect(text("tutorial-content")).toContain("The ¹H | ¹³C toggle in the spectrum header switches both spectra");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  });
});
