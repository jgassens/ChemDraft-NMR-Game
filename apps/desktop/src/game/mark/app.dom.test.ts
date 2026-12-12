// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, type MarkGame } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import { createMarkPredictor, type MarkPredictor, type ModelStatus, type WorkerFactory } from "./predictor";
import type { GamePredictorWorker, WorkerPrediction } from "../predictionProtocol";

const ETHYL_ACETATE_PEAKS = [
  { ppm: 4.12, nH: 2, multiplicity: "q", jHz: [7.1] },
  { ppm: 2.05, nH: 3, multiplicity: "s" },
  { ppm: 1.26, nH: 3, multiplicity: "t", jHz: [7.1] }
];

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
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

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
    game = mountMarkGame(document, { createPredictor: fake.create, debounceMs: 0, autoDismissSplash: false });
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
    expect(document.querySelectorAll("#level-select option")).toHaveLength(5);
    const legend = document.getElementById("spectrum-panel")!.textContent!;
    expect(legend).toContain("TARGET ¹H NMR");
    expect(legend).toContain("PREDICTED ¹H NMR (LIVE)");
    expect(legend).toContain("400 MHz • CDCl₃ • 12.0 → 0.0 ppm");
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
    expect(text("timer-display")).toBe("Starts in 10s");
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
    const editor = game!.editor;
    const at = (id: number, element: string) => ({ id, element, x: 100 + id * 40, y: 100 + (id % 2) * 23 });
    editor.atoms = [at(0, "C"), at(1, "C"), at(2, "O"), at(3, "C"), at(4, "O"), at(5, "C")];
    editor.bonds = [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 2], [3, 5, 1]].map(([a1, a2, order], id) => ({ id, a1, a2, order }));
    game!.refresh();
    expect(text("match-text")).toBe("Matched!");
    expect(document.getElementById("congrats-overlay")!.classList.contains("hidden")).toBe(false);
    expect(text("congrats-subtitle")).toBe("Spot on! You elucidated Ethyl Acetate (C4H8O2).");
    expect(Number(text("score-display")!.replace(/,/g, ""))).toBeGreaterThanOrEqual(500);
    expect(text("remaining-formula-display")).toBe("All atoms placed ✓");

    await settle();
    expect(requests).toEqual(["smiles", "molfile-v2000"]);
    (document.getElementById("debug-mode-checkbox") as HTMLInputElement).click();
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
    const editor = game!.editor;
    editor.atoms = ["C", "C", "C", "O", "O", "C"].map((element, id) => ({ id, element, x: id * 40, y: 0 }));
    editor.bonds = [[0, 1, 1], [1, 2, 1], [2, 3, 2], [2, 4, 1], [4, 5, 1]].map(([a1, a2, order], id) => ({ id, a1, a2, order }));
    game!.refresh();
    (document.getElementById("debug-mode-checkbox") as HTMLInputElement).click();
    expect(text("debug-match-reason")).toBe("Same formula, different structure");
    expect(text("match-text")).toBe("In Progress");
    await settle();
    fake.publish({ state: "loaded" });
    await settle();
    expect(requests).toEqual(["smiles", "molfile-v2000", "smiles", "molfile-v2000"]);
    expect(document.getElementById("model-status")!.classList.contains("hidden")).toBe(true);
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

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    requests = [];
    game = mountMarkGame(document, { createPredictor: fakePredictor(requests).create, debounceMs: 0, autoDismissSplash: false });
    game.dismissSplashScreen();
    game.setMode("fragments");
  });

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  const canvas = () => document.getElementById("fragment-canvas")!;
  const pointer = (target: EventTarget, type: string, x: number, y: number) => {
    const Ctor = (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
    const event = new Ctor(type, { clientX: x, clientY: y, bubbles: true });
    Object.defineProperty(event, "pointerId", { value: 1 });
    target.dispatchEvent(event);
  };
  const portPoint = (fragmentId: number, index: number) => {
    const fragment = game!.assembly.fragments[fragmentId];
    return game!.assembly.worldPos(fragment, fragment.ports[index].starAtomIdx);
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
    // Mark's list: CH3*, *CH2*, *O*, *C(=O)*, CH3*, CH3* (one CH3 is a distractor).
    join([0, 0], [1, 0]);
    join([1, 1], [2, 0]);
    join([2, 1], [3, 0]);
    join([3, 1], [4, 0]);
  };

  it("deals Mark's fragments for problem 1 with his toolbar and labels", () => {
    expect(game!.assembly.fragments.map(fragment => fragment.name)).toEqual([
      "CH3 (1 open valency)", "CH2 (2 open valencies)", "O (2 open valencies)", "CO (2 open valencies)",
      "CH3 (1 open valency)", "CH3 (1 open valency)"
    ]);
    expect(game!.assembly.fragments[0].isFixed).toBe(true);
    expect(text("drawn-formula-label")).toBe("Assembled:");
    expect(text("drawn-formula")).toBe("CH4");
    expect(document.querySelector("#drawn-formula sub")?.textContent).toBe("4");
    expect(text("target-formula-badge")).toBe("C4H8O2");
    expect(text("match-text")).toBe("In Progress");
    expect(text("break-bond-label")).toBe("Break a Bond");
    expect(text("loaded-bank-label")).toBe("Load structures.js");
    expect(document.getElementById("remaining-formula-card")!.classList.contains("hidden")).toBe(true);
    expect(document.getElementById("draw-hint")!.classList.contains("hidden")).toBe(true);
  });

  it("joins by clicking two open valences, solves by identity and predicts with ChemDraft", async () => {
    // Clicking the same open valence twice, or empty space, cancels the selection.
    clickPort(0, 0);
    clickPort(0, 0);
    clickPort(1, 0);
    pointer(canvas(), "pointerdown", 5, 5);
    expect(game!.assembly.hasJoinedBonds()).toBe(false);

    assembleEthylAcetate();
    expect(text("drawn-formula")).toBe("C4H8O2");
    expect(text("match-text")).toBe("Spectrum Matched!");
    expect(text("congrats-subtitle")).toBe("You assembled Ethyl Acetate and matched its ¹H NMR spectrum!");
    const score = Number(text("score-display")!.replace(/,/g, ""));
    expect(score).toBeGreaterThanOrEqual(500);
    (document.getElementById("debug-mode-checkbox") as HTMLInputElement).click();
    expect(text("debug-match-reason")).toBe("100% Match! (1 distractor fragment unused)");
    expect(text("debug-drawn-label")).toBe("Assembled SMILES (per component):");
    expect(text("debug-drawn-smiles")).toContain("CH3 (1 open valency): C* (open * = 0) | CH2 (2 open valencies): C(*)* (open * = 0)");
    await settle();
    expect(requests).toContain("molfile-v2000");

    // Break a Bond, then Undo restores the match without scoring the problem twice.
    (document.getElementById("btn-break-bond") as HTMLButtonElement).click();
    expect(text("break-bond-label")).toBe("Cancel Break");
    const { fragment, port, other, otherPort } = game!.assembly.joinedBonds()[0];
    const a = game!.assembly.worldPos(fragment, port.hostAtomIdx);
    const b = game!.assembly.worldPos(other, otherPort.hostAtomIdx);
    pointer(canvas(), "pointerdown", (a.x + b.x) / 2, (a.y + b.y) / 2);
    expect(text("break-bond-label")).toBe("Break a Bond");
    expect(text("match-text")).not.toBe("Spectrum Matched!");
    (document.getElementById("btn-frag-undo") as HTMLButtonElement).click();
    expect(text("match-text")).toBe("Spectrum Matched!");
    expect(Number(text("score-display")!.replace(/,/g, ""))).toBe(score);

    // Reset deals the fragments again.
    (document.getElementById("btn-frag-reset") as HTMLButtonElement).click();
    expect(game!.assembly.hasJoinedBonds()).toBe(false);
    expect(text("drawn-formula")).toBe("CH4");
  });

  it("drags a fragment with the pointer", () => {
    const fragment = game!.assembly.fragments[2];
    const start = { x: fragment.x, y: fragment.y };
    const atom = game!.assembly.worldPos(fragment, 0);
    pointer(canvas(), "pointerdown", atom.x, atom.y);
    pointer(window, "pointermove", atom.x + 30, atom.y + 12);
    pointer(window, "pointerup", atom.x + 30, atom.y + 12);
    pointer(window, "pointermove", atom.x + 90, atom.y + 90);
    expect(game!.assembly.fragments[2].x).toBeCloseTo(start.x + 30);
    expect(game!.assembly.fragments[2].y).toBeCloseTo(start.y + 12);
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
    expect(text("loaded-bank-label")).toBe("structures.js");
    expect(text("problem-counter")).toBe("Problem 1 / 1");
    expect(text("problem-hint-label")).toBe("Target: Alcohol");
    expect(text("timer-display")).toBe("Starts in 10s");
    expect(game!.assembly.fragments.map(f => f.name).sort()).toEqual(["CH2 (2 open valencies)", "CH3 (1 open valency)", "HO (1 open valency)"]);

    await load(`const LEVELS = [{ title: "Evil", problems: [{ name: alert("x"), smiles: "C" }] }];`);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toMatch(/^Failed to load structures\.js: line 1, column \d+: unexpected 'alert'/);
    expect(text("problem-counter")).toBe("Problem 1 / 1");
  });
});

