// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TUTORIAL_SEEN_KEY } from "./tutorial";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { ALREADY_BONDED_NOTICE, BOND_ORDER_NOTICE, boxInside, DEFAULT_VIEW, rowsInside, SAME_ATOM_NOTICE, visibleArea, type PortRef } from "./assembly";
import { templateFromSmiles } from "./fragments";
import { FakeDrawSurface } from "./testSurface";
import { mountMarkGame, type MarkGame } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import { createMarkPredictor, type MarkPredictor, type ModelStatus, type WorkerFactory } from "./predictor";
import type { GamePredictorWorker, WorkerPrediction } from "../predictionProtocol";
import { cutBondPairs, drawnDocument } from "./testMolecules";

const ETHYL_ACETATE_PEAKS = [
  { ppm: 4.12, nH: 2, multiplicity: "q", jHz: [7.1] },
  { ppm: 2.05, nH: 3, multiplicity: "s" },
  { ppm: 1.26, nH: 3, multiplicity: "t", jHz: [7.1] }
];

const ETHYL_ACETATE_WITH_DISTRACTOR_BANK = JSON.stringify({ levels: [{ title: "Level 1", problems: [{
  name: "Ethyl Acetate", smiles: "CCOC(=O)C", hint: "Target: Ester (IHD = 1)", timeLimit: 20,
  fragments: [
    ["CH3 (1 open valency)", "C*"],
    ["CH2 (2 open valencies)", "C(*)*"],
    ["O (2 open valencies)", "O(*)*"],
    ["CO (2 open valencies)", "C(*)(=O)*"],
    ["CH3 (1 open valency)", "C*"],
    ["CH3 (1 open valency)", "C*"]
  ].map(([name, smiles]) => ({ name, smiles }))
}, { name: "Ethane", smiles: "CC", hint: "Ethane" }] }] });

function fakePredictor(requests: string[]) {
  let status: ((status: ModelStatus) => void) | undefined;
  const predictor: MarkPredictor = {
    async predict(structure) {
      requests.push(structure.format);
      return { result: fakeResult([{ nucleus: "1H", peaks: ETHYL_ACETATE_PEAKS }]), atomIds: [] };
    },
    close: vi.fn()
  };
  return {
    create: (onStatus: (status: ModelStatus) => void) => {
      status = onStatus;
      onStatus({ state: "loading", progress: { downloadedBytes: 9_500_000, totalBytes: 19_000_000, finished: false } });
      return predictor;
    },
    publish: (next: ModelStatus) => status?.(next)
  };
}

const text = (id: string) => document.getElementById(id)?.textContent?.trim();

/** Ethyl acetate and other drawings, committed to the Draw editor as one undoable ChemDraft edit. */
const ETHYL_ACETATE: Parameters<typeof drawnDocument> = [["C", "C", "O", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 2], [3, 5, 1]]];
const draw = (game: MarkGame, ...[elements, bonds]: Parameters<typeof drawnDocument>) => {
  (game.surface as FakeDrawSurface).commit(drawnDocument(elements, bonds));
};
const settle = () => new Promise(resolve => setTimeout(resolve, 5));
/** Whether leaving the page (closing the tab, Cmd/Ctrl+W, reloading) would ask first: a beforeunload the page cancels. */
const leavingAsks = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

beforeEach(() => localStorage.setItem(TUTORIAL_SEEN_KEY, "1"));

describe("NMR Match page", () => {
  let game: MarkGame | undefined;
  let requests: string[];
  let fake: ReturnType<typeof fakePredictor>;

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    requests = [];
    fake = fakePredictor(requests);
    game = mountMarkGame(document, { createDrawSurface: () => new FakeDrawSurface(), createPredictor: fake.create, debounceMs: 0, autoDismissSplash: false });
    // Fragments is the starting mode; these tests begin in Draw.
    game.setMode("draw");
  });

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("mounts on problem 1 with the splash, both spectrum panels and the mode switch", async () => {
    expect(text("problem-counter")).toBe("Problem 1 / 12");
    expect(text("target-formula-badge")).toBe("C4H8O2");
    expect(text("problem-hint-label")).toBe("Target: Ester (IHD = 1)");
    // The label truncates; its title always shows the whole hint.
    expect(document.getElementById("problem-hint-label")!.title).toBe("Target: Ester (IHD = 1)");
    expect(document.querySelectorAll("#level-select option")).toHaveLength(5);
    const legend = document.getElementById("spectrum-panel")!.textContent!;
    expect(legend).toContain("TARGET ¹H NMR");
    expect(legend).toContain("PREDICTED ¹H NMR (LIVE)");
    expect(legend).toContain("100 MHz • CDCl₃ • 12.0 → 0.0 ppm");
    expect(document.getElementById("nmr-canvas")).toBeInstanceOf(HTMLCanvasElement);
    expect(document.getElementById("draw-canvas")).toBeInstanceOf(HTMLCanvasElement);
    expect(text("splash-model-status")).toBe("Downloading NMR model 9.5 / 19 MB");
    expect((document.getElementById("splash-bar-fill") as HTMLElement).style.width).toBe("50%");
    expect([...document.querySelectorAll(".mode-btn")].map(button => button.textContent?.trim())).toEqual(["Draw", "Fragments"]);
    expect(text("remaining-formula-display")).toBe("C4 H8 O2");
    await settle();
    expect(requests).toEqual(["smiles"]);
    expect(document.querySelector("script")).toBeNull();
  });

  it("starts the timer after the splash and can switch it off", () => {
    // His v17.7 clock shows the problem's own time first (Ethyl Acetate: 20 s); the grace period follows it.
    expect(text("timer-display")).toBe("20.0s");
    game!.dismissSplashScreen();
    expect(document.getElementById("splash-screen")!.classList.contains("opacity-0")).toBe(true);
    const toggle = document.getElementById("timer-toggle-checkbox") as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    toggle.click();
    expect(text("timer-display")).toBe("Off");
    expect(document.getElementById("timer-bar-track")!.classList.contains("hidden")).toBe(true);
  });

  it("predicts the drawing, solves by identity, celebrates and shows our data in the debug panel", async () => {
    game!.dismissSplashScreen();
    draw(game!, ...ETHYL_ACETATE);
    expect(text("match-text")).toBe("Matched!");
    expect(document.getElementById("congrats-overlay")!.classList.contains("hidden")).toBe(false);
    expect(text("congrats-subtitle")).toBe("Spot on! You elucidated Ethyl Acetate (C4H8O2).");
    expect(text("congrats-compact-name")).toBe("Ethyl Acetate");
    expect(text("congrats-compact-points")).toMatch(/^\+\d+ pts$/);
    expect(Number(text("score-display")!.replace(/,/g, ""))).toBeGreaterThanOrEqual(500);
    expect(text("remaining-formula-display")).toBe("All atoms placed ✓");

    await settle();
    expect(requests).toEqual(["smiles", "molfile-v2000"]);
    document.getElementById("options-debug")!.click();
    expect(document.getElementById("debug-panel")!.classList.contains("hidden")).toBe(false);
    expect(text("debug-target-smiles")).toBe("CCOC(C)=O  (Ethyl Acetate)");
    expect(text("debug-drawn-smiles")).toBe("CCOC(C)=O");
    expect(text("debug-match-reason")).toBe("100% Match!");
    const lines = [...document.querySelectorAll("#debug-multiplet-diff div")].map(row => row.textContent);
    // fakeResult makes the first peak a rule estimate and the rest GNN values.
    expect(lines).toContain("T: ≈4.12 (q, 2H) J 7.1 Hz · rule estimate");
    expect(lines).toContain("T: 2.05 (s, 3H) · GNN");
    expect(lines).toContain("D: 1.26 (t, 3H) J 7.1 Hz · GNN");
    expect(text("debug-predictor")).toContain("HOSE lookup while the GNN downloads (50%)");
  });

  it("reports an isomer as a different structure and refreshes both spectra when the GNN arrives", async () => {
    draw(game!, ["C", "C", "C", "O", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 2], [2, 4, 1], [4, 5, 1]]);
    document.getElementById("options-debug")!.click();
    expect(text("debug-match-reason")).toBe("Same formula, different structure");
    expect(text("match-text")).toBe("In Progress");
    await settle();
    fake.publish({ state: "loaded" });
    await settle();
    expect(requests).toEqual(["smiles", "molfile-v2000", "smiles", "molfile-v2000"]);
    expect(document.getElementById("model-status")!.classList.contains("hidden")).toBe(true);
  });

  it("asks before the page is left only while the puzzle is in progress with a drawing", () => {
    // Untouched: closing the tab is never held up.
    expect(leavingAsks()).toBe(false);
    draw(game!, ["C", "C"], [[0, 1, 1]]);
    expect(text("match-text")).toBe("In Progress");
    expect(leavingAsks()).toBe(true);
    // Still asked in Fragments mode: the drawing is kept for Draw mode.
    game!.setMode("fragments");
    expect(leavingAsks()).toBe(true);
    game!.setMode("draw");
    // Undone back to an empty canvas: nothing to lose.
    (game!.surface as FakeDrawSurface).undo();
    expect(leavingAsks()).toBe(false);
    // Solved: the puzzle is no longer in progress.
    draw(game!, ...ETHYL_ACETATE);
    expect(text("match-text")).toBe("Matched!");
    expect(leavingAsks()).toBe(false);
    draw(game!, ["C", "C"], [[0, 1, 1]]);
    expect(leavingAsks()).toBe(true);
    // Disposed: the handler goes with the page.
    game!.dispose();
    game = undefined;
    expect(leavingAsks()).toBe(false);
  });

  it("switches to Fragments mode and back", () => {
    game!.setMode("fragments");
    expect(document.getElementById("fragment-toolbar")!.classList.contains("hidden")).toBe(false);
    expect(document.getElementById("fragment-canvas")!.classList.contains("hidden")).toBe(false);
    expect(document.getElementById("draw-toolbar")!.classList.contains("hidden")).toBe(true);
    expect(document.getElementById("draw-canvas")!.classList.contains("hidden")).toBe(true);
    expect(document.querySelector('[data-mode="fragments"]')!.getAttribute("aria-pressed")).toBe("true");
    game!.setMode("draw");
    expect(document.getElementById("fragment-toolbar")!.classList.contains("hidden")).toBe(true);
    expect(text("drawn-formula-label")).toBe("Drawn:");
    expect(document.getElementById("remaining-formula-card")!.classList.contains("hidden")).toBe(false);
  });
});

