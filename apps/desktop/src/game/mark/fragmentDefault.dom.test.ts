// @vitest-environment jsdom
/**
 * The game starts in Fragments mode: a fresh page shows the mode switch on Fragments, the fragment toolbar
 * and the dealt fragments, and the drawing toolbar is hidden. A problem with no fragments to deal starts
 * in Draw instead.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, type MarkGame } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import { pageMolecules } from "./molecule";
import type { MarkPredictor } from "./predictor";
import { FakeDrawSurface } from "./testSurface";

const generation = vi.hoisted(() => ({ fails: false }));
vi.mock("./fragments", async importOriginal => {
  const actual = await importOriginal<typeof import("./fragments")>();
  return {
    ...actual,
    fragmentsForProblem: (problem: Parameters<typeof actual.fragmentsForProblem>[0]) => {
      if (generation.fails) throw new Error("generation failed");
      return actual.fragmentsForProblem(problem);
    }
  };
});

const hidden = (id: string) => document.getElementById(id)!.classList.contains("hidden");
const pressed = () => [...document.querySelectorAll<HTMLButtonElement>(".mode-btn")]
  .filter(button => button.getAttribute("aria-pressed") === "true").map(button => button.dataset.mode);

describe("Fragments is the starting mode", () => {
  let game: MarkGame | undefined;

  beforeEach(() => {
    generation.fails = false;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
  });

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  const mount = () => {
    const predictor: MarkPredictor = {
      predict: async () => ({ result: fakeResult([{ nucleus: "1H", peaks: [{ ppm: 1, nH: 3, multiplicity: "s" }] }]), atomIds: [] }),
      close: () => undefined
    };
    game = mountMarkGame(document, { createDrawSurface: () => new FakeDrawSurface(), createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false });
    return game;
  };

  it("marks Fragments pressed in the page's own markup, before the game runs", () => {
    const buttons = [...document.querySelectorAll<HTMLButtonElement>(".mode-btn")];
    expect(buttons.map(button => [button.dataset.mode, button.getAttribute("aria-pressed")])).toEqual([["draw", "false"], ["fragments", "true"]]);
  });

  it("starts a fresh page in Fragments mode with the problem's fragments dealt", () => {
    const game = mount();
    expect(pressed()).toEqual(["fragments"]);
    expect(hidden("fragment-toolbar")).toBe(false);
    expect(hidden("fragment-viewport")).toBe(false);
    expect(hidden("draw-toolbar")).toBe(true);
    expect(hidden("remaining-formula-card")).toBe(true);
    expect(document.getElementById("drawn-formula-label")!.textContent).toBe("Assembled:");
    expect(game.assembly.fragments.length).toBeGreaterThan(0);
    expect(game.assembly.untouched).toBe(true);
    expect(hidden("fragment-notice")).toBe(true);
  });

  it("keeps Fragments on the next problem, and Draw once the player has chosen it", () => {
    const game = mount();
    game.loadProblem(1);
    expect(pressed()).toEqual(["fragments"]);
    expect(game.assembly.fragments.length).toBeGreaterThan(0);
    (document.querySelector<HTMLButtonElement>(".mode-btn[data-mode='draw']")!).click();
    expect(pressed()).toEqual(["draw"]);
    game.loadProblem(2);
    expect(pressed()).toEqual(["draw"]);
    expect(hidden("draw-toolbar")).toBe(false);
  });

  it("does not carry the dealt primary fragment into Draw when nothing was joined to it", () => {
    const surface = new FakeDrawSurface();
    const predictor: MarkPredictor = { predict: () => new Promise(() => undefined), close: () => undefined };
    game = mountMarkGame(document, { createDrawSurface: () => surface, createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false });
    game.setMode("draw");
    expect(surface.replaced).toEqual([]);
    expect(pageMolecules(surface.document!)).toHaveLength(0);
  });

  it("starts a fresh page in Draw when the first problem has no fragments to deal", () => {
    generation.fails = true;
    const game = mount();
    expect(game.assembly.fragments).toHaveLength(0);
    expect(pressed()).toEqual(["draw"]);
    expect(hidden("draw-toolbar")).toBe(false);
    expect(hidden("fragment-toolbar")).toBe(true);
    // The player may still look at Fragments mode, which says why there is nothing there.
    game.setMode("fragments");
    expect(hidden("fragment-notice")).toBe(false);
    expect(document.getElementById("fragment-notice")!.textContent).toContain("Switch to Draw mode to solve it.");
  });
});
