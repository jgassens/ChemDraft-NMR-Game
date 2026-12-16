// @vitest-environment jsdom
/**
 * A problem scores once: its first solve shows the earned breakdown, and any later solve adds nothing and
 * names the points the first solve earned.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, type MarkGame } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import type { MarkPredictor } from "./predictor";
import { FakeDrawSurface } from "./testSurface";
import { drawnDocument } from "./testMolecules";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

const text = (id: string) => document.getElementById(id)?.textContent?.trim();
const score = () => Number(text("score-display")!.replace(/,/g, ""));
const click = (id: string) => (document.getElementById(id) as HTMLButtonElement).click();
const ETHYL_ACETATE: Parameters<typeof drawnDocument> = [["C", "C", "O", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 2], [3, 5, 1]]];
const solve = (game: MarkGame) => (game.surface as FakeDrawSurface).commit(drawnDocument(...ETHYL_ACETATE));

vi.mock("./structuresFile", async importOriginal => {
  const actual = await importOriginal<typeof import("./structuresFile")>();
  return {
    ...actual,
    parseStructuresFile: (source: string, bounds: Parameters<typeof actual.parseStructuresFile>[1] = {}) =>
      actual.parseStructuresFile(source, { ...bounds, checkMs: 0 })
  };
});

/** Ethane from two CH2 and four H fragments: the match fills the last hydrogens, so the celebration waits 380 ms. */
const RELOAD_BANK = JSON.stringify({ defaultTimeLimit: 30, levels: [{ title: "L", problems: [
  { name: "Ethyl Acetate", smiles: "CCOC(=O)C", hint: "an ester" },
  { name: "Ethane", smiles: "CC", hint: "two methyls" }
] }] });

const ETHANE_BANK = JSON.stringify({ defaultTimeLimit: 30, levels: [{ title: "L", problems: [
  { name: "Ethane", smiles: "CC", hint: "two methyls", fragments: [
    { smiles: "C(*)(*)*" }, { smiles: "C(*)(*)*" }, { smiles: "[H]*" }, { smiles: "[H]*" }, { smiles: "[H]*" }, { smiles: "[H]*" }
  ] },
  { name: "Ethyl Acetate", smiles: "CCOC(=O)C", hint: "an ester" }
] }] });

describe("scoring a match whose hydrogens are filled in", () => {
  let game: MarkGame | undefined;

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
    localStorage.clear();
  });

  it("scores at the match, with the time left then, though Next is pressed before the celebration shows", async () => {
    localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    const predictor: MarkPredictor = { predict: async () => ({ result: fakeResult([]), atomIds: [] }), close: () => undefined };
    game = mountMarkGame(document, {
      createDrawSurface: () => new FakeDrawSurface(), createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false,
      loadBankText: async () => ETHANE_BANK
    });
    await game.bankLoaded;
    game.dismissSplashScreen();
    game.setMode("fragments");
    expect(text("problem-hint-label")).toBe("two methyls");
    vi.advanceTimersByTime(6_000);
    expect(text("timer-display")).toBe("24.0s");
    expect(game.assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" })).toBe(true);
    game.refresh();
    expect(text("match-text")).toBe("Spectrum Matched!");
    expect(game.assembly.openValencesOnCurrent()).toBe(0);
    // Scored now: 500 base plus the speed bonus of the 24 s of 30 left at the match.
    expect(score()).toBe(500 + Math.round((24 / 30) * 500));
    expect(document.getElementById("congrats-overlay")!.classList.contains("hidden")).toBe(true);
    // Next before the celebration: the points stay, and nothing scores them again.
    vi.advanceTimersByTime(200);
    click("btn-next-problem");
    expect(text("problem-hint-label")).toBe("an ester");
    vi.advanceTimersByTime(1_000);
    expect(score()).toBe(900);
    expect(document.getElementById("congrats-overlay")!.classList.contains("hidden")).toBe(true);
    // Back and matched again: once only.
    click("btn-prev-problem");
    game.setMode("fragments");
    expect(game.assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" })).toBe(true);
    game.refresh();
    vi.advanceTimersByTime(380);
    expect(score()).toBe(900);
    expect(text("congrats-score-breakdown")).toBe("Already scored: +900 pts earned on your first solve");
  });
});

