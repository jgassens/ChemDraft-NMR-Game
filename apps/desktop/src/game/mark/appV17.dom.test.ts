// @vitest-environment jsdom
/**
 * Mark's v17.7 page features on the game: the structures.js auto-load (his JSON bank, with its default time
 * limit, grace period and per-problem limits; bad entries reported, the built-in bank kept when there is
 * none or it cannot be read), the solved spectrum's assigned-structure card and pills (the predictor's atom
 * refs on ChemDraft's depiction, his hover readout, his panel expansion), and his hydrogen auto-fill with
 * its delayed celebration.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TUTORIAL_SEEN_KEY } from "./tutorial";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { fetchBankText, mountMarkGame, SOLVE_PREDICTION_BEAT_MS, type MarkGame } from "./app";
import { StructuresFileError } from "./structuresFile";
import { fakeContext2d, type FakeContext2d } from "./testContext2d";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import type { MarkPredictor, ModelStatus } from "./predictor";
import { FakeDrawSurface } from "./testSurface";
import { drawnDocument, predictorReadback } from "./testMolecules";

const text = (id: string) => document.getElementById(id)?.textContent?.trim();
const hidden = (id: string) => document.getElementById(id)!.classList.contains("hidden");

/** Ethyl acetate's peaks, tied as the predictor ties them for CCOC(=O)C: OCH2 atom 1, COCH3 atom 5, CH3 atom 0; plus one tied to nothing (1.10 ppm, near the CH3). */
function ethylAcetateResult() {
  const result = fakeResult([{ nucleus: "1H", peaks: [
    { ppm: 4.12, nH: 2, multiplicity: "q", jHz: [7.1] }, { ppm: 2.05, nH: 3, multiplicity: "s" }, { ppm: 1.26, nH: 3, multiplicity: "t", jHz: [7.1] },
    { ppm: 1.1, nH: 1, multiplicity: "s" }
  ] }]);
  const refs = [[1], [5], [0], []];
  result.resonances.forEach((resonance, index) => {
    resonance.atomRefs = refs[index].map(sourceAtomIndex => ({ sourceAtomIndex, element: "H" }));
  });
  // The predictor's own reading of the target, atom for atom (what the letters' gate checks).
  return { ...result, depiction: predictorReadback("CCOC(=O)C") };
}

function predictor(readback?: (smiles: string) => ReturnType<typeof predictorReadback> | undefined): (onStatus: (status: ModelStatus) => void) => MarkPredictor {
  return onStatus => {
    onStatus({ state: "unavailable" });
    return {
      predict: async structure => {
        const result = ethylAcetateResult();
        return { result: readback ? { ...result, depiction: readback(structure.value) } : result, atomIds: [] };
      },
      close: vi.fn()
    };
  };
}

const BANK = JSON.stringify({
  defaultTimeLimit: 30,
  gracePeriod: 4,
  levels: [{
    title: "Level 1: Esters",
    problems: [
      { name: "Ethyl Acetate", smiles: "CCOC(=O)C", hint: "quartet, singlet, triplet", timeLimit: 12 },
      { name: "Ethane", smiles: "CC", hint: "two methyls", fragments: [
        { smiles: "C(*)(*)*" }, { smiles: "C(*)(*)*" }, { smiles: "[H]*" }, { smiles: "[H]*" }, { smiles: "[H]*" }, { smiles: "[H]*" }
      ] },
      { name: "Broken", smiles: "C1CC" },
      { name: "Wrong pieces", smiles: "CCO", fragments: [{ smiles: "N(*)*" }, { smiles: "C*" }] }
    ]
  }]
}, null, 2);

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => localStorage.setItem(TUTORIAL_SEEN_KEY, "1"));

