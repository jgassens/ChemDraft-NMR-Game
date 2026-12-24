// @vitest-environment jsdom
/**
 * The page's side of a bounded bank load: a target the loader had no time to read is read before it is
 * dealt, and a refused one is skipped with a notice, never dealt (the built-in bank plays when none can be);
 * and Start Now while ./structures.js is read says it is waiting, and abandons the read when pressed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TUTORIAL_SEEN_KEY } from "./tutorial";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, type MarkGame } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import type { MarkPredictor } from "./predictor";
import { FakeDrawSurface } from "./testSurface";

// The page reads banks with no time to spare: every target is left for the deal.
vi.mock("./structuresFile", async importOriginal => {
  const actual = await importOriginal<typeof import("./structuresFile")>();
  return {
    ...actual,
    parseStructuresFile: (source: string, bounds: Parameters<typeof actual.parseStructuresFile>[1] = {}) =>
      actual.parseStructuresFile(source, { ...bounds, checkMs: 0 })
  };
});

const text = (id: string) => document.getElementById(id)?.textContent?.trim();
const bankOf = (problems: readonly [string, string][]) =>
  JSON.stringify({ levels: [{ title: "L", problems: problems.map(([name, smiles]) => ({ name, smiles, hint: name })) }] });
const BUILT_IN_COUNTER = "Problem 1 / 12";

beforeEach(() => localStorage.setItem(TUTORIAL_SEEN_KEY, "1"));

describe("loading a bank whose targets are read when dealt", () => {
  let game: MarkGame | undefined;

  const mount = (loadBankText: (signal?: AbortSignal) => Promise<string | null>) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    const predictor: MarkPredictor = {
      predict: async () => ({ result: fakeResult([{ nucleus: "1H", peaks: [{ ppm: 1, nH: 3, multiplicity: "s" }] }]), atomIds: [] }),
      close: () => undefined
    };
    game = mountMarkGame(document, {
      createDrawSurface: () => new FakeDrawSurface(), createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false, loadBankText
    });
    return game;
  };

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("reads each target before it is dealt and skips a refused one, either way, with a notice", async () => {
    const loaded = mount(async () => bankOf([["Radical", "O=[N]=O"], ["Ethane", "CC"], ["Nitrite", "O=[N]=O"], ["Propane", "CCC"]]));
    await loaded.bankLoaded;
    // Problem 1 cannot be read: problem 2 is dealt in its place.
    expect(text("problem-counter")).toBe("Problem 2 / 4");
    expect(text("problem-hint-label")).toBe("Ethane");
    expect(text("bank-notice-list")).toMatch(/Level 1, problem 1 \(Radical\): its target SMILES O=\[N\]=O cannot be read \(.*\); skipped\./);
    // Next skips problem 3; Previous from 4 skips it too, backwards.
    (document.getElementById("btn-next-problem") as HTMLButtonElement).click();
    expect(text("problem-counter")).toBe("Problem 4 / 4");
    expect(text("bank-notice-list")).toMatch(/problem 3 \(Nitrite\).*skipped\./);
    (document.getElementById("btn-prev-problem") as HTMLButtonElement).click();
    expect(text("problem-counter")).toBe("Problem 2 / 4");
    // Asked for by number, a refused problem is never dealt either.
    loaded.loadProblem(0);
    expect(text("problem-hint-label")).toBe("Ethane");
    // Each refusal is noted once.
    expect(document.querySelectorAll("#bank-notice-list li")).toHaveLength(3);
  });

  it("names a problem by its place in the file, as the loader does, and keeps the deal's fragment notices", async () => {
    const source = JSON.stringify({ levels: [{ title: "L", problems: [
      { name: "", smiles: "CC" },
      { name: "Radical", smiles: "O=[N]=O" },
      { name: "Ethane", smiles: "CC", fragments: [{ smiles: "C(*)(*)*", formula: "CH2" }, { smiles: "C(*)(*)*", openValencies: 2 }] }
    ] }] });
    const loaded = mount(async () => source);
    await loaded.bankLoaded;
    expect(text("problem-hint-label")).toBe("Ethane");
    const lines = [...document.querySelectorAll("#bank-notice-list li")].map(item => item.textContent);
    // The name-less problem 1 was left out when the file was read; Radical is still the file's problem 2.
    expect(lines).toContain("Level 1, problem 1: no name; left out.");
    expect(lines.some(line => /^Level 1, problem 2 \(Radical\): its target SMILES O=\[N\]=O cannot be read \(.*\); skipped\.$/.test(line ?? ""))).toBe(true);
    // Ethane's fragments were read as it was dealt: what they say of themselves is checked then.
    expect(lines).toContain("Level 1, problem 3 (Ethane): fragment 1 (C(*)(*)*) says formula CH2; its SMILES gives CH, which is what is used.");
    expect(lines).toContain("Level 1, problem 3 (Ethane): fragment 2 (C(*)(*)*) says 2 open valencies; its SMILES has 3, which is what is used.");
  });

  it("falls back to the built-in bank when no target of the file can be read", async () => {
    const loaded = mount(async () => bankOf([["Radical", "O=[N]=O"], ["Nitrite", "O=[N]=O"]]));
    await loaded.bankLoaded;
    expect(text("problem-counter")).toBe(BUILT_IN_COUNTER);
    expect(document.getElementById("options-loaded-file")!.hidden).toBe(true);
    expect(text("bank-notice-title")).toBe("structures.js: none of its problems can be played; the built-in problems are used.");
    expect(document.querySelectorAll("#bank-notice-list li")).toHaveLength(2 + 1);
  });

  it("says it is loading puzzles while structures.js is read; Start Now abandons the read and starts the built-in bank", async () => {
    let signal: AbortSignal | undefined;
    let release!: (text: string) => void;
    const loaded = mount(received => {
      signal = received;
      return new Promise<string>(resolve => {
        release = resolve;
      });
    });
    const button = document.getElementById("btn-skip-splash")!;
    expect(button.textContent).toBe("Loading puzzles… Skip →");
    expect(button.getAttribute("aria-busy")).toBe("true");
    button.click();
    expect(signal?.aborted).toBe(true);
    expect(document.getElementById("splash-screen")!.dataset.dismissed).toBe("true");
    expect(button.textContent).toBe("Start Now →");
    expect(button.hasAttribute("aria-busy")).toBe(false);
    expect(text("problem-counter")).toBe(BUILT_IN_COUNTER);
    const before = text("timer-display");
    vi.advanceTimersByTime(1_000);
    expect(text("timer-display")).not.toBe(before);
    // The file arriving after all is not applied.
    release(bankOf([["Ethane", "CC"]]));
    await loaded.bankLoaded;
    expect(text("problem-counter")).toBe(BUILT_IN_COUNTER);
    expect(document.getElementById("options-loaded-file")!.hidden).toBe(true);
  });

  it("puts the button back once structures.js has been read", async () => {
    const loaded = mount(async () => bankOf([["Ethane", "CC"]]));
    expect(document.getElementById("btn-skip-splash")!.textContent).toBe("Loading puzzles… Skip →");
    await loaded.bankLoaded;
    expect(document.getElementById("btn-skip-splash")!.textContent).toBe("Start Now →");
    expect(text("problem-counter")).toBe("Problem 1 / 1");
  });
});
