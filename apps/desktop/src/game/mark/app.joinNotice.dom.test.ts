// @vitest-environment jsdom
/**
 * Fragments mode: any open valence joins any other, card to card or piece to piece; no card is special. A join
 * refused by the chemistry (two valences of one atom, here) says why in the click notice; like every click
 * notice it lasts until the player's next action, so it is gone after the next join, a new problem, a new
 * selection, a tap on empty space and Escape. The notice answers a click, so it floats outside the page layout:
 * it never moves, rescales or re-deals a card, and never takes a click.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, type MarkGame } from "./app";
import { SAME_ATOM_NOTICE } from "./assembly";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import type { MarkPredictor } from "./predictor";
import { FakeDrawSurface } from "./testSurface";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

describe("joining any card to any card", () => {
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
    const notice = document.getElementById("fragment-click-notice")!;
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

  it("joins two cards neither of which was dealt first, with no notice, and makes them the current piece", () => {
    const { assembly } = game!;
    expect(assembly.current).toBeNull();
    // CH2 (fragment 1) to CO (fragment 3): two cards, neither of them fragment 0.
    clickPort(1, 0);
    clickPort(3, 0);
    expect(assembly.hasJoinedBonds()).toBe(true);
    expect(shown()).toBeNull();
    expect(assembly.cluster(1)).toEqual(new Set([1, 3]));
    expect(assembly.currentCluster()).toEqual(new Set([1, 3]));
    // Another pair of cards: a second piece, now the current one.
    clickPort(2, 0);
    clickPort(4, 0);
    expect(assembly.cluster(2)).toEqual(new Set([2, 4]));
    expect(assembly.currentCluster()).toEqual(new Set([2, 4]));
    // Piece to piece: the two pieces become one.
    clickPort(1, 1);
    clickPort(2, 1);
    expect(assembly.cluster(1)).toEqual(new Set([1, 2, 3, 4]));
    expect(assembly.currentCluster()).toEqual(new Set([1, 2, 3, 4]));
  });

  it("says why nothing joined, and clears on a join and on a new problem", () => {
    const { assembly } = game!;
    expect(shown()).toBeNull();

    // Both valences of the CH2: one atom, so refused, and the selection goes.
    clickPort(1, 0);
    expect(shown()).toBeNull();
    clickPort(1, 1);
    expect(assembly.hasJoinedBonds()).toBe(false);
    expect(shown()).toBe(SAME_ATOM_NOTICE);

    // The next join clears it.
    clickPort(3, 0);
    clickPort(0, 0);
    expect(assembly.hasJoinedBonds()).toBe(true);
    expect(shown()).toBeNull();

    // Refused again, then a new problem clears it.
    clickPort(1, 0);
    clickPort(1, 1);
    expect(shown()).toBe(SAME_ATOM_NOTICE);
    (document.getElementById("btn-next-problem") as HTMLButtonElement).click();
    expect(shown()).toBeNull();
  });

  const press = (target: EventTarget, type: string, x: number, y: number) => {
    const Ctor = (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
    const event = new Ctor(type, { clientX: x, clientY: y, bubbles: true });
    Object.defineProperty(event, "pointerId", { value: 1 });
    target.dispatchEvent(event);
  };

  it("clears at the player's next action: a new selection, a tap on empty space, Escape", () => {
    const { assembly } = game!;
    const refuse = () => {
      clickPort(1, 0);
      clickPort(1, 1);
      expect(shown()).toBe(SAME_ATOM_NOTICE);
    };
    refuse();
    clickPort(3, 0);
    expect(shown()).toBeNull();
    clickPort(3, 0);

    refuse();
    let empty: { x: number; y: number } | undefined;
    for (let y = 2; y < 1500 && !empty; y += 10) {
      for (let x = 2; x < 2000; x += 10) {
        if (assembly.hitTestCluster(x, y) === null && assembly.hitTestOpenPort(x, y) === null) { empty = { x, y }; break; }
      }
    }
    if (!empty) throw new Error("no empty point on the canvas");
    press(canvas(), "pointerdown", empty.x, empty.y);
    press(window, "pointerup", empty.x, empty.y);
    expect(shown()).toBeNull();

    refuse();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(shown()).toBeNull();
  });

  describe("never moves a card", () => {
    // jsdom measures every element as 0 x 0, so the page's own sizes are given here: the notices column is as
    // tall as the notices in it, as in a browser, and every notice is as large as a real one.
    const SIZES: Record<string, [number, number]> = {
      "fragment-toolbar": [152, 136], "mode-switch": [142, 30], "remaining-formula-card": [240, 60],
      "fragment-notice": [320, 64], "fragment-click-notice": [320, 64]
    };
    const visibleSize = (element: HTMLElement): [number, number] => {
      if (element.classList.contains("hidden")) return [0, 0];
      if (element.id === "hud-right") {
        const kids = [...element.children].map(child => visibleSize(child as HTMLElement)).filter(([w]) => w > 0);
        return kids.length === 0 ? [0, 0] : [Math.max(...kids.map(([w]) => w)), kids.reduce((sum, [, h]) => sum + h, 0) + 6 * (kids.length - 1)];
      }
      return SIZES[element.id] ?? [0, 0];
    };

    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) { return visibleSize(this)[0]; });
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) { return visibleSize(this)[1]; });
    });

    const resizeTo = (width: number, height: number) => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
      window.dispatchEvent(new Event("resize"));
    };

    const snapshot = () => {
      const style = (id: string) => {
        const { left, top, width, height } = document.getElementById(id)!.style;
        return { left, top, width, height };
      };
      return JSON.stringify({
        cards: game!.assembly.molecules.map(molecule => game!.assembly.containerBox(molecule.id)),
        document: game!.assembly.document,
        scale: game!.assembly.scale,
        viewport: style("fragment-viewport"), overlay: style("fragment-overlay"), canvas: style("fragment-canvas"),
        spectrum: style("spectrum-panel"), modeSwitch: style("mode-switch"), hud: style("hud-right")
      });
    };

    for (const [width, height] of [[1440, 900], [1024, 600], [375, 700]]) {
      it(`at ${width} x ${height}: the notice appears and a join clears it without moving, rescaling or re-dealing`, () => {
        resizeTo(width, height);
        game!.loadProblem(0);
        game!.setMode("fragments");
        const notice = document.getElementById("fragment-click-notice")!;
        expect(visibleSize(document.getElementById("fragment-notice")!)).toEqual([0, 0]);
        const before = snapshot();
        expect(game!.assembly.untouched).toBe(true);

        clickPort(1, 0);
        expect(snapshot()).toBe(before);
        clickPort(1, 1);
        expect(shown()).toBe(SAME_ATOM_NOTICE);
        // Measured, not 0 x 0 as jsdom would say; floating, clickless and a status.
        expect(notice.classList.contains("hidden")).toBe(false);
        expect(notice.offsetWidth).toBeGreaterThan(0);
        expect(notice.offsetHeight).toBeGreaterThan(0);
        expect(notice.getAttribute("role")).toBe("status");
        expect(notice.classList.contains("pointer-events-none")).toBe(true);
        expect(notice.parentElement!.id).not.toBe("hud-right");
        expect(notice.style.left).not.toBe("");
        expect(notice.style.top).not.toBe("");
        expect(snapshot()).toBe(before);

        // The join that answers it clears it: the structure is joined, and the page is laid out afresh from here.
        clickPort(3, 0);
        clickPort(0, 0);
        expect(shown()).toBeNull();
        expect(game!.assembly.hasJoinedBonds()).toBe(true);
      });

      it(`at ${width} x ${height}: cancelling the selection clears the notice and leaves the page as it was`, () => {
        resizeTo(width, height);
        game!.loadProblem(0);
        game!.setMode("fragments");
        const before = snapshot();
        clickPort(1, 0);
        clickPort(1, 1);
        expect(shown()).toBe(SAME_ATOM_NOTICE);
        expect(snapshot()).toBe(before);
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        expect(shown()).toBeNull();
        expect(snapshot()).toBe(before);
      });
    }
  });
});
