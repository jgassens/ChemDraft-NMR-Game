// @vitest-environment jsdom
/**
 * Fragments mode: a join needs one open valence on the structure being built. Two valences clicked on loose
 * cards move the selection and say why; the notice clears on the next join, on a new problem, and on
 * selecting a valence on the anchored cluster.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, UNANCHORED_JOIN_NOTICE, type MarkGame } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import type { MarkPredictor } from "./predictor";
import { FakeDrawSurface } from "./testSurface";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

describe("joining two loose cards", () => {
  let game: MarkGame | undefined;

  beforeEach(() => {
    localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    const predictor: MarkPredictor = { predict: async () => ({ result: fakeResult([]), atomIds: [] }), close: () => undefined };
    game = mountMarkGame(document, { createDrawSurface: () => new FakeDrawSurface(), createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false });
    game.dismissSplashScreen();
    game.setMode("fragments");
  });

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.restoreAllMocks();
    document.body.innerHTML = "";
    localStorage.clear();
  });

  const canvas = () => document.getElementById("fragment-viewport")!;
  const shown = () => {
    const notice = document.getElementById("fragment-notice")!;
    return notice.classList.contains("hidden") ? null : notice.textContent;
  };
  const clickPort = (fragmentId: number, index: number) => {
    const fragment = game!.assembly.fragments[fragmentId];
    const point = game!.assembly.portPosition({ fragmentId, portId: fragment.ports[index].id })!;
    const Ctor = (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
    const event = new Ctor("pointerdown", { clientX: point.x, clientY: point.y, bubbles: true });
    Object.defineProperty(event, "pointerId", { value: 1 });
    canvas().dispatchEvent(event);
  };

  it("says why nothing joined, moves the selection, and clears on a join and on a new problem", () => {
    const { assembly } = game!;
    // Fragment 0 (CH3) is the anchored one; 1 (CH2) and 3 (CO) are loose.
    expect(assembly.isAnchored(assembly.cluster(0))).toBe(true);
    expect(assembly.isAnchored(assembly.cluster(1))).toBe(false);
    expect(assembly.isAnchored(assembly.cluster(3))).toBe(false);
    expect(shown()).toBeNull();

    clickPort(1, 0);
    expect(shown()).toBeNull();
    clickPort(3, 0);
    expect(assembly.hasJoinedBonds()).toBe(false);
    expect(shown()).toBe(UNANCHORED_JOIN_NOTICE);

    // The selection moved to the CO valence: the anchored CH3 valence now joins to it, and the notice goes.
    clickPort(0, 0);
    expect(assembly.hasJoinedBonds()).toBe(true);
    expect(shown()).toBeNull();

    // Two other loose cards (CH2 and O): the notice is back, then a new problem clears it.
    clickPort(1, 0);
    clickPort(2, 0);
    expect(shown()).toBe(UNANCHORED_JOIN_NOTICE);
    (document.getElementById("btn-next-problem") as HTMLButtonElement).click();
    expect(shown()).toBeNull();
  });

  it("clears when a valence on the anchored cluster is selected", () => {
    clickPort(1, 0);
    clickPort(3, 0);
    expect(shown()).toBe(UNANCHORED_JOIN_NOTICE);
    // Cancel the moved selection by clicking it again, then pick the anchored valence.
    clickPort(3, 0);
    clickPort(0, 0);
    expect(shown()).toBeNull();
  });
});
