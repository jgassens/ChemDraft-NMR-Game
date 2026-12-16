// @vitest-environment jsdom
/**
 * A deal the student has not touched never scores, nor shows as solved: it has no current piece. A problem whose
 * one card alone already is the target (benzene dealt as benzene) waits for the card to be dragged or tapped (it
 * then is the current piece) or for a join or break.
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
/** jsdom has no layout: the fragment viewport's client box is at 0, 0, so client points are world points. */
const pointer = (target: EventTarget, type: string, x: number, y: number) => {
  const Ctor = (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
  const event = new Ctor(type, { clientX: x, clientY: y, bubbles: true });
  Object.defineProperty(event, "pointerId", { value: 1 });
  target.dispatchEvent(event);
};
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

  it("never scores or counts as solved, even when one card alone is the target", async () => {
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
    expect(game.assembly.current).toBeNull();
    game.refresh();
    await vi.advanceTimersByTimeAsync(1000);
    expect(text("score-display")).toBe("0");
    expect(text("match-text")).not.toBe("Spectrum Matched!");
    expect(document.getElementById("congrats-overlay")!.classList.contains("hidden")).toBe(true);

    // The student drags the benzene (the page's own pointer path, nothing else): now it is their answer, and
    // it scores at once, with no other action to re-check it.
    const fragment = game.assembly.fragments[0];
    const atomId = fragment.atomIds.find(id => !fragment.ports.some(port => port.starAtomId === id))!;
    const atom = game.assembly.atomPosition(atomId)!;
    const viewport = document.getElementById("fragment-viewport")!;
    pointer(viewport, "pointerdown", atom.x, atom.y);
    pointer(window, "pointermove", atom.x + 12, atom.y);
    pointer(window, "pointerup", atom.x + 12, atom.y);
    expect(game.assembly.untouched).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(text("match-text")).toBe("Spectrum Matched!");
    expect(Number(text("score-display")!.replace(/,/g, ""))).toBeGreaterThanOrEqual(500);
  });
});
