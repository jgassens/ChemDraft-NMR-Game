// @vitest-environment jsdom
/**
 * The tutorial shows Draw's page for its Draw-toolbar steps and Fragments' page for its Fragments step, and
 * only shows them: the game's mode, the Fragments -> Draw carry, the score and the celebration are left as
 * they are, and a mode the student picks while the guide is open is the one that stays.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, type MarkGame } from "./app";
import type { PortRef } from "./assembly";
import type { FragmentCanvasState } from "./fragmentCanvas";
import { CARRY_OFFER_NOTICE } from "./fragmentCarry";
import { CARRY_UNDO_LABEL } from "./fragmentsToDraw";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import type { MarkPredictor, ModelStatus } from "./predictor";
import { drawnDocument } from "./testMolecules";
import { FakeDrawSurface } from "./testSurface";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

/** What each render of the fragment canvas was told: the previewed build zone's match state among it. */
const canvasStates: FragmentCanvasState[] = [];
vi.mock("./fragmentCanvas", async importOriginal => {
  const actual = await importOriginal<typeof import("./fragmentCanvas")>();
  return {
    ...actual,
    renderFragmentCanvas: (...args: Parameters<typeof actual.renderFragmentCanvas>) => {
      canvasStates.push({ ...args[2] });
      actual.renderFragmentCanvas(...args);
    }
  };
});

const ETHYL_ACETATE_PEAKS = [
  { ppm: 4.12, nH: 2, multiplicity: "q", jHz: [7.1] },
  { ppm: 2.05, nH: 3, multiplicity: "s" },
  { ppm: 1.26, nH: 3, multiplicity: "t", jHz: [7.1] }
];
function predictor(onStatus: (status: ModelStatus) => void): MarkPredictor {
  onStatus({ state: "unavailable" });
  return {
    predict: async () => ({ result: fakeResult([{ nucleus: "1H", peaks: ETHYL_ACETATE_PEAKS }]), atomIds: [] }),
    close: vi.fn()
  };
}

const element = (id: string) => document.getElementById(id)!;
const text = (id: string) => element(id).textContent?.trim();
const hidden = (id: string) => element(id).classList.contains("hidden");
const click = (id: string) => (element(id) as HTMLButtonElement).click();
const pickMode = (mode: "draw" | "fragments") => document.querySelector<HTMLButtonElement>(`.mode-btn[data-mode='${mode}']`)!.click();
const pressed = () => [...document.querySelectorAll<HTMLButtonElement>(".mode-btn")]
  .filter(button => button.getAttribute("aria-pressed") === "true").map(button => button.dataset.mode);
const lastState = () => canvasStates.at(-1)!;
const port = (fragmentId: number, index: number): PortRef => ({ fragmentId, portId: `port-${fragmentId}-${index}` });
/** Open the guide and go to a step (1-based): 3-5 show Draw's page, 6 Fragments' page. */
const tutorialStep = (step: number) => {
  click("btn-how-to-play");
  for (let i = 1; i < step; i++) click("tutorial-next");
  expect(text("tutorial-counter")).toBe(`Step ${step} of 9`);
};

