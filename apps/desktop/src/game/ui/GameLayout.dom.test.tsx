// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyDocument } from "@chemdraft/chem-core";
import type { GameSnapshot, PredictedPeak } from "../gameSnapshot";
import { CONFETTI_MS, Celebration, NEXT_DELAY_MS } from "./Celebration";
import { GameHeader } from "./GameHeader";
import { GameLayout } from "./GameLayout";
import { SpectrumDock } from "./SpectrumDock";

vi.mock("../useGame", () => ({ useGame: () => ({ snapshot, actions }) }));

const actions = {
  previous: vi.fn(async () => true),
  next: vi.fn(async () => true),
  retryModel: vi.fn(),
  dismissIntro: vi.fn(),
  resetProgress: vi.fn(async () => true),
  loadFromText: vi.fn(async (_text: string) => true),
  makePuzzleCodeFromDrawing: vi.fn(async () => ({ code: "SM4.test", warnings: [] })),
  giveUp: vi.fn()
};

const fixed: GameSnapshot = {
  status: "scored",
  puzzle: {
    index: 2, total: 8, kind: "code", label: "Starter problem", formulaHint: "C4H8O",
    target: [
      { nucleus: "1H", label: "Predicted target · ¹H", peaks: [
        { ppm: 4.12, nH: 2, multiplicity: "q", jHz: [8], label: "4.12 (q, 2H, J 8.0 Hz)" }
      ] },
      { nucleus: "13C", label: "Predicted target · ¹³C", peaks: [{ ppm: 80.5, label: "80.5" }] }
    ]
  },
  prediction: {
    objectId: "drawing", predictorId: "gnn-0.4.0",
    warnings: [{ code: "warning", message: "A proton environment was outside the model." }],
    spectra: [
      { nucleus: "1H", label: "Predicted ¹H", source: "gnn", provenance: "model", peaks: [
        { id: "p", label: "≈4.22 (q, 2H)", ppm: 4.22, nH: 2, multiplicity: "q", jHz: [8],
          estimated: true, atomIds: [], provenance: "lookup", flags: [] }
      ] },
      { nucleus: "13C", label: "Predicted ¹³C", source: "gnn", provenance: "model", peaks: [] }
    ]
  },
  score: { score: 72, nuclei: [], matchedPeaks: 1, targetPeaks: 2, unmatchedTargetPeaks: 1, unmatchedPredictedPeaks: 0 },
  moves: 4, solved: false, solvedInMoves: null, modelLoadState: "loaded",
  showIntro: false, givenUp: false, errors: {}
};
let snapshot: GameSnapshot;
let container: HTMLElement;
let root: Root;
let reducedMotion: boolean;
const documentForGame = createEmptyDocument();
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close");

function button(text: string) {
  return Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
    .find(element => element.getAttribute("aria-label") === text || element.textContent === text);
}

function click(text: string) {
  const control = button(text);
  expect(control).toBeDefined();
  act(() => control!.click());
}

function renderLayout() {
  act(() => root.render(<GameLayout document={documentForGame} tabId="tab"
    onDockReady={() => {}} clearDrawing={() => documentForGame} />));
}

function dialog() { return container.querySelector<HTMLDialogElement>("dialog[open]"); }

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: reducedMotion, addEventListener: vi.fn(), removeEventListener: vi.fn()
  }));
  reducedMotion = false;
  const context = {
    setTransform: vi.fn(), clearRect: vi.fn(), measureText: (text: string) => ({ width: 6 * text.length }),
    beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), closePath: vi.fn(), fill: vi.fn(),
    save: vi.fn(), translate: vi.fn(), rotate: vi.fn(), fillRect: vi.fn(), restore: vi.fn()
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D);
  // jsdom exposes the element but does not implement the browser's modal methods.
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } }
  });
  snapshot = fixed;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, "showModal", originalShowModal);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  if (originalClose) Object.defineProperty(HTMLDialogElement.prototype, "close", originalClose);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
});

