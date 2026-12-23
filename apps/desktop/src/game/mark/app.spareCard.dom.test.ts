// @vitest-environment jsdom
/**
 * A deal whose answer leaves a card unused says so at once, in the deal notice: "Not every card is needed for
 * this molecule." It is known from the cards and the target (dealHasSpareCard), never from the player's moves,
 * and it is absent when every card is needed and cleared by the next problem. Scoring and the end-of-problem
 * text are not touched.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, SPARE_CARD_NOTICE, type MarkGame } from "./app";
import { checkBeforeDeal } from "./fragmentCheck";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import type { MarkPredictor } from "./predictor";
import { FakeDrawSurface } from "./testSurface";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

vi.mock("./fragmentCheck", async importOriginal => {
  const actual = await importOriginal<typeof import("./fragmentCheck")>();
  return { ...actual, checkBeforeDeal: vi.fn(actual.checkBeforeDeal) };
});

vi.mock("./structuresFile", async importOriginal => {
  const actual = await importOriginal<typeof import("./structuresFile")>();
  return {
    ...actual,
    parseStructuresFile: (source: string, bounds: Parameters<typeof actual.parseStructuresFile>[1] = {}) =>
      actual.parseStructuresFile(source, { ...bounds, checkMs: 0 })
  };
});

const CH3 = { smiles: "C*", formula: "CH3", openValencies: 1 };
const CH2 = { smiles: "C(*)*", formula: "CH2", openValencies: 2 };
const HYDROGEN = { smiles: "[H]*", formula: "H", openValencies: 1 };
const originalSize = { width: window.innerWidth, height: window.innerHeight };
const bank = (...problems: [string, string, object[]][]) => JSON.stringify({
  levels: [{ title: "L", problems: problems.map(([name, smiles, fragments]) => ({ name, smiles, hint: name, fragments })) }]
});
/** Ethane from two methyls (every card needed); Ethane with a spare CH2 card; Propane with a spare methyl. */
const SOURCE = bank(
  ["Needed", "CC", [CH3, CH3]],
  ["Spare", "CC", [CH3, CH3, CH2]],
  ["Spare again", "CCC", [CH3, CH2, CH3, CH3]],
  ["All needed", "CCC", [CH3, CH2, CH3]]
);
const noticeOf = () => {
  const element = document.getElementById("fragment-notice")!;
  return element.classList.contains("hidden") ? null : element.textContent;
};

