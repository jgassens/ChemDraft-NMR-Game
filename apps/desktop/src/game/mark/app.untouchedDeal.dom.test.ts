// @vitest-environment jsdom
/**
 * A deal the student has not touched never scores, nor shows as solved: a problem whose primary fragment
 * alone already is the target (benzene dealt as benzene) waits for a join, move or break first.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, type MarkGame } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import type { MarkPredictor } from "./predictor";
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

const text = (id: string) => document.getElementById(id)?.textContent?.trim();
const bankOf = (problems: readonly [string, string][]) =>
  JSON.stringify({ levels: [{ title: "L", problems: problems.map(([name, smiles]) => ({ name, smiles, hint: name })) }] });

describe("an untouched deal", () => {
  let game: MarkGame | undefined;

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
    localStorage.clear();
  });

  it("never scores or counts as solved, even when its primary fragment alone is the target", async () => {
    localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    const predictor: MarkPredictor = {
      predict: async () => ({ result: fakeResult([{ nucleus: "1H", peaks: [{ ppm: 7.3, nH: 6, multiplicity: "s" }] }]), atomIds: [] }),
      close: () => undefined
    };
    game = mountMarkGame(document, {
      createDrawSurface: () => new FakeDrawSurface(), createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false,
      loadBankText: async () => bankOf([["Benzene", "c1ccccc1"], ["Ethane", "CC"]])
    });
    await game.bankLoaded;
    game.dismissSplashScreen();
    expect(text("problem-hint-label")).toBe("Benzene");
    expect(game.assembly.fragments.length).toBeGreaterThan(0);
    expect(game.assembly.untouched).toBe(true);
    game.refresh();
    await vi.advanceTimersByTimeAsync(1000);
    expect(text("score-display")).toBe("0");
    expect(text("match-text")).not.toBe("Spectrum Matched!");
    expect(document.getElementById("congrats-overlay")!.classList.contains("hidden")).toBe(true);

    // The student moves the benzene: now it is their answer, and it scores.
    game.assembly.moveCluster(0, 12, 0);
    expect(game.assembly.untouched).toBe(false);
    game.refresh();
    await vi.advanceTimersByTimeAsync(1000);
    expect(text("match-text")).toBe("Spectrum Matched!");
    expect(Number(text("score-display")!.replace(/,/g, ""))).toBeGreaterThanOrEqual(500);
  });
});