describe("NMR Match Fragments mode", () => {
  let game: MarkGame | undefined;
  let requests: string[];
  // Tests here resize the window; each one gets the original size back so none leaks into the next.
  let originalWidth = 0;
  let originalHeight = 0;

  beforeEach(() => {
    originalWidth = window.innerWidth;
    originalHeight = window.innerHeight;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    requests = [];
    game = mountMarkGame(document, { createDrawSurface: () => new FakeDrawSurface(), createPredictor: fakePredictor(requests).create, debounceMs: 0, autoDismissSplash: false });
    game.dismissSplashScreen();
    game.setMode("fragments");
  });

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.restoreAllMocks();
    document.body.innerHTML = "";
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: originalHeight });
  });

  /** The fragment viewport (jsdom has no layout: its client box is at 0, 0, so client points are world points while it is not scrolled). */
  const canvas = () => document.getElementById("fragment-viewport")!;
  const pointer = (target: EventTarget, type: string, x: number, y: number,
    init: { button?: number; buttons?: number; ctrlKey?: boolean; pointerType?: string } = {}) => {
    const Ctor = (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
    const event = new Ctor(type, { clientX: x, clientY: y, bubbles: true, ...init });
    Object.defineProperty(event, "pointerId", { value: 1 });
    if (init.pointerType !== undefined) Object.defineProperty(event, "pointerType", { value: init.pointerType });
    target.dispatchEvent(event);
  };
  const remount = (shortcutPlatform: "macos" | "windows" | "linux") => {
    game!.dispose();
    game = mountMarkGame(document, {
      createDrawSurface: () => new FakeDrawSurface(), createPredictor: fakePredictor([]).create,
      debounceMs: 0, autoDismissSplash: false, shortcutPlatform
    });
    game.dismissSplashScreen();
    game.setMode("fragments");
  };
  const portPoint = (fragmentId: number, index: number) => {
    const fragment = game!.assembly.fragments[fragmentId];
    return game!.assembly.portPosition({ fragmentId, portId: fragment.ports[index].id })!;
  };
  const clickPort = (fragmentId: number, index: number) => {
    const point = portPoint(fragmentId, index);
    pointer(canvas(), "pointerdown", point.x, point.y);
  };
  const join = (a: [number, number], b: [number, number]) => {
    clickPort(...a);
    clickPort(...b);
  };
  const assembleEthylAcetate = () => {
    join([0, 0], [1, 0]);
    join([1, 1], [2, 0]);
    join([2, 1], [3, 0]);
    join([3, 1], [4, 0]);
  };

  it("deals Mark's fragments for problem 1 with his toolbar and labels", () => {
    expect(game!.assembly.fragments.map(fragment => fragment.name)).toEqual([
      "CH3 (1 open valency)", "CH2 (2 open valencies)", "O (2 open valencies)", "CO (2 open valencies)",
      "CH3 (1 open valency)"
    ]);
    // No starting structure: nothing is assembled until the player joins, drags or taps a card.
    expect(game!.assembly.current).toBeNull();
    expect(game!.assembly.suggestedStart).toBe(3);
    expect(text("drawn-formula-label")).toBe("Assembled:");
    expect(text("drawn-formula")).toBe("—");
    expect(text("target-formula-badge")).toBe("C4H8O2");
    expect(text("match-text")).toBe("In Progress");
    expect(text("break-bond-label")).toBe("Break a Bond");
    // Load structures.js is in the options panel, not in his toolbar.
    expect([...document.querySelectorAll("#fragment-toolbar button")].map(button => button.id)).toEqual(["btn-break-bond", "btn-frag-undo", "btn-frag-reset"]);
    expect(document.getElementById("options-loaded-file")!.hidden).toBe(true);
    expect(document.getElementById("remaining-formula-card")!.classList.contains("hidden")).toBe(true);
    expect(document.getElementById("draw-hint")!.classList.contains("hidden")).toBe(true);
  });

  it.each(["ctrlKey", "metaKey"] as const)("blocks %s undo while the tutorial is open", modifier => {
    join([0, 0], [1, 0]);
    expect(game!.assembly.joinedBonds()).toHaveLength(1);
    document.getElementById("btn-how-to-play")!.click();
    const key = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", [modifier]: true, bubbles: true, cancelable: true }));
    key();
    expect(game!.assembly.joinedBonds()).toHaveLength(1);
    document.getElementById("tutorial-skip")!.click();
    key();
    expect(game!.assembly.joinedBonds()).toHaveLength(0);
  });

  it("rewrites the congratulations line when the ¹H | ¹³C toggle switches while it is up", () => {
    assembleEthylAcetate();
    expect(text("congrats-subtitle")).toBe("You assembled Ethyl Acetate and matched its ¹H NMR spectrum!");
    document.querySelector<HTMLButtonElement>('.nucleus-btn[data-nucleus="13C"]')!.click();
    expect(text("congrats-subtitle")).toBe("You assembled Ethyl Acetate and matched its ¹³C NMR spectrum!");
    document.querySelector<HTMLButtonElement>('.nucleus-btn[data-nucleus="1H"]')!.click();
    expect(text("congrats-subtitle")).toBe("You assembled Ethyl Acetate and matched its ¹H NMR spectrum!");
  });

  it("joins by clicking two open valences, solves by identity and predicts with ChemDraft", async () => {
    game!.dispose();
    game = mountMarkGame(document, {
      createDrawSurface: () => new FakeDrawSurface(), createPredictor: fakePredictor(requests).create,
      debounceMs: 0, autoDismissSplash: false, loadBankText: async () => ETHYL_ACETATE_WITH_DISTRACTOR_BANK
    });
    await game.bankLoaded;
    game.dismissSplashScreen();
    game.setMode("fragments");
    expect(game.assembly.suggestedStart).toBe(0);

    // Clicking the same open valence twice, or tapping empty space, cancels the selection.
    clickPort(0, 0);
    clickPort(0, 0);
    clickPort(1, 0);
    pointer(canvas(), "pointerdown", 5, 5);
    pointer(window, "pointerup", 5, 5);
    expect(game!.assembly.hasJoinedBonds()).toBe(false);

    assembleEthylAcetate();
    expect(text("drawn-formula")).toBe("C4H8O2");
    expect(text("match-text")).toBe("Spectrum Matched!");
    expect(text("congrats-subtitle")).toBe("You assembled Ethyl Acetate and matched its ¹H NMR spectrum!");
    const score = Number(text("score-display")!.replace(/,/g, ""));
    expect(score).toBeGreaterThanOrEqual(500);
    document.getElementById("options-debug")!.click();
    expect(text("debug-match-reason")).toBe("100% Match! (1 distractor fragment unused)");
    expect(text("debug-drawn-label")).toBe("Assembled SMILES (per component):");
    expect(text("debug-drawn-smiles")).toContain("CH3 (1 open valency): C* (open * = 0) | CH2 (2 open valencies): C(*)* (open * = 0)");
    await settle();
    expect(requests).toContain("molfile-v3000");

    // Break a Bond, then Undo restores the match without scoring the problem twice.
    (document.getElementById("btn-break-bond") as HTMLButtonElement).click();
    expect(text("break-bond-label")).toBe("Cancel Break");
    expect(document.getElementById("btn-break-bond")!.getAttribute("aria-pressed")).toBe("true");
    expect(document.getElementById("btn-break-bond")!.classList.contains("bg-rose-600")).toBe(true);
    const { port, otherPort } = game!.assembly.joinedBonds()[0];
    const a = game!.assembly.atomPosition(port.hostAtomId)!;
    const b = game!.assembly.atomPosition(otherPort.hostAtomId)!;
    pointer(canvas(), "pointerdown", (a.x + b.x) / 2, (a.y + b.y) / 2);
    expect(text("break-bond-label")).toBe("Break a Bond");
    expect(document.getElementById("btn-break-bond")!.getAttribute("aria-pressed")).toBe("false");
    expect(text("match-text")).not.toBe("Spectrum Matched!");
    (document.getElementById("btn-frag-undo") as HTMLButtonElement).click();
    expect(text("match-text")).toBe("Spectrum Matched!");
    expect(Number(text("score-display")!.replace(/,/g, ""))).toBe(score);

    // Reset deals the fragments again.
    (document.getElementById("btn-frag-reset") as HTMLButtonElement).click();
    expect(game!.assembly.hasJoinedBonds()).toBe(false);
    expect(game!.assembly.suggestedStart).toBe(0);
    // A fresh deal: no current piece, nothing assembled.
    expect(text("drawn-formula")).toBe("—");
  });

  it("drags a fragment with the pointer", () => {
    const fragment = game!.assembly.fragments[2];
    const atomId = fragment.atomIds.find(id => !fragment.ports.some(port => port.starAtomId === id))!;
    const atom = game!.assembly.atomPosition(atomId)!;
    const other = game!.assembly.atomPosition(game!.assembly.fragments[3].atomIds[0])!;
    pointer(canvas(), "pointerdown", atom.x, atom.y);
    pointer(window, "pointermove", atom.x + 30, atom.y + 12);
    pointer(window, "pointerup", atom.x + 30, atom.y + 12);
    pointer(window, "pointermove", atom.x + 90, atom.y + 90);
    const moved = game!.assembly.atomPosition(atomId)!;
    expect(moved.x).toBeCloseTo(atom.x + 30);
    expect(moved.y).toBeCloseTo(atom.y + 12);
    expect(game!.assembly.atomPosition(game!.assembly.fragments[3].atomIds[0])).toEqual(other);
  });

  it.each([1, 2])("ignores mouse button %i for selecting, joining and dragging", button => {
    pointer(canvas(), "pointerdown", portPoint(0, 0).x, portPoint(0, 0).y, { button });
    clickPort(1, 0);
    expect(game!.assembly.hasJoinedBonds()).toBe(false);

    const fragment = game!.assembly.fragments[2];
    const atomId = fragment.atomIds.find(id => !fragment.ports.some(port => port.starAtomId === id))!;
    const atom = game!.assembly.atomPosition(atomId)!;
    pointer(canvas(), "pointerdown", atom.x, atom.y, { button });
    pointer(window, "pointermove", atom.x + 30, atom.y + 12, { button, buttons: button, pointerType: "mouse" });
    pointer(window, "pointerup", atom.x + 30, atom.y + 12, { button });
    expect(game!.assembly.atomPosition(atomId)).toEqual(atom);
  });

  it.each([2, 5])("lets pen button %i select and join open valences", button => {
    const point = portPoint(0, 0);
    pointer(canvas(), "pointerdown", point.x, point.y, { button, pointerType: "pen" });
    clickPort(1, 0);
    expect(game!.assembly.hasJoinedBonds()).toBe(true);
  });

  it.each([1, 2])("does not break a joined bond on mouse button %i", button => {
    join([0, 0], [1, 0]);
    (document.getElementById("btn-break-bond") as HTMLButtonElement).click();
    const { port, otherPort } = game!.assembly.joinedBonds()[0];
    const a = game!.assembly.atomPosition(port.hostAtomId)!;
    const b = game!.assembly.atomPosition(otherPort.hostAtomId)!;
    pointer(canvas(), "pointerdown", (a.x + b.x) / 2, (a.y + b.y) / 2, { button });
    expect(game!.assembly.joinedBonds()).toHaveLength(1);
    expect(text("break-bond-label")).toBe("Cancel Break");
  });

  it.each([["macos", false], ["windows", true], ["linux", true]] as const)("Ctrl-primary on %s joins: %s", (platform, joins) => {
    remount(platform);
    const point = portPoint(0, 0);
    pointer(canvas(), "pointerdown", point.x, point.y, { button: 0, buttons: 1, ctrlKey: true, pointerType: "mouse" });
    pointer(window, "pointerup", point.x, point.y, { button: 0, ctrlKey: true, pointerType: "mouse" });
    clickPort(1, 0);
    expect(game!.assembly.hasJoinedBonds()).toBe(joins);
  });

  it("ends a mouse drag when a move reports no button held", () => {
    const fragment = game!.assembly.fragments[2];
    const atomId = fragment.atomIds.find(id => !fragment.ports.some(port => port.starAtomId === id))!;
    const atom = game!.assembly.atomPosition(atomId)!;
    pointer(canvas(), "pointerdown", atom.x, atom.y, { button: 0, buttons: 1, pointerType: "mouse" });
    pointer(window, "pointermove", atom.x + 20, atom.y + 10, { buttons: 1, pointerType: "mouse" });
    pointer(window, "pointermove", atom.x + 50, atom.y + 30, { buttons: 0, pointerType: "mouse" });
    pointer(window, "pointermove", atom.x + 90, atom.y + 60, { buttons: 0, pointerType: "mouse" });
    const moved = game!.assembly.atomPosition(atomId)!;
    expect(moved.x).toBeCloseTo(atom.x + 20);
    expect(moved.y).toBeCloseTo(atom.y + 10);
  });

  it.each(["touch", "pen"])("keeps a %s drag moving with buttons 0", pointerType => {
    const fragment = game!.assembly.fragments[2];
    const atomId = fragment.atomIds.find(id => !fragment.ports.some(port => port.starAtomId === id))!;
    const atom = game!.assembly.atomPosition(atomId)!;
    pointer(canvas(), "pointerdown", atom.x, atom.y, { button: 0, buttons: 1, pointerType });
    pointer(window, "pointermove", atom.x + 20, atom.y + 10, { buttons: 0, pointerType });
    pointer(window, "pointermove", atom.x + 40, atom.y + 20, { buttons: 0, pointerType });
    pointer(window, "pointerup", atom.x + 40, atom.y + 20, { button: 0, buttons: 0, pointerType });
    const moved = game!.assembly.atomPosition(atomId)!;
    expect(moved.x).toBeCloseTo(atom.x + 40);
    expect(moved.y).toBeCloseTo(atom.y + 20);
  });

  it("asks before the page is left only while a fragment join is on the puzzle", () => {
    expect(leavingAsks()).toBe(false);
    join([0, 0], [1, 0]);
    expect(game!.assembly.hasJoinedBonds()).toBe(true);
    expect(leavingAsks()).toBe(true);
    (document.getElementById("btn-frag-undo") as HTMLButtonElement).click();
    expect(game!.assembly.hasJoinedBonds()).toBe(false);
    expect(leavingAsks()).toBe(false);
  });

  it("does not ask on leaving the next puzzle, advanced to in Draw mode, for joins made on the previous one", () => {
    join([0, 0], [1, 0]);
    game!.setMode("draw");
    // The join is still this puzzle's (Fragments mode keeps it), so leaving asks.
    expect(leavingAsks()).toBe(true);
    (document.getElementById("btn-next-problem") as HTMLButtonElement).click();
    expect(text("problem-counter")).toBe("Problem 2 / 12");
    expect(game!.assembly.hasJoinedBonds()).toBe(false);
    expect(leavingAsks()).toBe(false);
  });

  it("refuses a join of two atoms already bonded and says so on the page, keeping the drawing", () => {
    // The *CH* to *CH2*, then the other two valences of the same pair (both on one piece now).
    game!.assembly.load([templateFromSmiles("CH", "C(*)(*)*"), templateFromSmiles("CH2", "C(*)*")], DEFAULT_VIEW);
    game!.refresh();
    join([0, 0], [1, 0]);
    expect(game!.assembly.joinedBonds()).toHaveLength(1);
    const before = game!.assembly.document;
    join([0, 1], [1, 1]);
    expect(game!.assembly.document).toBe(before);
    expect(game!.assembly.joinedBonds()).toHaveLength(1);
    const notice = document.getElementById("fragment-click-notice")!;
    expect(notice.classList.contains("hidden")).toBe(false);
    expect(notice.textContent).toBe(ALREADY_BONDED_NOTICE);
    // Undo of the first join clears it.
    (document.getElementById("btn-frag-undo") as HTMLButtonElement).click();
    expect(game!.assembly.hasJoinedBonds()).toBe(false);
    expect(notice.classList.contains("hidden")).toBe(true);
  });

  it("shows the notice of the latest join attempt only: an already-bonded refusal, then one of mismatched orders", () => {
    game!.assembly.load([templateFromSmiles("CH", "C(*)(*)*"), templateFromSmiles("CH2", "C(*)*"), templateFromSmiles("CH=", "C(=*)*")], DEFAULT_VIEW);
    game!.refresh();
    const notice = document.getElementById("fragment-click-notice")!;
    join([0, 0], [1, 0]);
    expect(game!.assembly.joinedBonds()).toHaveLength(1);
    join([0, 1], [1, 1]);
    expect(notice.textContent).toBe(ALREADY_BONDED_NOTICE);
    join([0, 1], [2, 0]);
    expect(notice.textContent).toBe(BOND_ORDER_NOTICE);
    expect(notice.classList.contains("hidden")).toBe(false);
    // Two valences of one atom: refused, and the notice now says that.
    join([0, 1], [0, 2]);
    expect(notice.textContent).toBe(SAME_ATOM_NOTICE);
    expect(notice.classList.contains("hidden")).toBe(false);
    // The next refusal replaces it.
    join([0, 1], [1, 1]);
    expect(notice.textContent).toBe(ALREADY_BONDED_NOTICE);
  });

  it("joins any open valence to any other: card to card, piece to piece, and two of one piece close a ring", () => {
    game!.assembly.load(["C(*)*", "C(*)*", "C(*)*", "C(*)*"].map((smiles, index) => templateFromSmiles(`f${index}`, smiles)), DEFAULT_VIEW);
    game!.refresh();
    const hidden = () => document.getElementById("fragment-click-notice")!.classList.contains("hidden");
    // Two cards, neither of them fragment 0.
    join([1, 0], [2, 0]);
    expect(game!.assembly.cluster(1)).toEqual(new Set([1, 2]));
    expect(hidden()).toBe(true);
    // Two other cards: a second piece.
    join([3, 0], [0, 0]);
    expect(game!.assembly.cluster(0)).toEqual(new Set([0, 3]));
    // Piece to piece.
    join([2, 1], [3, 1]);
    expect(game!.assembly.cluster(0)).toEqual(new Set([0, 1, 2, 3]));
    // Two valences of one piece: a ring closes.
    const bonds = game!.assembly.joinedBonds().length;
    join([1, 1], [0, 1]);
    expect(game!.assembly.joinedBonds()).toHaveLength(bonds + 1);
    expect(hidden()).toBe(true);
  });

  it("lays the page out so nothing covers the fragment viewport, re-deals an untouched deal and on resize moves only the moved fragments it no longer shows", () => {
    const box = (element: HTMLElement) => {
      const left = parseFloat(element.style.left);
      const top = parseFloat(element.style.top);
      return { minX: left, minY: top, maxX: left + parseFloat(element.style.width), maxY: top + parseFloat(element.style.height) };
    };
    const viewport = document.getElementById("fragment-viewport")!;
    const spectrum = document.getElementById("spectrum-panel")!;
    const overlay = document.getElementById("fragment-overlay")!;
    const spectrumTop = () => parseFloat(spectrum.style.top);
    expect(viewport.classList.contains("hidden")).toBe(false);
    expect(box(overlay)).toEqual(box(viewport));
    expect(box(viewport).maxY).toBeLessThan(spectrumTop());
    expect(box(viewport).minY).toBeGreaterThanOrEqual(16 + 44 + 4);

    // Debug opens beside the fragments, not over them: the viewport ends left of it.
    const wide = box(viewport);
    document.getElementById("options-debug")!.click();
    const narrow = box(viewport);
    expect(narrow.maxX).toBeLessThan(wide.maxX);
    expect(narrow.maxX).toBeLessThanOrEqual(window.innerWidth - 12 - 384 - 4);

    // Untouched, the deal follows the viewport: every card inside the narrower one.
    const assembly = game!.assembly;
    const inView = () => {
      const { width, height } = { width: narrow.maxX - narrow.minX, height: narrow.maxY - narrow.minY };
      return assembly.molecules.every(molecule => {
        const card = assembly.containerBox(molecule.id);
        return card.minX >= 0 && card.minY >= 0 && card.maxX <= width + 1 && card.maxY <= height + 1;
      });
    };
    expect(assembly.untouched).toBe(true);
    expect(inView()).toBe(true);

    // Once the player has moved a fragment, a resize lays the page out again without dealing: the cards the
    // narrow viewport no longer shows are brought into it (they fit there in rows; here not around the cards
    // that were still in view, so all of them are rearranged), none on another. Draw mode puts his page back.
    assembly.moveCluster(2, 10, 0);
    expect(assembly.untouched).toBe(false);
    const before = new Map(assembly.molecules.map(molecule => [molecule.id, assembly.containerBox(molecule.id)]));
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 375 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 667 });
    window.dispatchEvent(new Event("resize"));
    const small = box(viewport);
    const area = visibleArea({ width: small.maxX - small.minX, height: small.maxY - small.minY });
    const sizes = [...before.values()].map(card => ({ width: card.maxX - card.minX, height: card.maxY - card.minY }))
      .sort((a, b) => b.height - a.height);
    expect(rowsInside(sizes, area)).not.toBeNull();
    expect([...before.values()].some(card => !boxInside(card, area))).toBe(true);
    const now = assembly.molecules.map(molecule => assembly.containerBox(molecule.id));
    for (const [index, card] of now.entries()) {
      expect(boxInside(card, area), `card ${index}`).toBe(true);
      for (const other of now.slice(index + 1)) {
        expect(card.minX < other.maxX && other.minX < card.maxX && card.minY < other.maxY && other.minY < card.maxY).toBe(false);
      }
    }
    expect(box(viewport).maxX).toBeLessThanOrEqual(375 - 8);
    expect(box(viewport).maxY).toBeLessThan(spectrumTop());
    game!.setMode("draw");
    expect(spectrum.style.top).toBe("");
    expect(viewport.classList.contains("hidden")).toBe(true);
  });

  it("pans the world by dragging empty space", () => {
    const viewport = document.getElementById("fragment-viewport")!;
    let left = 40;
    let top = 30;
    Object.defineProperty(viewport, "scrollLeft", { configurable: true, get: () => left, set: (value: number) => { left = Math.max(0, value); } });
    Object.defineProperty(viewport, "scrollTop", { configurable: true, get: () => top, set: (value: number) => { top = Math.max(0, value); } });
    // Empty space: search the canvas (in world points, at the scroll shown) for a point no cluster covers.
    let empty: { x: number; y: number } | undefined;
    for (let y = 2; y < 1500 && !empty; y += 10) {
      for (let x = 2; x < 2000; x += 10) {
        if (game!.assembly.hitTestCluster(x + left, y + top) === null) { empty = { x, y }; break; }
      }
    }
    if (!empty) throw new Error("no empty point on the canvas");
    expect(game!.assembly.hitTestCluster(empty.x + left, empty.y + top)).toBeNull();
    const before = game!.assembly.document;
    pointer(viewport, "pointerdown", empty.x, empty.y);
    pointer(window, "pointermove", empty.x - 25, empty.y - 10);
    pointer(window, "pointerup", empty.x - 25, empty.y - 10);
    expect(left).toBe(65);
    expect(top).toBe(40);
    expect(game!.assembly.document).toBe(before);
  });

  it("keeps a selected port through a pan (mouse and touch), so a port a screen away can be joined; a tap cancels", () => {
    const viewport = document.getElementById("fragment-viewport")!;
    let left = 0;
    let top = 0;
    Object.defineProperty(viewport, "scrollLeft", { configurable: true, get: () => left, set: (value: number) => { left = Math.max(0, value); } });
    Object.defineProperty(viewport, "scrollTop", { configurable: true, get: () => top, set: (value: number) => { top = Math.max(0, value); } });
    const send = (target: EventTarget, type: string, x: number, y: number, pointerType: string) => {
      const Ctor = (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
      const event = new Ctor(type, { clientX: x, clientY: y, bubbles: true, buttons: pointerType === "mouse" && type !== "pointerup" ? 1 : 0 });
      Object.defineProperty(event, "pointerId", { value: 7 });
      Object.defineProperty(event, "pointerType", { value: pointerType });
      target.dispatchEvent(event);
    };
    /** A press on a world point, at the client point the current scroll shows it at. */
    const tapWorld = (point: { x: number; y: number }, pointerType: string) => {
      send(viewport, "pointerdown", point.x - left, point.y - top, pointerType);
      send(window, "pointerup", point.x - left, point.y - top, pointerType);
    };
    for (const pointerType of ["mouse", "touch"]) {
      left = 0;
      top = 0;
      (document.getElementById("btn-frag-reset") as HTMLButtonElement).click();
      const assembly = game!.assembly;
      // Empty space: search the canvas (unscrolled, so client points are world points) for a point no cluster covers.
      let found: { x: number; y: number } | undefined;
      for (let y = 2; y < 1500 && !found; y += 10) {
        for (let x = 2; x < 2000; x += 10) {
          if (assembly.hitTestCluster(x, y) === null && assembly.hitTestOpenPort(x, y) === null) { found = { x, y }; break; }
        }
      }
      if (!found) throw new Error("no empty point on the canvas");
      const empty = found;
      expect(assembly.hitTestCluster(empty.x, empty.y)).toBeNull();
      expect(assembly.hitTestOpenPort(empty.x, empty.y)).toBeNull();
      tapWorld(portPoint(0, 0), pointerType);
      // Drag empty space: the world scrolls by 30 px each way and the selection stays.
      send(viewport, "pointerdown", empty.x, empty.y, pointerType);
      send(window, "pointermove", empty.x - 15, empty.y - 15, pointerType);
      send(window, "pointermove", empty.x - 30, empty.y - 30, pointerType);
      send(window, "pointerup", empty.x - 30, empty.y - 30, pointerType);
      expect([left, top], pointerType).toEqual([30, 30]);
      tapWorld(portPoint(1, 0), pointerType);
      expect(assembly.hasJoinedBonds(), pointerType).toBe(true);
      expect(assembly.joinedBonds()[0].fragment.id + assembly.joinedBonds()[0].other.id, pointerType).toBe(1);

      // A tap on empty space without moving cancels the selection: the next port is selected, not joined.
      (document.getElementById("btn-frag-reset") as HTMLButtonElement).click();
      left = 0;
      top = 0;
      tapWorld(portPoint(0, 0), pointerType);
      send(viewport, "pointerdown", empty.x, empty.y, pointerType);
      send(window, "pointermove", empty.x + 2, empty.y + 1, pointerType);
      send(window, "pointerup", empty.x + 2, empty.y + 1, pointerType);
      tapWorld(portPoint(1, 0), pointerType);
      expect(assembly.hasJoinedBonds(), pointerType).toBe(false);
    }
  });

  it("keeps a selected port through dragging a cluster; a tap on a cluster cancels it", () => {
    const fragment = game!.assembly.fragments[2];
    const atom = () => game!.assembly.atomPosition(fragment.atomIds.find(id => !fragment.ports.some(port => port.starAtomId === id))!)!;
    clickPort(0, 0);
    const start = atom();
    pointer(canvas(), "pointerdown", start.x, start.y);
    pointer(window, "pointermove", start.x + 20, start.y + 20);
    pointer(window, "pointerup", start.x + 20, start.y + 20);
    expect(atom().x).toBeCloseTo(start.x + 20, 5);
    clickPort(1, 0);
    expect(game!.assembly.hasJoinedBonds()).toBe(true);

    (document.getElementById("btn-frag-reset") as HTMLButtonElement).click();
    clickPort(0, 0);
    const still = atom();
    pointer(canvas(), "pointerdown", still.x, still.y);
    pointer(window, "pointerup", still.x, still.y);
    clickPort(1, 0);
    expect(game!.assembly.hasJoinedBonds()).toBe(false);
  });

  it("keeps one tool/mode strip on a 320 px phone, hides Debug, and cuts a long file name short", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 320 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 568 });
    window.dispatchEvent(new Event("resize"));
    document.getElementById("options-debug")!.click();
    const modeSwitch = document.getElementById("mode-switch")!;
    // The switch stays beside the toolbar and the board keeps full width.
    expect(modeSwitch.style.top).toBe("12px");
    expect(parseFloat(modeSwitch.style.left)).toBeGreaterThanOrEqual(12);
    expect(parseFloat(modeSwitch.style.left) + 142).toBeLessThanOrEqual(320 - 12);
    // The toolbar and the notices column are capped as the layout caps them: the workspace less its 12 px insets.
    expect(document.getElementById("fragment-toolbar")!.style.maxWidth).toBe("calc(100% - 24px)");
    expect(document.getElementById("hud-right")!.style.maxWidth).toBe("calc(100% - 24px)");
    expect(document.getElementById("debug-panel")!.style.maxWidth).toBe("100%");
    const viewport = document.getElementById("fragment-viewport")!;
    expect(parseFloat(viewport.style.left)).toBeGreaterThanOrEqual(0);
    expect(parseFloat(viewport.style.left) + parseFloat(viewport.style.width)).toBeLessThanOrEqual(320);

    const input = document.getElementById("structures-file-input") as HTMLInputElement;
    const name = `${"a-very-long-unbroken-structures-file-name".repeat(4)}.js`;
    Object.defineProperty(input, "files", { configurable: true, value: [new File([`const LEVELS = [{ title: "T", problems: [{ name: "Ethanol", smiles: "CCO" }] }];`], name)] });
    input.dispatchEvent(new Event("change"));
    await settle();
    const label = document.getElementById("options-loaded-file")!;
    expect(label.hidden).toBe(false);
    expect(label.textContent).toBe(`Loaded: ${name}`);
    expect(label.title).toBe(name);
    const style = getComputedStyle(label);
    expect([style.textOverflow, style.whiteSpace, style.overflow]).toEqual(["ellipsis", "nowrap", "hidden"]);
    expect(text("btn-load-structures")).toBe("Load structures.js");
  });

  it("draws the fragments with ChemDraft, open valences as dashed stubs and O with two open valences as O", () => {
    const host = document.getElementById("fragment-molecules")!;
    // The world is drawn at its own size (the viewport's, as the page lays it out), with no layout engine.
    game!.refresh();
    expect(host.innerHTML).toContain("<svg");
    const labels = [...host.innerHTML.matchAll(/data-atom-label="([^"]*)"/g)].map(match => match[1]);
    expect(labels).not.toContain("OH2");
    expect(labels.filter(label => /^(CH3|H3C)$/.test(label))).toHaveLength(2);
    expect(host.innerHTML).toContain('data-open-valence="true"');
  });

  it("loads a structures.js as data and rejects one with code in it", async () => {
    const input = document.getElementById("structures-file-input") as HTMLInputElement;
    const load = async (source: string) => {
      Object.defineProperty(input, "files", { configurable: true, value: [new File([source], "structures.js")] });
      input.dispatchEvent(new Event("change"));
      await settle();
    };
    const alert = vi.spyOn(window, "alert").mockImplementation(() => undefined);
    await load(`const LEVELS = [{ title: "Custom", problems: [{ name: "Ethanol", smiles: "CCO", hint: "Target: Alcohol" }] }];`);
    expect(alert).not.toHaveBeenCalled();
    expect(text("options-loaded-file")).toBe("Loaded: structures.js");
    expect(text("problem-counter")).toBe("Problem 1 / 1");
    expect(text("problem-hint-label")).toBe("Target: Alcohol");
    expect(document.getElementById("problem-hint-label")!.title).toBe("Target: Alcohol");
    // No time of its own and no bank default: his fallback default, 25 s.
    expect(text("timer-display")).toBe("25.0s");
    expect(game!.assembly.fragments.map(f => f.name).sort()).toEqual(["CH2 (2 open valencies)", "CH3 (1 open valency)", "HO (1 open valency)"]);

    await load(`const LEVELS = [{ title: "Evil", problems: [{ name: alert("x"), smiles: "C" }] }];`);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toMatch(/^Failed to load structures file: line 1, column \d+: unexpected 'alert'/);
    expect(text("problem-counter")).toBe("Problem 1 / 1");
  });
});

