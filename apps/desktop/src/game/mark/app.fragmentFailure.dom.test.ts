// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { FakeDrawSurface } from "./testSurface";
import { mountMarkGame, type MarkGame } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import type { MarkPredictor } from "./predictor";

// Fragment generation that fails for one target, as it may for an unusual SMILES in a loaded bank.
vi.mock("./fragments", async importOriginal => {
  const actual = await importOriginal<typeof import("./fragments")>();
  return {
    ...actual,
    fragmentsForProblem: (problem: Parameters<typeof actual.fragmentsForProblem>[0]) => {
      if (problem.smiles === "CCOCC") throw new Error("ring perception failed");
      return actual.fragmentsForProblem(problem);
    }
  };
});

const text = (id: string) => document.getElementById(id)?.textContent?.trim();

describe("NMR Match Fragments mode when fragment generation fails", () => {
  let game: MarkGame | undefined;

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    const predictor: MarkPredictor = {
      predict: async () => ({ result: fakeResult([{ nucleus: "1H", peaks: [{ ppm: 1, nH: 3, multiplicity: "s" }] }]), atomIds: [] }),
      close: () => undefined
    };
    game = mountMarkGame(document, { createDrawSurface: () => new FakeDrawSurface(), createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false });
    game.dismissSplashScreen();
  });

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("shows a visible message instead of an empty canvas", () => {
    const notice = document.getElementById("fragment-notice")!;
    game!.setMode("fragments");
    expect(notice.classList.contains("hidden")).toBe(true);
    game!.loadProblem(1); // Diethyl Ether, CCOCC: generation fails
    expect(text("problem-hint-label")).toContain("Ether");
    expect(game!.assembly.fragments).toHaveLength(0);
    expect(notice.classList.contains("hidden")).toBe(false);
    expect(notice.textContent).toBe(
      "Fragments could not be made for Diethyl Ether (ring perception failed). Switch to Draw mode to solve it."
    );
    game!.setMode("draw");
    expect(notice.classList.contains("hidden")).toBe(true);
    game!.setMode("fragments");
    game!.loadProblem(0);
    expect(notice.classList.contains("hidden")).toBe(true);
    expect(game!.assembly.fragments.length).toBeGreaterThan(0);
  });
});