describe("scoring a problem once", () => {
  let game: MarkGame | undefined;

  beforeEach(() => {
    localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    const predictor: MarkPredictor = { predict: async () => ({ result: fakeResult([]), atomIds: [] }), close: () => undefined };
    game = mountMarkGame(document, { createDrawSurface: () => new FakeDrawSurface(), createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false });
    game.setMode("draw");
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

  it("adds nothing for a genuine re-solve, and names the points the first solve earned", () => {
    vi.advanceTimersByTime(5_000);
    solve(game!);
    const earned = score();
    // The first solve's own breakdown: 500 base plus a speed bonus for the time left.
    const first = text("congrats-score-breakdown")!;
    expect(first).toMatch(/^\+\d+ pts \(500 base \+ \d+ speed bonus\)$/);
    expect(first).toBe(`+${earned} pts (500 base + ${earned - 500} speed bonus)`);
    expect(earned).toBeGreaterThan(500);
    click("btn-undo");
    vi.advanceTimersByTime(10_000);
    solve(game!);
    expect(text("match-text")).toBe("Matched!");
    expect(score()).toBe(earned);
    expect(text("congrats-score-breakdown")).toBe(`Already scored: +${earned} pts earned on your first solve`);

    // And again later, after leaving and returning: still the first solve's points.
    click("btn-next-problem");
    click("btn-prev-problem");
    vi.advanceTimersByTime(10_000);
    solve(game!);
    expect(score()).toBe(earned);
    expect(text("congrats-score-breakdown")).toBe(`Already scored: +${earned} pts earned on your first solve`);
  });

  it("keeps the earlier score when the same structures.js is loaded again, while a different problem still scores", async () => {
    game!.dispose();
    const predictor: MarkPredictor = { predict: async () => ({ result: fakeResult([]), atomIds: [] }), close: () => undefined };
    game = mountMarkGame(document, {
      createDrawSurface: () => new FakeDrawSurface(), createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false,
      loadBankText: async () => RELOAD_BANK
    });
    await game.bankLoaded;
    game.setMode("draw");
    game.dismissSplashScreen();
    vi.advanceTimersByTime(5_000);
    solve(game);
    const earned = score();
    expect(text("problem-hint-label")).toBe("an ester");

    const input = document.getElementById("structures-file-input") as HTMLInputElement;
    Object.defineProperty(input, "files", { configurable: true, value: [new File([RELOAD_BANK], "structures.js")] });
    input.dispatchEvent(new Event("change"));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(text("problem-hint-label")).toBe("an ester");
    solve(game);
    expect(score()).toBe(earned);
    expect(text("congrats-score-breakdown")).toBe(`Already scored: +${earned} pts earned on your first solve`);

    click("btn-next-problem");
    expect(text("problem-hint-label")).toBe("two methyls");
    (game.surface as FakeDrawSurface).commit(drawnDocument(["C", "C"], [[0, 1, 1]]));
    expect(score()).toBeGreaterThan(earned);
    expect(text("congrats-score-breakdown")).toMatch(/^\+\d+ pts \(500 base \+ \d+ speed bonus\)$/);
  });

  it("says 'already scored' rather than promising points when a scored problem's time expires", () => {
    vi.advanceTimersByTime(5_000);
    solve(game!);
    const earned = score();
    click("btn-undo");
    vi.advanceTimersByTime(31_000);
    expect(text("timer-display")).toBe("0.0s");
    // The timer tick and the next redraw use the same text.
    expect(text("match-text")).toBe("Time's Up (already scored)");
    (game!.surface as FakeDrawSurface).commit(drawnDocument(["C"], []));
    expect(text("match-text")).toBe("Time's Up (already scored)");
    expect(score()).toBe(earned);
  });

  it("scores 500 with the timer off, and a re-solve still names those points", () => {
    const timer = document.getElementById("timer-toggle-checkbox") as HTMLInputElement;
    timer.click();
    expect(timer.checked).toBe(false);
    solve(game!);
    expect(score()).toBe(500);
    expect(text("congrats-score-breakdown")).toBe("+500 pts (timer off)");
    click("btn-undo");
    solve(game!);
    expect(score()).toBe(500);
    expect(text("congrats-score-breakdown")).toBe("Already scored: +500 pts earned on your first solve");
  });
});