describe("Mark's v17.7 features", () => {
  let game: MarkGame | undefined;

  let canvas2d: FakeContext2d | undefined;
  const mount = (loadBankText?: () => Promise<string | null>, options: { context2d?: boolean; readback?: Parameters<typeof predictor>[0] } = {}) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    canvas2d = options.context2d ? fakeContext2d() : undefined;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue((canvas2d?.context ?? null) as never);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    game = mountMarkGame(document, {
      createDrawSurface: () => new FakeDrawSurface(), createPredictor: predictor(options.readback), debounceMs: 0, autoDismissSplash: false,
      ...(loadBankText ? { loadBankText } : {})
    });
    // Fragments is the starting mode; these tests begin in Draw.
    game.setMode("draw");
    return game;
  };

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("auto-loads his JSON structures.js: levels, per-problem time limit, default time limit and grace period", async () => {
    const loaded = mount(async () => BANK);
    await loaded.bankLoaded;
    expect(text("options-loaded-file")).toBe("Loaded: structures.js");
    expect([...document.querySelectorAll("#level-select option")].map(option => option.textContent)).toEqual(["Level 1: Esters (3)"]);
    expect(text("problem-counter")).toBe("Problem 1 / 3");
    expect(text("problem-hint-label")).toBe("quartet, singlet, triplet");
    // Bad entries are reported, by level and problem; the rest plays.
    expect(hidden("bank-notice")).toBe(false);
    expect(text("bank-notice-title")).toBe("structures.js: 2 entries left out or flagged");
    const lines = [...document.querySelectorAll("#bank-notice-list li")].map(item => item.textContent);
    expect(lines[0]).toMatch(/^Level 1, problem 3 \(Broken\): target SMILES C1CC cannot be read .*; left out\.$/);
    expect(lines[1]).toBe("Level 1, problem 4 (Wrong pieces): its fragments cannot be assembled into CCO: the fragments have too few C atoms for the target; it can be solved in Draw mode only.");
    (document.getElementById("btn-dismiss-bank-notice") as HTMLButtonElement).click();
    expect(hidden("bank-notice")).toBe(true);

    // His v17.7 clock: the problem's own 12 s first, then the bank's 4 s grace period.
    loaded.dismissSplashScreen();
    expect(text("timer-display")).toBe("12.0s");
    vi.advanceTimersByTime(2_000);
    expect(text("timer-display")).toBe("10.0s");
    vi.advanceTimersByTime(10_100);
    expect(text("timer-display")).toBe("Grace 4s");
    vi.advanceTimersByTime(3_000);
    expect(text("timer-display")).toBe("Grace 1s");
    expect(text("match-text")).not.toMatch(/Time's Up/);
    vi.advanceTimersByTime(1_100);
    expect(text("timer-display")).toBe("0.0s");
    expect(text("match-text")).toBe("Time's Up (Solve for 500 pts)");
    // A problem with no limit of its own: the bank's defaultTimeLimit (never the previous problem's).
    loaded.loadProblem(1);
    expect(text("timer-display")).toBe("30.0s");
    vi.advanceTimersByTime(1_000);
    expect(text("timer-display")).toBe("29.0s");

    // The flagged problem is never dealt in Fragments mode, and says why.
    loaded.loadProblem(2);
    expect(text("problem-hint-label")).toBe("Wrong pieces");
    loaded.setMode("fragments");
    expect(loaded.assembly.fragments).toHaveLength(0);
    expect(text("fragment-notice")).toBe(
      "The question bank's fragments for Wrong pieces cannot be used: its fragments cannot be assembled into CCO: the fragments have too few C atoms for the target. Switch to Draw mode to solve it."
    );
  });

  it("carries a late tick's overflow past the countdown into the grace period, and expires when it spans both", async () => {
    const loaded = mount(async () => BANK);
    await loaded.bankLoaded;
    let lag = 0;
    const now = performance.now.bind(performance);
    const spy = vi.spyOn(performance, "now").mockImplementation(() => now() + lag);
    try {
      loaded.dismissSplashScreen();
      vi.advanceTimersByTime(11_000);
      expect(text("timer-display")).toBe("1.0s");
      // One tick arriving 3 s late (3.1 s of time): 1 s of countdown, then 2.1 s out of the 4 s grace.
      lag += 3_000;
      vi.advanceTimersByTime(100);
      expect(text("timer-display")).toBe("Grace 2s");
      expect(text("match-text")).not.toMatch(/Time's Up/);
      loaded.loadProblem(0);
      vi.advanceTimersByTime(11_000);
      expect(text("timer-display")).toBe("1.0s");
      // One tick spanning the rest of the countdown and the whole grace period: the time is up.
      lag += 10_000;
      vi.advanceTimersByTime(100);
      expect(text("match-text")).toBe("Time's Up (Solve for 500 pts)");
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps the built-in bank when there is no structures.js, and says so when one cannot be read", async () => {
    const none = mount(async () => null);
    await none.bankLoaded;
    expect(text("problem-counter")).toBe("Problem 1 / 12");
    expect(document.getElementById("options-loaded-file")!.hidden).toBe(true);
    expect(hidden("bank-notice")).toBe(true);
    none.dispose();

    const failing = mount(async () => {
      throw new TypeError("Failed to fetch");
    });
    await failing.bankLoaded;
    expect(text("problem-counter")).toBe("Problem 1 / 12");
    expect(hidden("bank-notice")).toBe(true);
    failing.dispose();

    const broken = mount(async () => `window.NMR_STRUCTURES = { levels: [{ title: "x", problems: [{ name: "x", smiles: alert(1) }] }] };`);
    await broken.bankLoaded;
    expect(text("problem-counter")).toBe("Problem 1 / 12");
    expect(text("bank-notice-title")).toBe("structures.js beside the page could not be loaded; the built-in problems are used.");
    expect(text("bank-notice-list")).toMatch(/unexpected 'alert'/);
  });

  it("never replaces a bank the player loaded meanwhile", async () => {
    let release!: (text: string) => void;
    const loaded = mount(() => new Promise<string>(resolve => {
      release = resolve;
    }));
    const input = document.getElementById("structures-file-input") as HTMLInputElement;
    Object.defineProperty(input, "files", { configurable: true, value: [new File([`const LEVELS = [{ title: "Mine", problems: [{ name: "Ethanol", smiles: "CCO" }] }];`], "mine.js")] });
    input.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(text("options-loaded-file")).toBe("Loaded: mine.js"));
    release(BANK);
    await loaded.bankLoaded;
    expect(text("options-loaded-file")).toBe("Loaded: mine.js");
    expect(text("problem-counter")).toBe("Problem 1 / 1");
  });

  /** The canvas's box follows the panel's height (his 32 px header and the border). */
  const sizeCanvas = (width: number, baseHeight: number) => {
    const canvas = document.getElementById("nmr-canvas")!;
    const panel = document.getElementById("spectrum-panel")!;
    vi.spyOn(canvas, "getBoundingClientRect").mockImplementation(() => {
      const height = (Number.parseFloat(panel.style.height) || baseHeight) - 34;
      return { left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}) };
    });
    return canvas;
  };
  const move = (target: EventTarget, type: string, x: number, y: number) => target.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }));
  const solveEthylAcetate = (loaded: MarkGame) =>
    (loaded.surface as FakeDrawSurface).commit(drawnDocument(["C", "C", "O", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 2], [3, 5, 1]]));

  it("solved: grows the panel and shows ChemDraft's answer with the predictor's assignments, his pills and hover readout", async () => {
    const loaded = mount(async () => null, { context2d: true });
    await loaded.bankLoaded;
    const canvas = sizeCanvas(900, 315);
    loaded.dismissSplashScreen();
    await settle();
    const panel = document.getElementById("spectrum-panel")!;
    expect(panel.style.height).toBe("");
    expect(hidden("spectrum-structure")).toBe(true);

    move(canvas, "click", 400, 200);
    expect(document.querySelector<HTMLElement>('[aria-labelledby="peak-explanation-heading"]')!.hidden).toBe(true);
    solveEthylAcetate(loaded);
    expect(text("match-text")).toBe("Matched!");
    // His Next Problem button follows the card after 450 ms.
    expect(hidden("next-problem-cta-wrap")).toBe(true);
    await vi.advanceTimersByTimeAsync(449);
    expect(hidden("next-problem-cta-wrap")).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(hidden("next-problem-cta-wrap")).toBe(false);
    // The student's prediction lands and shows for a beat, then the merge (650 ms), then the expansion
    // (580 ms) from his 315 px panel.
    await vi.advanceTimersByTimeAsync(150 + SOLVE_PREDICTION_BEAT_MS);
    expect(hidden("spectrum-structure")).toBe(true);
    await vi.advanceTimersByTimeAsync(800);
    expect(Number.parseFloat(panel.style.height)).toBeGreaterThan(315 + 94);
    const card = document.getElementById("spectrum-structure")!;
    expect(card.classList.contains("hidden")).toBe(false);
    expect(Number(card.style.opacity)).toBe(1);
    expect(card.textContent).toContain("✓ Ethyl Acetate — ¹H Peak Assignments");
    expect(card.textContent).toContain("Hover a proton label or peak to highlight");
    // ChemDraft's drawing of the answer (export-engine SVG), its CH3 and CH2 labels shown as on his card.
    const molecule = card.querySelector("[data-role='answer-molecule'] svg");
    expect(molecule).not.toBeNull();
    expect(molecule!.textContent).toContain("CH");
    // One pill on each atom the predictor tied a peak to, none for the peak tied to nothing.
    const badges = [...card.querySelectorAll("g[data-atom]")].map(group => [group.getAttribute("data-atom"), group.textContent]);
    expect(badges.sort()).toEqual([["0", "Hc"], ["1", "Ha"], ["5", "Hb"]]);
    expect([...card.querySelectorAll("text[data-multiplet]")].map(line => line.textContent)).toEqual([
      "Ha: ≈4.12 ppm (2H, q)", "Hb: 2.05 ppm (3H, s)", "Hc: 1.26 ppm (3H, t)"
    ]);
    const readout = document.getElementById("hover-ppm-readout")!;
    expect(readout.getAttribute("aria-live")).toBe("polite");
    expect(readout.classList.contains("hidden")).toBe(false);
    canvas.focus();
    const key = (value: string) => canvas.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true }));
    key("ArrowLeft");
    expect(readout.textContent).toContain("Hc:");
    key("Enter");
    expect(document.activeElement?.textContent).toBe("Close");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.activeElement).toBe(canvas);
    key("ArrowRight");
    expect(readout.textContent).toContain("Ha:");
    // The card ends above the divider: it never covers the spectrum.
    const cardRect = card.querySelector("svg rect")!;
    const height = canvas.getBoundingClientRect().height;
    expect(Number(cardRect.getAttribute("y")) + Number(cardRect.getAttribute("height"))).toBeLessThanOrEqual(height * 0.64 - 4 + 1e-6);

    // His pills over the peaks, laid out by the page's own code on the canvas: read back from what it drew.
    canvas2d!.reset();
    move(canvas, "pointermove", 2, 2);
    const pillTexts = canvas2d!.calls.filter(call => call.name === "fillText" && /^H[a-z]+ · \d+H \(/.test(String(call.args[0])));
    expect(pillTexts.map(call => call.args[0]).sort()).toEqual(["Ha · 2H (q)", "Hb · 3H (s)", "Hc · 3H (t)"]);
    const pillBoxes = canvas2d!.calls.filter(call => call.name === "roundRect" && call.args[3] === 18).map(call => call.args.slice(0, 4) as number[]);
    expect(pillBoxes).toHaveLength(3);
    for (let a = 0; a < pillBoxes.length; a++) {
      for (let b = a + 1; b < pillBoxes.length; b++) {
        const [ax, ay, aw, ah] = pillBoxes[a];
        const [bx, by, bw, bh] = pillBoxes[b];
        expect(ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah).toBe(false);
      }
      expect(pillBoxes[a][1]).toBeGreaterThan(height * 0.64);
    }
    // Hovering a spectrum pill reads its peak out.
    const hb = pillTexts.find(call => call.args[0] === "Hb · 3H (s)")!;
    move(canvas, "click", Number(hb.args[1]), Number(hb.args[2]));
    const explanation = document.querySelector<HTMLElement>('[aria-labelledby="peak-explanation-heading"]')!;
    expect(explanation.hidden).toBe(false);
    expect(explanation.textContent).toContain("Predicted Hb:");
    expect(card.querySelector("g[data-atom='5'] circle")).not.toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(explanation.hidden).toBe(true);
    move(canvas, "pointermove", Number(hb.args[1]), Number(hb.args[2]));
    expect(text("hover-ppm-readout")).toBe("Hb: δ 2.05 ppm (3H, s)");

    // Hovering a structure pill reads its peak out and highlights it.
    const rect = card.querySelector("g[data-atom='5'] rect")!;
    const x = Number(rect.getAttribute("x")) + Number(rect.getAttribute("width")) / 2;
    const y = Number(rect.getAttribute("y")) + Number(rect.getAttribute("height")) / 2;
    move(canvas, "pointermove", x, y);
    expect(text("hover-ppm-readout")).toBe("Hb: δ 2.05 ppm (3H, s)");
    expect(card.querySelector("g[data-atom='5'] rect")!.getAttribute("fill")).toBe("#2563eb");
    // Near the unassigned peak (1.10 ppm) in the lower track, within 0.22 ppm of Hc (1.26): the nearest peak
    // is the unassigned one, so a plain ppm readout, never its neighbour's assignment.
    const xAt = (ppm: number) => 24 + (12 - ppm) / 12 * (900 - 48);
    move(canvas, "pointermove", xAt(1.05), height - 30);
    expect(text("hover-ppm-readout")).toBe("δ 1.05 ppm");
    move(canvas, "pointermove", xAt(1.3), height - 30);
    expect(text("hover-ppm-readout")).toBe("Hc: δ 1.26 ppm (3H, t)");
    canvas.dispatchEvent(new MouseEvent("pointerleave"));
    expect(text("hover-ppm-readout")).toBe("Hover spectrum for δ (ppm)");

    // Unsolving puts the panel and the card back.
    (loaded.surface as FakeDrawSurface).commit(drawnDocument(["C", "C"], [[0, 1, 1]]));
    expect(panel.style.height).toBe("");
    expect(hidden("spectrum-structure")).toBe(true);
  });

  it("shows the structure without letters when the predictor's reading of the target is not the game's, atom for atom", async () => {
    // The readback with the two carbons of the ethyl group swapped: same elements, other bonds.
    const swapped = () => {
      const readback = predictorReadback("CCOC(=O)C");
      const swap = (index: number) => (index === 0 ? 1 : index === 1 ? 0 : index);
      return { atoms: readback.atoms.map((atom, index) => ({ ...readback.atoms[swap(index)], index })), bonds: readback.bonds.map(bond => ({ ...bond, from: swap(bond.from), to: swap(bond.to) })) };
    };
    const loaded = mount(async () => null, { readback: swapped });
    await loaded.bankLoaded;
    sizeCanvas(900, 315);
    loaded.dismissSplashScreen();
    await settle();
    solveEthylAcetate(loaded);
    await vi.advanceTimersByTimeAsync(1_400);
    const card = document.getElementById("spectrum-structure")!;
    expect(card.classList.contains("hidden")).toBe(false);
    expect(card.querySelector("[data-role='answer-molecule'] svg")).not.toBeNull();
    expect(card.querySelectorAll("g[data-atom]")).toHaveLength(0);
    expect(card.querySelectorAll("text[data-multiplet]")).toHaveLength(0);
    expect(card.textContent).toContain("Peak letters not shown");
  });

  it("hides the card, never covering the spectrum, when the panel is too short for it", async () => {
    const loaded = mount(async () => null, { context2d: true });
    await loaded.bankLoaded;
    // A canvas of 106 px (the squeezed Fragments panel at 375 x 667 with the congratulations card).
    const canvas = document.getElementById("nmr-canvas")!;
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 351, height: 106, right: 351, bottom: 106, x: 0, y: 0, toJSON: () => ({}) });
    loaded.dismissSplashScreen();
    await settle();
    solveEthylAcetate(loaded);
    canvas2d!.reset();
    await vi.advanceTimersByTimeAsync(1_400);
    expect(hidden("spectrum-structure")).toBe(true);
    // Every trace point the renderer drew is inside the canvas: no negative peak heights.
    const ys = canvas2d!.calls.filter(call => call.name === "lineTo").map(call => Number(call.args[1]));
    expect(ys.length).toBeGreaterThan(0);
    expect(ys.reduce((low, y) => Math.min(low, y), Infinity)).toBeGreaterThanOrEqual(0);
    expect(ys.reduce((high, y) => Math.max(high, y), -Infinity)).toBeLessThanOrEqual(106);
  });

  it("deals structures.js's first problem before the first clock starts (his boot order), waiting a bounded time for it", async () => {
    let release!: (text: string) => void;
    const loaded = mount(() => new Promise<string>(resolve => {
      release = resolve;
    }));
    // Start Now while structures.js is still being read: the splash stays and no clock runs.
    loaded.dismissSplashScreen();
    expect(document.getElementById("splash-screen")!.dataset.dismissed).toBeUndefined();
    vi.advanceTimersByTime(2_000);
    expect(text("timer-display")).toBe("20.0s");
    release(BANK);
    await loaded.bankLoaded;
    await settle();
    expect(document.getElementById("splash-screen")!.dataset.dismissed).toBe("true");
    expect(text("problem-counter")).toBe("Problem 1 / 3");
    expect(text("timer-display")).toBe("12.0s");
    vi.advanceTimersByTime(1_000);
    expect(text("timer-display")).toBe("11.0s");
    loaded.dispose();

    // A file that never arrives holds the start no longer than BANK_WAIT_MS: then the built-in bank plays.
    const stuck = mount(() => new Promise<string>(() => undefined));
    stuck.dismissSplashScreen();
    vi.advanceTimersByTime(4_900);
    expect(document.getElementById("splash-screen")!.dataset.dismissed).toBeUndefined();
    vi.advanceTimersByTime(100);
    expect(document.getElementById("splash-screen")!.dataset.dismissed).toBe("true");
    vi.advanceTimersByTime(1_000);
    expect(text("timer-display")).toBe("19.0s");
  });

  it("says so when structures.js is too large to read, and keeps the built-in bank", async () => {
    const loaded = mount(async () => {
      throw new StructuresFileError("structures.js is 3.0 MB, larger than the 2 MB a question bank may be; it was not read");
    });
    await loaded.bankLoaded;
    expect(text("problem-counter")).toBe("Problem 1 / 12");
    expect(text("bank-notice-title")).toBe("structures.js beside the page could not be loaded; the built-in problems are used.");
    expect(text("bank-notice-list")).toMatch(/larger than the 2 MB/);
    // The notice list scrolls within a real height limit.
    const list = document.getElementById("bank-notice-list")!;
    expect(list.style.maxHeight).not.toBe("");
    expect(list.classList.contains("overflow-y-auto")).toBe(true);
  });

  it("auto-fills a matched assembly's open valences with its hydrogen fragments, then celebrates (his 380 ms)", async () => {
    const loaded = mount(async () => BANK);
    await loaded.bankLoaded;
    loaded.dismissSplashScreen();
    loaded.loadProblem(1);
    loaded.setMode("fragments");
    expect(loaded.assembly.fragments.map(fragment => fragment.smiles)).toEqual(["C(*)(*)*", "C(*)(*)*", "[H]*", "[H]*", "[H]*", "[H]*"]);
    vi.advanceTimersByTime(6_000);
    const timeLeft = text("timer-display");
    expect(loaded.assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" })).toBe(true);
    loaded.refresh();
    expect(text("match-text")).toBe("Spectrum Matched!");
    // Every open valence of the ethane now carries an H fragment; the clock stopped at the match.
    expect([...loaded.assembly.cluster(0)].sort()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(loaded.assembly.openValencesOnCurrent()).toBe(0);
    expect(hidden("congrats-overlay")).toBe(true);
    vi.advanceTimersByTime(379);
    expect(hidden("congrats-overlay")).toBe(true);
    vi.advanceTimersByTime(1);
    expect(hidden("congrats-overlay")).toBe(false);
    expect(text("timer-display")).toBe(timeLeft);
    expect(text("drawn-formula")).toBe("C2H6");
    // Undo goes back to before the join that matched, H fragments and all.
    (document.getElementById("btn-frag-undo") as HTMLButtonElement).click();
    expect(loaded.assembly.cluster(0).size).toBe(1);
    expect(text("match-text")).toBe("In Progress");
  });

  it("fetches ./structures.js beside the page; a missing file or an HTML fallback page is no bank", async () => {
    const respond = (body: string, init: ResponseInit) => vi.spyOn(window, "fetch").mockResolvedValue(new Response(body, init));
    const asked = respond(BANK, { status: 200, headers: { "content-type": "text/javascript" } });
    expect(await fetchBankText(window)()).toBe(BANK);
    expect(String(asked.mock.calls[0][0])).toBe(new URL("./structures.js", document.baseURI).href);
    vi.restoreAllMocks();
    respond("Not found", { status: 404 });
    expect(await fetchBankText(window)()).toBeNull();
    vi.restoreAllMocks();
    respond("<!doctype html><html></html>", { status: 200, headers: { "content-type": "text/html" } });
    expect(await fetchBankText(window)()).toBeNull();
    vi.restoreAllMocks();
    respond("  <html></html>", { status: 200 });
    expect(await fetchBankText(window)()).toBeNull();
    // Too large by its Content-Length (bytes, up to 4 a character for UTF-8): refused before its body is read.
    vi.restoreAllMocks();
    const body = new Response("x", { status: 200, headers: { "content-type": "text/javascript", "content-length": "9000000" } });
    const text = vi.spyOn(body, "text");
    vi.spyOn(window, "fetch").mockResolvedValue(body);
    await expect(fetchBankText(window)()).rejects.toThrow(/9\.0 MB, larger than the 8 MB/);
    expect(text).not.toHaveBeenCalled();
    // 3 MB of bytes may be under 2 million characters (accented names): read, and judged by its characters.
    vi.restoreAllMocks();
    respond(BANK, { status: 200, headers: { "content-type": "text/javascript", "content-length": "3000000" } });
    expect(await fetchBankText(window)()).toBe(BANK);
    vi.restoreAllMocks();
    respond("x".repeat(2_000_001), { status: 200, headers: { "content-type": "text/javascript" } });
    await expect(fetchBankText(window)()).rejects.toThrow(/2\.0 million characters, more than the 2 million/);
  });
});
