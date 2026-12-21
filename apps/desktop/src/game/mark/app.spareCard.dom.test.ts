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

const CH3 = { smiles: "C*", formula: "CH3", openValencies: 1 };
const CH2 = { smiles: "C(*)*", formula: "CH2", openValencies: 2 };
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
  });

  async function mount(source: string): Promise<MarkGame> {
    localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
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
});
