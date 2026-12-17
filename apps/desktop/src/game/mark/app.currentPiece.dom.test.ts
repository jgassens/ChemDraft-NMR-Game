// @vitest-environment jsdom
/**
 * Fragments mode on the page with no starting structure: the predicted spectrum and the answer check read the
 * current piece (the one the player last joined into, broke, dragged or tapped), nothing before it; a piece
 * built from cards none of which was dealt first is scored, predicted and carried to Draw like any other.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, type MarkGame } from "./app";
import { CARRY_UNDO_LABEL, canonicalSmiles } from "./fragmentsToDraw";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import { readDrawing } from "./molecule";
import type { MarkPredictor, ModelStatus } from "./predictor";
import { drawnDocument } from "./testMolecules";
import { FakeDrawSurface } from "./testSurface";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

const text = (id: string) => document.getElementById(id)?.textContent?.trim();
const settle = () => new Promise(resolve => setTimeout(resolve, 5));
const ETHYL_ACETATE_WITH_DISTRACTOR_BANK = JSON.stringify({ levels: [{ title: "Level 1", problems: [{
  name: "Ethyl Acetate", smiles: "CCOC(=O)C", hint: "an ester",
  fragments: ["C*", "C(*)*", "O(*)*", "C(*)(=O)*", "C*", "C*"].map(smiles => ({ smiles }))
}] }] });

describe("the current piece on the page", () => {
  let game: MarkGame | undefined;
  let surface: FakeDrawSurface;
  let requests: string[];

  beforeEach(async () => {
    localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    surface = new FakeDrawSurface();
    requests = [];
    const predictor = (onStatus: (status: ModelStatus) => void): MarkPredictor => {
      onStatus({ state: "unavailable" });
      return {
        predict: async structure => {
          requests.push(structure.format);
          return { result: fakeResult([{ nucleus: "1H", peaks: [{ ppm: 2.05, nH: 3, multiplicity: "s" }] }]), atomIds: [] };
        },
        close: vi.fn()
      };
    };
    game = mountMarkGame(document, {
      createDrawSurface: () => surface, createPredictor: predictor, debounceMs: 0, autoDismissSplash: false,
      loadBankText: async () => ETHYL_ACETATE_WITH_DISTRACTOR_BANK
    });
    await game.bankLoaded;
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

  const viewport = () => document.getElementById("fragment-viewport")!;
  const pointer = (target: EventTarget, type: string, x: number, y: number) => {
    const Ctor = (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
    const event = new Ctor(type, { clientX: x, clientY: y, bubbles: true });
    Object.defineProperty(event, "pointerId", { value: 1 });
    target.dispatchEvent(event);
  };
  const clickPort = (fragmentId: number, index: number) => {
    const fragment = game!.assembly.fragments[fragmentId];
    const point = game!.assembly.portPosition({ fragmentId, portId: fragment.ports[index].id })!;
    pointer(viewport(), "pointerdown", point.x, point.y);
    pointer(window, "pointerup", point.x, point.y);
  };
  const join = (a: [number, number], b: [number, number]) => {
    clickPort(...a);
    clickPort(...b);
  };
  /** A point on a piece's card clear of its open valences (an atom of the fragment), for a tap or a drag. */
  const onCard = (fragmentId: number) => {
    const fragment = game!.assembly.fragments[fragmentId];
    const atomId = fragment.atomIds.find(id => !fragment.ports.some(port => port.starAtomId === id))!;
    return game!.assembly.atomPosition(atomId)!;
  };
  const tap = (fragmentId: number) => {
    const at = onCard(fragmentId);
    pointer(viewport(), "pointerdown", at.x, at.y);
    pointer(window, "pointerup", at.x, at.y);
  };
  const drag = (fragmentId: number) => {
    const at = onCard(fragmentId);
    pointer(viewport(), "pointerdown", at.x, at.y);
    pointer(window, "pointermove", at.x + 30, at.y + 20);
    pointer(window, "pointerup", at.x + 30, at.y + 20);
  };

  it("builds Ethyl Acetate from cards none of which was dealt first, and scores, predicts and carries it", async () => {
    // This bank's set: 0 CH3*, 1 *CH2*, 2 *O*, 3 *C(=O)*, 4 CH3*, 5 CH3*. Fragment 0 is left out.
    await settle();
    expect(requests.filter(format => format !== "smiles")).toEqual([]);
    expect(text("drawn-formula")).toBe("—");
    expect(text("match-text")).toBe("In Progress");

    join([5, 0], [1, 0]);
    await settle();
    // The first join: its piece is predicted.
    expect(requests).toContain("molfile-v3000");
    expect(text("drawn-formula")).toBe("C2H6");
    join([1, 1], [2, 0]);
    join([2, 1], [3, 0]);
    join([3, 1], [4, 0]);
    expect(game!.assembly.currentCluster()).toEqual(new Set([1, 2, 3, 4, 5]));
    expect(text("drawn-formula")).toBe("C4H8O2");
    expect(text("match-text")).toBe("Spectrum Matched!");
    expect(Number(text("score-display")!.replace(/,/g, ""))).toBeGreaterThanOrEqual(500);
    (document.getElementById("debug-mode-checkbox") as HTMLInputElement).click();
    expect(text("debug-match-reason")).toBe("100% Match! (1 distractor fragment unused)");

    game!.setMode("draw");
    expect(surface.replaced).toEqual([CARRY_UNDO_LABEL]);
    expect(canonicalSmiles(readDrawing(surface.document))).toBe(canonicalSmiles(readDrawing(drawnDocument(
      ["C", "C", "O", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 2], [3, 5, 1]]
    ))));
    expect(text("match-text")).toBe("Matched!");
  });

  it("follows the last join, tap, drag and break, and never counts or carries an untouched deal", () => {
    expect(game!.assembly.current).toBeNull();
    // An untouched deal: nothing is carried to Draw.
    game!.setMode("draw");
    expect(surface.replaced).toEqual([]);
    game!.setMode("fragments");

    join([1, 0], [3, 0]);
    expect(game!.assembly.currentCluster()).toEqual(new Set([1, 3]));
    expect(text("drawn-formula")).toBe("C2H4O");
    join([2, 0], [4, 0]);
    expect(game!.assembly.currentCluster()).toEqual(new Set([2, 4]));
    expect(text("drawn-formula")).toBe("CH4O");

    // A tap on the first piece's card makes it current again.
    tap(1);
    expect(game!.assembly.currentCluster()).toEqual(new Set([1, 3]));
    expect(text("drawn-formula")).toBe("C2H4O");
    // A drag of the other piece makes that one current.
    drag(4);
    expect(game!.assembly.currentCluster()).toEqual(new Set([2, 4]));
    expect(text("drawn-formula")).toBe("CH4O");
    // A tap on a lone card: it alone is current; it holds no join, so it is never carried.
    tap(0);
    expect(game!.assembly.currentCluster()).toEqual(new Set([0]));
    expect(text("drawn-formula")).toBe("CH4");
    game!.setMode("draw");
    expect(surface.replaced).toEqual([]);
    game!.setMode("fragments");

    // Joined into one piece, then Break a Bond on it: the larger part stays and is current.
    join([1, 1], [2, 1]);
    expect(game!.assembly.currentCluster()).toEqual(new Set([1, 2, 3, 4]));
    (document.getElementById("btn-break-bond") as HTMLButtonElement).click();
    const bond = game!.assembly.joinedBonds().find(({ fragment, other }) => [fragment.id, other.id].sort().join() === "1,2")!;
    const a = game!.assembly.atomPosition(bond.port.hostAtomId)!;
    const b = game!.assembly.atomPosition(bond.otherPort.hostAtomId)!;
    pointer(viewport(), "pointerdown", (a.x + b.x) / 2, (a.y + b.y) / 2);
    pointer(window, "pointerup", (a.x + b.x) / 2, (a.y + b.y) / 2);
    expect(game!.assembly.cluster(1)).toEqual(new Set([1, 3]));
    expect(game!.assembly.currentCluster()).toEqual(new Set([1, 3]));
    expect(text("drawn-formula")).toBe("C2H4O");
  });
});
