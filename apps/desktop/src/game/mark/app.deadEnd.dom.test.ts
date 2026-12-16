// @vitest-environment jsdom
/**
 * Fragments mode's dead end, under the rule that any open valence joins any other: only when no two open valences
 * anywhere can be joined (different bond orders, one atom, atoms already bonded) and neither Break a Bond nor Undo
 * frees anything (nothing joined, nothing to undo), while the problem is not matched. The first click on a valence
 * then says so; like every click notice it lasts until the player's next action. A piece with no open valence left
 * (a join or a ring closure used them up) is no longer a dead end: the other cards still join. A card with no open
 * valence is a finished structure: a tap makes it the current piece before any join, and may solve the problem.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { DEAD_END_NOTICE, mountMarkGame, type MarkGame } from "./app";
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

const BANK = JSON.stringify({ levels: [{ title: "L", problems: [
  // Nothing can join: the lone O* has no partner, nothing is joined and there is nothing to undo.
  { name: "Ethane", smiles: "CC", hint: "Ethane", fragments: [{ smiles: "CC" }, { smiles: "O*" }] },
  // A ring closure can use up a piece's valences: cyclopropane is not the target, but C* and O* still join.
  { name: "Propanol", smiles: "CCCO", hint: "Propanol", fragments: [{ smiles: "C(*)*" }, { smiles: "C(*)*" }, { smiles: "C(*)*" }, { smiles: "C*" }, { smiles: "O*" }] }
] }] });

describe("the dead end in Fragments mode", () => {
  let game: MarkGame | undefined;

  beforeEach(() => {
    localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
  });

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
    localStorage.clear();
  });

  const mount = (loadBankText?: () => Promise<string | null>) => {
    const predictor: MarkPredictor = { predict: async () => ({ result: fakeResult([]), atomIds: [] }), close: () => undefined };
    game = mountMarkGame(document, {
      createDrawSurface: () => new FakeDrawSurface(), createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false,
      ...(loadBankText ? { loadBankText } : {})
    });
    return game;
  };
  const shown = () => {
    const notice = document.getElementById("fragment-click-notice")!;
    return notice.classList.contains("hidden") ? null : notice.textContent;
  };
  const pointer = (target: EventTarget, type: string, x: number, y: number) => {
    const Ctor = (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
    const event = new Ctor(type, { clientX: x, clientY: y, bubbles: true });
    Object.defineProperty(event, "pointerId", { value: 1 });
    target.dispatchEvent(event);
  };
  const clickPort = (fragmentId: number, index = 0) => {
    const fragment = game!.assembly.fragments[fragmentId];
    const point = game!.assembly.portPosition({ fragmentId, portId: fragment.ports[index].id })!;
    pointer(document.getElementById("fragment-viewport")!, "pointerdown", point.x, point.y);
    pointer(window, "pointerup", point.x, point.y);
  };
  const join = (a: number, b: number) => {
    const { assembly } = game!;
    const portA = assembly.fragments[a].ports.find(port => !port.connectedTo)!;
    const portB = assembly.fragments[b].ports.find(port => !port.connectedTo)!;
    expect(assembly.join({ fragmentId: a, portId: portA.id }, { fragmentId: b, portId: portB.id }), `${a}-${b}`).toBe(true);
    game!.refresh();
  };
  /** A press on a button, as a player makes it: the pointer goes down on it, then it is clicked. */
  const press = (id: string) => {
    const button = document.getElementById(id) as HTMLButtonElement;
    pointer(button, "pointerdown", 0, 0);
    button.click();
  };

  for (const [name, problem, otherMethyl, loose] of [["Ethyl Acetate", 0, 4, 1], ["2-Butanone", 2, 3, 1]] as const) {
    it(`${name}: a CH3 joined to another CH3 (no open valence left on that piece) is no dead end`, () => {
      mount();
      game!.dismissSplashScreen();
      game!.loadProblem(problem, 0);
      game!.setMode("fragments");
      join(0, otherMethyl);
      expect(game!.assembly.openValencesOnCurrent()).toBe(0);
      expect(document.getElementById("match-text")!.textContent).not.toMatch(/Matched/);
      // Any other card's valence still joins any other: no notice, and the two cards join.
      clickPort(loose);
      expect(shown()).toBeNull();
      clickPort(loose + 1);
      expect(shown()).toBeNull();
      expect(game!.assembly.cluster(loose)).toEqual(new Set([loose, loose + 1]));
      expect(game!.assembly.currentCluster()).toEqual(new Set([loose, loose + 1]));
    });
  }

  it("says so when nothing can be joined, broken or undone, never once matched, and never after a ring closure", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    mount(async () => BANK);
    await game!.bankLoaded;
    game!.dismissSplashScreen();
    game!.setMode("fragments");

    // Ethane dealt as CC with a lone O*: the O* valence has nothing to join.
    expect(document.getElementById("problem-hint-label")!.textContent).toBe("Ethane");
    expect(game!.assembly.canJoinAny()).toBe(false);
    clickPort(1);
    expect(shown()).toBe(DEAD_END_NOTICE);
    // Cancelled like the other click notices.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(shown()).toBeNull();
    // A tap on the CC card: it has no open valence, so it is a finished structure and becomes the current piece
    // though nothing is joined and two cards were dealt. It is the answer: matched, so no longer a dead end.
    const box = game!.assembly.containerBox(game!.assembly.objectOfFragment(0)!);
    const at = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
    pointer(document.getElementById("fragment-viewport")!, "pointerdown", at.x, at.y);
    pointer(window, "pointerup", at.x, at.y);
    expect(game!.assembly.current).toBe(0);
    expect(document.getElementById("match-text")!.textContent).toMatch(/Matched/);
    clickPort(1);
    expect(shown()).toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

    // Propanol's pieces closed into cyclopropane: that piece has no valence left, but C* and O* still join.
    game!.loadProblem(1, 0);
    expect(document.getElementById("problem-hint-label")!.textContent).toBe("Propanol");
    join(0, 1);
    join(1, 2);
    join(2, 0);
    expect(game!.assembly.openValencesOnCurrent()).toBe(0);
    expect(game!.assembly.cluster(0).size).toBe(3);
    clickPort(3);
    expect(shown()).toBeNull();
    // Break a Bond works on the ring: two valences open on it again.
    press("btn-break-bond");
    const ring = game!.assembly.joinedBonds()[0];
    const a = game!.assembly.atomPosition(ring.port.hostAtomId)!;
    const b = game!.assembly.atomPosition(ring.otherPort.hostAtomId)!;
    const bonds = game!.assembly.joinedBonds().length;
    pointer(document.getElementById("fragment-viewport")!, "pointerdown", (a.x + b.x) / 2, (a.y + b.y) / 2);
    pointer(window, "pointerup", (a.x + b.x) / 2, (a.y + b.y) / 2);
    expect(game!.assembly.joinedBonds()).toHaveLength(bonds - 1);
    expect(game!.assembly.openValencesOnCurrent()).toBe(2);
    expect(shown()).toBeNull();
  });
});