/** Ethyl acetate drawn on the editor, with an undo state before it so Undo clears it again. */
function drawEthylAcetate(game: MarkGame): void {
  const editor = game.editor;
  editor.pushUndoState();
  const at = (id: number, element: string) => ({ id, element, x: 100 + id * 40, y: 100 + (id % 2) * 23 });
  editor.atoms = [at(0, "C"), at(1, "C"), at(2, "O"), at(3, "C"), at(4, "O"), at(5, "C")];
  editor.bonds = [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 2], [3, 5, 1]].map(([a1, a2, order], id) => ({ id, a1, a2, order }));
  game.refresh();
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
    game = mountMarkGame(document, { createPredictor: fakePredictor([]).create, debounceMs: 0, autoDismissSplash: false });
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
    expect(text("congrats-score-breakdown")).toBe("Already scored for this problem");

    // Choosing the level again from the dropdown is navigation too.
    const select = document.getElementById("level-select") as HTMLSelectElement;
    select.value = "0";
    select.dispatchEvent(new Event("change"));
    drawEthylAcetate(game!);
    expect(score()).toBe(earned);

    // Another problem still scores.
    click("btn-next-problem");
    const editor = game!.editor;
    editor.atoms = ["C", "C", "O", "C", "C"].map((element, id) => ({ id, element, x: 100 + id * 40, y: 100 + (id % 2) * 23 }));
    editor.bonds = [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 1]].map(([a1, a2, order], id) => ({ id, a1, a2, order }));
    game!.refresh();
    expect(text("match-text")).toBe("Matched!");
    expect(score()).toBeGreaterThan(earned);
  });

  it("resumes the countdown when a solved problem is unsolved again", () => {
    // Ethyl Acetate: 20 s after a 10 s grace period.
    vi.advanceTimersByTime(15_000);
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
    vi.advanceTimersByTime(31_000);
    expect(text("timer-display")).toBe("0.0s");
    expect(text("match-text")).toBe("Time's Up (Solve for 250 pts)");
    drawEthylAcetate(game!);
    expect(score()).toBe(250);
    click("btn-undo");
    vi.advanceTimersByTime(2_000);
    expect(text("timer-display")).toBe("0.0s");
    expect(text("match-text")).toBe("Time's Up (250 pts)");

    click("btn-next-problem");
    (document.getElementById("timer-toggle-checkbox") as HTMLInputElement).click();
    expect(text("timer-display")).toBe("Off");
    game!.editor.pushUndoState();
    game!.editor.atoms = [{ id: 0, element: "C", x: 100, y: 100 }];
    game!.refresh();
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
    game = mountMarkGame(document, { createPredictor: fakePredictor([]).create, debounceMs: 0, autoDismissSplash: false });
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

  it("solves an isotope-labelled target and explains a stereo target fragments cannot build", async () => {
    vi.spyOn(window, "alert").mockImplementation(() => undefined);
    await load(`const LEVELS = [{ title: "Custom", problems: [
      { name: "13C-Ethanol", smiles: "[13CH3]CO" },
      { name: "trans-1,2-Difluoroethene", smiles: "F/C=C/F" }
    ] }];`);
    expect(window.alert).not.toHaveBeenCalled();
    game!.setMode("fragments");
    expect(notice().classList.contains("hidden")).toBe(true);
    const assembly = game!.assembly;
    expect(assembly.fragments.flatMap(fragment => fragment.atoms).filter(atom => atom.mass === 13)).toHaveLength(1);
    const ports = assembly.fragments.flatMap(fragment => fragment.ports.map(port => ({
      ref: { fragmentId: fragment.id, portId: port.id },
      source: fragment.bonds.find(bond => bond.a1 === port.starAtomIdx || bond.a2 === port.starAtomIdx)!.source!
    })));
    for (const source of new Set(ports.map(port => port.source))) {
      const [a, b] = ports.filter(port => port.source === source);
      expect(assembly.join(a.ref, b.ref)).toBe(true);
    }
    game!.refresh();
    expect(text("match-text")).toBe("Spectrum Matched!");

    game!.loadProblem(1);
    expect(notice().classList.contains("hidden")).toBe(false);
    expect(notice().textContent).toBe(
      "trans-1,2-Difluoroethene has stereochemistry (an E/Z double bond or stereocentres) that fragments cannot build. Switch to Draw mode to solve it."
    );
    expect(game!.assembly.fragments).toHaveLength(0);
    game!.setMode("draw");
    expect(notice().classList.contains("hidden")).toBe(true);
    game!.setMode("fragments");
    expect(notice().classList.contains("hidden")).toBe(false);

    game!.loadProblem(0);
    expect(notice().classList.contains("hidden")).toBe(true);
    expect(game!.assembly.fragments.length).toBeGreaterThan(0);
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
    const game = mountMarkGame(document, { createPredictor: onStatus => createMarkPredictor(onStatus, factory), debounceMs: 0, autoDismissSplash: false });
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
      (document.getElementById("debug-mode-checkbox") as HTMLInputElement).click();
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