/** Ethyl acetate drawn on the editor as one edit, so Undo clears it again. */
function drawEthylAcetate(game: MarkGame): void {
  draw(game, ...ETHYL_ACETATE);
}

const score = () => Number(text("score-display")!.replace(/,/g, ""));
const click = (id: string) => (document.getElementById(id) as HTMLButtonElement).click();

describe("NMR Match scoring and timer", () => {
  let game: MarkGame | undefined;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    game = mountMarkGame(document, { createDrawSurface: () => new FakeDrawSurface(), createPredictor: fakePredictor([]).create, debounceMs: 0, autoDismissSplash: false });
    // Fragments is the starting mode; these tests begin in Draw.
    game.setMode("draw");
    game.dismissSplashScreen();
  });

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("scores each problem once per session, however often it is left and solved again", () => {
    drawEthylAcetate(game!);
    expect(text("match-text")).toBe("Matched!");
    const earned = score();
    expect(earned).toBeGreaterThanOrEqual(500);

    click("btn-next-problem");
    expect(text("problem-counter")).toBe("Problem 2 / 12");
    click("btn-prev-problem");
    expect(text("problem-counter")).toBe("Problem 1 / 12");
    drawEthylAcetate(game!);
    expect(text("match-text")).toBe("Matched!");
    expect(score()).toBe(earned);
    expect(text("congrats-score-breakdown")).toBe(`Already scored: +${earned} pts earned on your first solve`);

    // Choosing the level again from the dropdown is navigation too.
    const select = document.getElementById("level-select") as HTMLSelectElement;
    select.value = "0";
    select.dispatchEvent(new Event("change"));
    drawEthylAcetate(game!);
    expect(score()).toBe(earned);

    // Another problem still scores.
    click("btn-next-problem");
    draw(game!, ["C", "C", "O", "C", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 1]]);
    expect(text("match-text")).toBe("Matched!");
    expect(score()).toBeGreaterThan(earned);
  });

  it("resumes the countdown when a solved problem is unsolved again", () => {
    // Ethyl Acetate: 20 s, then a 10 s grace period.
    vi.advanceTimersByTime(5_000);
    expect(text("timer-display")).toBe("15.0s");
    drawEthylAcetate(game!);
    expect(text("match-text")).toBe("Matched!");
    vi.advanceTimersByTime(3_000);
    expect(text("timer-display")).toBe("15.0s");

    // Undo un-solves it: the countdown carries on from where the solve stopped it.
    click("btn-undo");
    expect(text("match-text")).toBe("Ready");
    vi.advanceTimersByTime(2_000);
    expect(text("timer-display")).toBe("13.0s");

    // Solved in Draw mode, then a switch to Fragments mode (nothing assembled) is unsolved again.
    drawEthylAcetate(game!);
    vi.advanceTimersByTime(2_000);
    expect(text("timer-display")).toBe("13.0s");
    game!.setMode("fragments");
    expect(text("match-text")).toBe("In Progress");
    vi.advanceTimersByTime(1_000);
    expect(text("timer-display")).toBe("12.0s");
    game!.setMode("draw");
    expect(text("match-text")).toBe("Matched!");
    vi.advanceTimersByTime(1_000);
    expect(text("timer-display")).toBe("12.0s");
  });

  it("does not restart the clock of a problem whose time is up, nor one with the timer off", () => {
    // His v17.7: the problem's 20 s, then "Grace 10s" counting down, then the time is up.
    vi.advanceTimersByTime(20_000);
    expect(text("timer-display")).toBe("Grace 10s");
    vi.advanceTimersByTime(4_000);
    expect(text("timer-display")).toBe("Grace 6s");
    expect(text("match-text")).toBe("Ready");
    vi.advanceTimersByTime(7_000);
    expect(text("timer-display")).toBe("0.0s");
    expect(text("match-text")).toBe("Time's Up (Solve for 500 pts)");
    draw(game!, ["C"], []);
    expect(text("match-text")).toBe("Time's Up (500 pts)");
    // His score once the time is up: the 500 base, no speed bonus.
    drawEthylAcetate(game!);
    expect(score()).toBe(500);
    expect(text("congrats-score-breakdown")).toBe("+500 pts (500 base + 0 speed bonus)");
    click("btn-undo");
    vi.advanceTimersByTime(2_000);
    expect(text("timer-display")).toBe("0.0s");
    expect(text("match-text")).toBe("Time's Up (already scored)");

    click("btn-next-problem");
    (document.getElementById("timer-toggle-checkbox") as HTMLInputElement).click();
    expect(text("timer-display")).toBe("Off");
    draw(game!, ["C"], []);
    vi.advanceTimersByTime(2_000);
    expect(text("timer-display")).toBe("Off");
  });
});

