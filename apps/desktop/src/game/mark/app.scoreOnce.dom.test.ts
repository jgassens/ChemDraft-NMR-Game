// @vitest-environment jsdom
/**
 * A problem scores once, and its celebration always says what that solve earned: an Undo and an immediate
 * re-solve (the match flickering off and on) is the same solve, and a later re-solve names the earlier points.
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

  it("keeps the earned points on screen when Undo and an immediate re-solve celebrate the same solve again", () => {
    vi.advanceTimersByTime(5_000);
    solve(game!);
    expect(text("match-text")).toBe("Matched!");
    const earned = score();
    expect(earned).toBeGreaterThan(500);
    const breakdown = text("congrats-score-breakdown")!;
    expect(breakdown).toMatch(/^\+\d+ pts \(500 base \+ \d+ speed bonus\)$/);

    click("btn-undo");
    vi.advanceTimersByTime(300);
    solve(game!);
    expect(text("match-text")).toBe("Matched!");
    expect(score()).toBe(earned);
    expect(text("congrats-score-breakdown")).toBe(breakdown);
    expect(document.getElementById("congrats-overlay")!.classList.contains("hidden")).toBe(false);
  });

  it("adds nothing for a genuine re-solve, and names the points the first solve earned", () => {
    vi.advanceTimersByTime(5_000);
    solve(game!);
    const earned = score();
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
});