describe("the spare-card notice", () => {
  let game: MarkGame | undefined;

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
    localStorage.clear();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalSize.width });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: originalSize.height });
  });

  async function mount(source: string, viewport?: readonly [number, number]): Promise<MarkGame> {
    localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
    if (viewport) {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: viewport[0] });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: viewport[1] });
    }
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    if (viewport) {
      const workspace = document.getElementById("workspace-container")!;
      Object.defineProperty(workspace, "clientWidth", { configurable: true, get: () => window.innerWidth });
      Object.defineProperty(workspace, "clientHeight", { configurable: true, get: () => window.innerHeight - 44 });
    }
    const predictor: MarkPredictor = {
      predict: async () => ({ result: fakeResult([{ nucleus: "1H", peaks: [{ ppm: 1, nH: 6, multiplicity: "s" }] }]), atomIds: [] }),
      close: () => undefined
    };
    const mounted = mountMarkGame(document, {
      createDrawSurface: () => new FakeDrawSurface(), createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false,
      loadBankText: async () => source
    });
    await mounted.bankLoaded;
    mounted.dismissSplashScreen();
    return mounted;
  }
  const next = () => (document.getElementById("btn-next-problem") as HTMLButtonElement).click();

  it("is absent when every card is needed, shown when one is spare, and follows the next problem", async () => {
    game = await mount(SOURCE);
    expect(document.getElementById("problem-hint-label")!.textContent).toBe("Needed");
    expect(game.assembly.fragments).toHaveLength(2);
    expect(noticeOf()).toBeNull();

    next();
    expect(document.getElementById("problem-hint-label")!.textContent).toBe("Spare");
    expect(game.assembly.fragments).toHaveLength(3);
    expect(noticeOf()).toBe(SPARE_CARD_NOTICE);
    expect(SPARE_CARD_NOTICE).toBe("Not every card is needed for this molecule.");

    next();
    expect(document.getElementById("problem-hint-label")!.textContent).toBe("Spare again");
    expect(noticeOf()).toBe(SPARE_CARD_NOTICE);

    next();
    expect(document.getElementById("problem-hint-label")!.textContent).toBe("All needed");
    expect(game.assembly.fragments).toHaveLength(3);
    expect(noticeOf()).toBeNull();
  });

  it("is told at deal time, before any move, and not from the player's moves", async () => {
    game = await mount(SOURCE);
    next();
    expect(game.assembly.untouched).toBe(true);
    expect(game.assembly.current).toBeNull();
    expect(noticeOf()).toBe(SPARE_CARD_NOTICE);
  });

  it("is dealt afresh with the problem: a spare first problem of a loaded file shows it, and a file without one clears it", async () => {
    game = await mount(bank(["Spare", "CC", [CH3, CH3, CH2]]));
    expect(noticeOf()).toBe(SPARE_CARD_NOTICE);
    game.dispose();
    document.body.innerHTML = "";
    game = await mount(bank(["Needed", "CC", [CH3, CH3]]));
    expect(noticeOf()).toBeNull();
  });

  it("is not kept from the one before when the problem is dealt again", async () => {
    game = await mount(SOURCE);
    next();
    expect(noticeOf()).toBe(SPARE_CARD_NOTICE);
    game.loadProblem(0);
    expect(noticeOf()).toBeNull();
  });

  it.each([
    ["joined to complete the answer", [{ smiles: "CC*" }, HYDROGEN]],
    ["auto-filled after the answer is joined", [CH2, CH3, HYDROGEN]]
  ] as const)("never counts a hydrogen card as spare: %s", async (_label, fragments) => {
    game = await mount(bank(["Ethane", "CC", [...fragments]]));
    expect(noticeOf()).toBeNull();
    expect(game.assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" })).toBe(true);
    game.refresh();
    expect(game.assembly.unusedFragments()).toBe(0);
    (document.getElementById("debug-mode-checkbox") as HTMLInputElement).click();
    expect(document.getElementById("debug-match-reason")!.textContent).toBe("100% Match!");
  });

  it("is absent when the deal-time check is undecided", async () => {
    game = await mount(SOURCE);
    vi.mocked(checkBeforeDeal).mockReturnValueOnce({ status: "undecided" });
    next();
    expect(game.assembly.fragments).toHaveLength(3);
    expect(noticeOf()).toBeNull();
  });

  /** The fragment notice measures 320 x 40 while shown, so that showing the line costs a short sideways board its room. */
  function measureNotice(): void {
    const element = document.getElementById("fragment-notice")!;
    Object.defineProperty(element, "offsetWidth", { configurable: true, get: () => element.classList.contains("hidden") ? 0 : 320 });
    Object.defineProperty(element, "offsetHeight", { configurable: true, get: () => element.classList.contains("hidden") ? 0 : 40 });
  }
  function resize(width: number, height: number): void {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
    window.dispatchEvent(new Event("resize"));
  }
  const ETHANE_SPARE = bank(["Spare", "CC", [CH3, CH3, CH2]]);

  it("comes back when a phone turned sideways is turned upright again, the player's joins untouched", async () => {
    game = await mount(ETHANE_SPARE, [390, 844]);
    measureNotice();
    expect(noticeOf()).toBe(SPARE_CARD_NOTICE);
    expect(game.assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 2, portId: "port-2-0" })).toBe(true);
    game.refresh();
    const joined = game.assembly.structureGraph();

    resize(844, 390);
    expect(noticeOf()).toBeNull();
    game.refresh();
    expect(noticeOf()).toBeNull();

    resize(390, 844);
    expect(noticeOf()).toBe(SPARE_CARD_NOTICE);
    expect(game.assembly.currentHasJoin()).toBe(true);
    expect(game.assembly.structureGraph()).toEqual(joined);
  });

  it("is shown upright for a deal made sideways", async () => {
    game = await mount(bank(["Needed", "CC", [CH3, CH3]], ["Spare", "CC", [CH3, CH3, CH2]]), [390, 844]);
    measureNotice();
    resize(844, 390);
    next();
    expect(document.getElementById("problem-hint-label")!.textContent).toBe("Spare");
    expect(noticeOf()).toBeNull();
    resize(390, 844);
    expect(noticeOf()).toBe(SPARE_CARD_NOTICE);
  });

  it("comes back when a desktop window made short is made tall again", async () => {
    game = await mount(ETHANE_SPARE, [1280, 800]);
    measureNotice();
    expect(noticeOf()).toBe(SPARE_CARD_NOTICE);
    resize(940, 480);
    expect(noticeOf()).toBeNull();
    resize(1280, 800);
    expect(noticeOf()).toBe(SPARE_CARD_NOTICE);
  });

  it("is not inherited by a new problem without a spare card after it was hidden sideways", async () => {
    game = await mount(bank(["Spare", "CC", [CH3, CH3, CH2]], ["Needed", "CC", [CH3, CH3]]), [390, 844]);
    measureNotice();
    expect(noticeOf()).toBe(SPARE_CARD_NOTICE);
    resize(844, 390);
    expect(noticeOf()).toBeNull();
    next();
    expect(document.getElementById("problem-hint-label")!.textContent).toBe("Needed");
    resize(390, 844);
    expect(noticeOf()).toBeNull();
  });

  it("never reduces the board for the line on a 568 x 320 phone with a bank warning", async () => {
    game = await mount(bank(
      ["Needed", "CC", [CH3, CH3]],
      ["Spare", "CC", [CH3, CH3, CH2]]
    ), [568, 320]);
    const bankNotice = document.getElementById("bank-notice")!;
    const fragmentNotice = document.getElementById("fragment-notice")!;
    for (const [element, height] of [[bankNotice, 150], [fragmentNotice, 40]] as const) {
      Object.defineProperty(element, "offsetWidth", { configurable: true, get: () => element.classList.contains("hidden") ? 0 : 320 });
      Object.defineProperty(element, "offsetHeight", { configurable: true, get: () => element.classList.contains("hidden") ? 0 : height });
    }
    bankNotice.classList.remove("hidden");
    window.dispatchEvent(new Event("resize"));
    const viewport = document.getElementById("fragment-viewport")!;
    const before = parseFloat(viewport.style.height);
    expect(before).toBeGreaterThan(0);

    next();
    expect(parseFloat(viewport.style.height)).toBe(before);
    expect(noticeOf()).toBeNull();
    expect(bankNotice.classList.contains("hidden")).toBe(false);
  });
});