describe("NMR Match loaded banks in Fragments mode", () => {
  let game: MarkGame | undefined;

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    game = mountMarkGame(document, { createDrawSurface: () => new FakeDrawSurface(), createPredictor: fakePredictor([]).create, debounceMs: 0, autoDismissSplash: false });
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

  const notice = () => document.getElementById("fragment-notice")!;
  const load = async (source: string) => {
    const input = document.getElementById("structures-file-input") as HTMLInputElement;
    Object.defineProperty(input, "files", { configurable: true, value: [new File([source], "custom.js")] });
    input.dispatchEvent(new Event("change"));
    await settle();
  };

  it("solves an isotope-labelled target and declines a target that states stereo", async () => {
    vi.spyOn(window, "alert").mockImplementation(() => undefined);
    await load(`const LEVELS = [{ title: "Custom", problems: [
      { name: "13C-Ethanol", smiles: "[13CH3]CO" },
      { name: "trans-1,2-Difluoroethene", smiles: "F/C=C/F" }
    ] }];`);
    expect(window.alert).not.toHaveBeenCalled();
    game!.setMode("fragments");
    expect(notice().classList.contains("hidden")).toBe(true);
    const assembly = game!.assembly;
    expect(assembly.fragments.flatMap(fragment => fragment.template.atoms).filter(atom => atom.mass === 13)).toHaveLength(1);
    const pairs: PortRef[][] = cutBondPairs(assembly);
    expect(pairs.length).toBeGreaterThan(0);
    for (const [a, b] of pairs) expect(assembly.join(a, b)).toBe(true);
    game!.refresh();
    expect(text("match-text")).toBe("Spectrum Matched!");

    game!.loadProblem(1);
    // Nothing to deal: the problem starts in Draw, and Fragments mode says why when shown.
    expect(game!.assembly.fragments).toHaveLength(0);
    expect(notice().classList.contains("hidden")).toBe(true);
    game!.setMode("fragments");
    expect(notice().classList.contains("hidden")).toBe(false);
    expect(notice().textContent).toBe(
      "trans-1,2-Difluoroethene states stereochemistry (an E/Z double bond or a stereocentre), which Fragments mode does not build. Switch to Draw mode to solve it."
    );
    game!.setMode("draw");
    expect(notice().classList.contains("hidden")).toBe(true);
    game!.setMode("fragments");
    expect(notice().classList.contains("hidden")).toBe(false);

    game!.loadProblem(0);
    expect(notice().classList.contains("hidden")).toBe(true);
    expect(game!.assembly.fragments.length).toBeGreaterThan(0);
  });

  it("allows and solves a target that states no stereo, and ignores stereo marks in its fragments with a notice", async () => {
    vi.spyOn(window, "alert").mockImplementation(() => undefined);
    await load(`const LEVELS = [{ title: "Custom", problems: [
      { name: "2-Butene", smiles: "CC=CC", fragments: [{ smiles: "CC=C*" }, { smiles: "C*" }] },
      { name: "1-Fluoropropene", smiles: "FC=CC", fragments: [{ smiles: "F/C=C/*" }, { smiles: "C*" }] },
      { name: "Hydrogen", smiles: "[H][H]", fragments: [{ smiles: "[H][H]" }] }
    ] }];`);
    expect(window.alert).not.toHaveBeenCalled();
    game!.setMode("fragments");
    expect(notice().classList.contains("hidden")).toBe(true);
    const join = () => expect(game!.assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" })).toBe(true);
    join();
    game!.refresh();
    expect(text("match-text")).toBe("Spectrum Matched!");

    game!.loadProblem(1);
    expect(notice().classList.contains("hidden")).toBe(false);
    expect(notice().textContent).toBe("Stereo marks in this problem's fragments were ignored: Fragments mode builds no stereochemistry.");
    join();
    game!.refresh();
    expect(text("match-text")).toBe("Spectrum Matched!");

    // A fragment set of nothing but hydrogen is flagged when the bank is read, and never dealt.
    game!.loadProblem(2);
    expect(game!.assembly.fragments).toHaveLength(0);
    // It starts in Draw; Fragments mode says why.
    game!.setMode("fragments");
    expect(notice().textContent).toBe(
      "The question bank's fragments for Hydrogen cannot be used: its fragments have no atom but hydrogen. Switch to Draw mode to solve it."
    );
    expect(document.getElementById("bank-notice-list")!.textContent).toContain("Level 1, problem 3 (Hydrogen): its fragments have no atom but hydrogen; it can be solved in Draw mode only.");
  });
});

describe("NMR Match live peaks", () => {
  it("drops the previous drawing's peaks as soon as the drawing changes, before its own prediction arrives", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    const pending: { atomIds: readonly string[]; resolve: (prediction: Awaited<ReturnType<MarkPredictor["predict"]>>) => void }[] = [];
    const predictor: MarkPredictor = {
      predict: (_structure, atomIds) => new Promise(resolve => pending.push({ atomIds, resolve })),
      close: vi.fn()
    };
    const game = mountMarkGame(document, { createDrawSurface: () => new FakeDrawSurface(),
      createPredictor: onStatus => {
        onStatus({ state: "loaded" });
        return predictor;
      },
      debounceMs: 0, autoDismissSplash: false
    });
    game.setMode("draw");
    try {
      document.getElementById("options-debug")!.click();
      const live = () => [...document.querySelectorAll("#debug-multiplet-diff div")].map(row => row.textContent ?? "").filter(line => line.startsWith("D:"));
      draw(game, ...ETHYL_ACETATE);
      await settle();
      const peaks = { result: fakeResult([{ nucleus: "1H", peaks: ETHYL_ACETATE_PEAKS }]), atomIds: pending[pending.length - 1].atomIds as string[] };
      for (const request of pending.splice(0)) request.resolve(peaks);
      await settle();
      expect(live()).toContain("D: 1.26 (t, 3H) J 7.1 Hz · GNN");
      // A new drawing: the old peaks (and their atom indices) are gone at once, not after the new prediction.
      draw(game, ["C", "C", "O"], [[0, 1, 1], [1, 2, 1]]);
      expect(live()).toEqual(["D: predicting..."]);
      await settle();
      expect(live()).toEqual(["D: predicting..."]);
    } finally {
      game.dispose();
      vi.restoreAllMocks();
      document.body.innerHTML = "";
    }
  });
});

