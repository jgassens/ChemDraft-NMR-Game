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
    // Fragments is the starting mode; these tests begin in Draw.
    game.setMode("draw");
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
    const pressed = () => document.querySelector(".mode-btn[aria-pressed='true']")?.getAttribute("data-mode");
    game!.setMode("fragments");
    expect(notice.classList.contains("hidden")).toBe(true);
    game!.loadProblem(1); // Diethyl Ether, CCOCC: generation fails
    expect(text("problem-hint-label")).toContain("Ether");
    expect(game!.assembly.fragments).toHaveLength(0);
    // Nothing to deal: the problem starts in Draw instead, and Fragments mode says why when shown.
    expect(pressed()).toBe("draw");
    expect(notice.classList.contains("hidden")).toBe(true);
    game!.setMode("fragments");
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

  it("falls back to Draw only for the problem with nothing to deal, and comes back to Fragments after it", () => {
    const pressed = () => document.querySelector(".mode-btn[aria-pressed='true']")?.getAttribute("data-mode");
    game!.setMode("fragments");
    game!.loadProblem(1); // Diethyl Ether: no fragments
    expect(pressed()).toBe("draw");
    expect(document.getElementById("draw-toolbar")!.classList.contains("hidden")).toBe(false);
    game!.loadProblem(0);
    expect(pressed()).toBe("fragments");
    expect(game!.assembly.fragments.length).toBeGreaterThan(0);
    expect(document.getElementById("fragment-toolbar")!.classList.contains("hidden")).toBe(false);
    // Draw chosen by the player stays chosen on the next problem.
    game!.loadProblem(1);
    game!.setMode("draw");
    game!.loadProblem(0);
    expect(pressed()).toBe("draw");
  });
});