describe("Spectrum Match layout", () => {
  it("shows the score and formula, reads optional levels, and disables the stepper at the ends", () => {
    const render = (puzzle: GameSnapshot["puzzle"]) => act(() => root.render(<GameHeader
      snapshot={{ ...fixed, puzzle }} actions={actions} onHelp={() => {}} onTeacher={() => {}} />));
    render({ ...fixed.puzzle!, index: 0 });
    expect(container.textContent).toContain("Problem 1 / 8");
    expect(container.textContent).toContain("72 / 100");
    expect(container.textContent).toContain("4 moves");
    expect(container.querySelector(".sm-formula")?.textContent).toBe("C4H8O");
    expect(button("Previous problem")?.disabled).toBe(true);
    click("Next problem");
    expect(actions.next).toHaveBeenCalledOnce();

    render({ ...fixed.puzzle!, index: 31, total: 32, level: 4, levelName: "Aromatic rings", levelPosition: { index: 7, total: 8 }, formulaHint: undefined });
    expect(container.textContent).toContain("Level 4 · 8 / 8");
    expect(container.querySelector(".sm-formula")).toBeNull();
    expect(button("Next problem")?.disabled).toBe(true);
    click("Previous problem");
    expect(actions.previous).toHaveBeenCalledOnce();
  });

  it("labels a code's target with the predictor that made it, per nucleus, and a measured target as measured", () => {
    const caption = () => container.querySelector(".sm-caption.sm-target")?.textContent;
    const withTarget = (puzzle: Partial<NonNullable<GameSnapshot["puzzle"]>>) =>
      act(() => root.render(<SpectrumDock snapshot={{ ...fixed, prediction: null, puzzle: { ...fixed.puzzle!, ...puzzle } }} />));
    withTarget({ predictorId: "hose-0.4.0" });
    expect(caption()).toBe("Target ¹H NMR · predicted with lookup tables");
    withTarget({ predictorId: "gnn-0.4.0" });
    expect(caption()).toBe("Target ¹H NMR · predicted with the GNN model");
    withTarget({ predictorId: "h.hose-0.4.0.c.gnn-0.4.0" });
    expect(caption()).toBe("Target ¹H NMR · predicted with lookup tables");
    act(() => button("¹³C")!.click());
    expect(caption()).toBe("Target ¹³C NMR · predicted with the GNN model");
    withTarget({ kind: "measured", predictorId: undefined });
    expect(caption()).toBe("Target ¹³C NMR · measured");
  });

  it("draws both nuclei on a shared ppm axis and keeps estimate and lookup markers on the labels", () => {
    vi.stubGlobal("devicePixelRatio", 2);
    act(() => root.render(<SpectrumDock snapshot={fixed} />));
    expect(container.querySelectorAll("canvas")).toHaveLength(1);
    expect(container.querySelector("canvas")?.width).toBe(1536);
    expect(container.querySelector(".sm-caption.sm-target")?.textContent).toBe("Target ¹H NMR · predicted");
    expect(container.querySelector(".sm-lane.sm-target")?.getAttribute("aria-label")).toBe("Target ¹H");
    expect(container.querySelector(".sm-lane.sm-target")?.textContent).toContain("4.12 (q, 2H)");
    expect(container.querySelector(".sm-caption.sm-predicted")?.textContent).toBe("Predicted ¹H NMR · model + lookup");
    expect(container.querySelector(".sm-lane.sm-predicted")?.textContent).toContain("≈4.22 (q, 2H) †");
    const notes = container.querySelector(".sm-spectrum-notes")?.textContent;
    expect(notes).toContain("outside the model");
    expect(notes).toContain("≈ estimate");
    expect(notes).toContain("† lookup tables");
    expect(container.querySelector(".sm-predictor-note")).toBeNull();
    const axis = () => Array.from(container.querySelectorAll(".sm-axis span")).map(item => item.textContent);
    expect(axis().slice(0, 3)).toEqual(["12", "11", "10"]);
    expect(axis().at(-1)).toBe("δ (ppm)");
    expect(container.querySelector(".sm-readouts")?.textContent).toContain("2 H predicted");
    const plot = container.querySelector(".sm-plot")!;
    act(() => plot.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 384 })));
    expect(container.querySelector(".sm-shift")?.textContent).toBe("δ 6.00 ppm");

    click("¹³C");
    expect(container.textContent).toContain("Target ¹³C");
    expect(container.textContent).toContain("80.5");
    expect(axis().slice(0, 3)).toEqual(["220", "210", "200"]);
    click("Collapse spectrum ⌄");
    expect(container.querySelector("canvas")).toBeNull();
    click("Expand spectrum ⌃");
    expect(container.textContent).toContain("Target ¹³C");
    act(() => root.render(<SpectrumDock snapshot={{
      ...fixed, puzzle: { ...fixed.puzzle!, target: fixed.puzzle!.target.slice(0, 1) }, status: "tooMany", prediction: null
    }} />));
    expect(button("¹³C")).toBeUndefined();
    expect(container.textContent).toContain("Keep just one molecule on the page");
  });

  it("celebrates once per problem, hides while unsolved and returns at rest when the drawing verifies again", () => {
    vi.useFakeTimers();
    const next = vi.fn();
    const replay = vi.fn();
    const render = (solved: boolean, puzzle = fixed.puzzle!, round = 0) => act(() => root.render(
      <Celebration key={round} snapshot={{ ...fixed, solved, puzzle, solvedInMoves: 3 }} onNext={next} onReplay={replay} />
    ));
    render(true);
    expect(container.textContent).toContain("Spectrum matched in 3 moves");
    expect(container.querySelector(".sm-confetti")).toBeTruthy();
    expect(container.querySelector(".sm-solved-enter")).toBeTruthy();
    expect(button("Next Problem →")).toBeUndefined();
    act(() => vi.advanceTimersByTime(NEXT_DELAY_MS));
    click("Next Problem →");
    expect(next).toHaveBeenCalledOnce();
    act(() => vi.advanceTimersByTime(CONFETTI_MS - NEXT_DELAY_MS));
    expect(container.querySelector(".sm-confetti")).toBeNull();
    render(false);
    expect(container.textContent).toBe("");
    render(true);
    expect(container.textContent).toContain("Congratulations!");
    expect(button("Next Problem →")).toBeDefined();
    expect(container.querySelector(".sm-confetti, .sm-solved-enter")).toBeNull();

    render(true, { ...fixed.puzzle!, index: 3, name: "Butanone", endsLevel: true });
    expect(container.textContent).toContain("Butanone");
    expect(container.querySelector(".sm-confetti")).toBeTruthy();
    act(() => vi.advanceTimersByTime(NEXT_DELAY_MS));
    expect(button("Next level →")).toBeDefined();
    render(true, { ...fixed.puzzle!, index: 7 });
    act(() => vi.advanceTimersByTime(NEXT_DELAY_MS));
    click("Play again");
    expect(replay).toHaveBeenCalledOnce();
    render(true, fixed.puzzle!, 1);
    expect(container.textContent).toContain("Congratulations!");
    expect(container.querySelector(".sm-confetti")).toBeTruthy();
  });

  it("keeps Play again on the final puzzle after a rescore clears and restores Solved", () => {
    vi.useFakeTimers();
    const replay = vi.fn();
    const finalPuzzle = { ...fixed.puzzle!, index: 7, total: 8 };
    const render = (solved: boolean, status: GameSnapshot["status"] = "scored") => act(() => root.render(
      <Celebration snapshot={{ ...fixed, status, solved, puzzle: finalPuzzle, solvedInMoves: 2 }}
        onNext={() => {}} onReplay={replay} />
    ));
    render(true);
    act(() => vi.advanceTimersByTime(CONFETTI_MS));
    expect(button("Play again")).toBeDefined();
    // Switching predictor rescores the same drawing: Solved clears while pending, then verifies again.
    render(false, "pending");
    expect(button("Play again")).toBeUndefined();
    render(true);
    expect(container.querySelector("[aria-label='Puzzle solved']")).toBeTruthy();
    expect(container.querySelector(".sm-confetti")).toBeNull();
    click("Play again");
    expect(replay).toHaveBeenCalledOnce();
  });

  it("labels rule estimates as estimates, never as lookup values", () => {
    const rule = "rule" as PredictedPeak["provenance"];
    const modelPeak: PredictedPeak = {
      id: "ch3", label: "1.22 (t, 3H)", ppm: 1.22, nH: 3, multiplicity: "t", jHz: [7], atomIds: [], provenance: "model", flags: []
    };
    const hydroxyl: PredictedPeak = {
      id: "oh", label: "≈2.00 (br s, 1H)", ppm: 2, nH: 1, multiplicity: "br s", atomIds: [], provenance: rule, flags: ["exchangeable"]
    };
    act(() => root.render(<SpectrumDock snapshot={{
      ...fixed, prediction: { ...fixed.prediction!, warnings: [], spectra: [
        { nucleus: "1H", label: "Predicted ¹H", source: "gnn", provenance: "model", peaks: [modelPeak, hydroxyl] }
      ] }
    }} />));
    const labels = Array.from(container.querySelectorAll(".sm-lane.sm-predicted span")).map(item => item.textContent);
    expect(labels).toContain("1.22 (t, 3H)");
    expect(labels).toContain("≈2.00 (br s, 1H)");
    expect(labels.join(" ")).not.toContain("†");
    expect(container.querySelector(".sm-caption.sm-predicted")?.textContent).toBe("Predicted ¹H NMR · model");
    const notes = container.querySelector(".sm-spectrum-notes")?.textContent ?? "";
    expect(notes).toContain("≈ estimate");
    expect(notes.toLowerCase()).not.toContain("lookup");
  });

  it("explains a rule-of-thumb split once, whether the split peaks are in the target or the prediction", () => {
    const note = "diastereotopic CH2: the split between its two H is a rule-of-thumb estimate; the predictor gives one shift per carbon";
    type TargetPeak = NonNullable<GameSnapshot["puzzle"]>["target"][number]["peaks"][number];
    const splitTarget: TargetPeak = { ppm: 1.52, nH: 1, multiplicity: "m", jHz: [14, 7], estimated: true, estimate: true, diastereotopic: true,
      note, label: "≈1.52 (m, 1H)" };
    const plainTarget: TargetPeak = { ppm: 1.52, nH: 2, multiplicity: "m", jHz: [7], label: "1.52 (m, 2H)" };
    const splitPredicted: PredictedPeak = { ...splitTarget, id: "s", atomIds: [], provenance: "model", flags: ["diastereotopic-split"] };
    const plainPredicted: PredictedPeak = { id: "p", label: "1.22 (t, 3H)", ppm: 1.22, nH: 3, multiplicity: "t", jHz: [7], atomIds: [], provenance: "model", flags: [] };
    const render = (target: TargetPeak[], predicted: PredictedPeak[], warnings: { code: string; message: string }[] = []) =>
      act(() => root.render(<SpectrumDock snapshot={{
        ...fixed,
        puzzle: { ...fixed.puzzle!, target: [{ nucleus: "1H", label: "Predicted target · ¹H", peaks: target }] },
        prediction: { ...fixed.prediction!, warnings, spectra: [
          { nucleus: "1H", label: "Predicted ¹H", source: "gnn", provenance: "model", peaks: predicted }
        ] }
      }} />));
    const notes = () => container.querySelector(".sm-spectrum-notes")?.textContent ?? "";
    const count = () => notes().split(note).length - 1;

    // A code's split target, scored against a drawing whose prediction has no split (an old code, a wrong molecule).
    render([splitTarget], [plainPredicted]);
    expect(count()).toBe(1);
    // Split peaks in both lanes and the split warning: still said once.
    render([splitTarget], [splitPredicted], [{ code: "NMR_GAME_DIASTEREOTOPIC_SPLIT", message: note }]);
    expect(count()).toBe(1);
    // Only the prediction has them.
    render([plainTarget], [splitPredicted]);
    expect(count()).toBe(1);
    // Neither lane: no note.
    render([plainTarget], [plainPredicted]);
    expect(count()).toBe(0);
  });

  it("explains a score made with a different predictor than the target's", () => {
    const withNote = (predictorNote?: { target: string; live: string }) =>
      ({ ...fixed, solved: true, score: { ...fixed.score!, score: 13 }, predictorNote }) as GameSnapshot;
    act(() => root.render(<SpectrumDock snapshot={withNote({ target: "gnn-0.4.0", live: "hose-0.4.0" })} />));
    expect(container.querySelector(".sm-predictor-note")?.textContent).toBe(
      "Scored with lookup tables against a GNN model target; the score may be lower, but Solved still checks your structure."
    );
    act(() => root.render(<SpectrumDock snapshot={withNote({ target: "hose-0.2.0", live: "gnn-0.4.0" })} />));
    expect(container.querySelector(".sm-predictor-note")?.textContent).toContain(
      "Scored with the GNN model against a legacy lookup-table target"
    );
    act(() => root.render(<SpectrumDock snapshot={withNote(undefined)} />));
    expect(container.querySelector(".sm-predictor-note")).toBeNull();
  });

  it("uses a static celebration for reduced motion", () => {
    vi.useFakeTimers();
    reducedMotion = true;
    act(() => root.render(<Celebration snapshot={{ ...fixed, solved: true }} onNext={() => {}} onReplay={() => {}} />));
    expect(container.textContent).toContain("Congratulations!");
    expect(container.querySelector(".sm-confetti, .sm-solved-enter")).toBeNull();
    act(() => vi.advanceTimersByTime(NEXT_DELAY_MS));
    expect(button("Next Problem →")).toBeDefined();
  });

  it("allows early drawing during determinate model download and then shows first-visit help once", () => {
    snapshot = { ...fixed, showIntro: true, modelLoadState: "loading" };
    actions.dismissIntro.mockImplementation(() => { snapshot = { ...snapshot, showIntro: false }; });
    renderLayout();
    expect(dialog()?.querySelector("h2")?.textContent).toBe("Spectrum Match");
    expect(dialog()?.textContent).toContain("Downloading the NMR model");
    expect(dialog()?.querySelector("progress")?.hasAttribute("value")).toBe(false);
    expect(document.activeElement).toBe(button("Start drawing"));

    snapshot = { ...snapshot, modelProgress: { downloadedBytes: 12_400_000, totalBytes: 18_684_484, finished: false } };
    renderLayout();
    expect(dialog()?.textContent).toContain("Downloading the NMR model, 12.4 of 19 MB");
    expect(dialog()?.querySelector("progress")?.getAttribute("aria-valuenow")).toBe("66");
    click("Start drawing");
    expect(dialog()?.querySelector("h2")?.textContent).toBe("How to play");
    expect(document.activeElement).toBe(button("Got it"));
    click("Got it");
    renderLayout();
    expect(container.querySelector(".sm-model-chip")?.textContent).toBe("Model 66%");
    expect(dialog()).toBeNull();
    expect(container.textContent).not.toContain("Use lookup tables");

    snapshot = { ...snapshot, modelLoadState: "loaded", modelProgress: undefined };
    renderLayout();
    expect(container.querySelector(".sm-model-chip")).toBeNull();
    click("How to play");
    expect(dialog()?.querySelector("h2")?.textContent).toBe("How to play");
    act(() => dialog()!.dispatchEvent(new Event("cancel", { cancelable: true })));
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(button("How to play"));
  });

  it("labels lookup spectra during warmup and after failure, offers Retry, and shows new model provenance", () => {
    const protonSpectrum = fixed.prediction!.spectra[0];
    snapshot = {
      ...fixed, modelLoadState: "loading",
      prediction: { ...fixed.prediction!, spectra: [{ ...protonSpectrum, source: "lookup", provenance: "lookup" }] }
    };
    renderLayout();
    click("Start drawing");
    const caption = () => container.querySelector(".sm-caption.sm-predicted")?.textContent;
    expect(caption()).toContain("lookup tables (model loading)");

    snapshot = { ...snapshot, modelLoadState: "unavailable" };
    renderLayout();
    expect(container.textContent).toContain("Model unavailable, using lookup tables");
    expect(caption()).toBe("Predicted ¹H NMR · lookup tables");
    click("Retry");
    expect(actions.retryModel).toHaveBeenCalledOnce();

    snapshot = fixed;
    renderLayout();
    expect(caption()).toBe("Predicted ¹H NMR · model + lookup");
    expect(container.textContent).not.toContain("Model unavailable");
  });

  it("opens the teacher's peak-list dialog and submits the pasted input", async () => {
    renderLayout();
    const teacher = Array.from(container.querySelectorAll("summary")).find(item => item.textContent?.includes("Teacher"))!;
    act(() => teacher.click());
    click("Load a puzzle code or peak list");
    const textarea = dialog()!.querySelector("textarea")!;
    expect(document.activeElement).toBe(textarea);
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "1.25, t, 3, 7.1");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("Load")!.click());
    expect(actions.loadFromText).toHaveBeenCalledWith("1.25, t, 3, 7.1");
    expect(dialog()).toBeNull();
  });
});