describe("NMR Match after a predictor worker crash", () => {
  it("asks the replacement worker for the target and live spectra the crash cut short", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    const workers: { requests: { structure: string; resolve: (prediction: WorkerPrediction) => void; reject: (error: Error) => void }[]; crash: () => void }[] = [];
    const factory: WorkerFactory = (_update, onCrash) => {
      const entry: (typeof workers)[number] = { requests: [], crash: () => undefined };
      entry.crash = () => {
        for (const request of entry.requests.splice(0)) request.reject(new Error("The predictor worker stopped."));
        onCrash();
      };
      workers.push(entry);
      const worker: GamePredictorWorker = {
        loadModel: () => undefined,
        predict: (request, signal) => new Promise((resolve, reject) => {
          const record = { structure: request.structure.format, resolve, reject };
          entry.requests.push(record);
          signal.addEventListener("abort", () => {
            entry.requests.splice(entry.requests.indexOf(record), 1);
            reject(signal.reason);
          }, { once: true });
        }),
        close: () => undefined
      };
      return worker;
    };
    const game = mountMarkGame(document, { createDrawSurface: () => new FakeDrawSurface(), createPredictor: onStatus => createMarkPredictor(onStatus, factory), debounceMs: 0, autoDismissSplash: false });
    game.setMode("draw");
    try {
      game.dismissSplashScreen();
      drawEthylAcetate(game);
      await settle();
      expect(workers[0].requests.map(request => request.structure)).toEqual(["smiles", "molfile-v2000"]);
      workers[0].crash();
      await settle();
      expect(workers).toHaveLength(2);
      expect(workers[1].requests.map(request => request.structure)).toEqual(["smiles", "molfile-v2000"]);
      const peaks = { result: fakeResult([{ nucleus: "1H", peaks: ETHYL_ACETATE_PEAKS }]), atomIds: [] };
      for (const request of workers[1].requests.splice(0)) request.resolve(peaks);
      await settle();
      document.getElementById("options-debug")!.click();
      const lines = [...document.querySelectorAll("#debug-multiplet-diff div")].map(row => row.textContent);
      expect(lines).toContain("T: 2.05 (s, 3H) · GNN");
      expect(lines.some(line => line?.startsWith("D: ") && !line.includes("prediction failed"))).toBe(true);
      expect(text("model-status")).toBe("HOSE lookup (GNN unavailable)");
    } finally {
      game.dispose();
      vi.restoreAllMocks();
      document.body.innerHTML = "";
    }
  });
});
