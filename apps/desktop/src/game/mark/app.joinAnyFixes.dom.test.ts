// @vitest-environment jsdom
/**
 * On the page: a tap or drag before the first join predicts nothing (the trace stays empty, with its hint), and a
 * bond to a hydrogen broken with Break a Bond stays broken through the match refresh that follows (the auto-fill
 * is held until the player's next join or undo).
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

const pointer = (target: EventTarget, type: string, x: number, y: number) => {
  const Ctor = (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
  const event = new Ctor(type, { clientX: x, clientY: y, bubbles: true });
  Object.defineProperty(event, "pointerId", { value: 1 });
  target.dispatchEvent(event);
};
const H = "[H]*";
const BANK = JSON.stringify({
  levels: [{
    title: "L",
    problems: [{ name: "Ethane", smiles: "CC", hint: "Ethane", fragments: ["C(*)(*)(*)*", "C(*)(*)(*)*", H, H, H, H, H, H].map(smiles => ({ smiles })) }]
  }]
});

describe("the page after the join-any review", () => {
  let game: MarkGame | undefined;
  let requests: string[];

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
    localStorage.clear();
  });

  const mount = async () => {
    localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    requests = [];
    const predictor: MarkPredictor = {
      predict: async structure => {
        requests.push(structure.format);
        return { result: fakeResult([{ nucleus: "1H", peaks: [{ ppm: 0.86, nH: 6, multiplicity: "s" }] }]), atomIds: [] };
      },
      close: () => undefined
    };
    game = mountMarkGame(document, {
      createDrawSurface: () => new FakeDrawSurface(), createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false,
      loadBankText: async () => BANK
    });
    await game.bankLoaded;
    game.dismissSplashScreen();
    game.setMode("fragments");
    await vi.advanceTimersByTimeAsync(100);
    return game;
  };
  const clickPort = (fragmentId: number, index = 0) => {
    const fragment = game!.assembly.fragments[fragmentId];
    const point = game!.assembly.portPosition({ fragmentId, portId: fragment.ports[index].id })!;
    pointer(document.getElementById("fragment-viewport")!, "pointerdown", point.x, point.y);
    pointer(window, "pointerup", point.x, point.y);
  };
  const assembled = () => requests.filter(format => format !== "smiles").length;

  it("predicts nothing for a tap or a drag before the first join", async () => {
    const loaded = await mount();
    expect(document.getElementById("problem-hint-label")!.textContent).toBe("Ethane");
    const fragment = loaded.assembly.fragments[0];
    const at = loaded.assembly.atomPosition(fragment.atomIds[0])!;
    const viewport = document.getElementById("fragment-viewport")!;
    // A tap, then a drag, of the first card.
    pointer(viewport, "pointerdown", at.x, at.y);
    pointer(window, "pointerup", at.x, at.y);
    pointer(viewport, "pointerdown", at.x, at.y);
    pointer(window, "pointermove", at.x + 30, at.y + 20);
    pointer(window, "pointerup", at.x + 30, at.y + 20);
    await vi.advanceTimersByTimeAsync(1000);
    expect(loaded.assembly.current).toBeNull();
    expect(assembled()).toBe(0);
    expect(document.getElementById("drawn-formula")!.textContent?.trim()).toBe("—");
    // The first join starts the prediction.
    clickPort(0);
    clickPort(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(assembled()).toBeGreaterThan(0);
  });

  it("keeps a broken bond to a hydrogen broken through the refresh after the break", async () => {
    const loaded = await mount();
    clickPort(0);
    clickPort(1);
    // Ethane matched: Mark's auto-fill puts the six H cards on its open valences.
    expect(document.getElementById("match-text")!.textContent).toBe("Spectrum Matched!");
    expect(loaded.assembly.joinedBonds()).toHaveLength(7);
    document.getElementById("btn-break-bond")!.click();
    const bond = loaded.assembly.joinedBonds().find(({ other, fragment }) => fragment.id >= 2 || other.id >= 2)!;
    const a = loaded.assembly.atomPosition(bond.port.hostAtomId)!;
    const b = loaded.assembly.atomPosition(bond.otherPort.hostAtomId)!;
    pointer(document.getElementById("fragment-viewport")!, "pointerdown", (a.x + b.x) / 2, (a.y + b.y) / 2);
    pointer(window, "pointerup", (a.x + b.x) / 2, (a.y + b.y) / 2);
    await vi.advanceTimersByTimeAsync(1000);
    loaded.refresh();
    expect(loaded.assembly.joinedBonds()).toHaveLength(6);
    // Still ethane: matched, with one open valence (a hydrogen) left.
    expect(loaded.assembly.openValencesOnCurrent()).toBe(1);
    expect(document.getElementById("match-text")!.textContent).toBe("Spectrum Matched!");
  });
});