describe("the tutorial's mode pages", () => {
  let game: MarkGame | undefined;
  let surface: FakeDrawSurface;

  beforeEach(() => {
    localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    canvasStates.length = 0;
    surface = new FakeDrawSurface();
    game = mountMarkGame(document, { createDrawSurface: () => surface, createPredictor: predictor, debounceMs: 0, autoDismissSplash: false });
    game.dismissSplashScreen();
  });

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
    localStorage.clear();
  });

  /** Problem 1 (ethyl acetate): CH3-CH2 joined in Fragments mode. */
  const buildPartial = () => {
    game!.setMode("fragments");
    expect(game!.assembly.join(port(0, 0), port(1, 0))).toBe(true);
    game!.refresh();
  };

  it("keeps an outstanding offer to replace the drawing through the Fragments step", () => {
    surface.commit(drawnDocument(["C", "O"], [[0, 1, 1]]));
    const drawing = surface.document;
    buildPartial();
    game!.setMode("draw");
    expect(hidden("carry-notice")).toBe(false);
    expect(text("carry-notice-text")).toBe(CARRY_OFFER_NOTICE);

    tutorialStep(6);
    expect(pressed()).toEqual(["fragments"]);
    expect(hidden("fragment-toolbar")).toBe(false);
    click("tutorial-skip");
    expect(pressed()).toEqual(["draw"]);
    expect(hidden("draw-toolbar")).toBe(false);
    // The offer is still there, and still does what it offered.
    expect(hidden("carry-notice")).toBe(false);
    expect(text("carry-notice-text")).toBe(CARRY_OFFER_NOTICE);
    expect(surface.document).toBe(drawing);
    click("btn-carry-replace");
    expect(surface.replaced).toEqual([CARRY_UNDO_LABEL]);
  });

  it("keeps a carry waiting for the editor through the Fragments step", () => {
    buildPartial();
    surface.ready = false;
    game!.setMode("draw");
    expect(surface.replaced).toEqual([]);

    tutorialStep(6);
    expect(pressed()).toEqual(["fragments"]);
    click("tutorial-skip");
    expect(pressed()).toEqual(["draw"]);
    surface.load();
    expect(surface.replaced).toEqual([CARRY_UNDO_LABEL]);
  });

  it("shows Draw's page without leaving Fragments mode: the deal and the structure are untouched", () => {
    buildPartial();
    const structure = JSON.stringify(game!.assembly.structureGraph());
    tutorialStep(3);
    expect(pressed()).toEqual(["draw"]);
    expect(hidden("draw-toolbar")).toBe(false);
    expect(hidden("fragment-toolbar")).toBe(true);
    // Nothing was carried onto Draw's page, and the structure read is still the assembly's.
    expect(surface.replaced).toEqual([]);
    expect(text("drawn-formula-label")).toBe("Assembled:");
    click("tutorial-skip");
    expect(pressed()).toEqual(["fragments"]);
    expect(hidden("fragment-toolbar")).toBe(false);
    expect(JSON.stringify(game!.assembly.structureGraph())).toBe(structure);
    expect(surface.replaced).toEqual([]);
  });

  it("keeps the mode the student picked during the guide, even one a step also shows", () => {
    expect(pressed()).toEqual(["fragments"]);
    tutorialStep(3);
    expect(pressed()).toEqual(["draw"]);
    // The student picks Draw themselves (the mode this step shows).
    pickMode("draw");
    expect(pressed()).toEqual(["draw"]);
    click("tutorial-next");
    click("tutorial-next");
    click("tutorial-next");
    expect(text("tutorial-counter")).toBe("Step 6 of 9");
    expect(pressed()).toEqual(["fragments"]);
    click("tutorial-skip");
    expect(pressed()).toEqual(["draw"]);
    expect(hidden("draw-toolbar")).toBe(false);

    // And the other way: a student in Draw picks Fragments on the Fragments step.
    tutorialStep(6);
    expect(pressed()).toEqual(["fragments"]);
    pickMode("fragments");
    click("tutorial-back");
    expect(pressed()).toEqual(["draw"]);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(pressed()).toEqual(["fragments"]);
    expect(hidden("fragment-toolbar")).toBe(false);
  });

  it("leaves a solved Draw problem as it was: its points, its card and its Next Problem button", async () => {
    game!.setMode("draw");
    surface.commit(drawnDocument(["C", "C", "O", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 2], [3, 5, 1]]));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(text("match-text")).toBe("Matched!");
    const breakdown = text("congrats-score-breakdown");
    expect(breakdown).toMatch(/^\+\d+ pts/);
    const score = text("score-display");
    expect(hidden("congrats-overlay")).toBe(false);
    expect(hidden("next-problem-cta-wrap")).toBe(false);
    const spectrumHeight = element("spectrum-panel").style.height;

    tutorialStep(6);
    expect(pressed()).toEqual(["fragments"]);
    // Draw is solved, but the previewed assembly is untouched and unsolved: its build zone stays.
    expect(lastState().matched).toBe(false);
    click("tutorial-skip");
    expect(pressed()).toEqual(["draw"]);
    expect(text("match-text")).toBe("Matched!");
    expect(text("congrats-score-breakdown")).toBe(breakdown);
    expect(text("score-display")).toBe(score);
    expect(hidden("congrats-overlay")).toBe(false);
    expect(hidden("next-problem-cta-wrap")).toBe(false);
    expect(element("spectrum-panel").style.height).toBe(spectrumHeight);
  });
  it("previews a solved assembly without its zone while Draw is unsolved, without scoring or changing state", () => {
    game!.setMode("fragments");
    for (const [a, b] of [[[0, 0], [1, 0]], [[1, 1], [2, 0]], [[2, 1], [3, 0]], [[3, 1], [4, 0]]] as const) {
      expect(game!.assembly.join(port(a[0], a[1]), port(b[0], b[1]))).toBe(true);
    }
    game!.refresh();
    expect(text("match-text")).toBe("Spectrum Matched!");
    const score = text("score-display");
    const assemblyDocument = game!.assembly.document;
    game!.setMode("draw");
    surface.commit(drawnDocument(["C"], []));
    expect(text("match-text")).toBe("In Progress");

    tutorialStep(6);
    expect(pressed()).toEqual(["fragments"]);
    expect(lastState().matched).toBe(true);
    expect(text("match-text")).toBe("In Progress");
    expect(text("score-display")).toBe(score);
    expect(game!.assembly.document).toBe(assemblyDocument);
    expect(hidden("congrats-overlay")).toBe(true);
  });

  it("counts Draw's empty canvas on Draw's page while the game is in Fragments mode, and restores the view", () => {
    expect(pressed()).toEqual(["fragments"]);
    expect(hidden("remaining-formula-card")).toBe(true);
    tutorialStep(3);
    expect(hidden("remaining-formula-card")).toBe(false);
    expect(text("remaining-formula-display")).toBe("C4 H8 O2");
    click("tutorial-skip");
    expect(pressed()).toEqual(["fragments"]);
    expect(hidden("remaining-formula-card")).toBe(true);
  });

  it("explains on Fragments' page why a Draw-only problem has no fragments, and hides it again after", async () => {
    vi.spyOn(window, "alert").mockImplementation(() => undefined);
    const input = element("structures-file-input") as HTMLInputElement;
    const source = `const LEVELS = [{ title: "Custom", problems: [{ name: "trans-1,2-Difluoroethene", smiles: "F/C=C/F" }] }];`;
    Object.defineProperty(input, "files", { configurable: true, value: [new File([source], "custom.js")] });
    input.dispatchEvent(new Event("change"));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(pressed()).toEqual(["draw"]);
    expect(hidden("fragment-notice")).toBe(true);

    tutorialStep(6);
    expect(pressed()).toEqual(["fragments"]);
    expect(hidden("fragment-notice")).toBe(false);
    expect(text("fragment-notice")).toBe(
      "trans-1,2-Difluoroethene states stereochemistry (an E/Z double bond or a stereocentre), which Fragments mode does not build. Switch to Draw mode to solve it."
    );
    click("tutorial-skip");
    expect(pressed()).toEqual(["draw"]);
    expect(hidden("fragment-notice")).toBe(true);
    expect(game!.assembly.fragments).toHaveLength(0);
  });
});
