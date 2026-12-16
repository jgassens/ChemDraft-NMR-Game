// @vitest-environment jsdom
/**
 * Fragments mode's dead end: the structure being built has no open valence left (a join or a ring closure used
 * them all up) and the problem is not matched. The first click on a loose card's valence says so and how to go
 * on, never the unanchored-join notice; like every click notice it lasts until the player's next action (Escape,
 * Undo, Break a Bond); it is never shown once the problem is matched. The build zone follows the real match state.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { DEAD_END_NOTICE, mountMarkGame, UNANCHORED_JOIN_NOTICE, type MarkGame } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import type { MarkPredictor } from "./predictor";
import { FakeDrawSurface } from "./testSurface";
import { TUTORIAL_SEEN_KEY } from "./tutorial";
import type { FragmentCanvasState } from "./fragmentCanvas";

/** What each render of the fragment canvas was told: the build zone's match state among it. */
const canvasStates: FragmentCanvasState[] = [];
vi.mock("./fragmentCanvas", async importOriginal => {
  const actual = await importOriginal<typeof import("./fragmentCanvas")>();
  return {
    ...actual,
    renderFragmentCanvas: (...args: Parameters<typeof actual.renderFragmentCanvas>) => {
      canvasStates.push({ ...args[2] });
      actual.renderFragmentCanvas(...args);
    }
  };
});

vi.mock("./structuresFile", async importOriginal => {
  const actual = await importOriginal<typeof import("./structuresFile")>();
  return {
    ...actual,
    parseStructuresFile: (source: string, bounds: Parameters<typeof actual.parseStructuresFile>[1] = {}) =>
      actual.parseStructuresFile(source, { ...bounds, checkMs: 0 })
  };
});

const BANK = JSON.stringify({ levels: [{ title: "L", problems: [
  // Matched with no open valence left and a distractor unused: the isMatched guard decides the dead end.
  { name: "Ethane", smiles: "CC", hint: "Ethane", fragments: [{ smiles: "C*" }, { smiles: "C*" }, { smiles: "O*" }] },
  // A ring closure can use up the primary's valences: cyclopropane is not the target.
  { name: "Propanol", smiles: "CCCO", hint: "Propanol", fragments: [{ smiles: "C(*)*" }, { smiles: "C(*)*" }, { smiles: "C(*)*" }, { smiles: "C*" }, { smiles: "O*" }] }
] }] });

describe("the dead end in Fragments mode", () => {
  let game: MarkGame | undefined;

  beforeEach(() => {
    localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    canvasStates.length = 0;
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
  const lastState = () => canvasStates.at(-1)!;
  /** A press on a button, as a player makes it: the pointer goes down on it, then it is clicked. */
  const press = (id: string) => {
    const button = document.getElementById(id) as HTMLButtonElement;
    pointer(button, "pointerdown", 0, 0);
    button.click();
  };

  for (const [name, problem, otherMethyl, loose] of [["Ethyl Acetate", 0, 4, 1], ["2-Butanone", 2, 3, 1]] as const) {
    it(`${name}: the primary CH3 joined to another CH3 says so on the first loose click, and clears`, () => {
      mount();
      game!.dismissSplashScreen();
      game!.loadProblem(problem, 0);
      game!.setMode("fragments");
      join(0, otherMethyl);
      expect(game!.assembly.openValencesOnPrimary()).toBe(0);
      expect(document.getElementById("match-text")!.textContent).not.toMatch(/Matched/);
      // The zone stays in the dead end: the problem is not matched.
      expect(lastState().matched).toBe(false);

      // The first click on a loose valence explains, never the impossible 'Join to the fragment in the Build here zone'.
      clickPort(loose);
      expect(shown()).toBe(DEAD_END_NOTICE);
      clickPort(loose + 1);
      expect(shown()).toBe(DEAD_END_NOTICE);
      expect(shown()).not.toBe(UNANCHORED_JOIN_NOTICE);
      // Cancelled like the other click notice.
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      expect(shown()).toBeNull();

      // A valence on the structure opens again (Undo): gone, and loose clicks behave as before.
      clickPort(loose);
      expect(shown()).toBe(DEAD_END_NOTICE);
      press("btn-frag-undo");
      expect(game!.assembly.openValencesOnPrimary()).toBe(1);
      expect(shown()).toBeNull();
      clickPort(loose);
      expect(shown()).toBeNull();
    });
  }

  it("says so when a ring closure used the primary's valences up, and never once the problem is matched", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    mount(async () => BANK);
    await game!.bankLoaded;
    game!.dismissSplashScreen();
    game!.setMode("fragments");

    // Ethane from C* and C*: matched with no open valence left and O* unused; the zone goes and there is no dead end.
    expect(document.getElementById("problem-hint-label")!.textContent).toBe("Ethane");
    join(0, 1);
    expect(document.getElementById("match-text")!.textContent).toBe("Spectrum Matched!");
    expect(game!.assembly.openValencesOnPrimary()).toBe(0);
    expect(lastState().matched).toBe(true);
    const joinedBonds = vi.spyOn(game!.assembly, "hasJoinedBonds");
    clickPort(2);
    expect(shown()).toBeNull();
    // Matched means the dead-end path is not evaluated (its notice would also be suppressed later).
    expect(joinedBonds).not.toHaveBeenCalled();

    // Propanol's pieces closed into cyclopropane: a dead end, unmatched, so the zone stays.
    game!.loadProblem(1, 0);
    expect(document.getElementById("problem-hint-label")!.textContent).toBe("Propanol");
    join(0, 1);
    join(1, 2);
    join(2, 0);
    expect(game!.assembly.openValencesOnPrimary()).toBe(0);
    expect(game!.assembly.cluster(0).size).toBe(3);
    expect(lastState().matched).toBe(false);
    clickPort(3);
    expect(shown()).toBe(DEAD_END_NOTICE);
    // Break a Bond (the button, then the bond) opens two valences: gone at the button, and still gone after the cut.
    press("btn-break-bond");
    expect(shown()).toBeNull();
    const ring = game!.assembly.joinedBonds()[0];
    const a = game!.assembly.atomPosition(ring.port.hostAtomId)!;
    const b = game!.assembly.atomPosition(ring.otherPort.hostAtomId)!;
    const bonds = game!.assembly.joinedBonds().length;
    pointer(document.getElementById("fragment-viewport")!, "pointerdown", (a.x + b.x) / 2, (a.y + b.y) / 2);
    pointer(window, "pointerup", (a.x + b.x) / 2, (a.y + b.y) / 2);
    expect(game!.assembly.joinedBonds()).toHaveLength(bonds - 1);
    expect(game!.assembly.openValencesOnPrimary()).toBe(2);
    expect(shown()).toBeNull();
  });
});
