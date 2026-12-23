// @vitest-environment jsdom
/**
 * The build area on the page: the options panel's switch and the window's width put Fragments' board in build mode
 * (from the deal, or mid-problem with nothing joined lost), never while a problem is solved or a card is dragged, and
 * as the tutorial shows the board; nothing is scored before the player's first action on the board, and a build piece
 * that already is the answer is scored by a tap. Played through pointer events, as the player plays it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { BUILD_AREA_DEAD_END_NOTICE, mountMarkGame, type MarkGame } from "./app";
import type { Box } from "./assembly";
import { BUILD_AREA_CHECK_PROMPT, BUILD_AREA_DROP_HINT, BUILD_AREA_JOIN_NOTICE } from "./buildArea";
import { CARRY_UNDO_LABEL } from "./fragmentsToDraw";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import { BUILD_AREA_STORAGE_KEY } from "./options";
import type { MarkPredictor } from "./predictor";
import { FakeDrawSurface } from "./testSurface";
import { BUILD_AREA_STEP_TEXT, FRAGMENTS_STEP_TEXT, TUTORIAL_SEEN_KEY } from "./tutorial";

vi.mock("./structuresFile", async importOriginal => {
  const actual = await importOriginal<typeof import("./structuresFile")>();
  return {
    ...actual,
    parseStructuresFile: (source: string, bounds: Parameters<typeof actual.parseStructuresFile>[1] = {}) =>
      actual.parseStructuresFile(source, { ...bounds, checkMs: 0 })
  };
});

/** Ethanol from C*, *C* and O* (the start card is C*), then methanol as one card that already is the answer. */
const BANK = JSON.stringify({ defaultTimeLimit: 60, levels: [{ title: "L", problems: [
  { name: "Ethanol", smiles: "CCO", hint: "an alcohol", fragments: [{ smiles: "C*" }, { smiles: "*C*" }, { smiles: "O*" }] },
  { name: "Methanol", smiles: "CO", hint: "one card", fragments: [{ smiles: "CO" }] }
] }] });

const element = (id: string) => document.getElementById(id)!;
const text = (id: string) => element(id).textContent?.trim();
const click = (id: string) => (element(id) as HTMLButtonElement).click();
const score = () => Number(text("score-display")!.replace(/,/g, ""));
const notice = () => (element("fragment-click-notice").classList.contains("hidden") ? null : element("fragment-click-notice").textContent);
const centre = (box: Box) => ({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 });
const resize = (width: number) => {
  window.innerWidth = width;
  window.dispatchEvent(new Event("resize"));
};
/** The options panel's switch, pressed as the player presses it. */
const toggleBuildArea = () => {
  click("btn-options");
  click("options-build");
  click("btn-options");
};
const tutorialStep = (step: number) => {
  click("btn-how-to-play");
  for (let i = 1; i < step; i++) click("tutorial-next");
  expect(text("tutorial-counter")).toBe(`Step ${step} of 9`);
};

describe("the build area on the page", () => {
  let game: MarkGame | undefined;
  let surface: FakeDrawSurface;
  let requests: number;
  const size = { width: window.innerWidth, height: window.innerHeight };

  const mount = async (on: boolean) => {
    if (on) localStorage.setItem(BUILD_AREA_STORAGE_KEY, "on");
    surface = new FakeDrawSurface();
    const predictor: MarkPredictor = {
      predict: async () => {
        requests++;
        return { result: fakeResult([]), atomIds: [] };
      },
      close: () => undefined
    };
    game = mountMarkGame(document, {
      createDrawSurface: () => surface, createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false, loadBankText: async () => BANK
    });
    await game.bankLoaded;
    game.dismissSplashScreen();
    game.setMode("fragments");
    expect(text("problem-hint-label")).toBe("an alcohol");
    return game;
  };

  const pointer = (target: EventTarget, type: string, point: { x: number; y: number }) => {
    const Ctor = (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
    const event = new Ctor(type, { clientX: point.x, clientY: point.y, bubbles: true, cancelable: true });
    Object.defineProperty(event, "pointerId", { value: 1 });
    target.dispatchEvent(event);
  };
  const viewport = () => element("fragment-viewport");
  const clickPort = (fragmentId: number, index: number) => {
    const fragment = game!.assembly.fragments[fragmentId];
    pointer(viewport(), "pointerdown", game!.assembly.portPosition({ fragmentId, portId: fragment.ports[index].id })!);
    pointer(window, "pointerup", game!.assembly.portPosition({ fragmentId, portId: fragment.ports[index].id }) ?? { x: 0, y: 0 });
  };
  /** A press on a card away from its open valences, and its release: a tap, or a drag to `to`. */
  const pressCard = (fragmentId: number, to?: { x: number; y: number }) => {
    const { assembly } = game!;
    const box = assembly.cardBox(assembly.cluster(fragmentId));
    const ports = assembly.fragments.flatMap(fragment => fragment.ports.filter(port => !port.connectedTo)
      .map(port => assembly.portPosition({ fragmentId: fragment.id, portId: port.id })!));
    const spots = [centre(box), { x: box.minX + 6, y: box.minY + 6 }, { x: box.maxX - 6, y: box.maxY - 6 }, { x: box.minX + 6, y: box.maxY - 6 }];
    const at = spots.find(spot => ports.every(port => Math.hypot(port.x - spot.x, port.y - spot.y) > 24) && assembly.hitTestCluster(spot.x, spot.y) === fragmentId)!;
    expect(at).toBeDefined();
    pointer(viewport(), "pointerdown", at);
    if (to) pointer(window, "pointermove", to);
    pointer(window, "pointerup", to ?? at);
  };

  beforeEach(() => {
    localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
    requests = 0;
    Object.assign(window, { innerWidth: 1280, innerHeight: 800 });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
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
    Object.assign(window, { innerWidth: size.width, innerHeight: size.height });
  });

  it("is on from the deal when chosen: the start card is the build piece, current and predicted, and nothing is scored", async () => {
    const { assembly } = await mount(true);
    expect(game!.buildAreaWanted()).toBe(true);
    expect(assembly.buildAnchor).toBe(0);
    expect(assembly.current).toBe(0);
    expect(assembly.awaitingFirstAction).toBe(true);
    expect(assembly.buildAreaZones()).not.toBeNull();
    expect(text("match-text")).toBe("In Progress");
    expect(viewport().getAttribute("aria-label")).toContain("Click a red * here, then a red * on a fragment.");
    await vi.advanceTimersByTimeAsync(0);
    // The build piece is predicted from the deal on.
    expect(requests).toBeGreaterThan(1);
  });

  it("solves a whole problem by pointer, after a refused tray join and a click on the build piece that joins, and scores it once", async () => {
    const { assembly } = await mount(true);
    // O* then *C*, both in the tray: refused, and *C*'s valence becomes the selected one.
    clickPort(2, 0);
    clickPort(1, 0);
    expect(assembly.hasJoinedBonds()).toBe(false);
    expect(notice()).toBe(BUILD_AREA_JOIN_NOTICE);
    // The build piece's valence finishes the join.
    clickPort(0, 0);
    expect(assembly.cluster(0)).toEqual(new Set([0, 1]));
    expect(notice()).toBeNull();
    expect(score()).toBe(0);
    clickPort(1, 1);
    clickPort(2, 0);
    expect(assembly.cluster(0)).toEqual(new Set([0, 1, 2]));
    expect(text("match-text")).toBe("Spectrum Matched!");
    const earned = score();
    expect(earned).toBeGreaterThan(500);
    // Undone and joined again: nothing more.
    click("btn-frag-undo");
    expect(text("match-text")).toBe("In Progress");
    clickPort(1, 1);
    clickPort(2, 0);
    expect(text("match-text")).toBe("Spectrum Matched!");
    expect(score()).toBe(earned);
  });

  it("scores a build piece that already is the answer only once it is tapped", async () => {
    const { assembly } = await mount(true);
    click("btn-next-problem");
    expect(text("problem-hint-label")).toBe("one card");
    expect(assembly.buildAnchor).toBe(0);
    expect(text("match-text")).toBe(BUILD_AREA_CHECK_PROMPT);
    expect(element("match-pill").getAttribute("aria-label")).toBe(BUILD_AREA_CHECK_PROMPT);
    expect(viewport().getAttribute("aria-label")).toContain(BUILD_AREA_CHECK_PROMPT);
    vi.advanceTimersByTime(3_000);
    expect(score()).toBe(0);
    expect(element("congrats-overlay").classList.contains("hidden")).toBe(true);
    expect(notice()).toBeNull();
    // A Reset deals it again, still unscored.
    click("btn-frag-reset");
    expect(text("match-text")).toBe(BUILD_AREA_CHECK_PROMPT);
    expect(score()).toBe(0);
    pressCard(0);
    expect(text("match-text")).toBe("Spectrum Matched!");
    expect(score()).toBeGreaterThan(500);
  });

  it("switches on and off mid-problem with a join, losing nothing and leaving the score and the timer alone", async () => {
    const { assembly } = await mount(false);
    expect(assembly.buildAnchor).toBeNull();
    clickPort(1, 0);
    clickPort(0, 0);
    expect(assembly.joinedBonds()).toHaveLength(1);
    vi.advanceTimersByTime(2_000);
    const timer = text("timer-display");
    toggleBuildArea();
    expect(assembly.buildAnchor).not.toBeNull();
    expect(assembly.cluster(assembly.buildAnchor!)).toEqual(new Set([0, 1]));
    expect(assembly.joinedBonds()).toHaveLength(1);
    expect(assembly.awaitingFirstAction).toBe(true);
    expect(text("timer-display")).toBe(timer);
    expect(score()).toBe(0);
    expect(text("match-text")).toBe("In Progress");
    toggleBuildArea();
    expect(assembly.buildAnchor).toBeNull();
    expect(assembly.joinedBonds()).toHaveLength(1);
    expect(assembly.currentCluster()).toEqual(new Set([0, 1]));
  });

  it("drops a selected valence and Break a Bond when the board switches", async () => {
    const { assembly } = await mount(false);
    clickPort(1, 0);
    clickPort(0, 0);
    click("btn-break-bond");
    expect(element("btn-break-bond").getAttribute("aria-pressed")).toBe("true");
    toggleBuildArea();
    expect(element("btn-break-bond").getAttribute("aria-pressed")).toBe("false");
    clickPort(2, 0);
    toggleBuildArea();
    // The O* chosen before the switch is no longer selected: the next valence clicked starts afresh.
    clickPort(1, 1);
    expect(assembly.cluster(1)).toEqual(new Set([0, 1]));
    expect(assembly.cluster(2)).toEqual(new Set([2]));
  });

  it("does not switch a solved board: it follows once an undo makes the problem unsolved, and at the next deal", async () => {
    const { assembly } = await mount(false);
    clickPort(0, 0);
    clickPort(1, 0);
    clickPort(1, 1);
    clickPort(2, 0);
    expect(text("match-text")).toBe("Spectrum Matched!");
    const earned = score();
    toggleBuildArea();
    expect(assembly.buildAnchor).toBeNull();
    expect(text("match-text")).toBe("Spectrum Matched!");
    click("btn-frag-undo");
    expect(assembly.buildAnchor).not.toBeNull();
    expect(text("match-text")).toBe("In Progress");
    expect(score()).toBe(earned);
    // Solved again in build mode, then switched off: the next deal follows.
    clickPort(1, 1);
    clickPort(2, 0);
    expect(text("match-text")).toBe("Spectrum Matched!");
    toggleBuildArea();
    expect(assembly.buildAnchor).not.toBeNull();
    click("btn-next-problem");
    expect(assembly.buildAnchor).toBeNull();
    expect(text("match-text")).not.toBe("Spectrum Matched!");
  });

  it("applies a switch made in Draw when Fragments is shown again", async () => {
    const { assembly } = await mount(false);
    game!.setMode("draw");
    toggleBuildArea();
    expect(assembly.buildAnchor).toBeNull();
    game!.setMode("fragments");
    expect(assembly.buildAnchor).toBe(0);
    expect(assembly.buildAreaZones()).not.toBeNull();
    game!.setMode("draw");
    toggleBuildArea();
    game!.setMode("fragments");
    expect(assembly.buildAnchor).toBeNull();
  });

  it("follows the window live: today's board under 1200 px, the build area again once wide", async () => {
    const { assembly } = await mount(true);
    clickPort(0, 0);
    clickPort(1, 0);
    resize(1100);
    expect(game!.buildAreaWanted()).toBe(false);
    expect(assembly.buildAnchor).toBeNull();
    expect(assembly.currentCluster()).toEqual(new Set([0, 1]));
    click("btn-options");
    expect((element("options-build") as HTMLButtonElement).disabled).toBe(true);
    expect(element("options-build-note").hidden).toBe(false);
    expect(element("options-build").getAttribute("aria-checked")).toBe("true");
    click("btn-options");
    resize(1300);
    expect(assembly.buildAnchor).not.toBeNull();
    expect(assembly.cluster(assembly.buildAnchor!)).toEqual(new Set([0, 1]));
    expect(score()).toBe(0);
  });

  it("lays the board out as the tutorial shows it, describes the board on screen, and scores nothing", async () => {
    const { assembly } = await mount(true);
    tutorialStep(6);
    expect(element("tutorial-content").textContent).toBe(BUILD_AREA_STEP_TEXT);
    resize(1100);
    expect(assembly.buildAnchor).toBeNull();
    expect(element("tutorial-content").textContent).toBe(FRAGMENTS_STEP_TEXT);
    click("tutorial-back");
    click("tutorial-back");
    click("tutorial-back");
    // Draw's page is shown: the board waits for Fragments' page.
    resize(1300);
    expect(assembly.buildAnchor).toBeNull();
    click("tutorial-next");
    click("tutorial-next");
    click("tutorial-next");
    expect(assembly.buildAnchor).toBe(0);
    expect(element("tutorial-content").textContent).toBe(BUILD_AREA_STEP_TEXT);
    click("tutorial-skip");
    expect(score()).toBe(0);
    expect(assembly.buildAnchor).toBe(0);
  });

  it("keeps a dragged tray card in the tray, with the hint, and never changes the current piece or the spectrum", async () => {
    const { assembly } = await mount(true);
    await vi.advanceTimersByTimeAsync(0);
    const asked = requests;
    const zones = assembly.buildAreaZones()!;
    pressCard(2, centre(zones.build));
    expect(notice()).toBe(BUILD_AREA_DROP_HINT);
    expect(assembly.current).toBe(0);
    expect(assembly.awaitingFirstAction).toBe(true);
    const box = assembly.cardBox(assembly.cluster(2));
    expect(box.maxX).toBeLessThanOrEqual(zones.tray.maxX + 0.001);
    await vi.advanceTimersByTimeAsync(0);
    expect(requests).toBe(asked);
  });

  it("switches only after a drag under way ends", async () => {
    const { assembly } = await mount(true);
    const box = assembly.cardBox(assembly.cluster(2));
    pointer(viewport(), "pointerdown", centre(box));
    resize(1100);
    expect(assembly.buildAnchor).toBe(0);
    pointer(window, "pointerup", centre(box));
    expect(assembly.buildAnchor).toBeNull();
  });

  it("undoes and resets in build mode", async () => {
    const { assembly } = await mount(true);
    clickPort(0, 0);
    clickPort(1, 0);
    click("btn-frag-undo");
    expect(assembly.hasJoinedBonds()).toBe(false);
    expect(assembly.current).toBe(0);
    expect(assembly.buildAnchor).toBe(0);
    clickPort(0, 0);
    clickPort(1, 0);
    click("btn-frag-reset");
    expect(assembly.hasJoinedBonds()).toBe(false);
    expect(assembly.buildAnchor).toBe(0);
    expect(assembly.awaitingFirstAction).toBe(true);
  });

  it("carries only a build piece with a join to Draw", async () => {
    const { assembly } = await mount(true);
    game!.setMode("draw");
    expect(surface.replaced).toEqual([]);
    game!.setMode("fragments");
    clickPort(0, 0);
    clickPort(1, 0);
    expect(assembly.currentHasJoin()).toBe(true);
    game!.setMode("draw");
    expect(surface.replaced).toEqual([CARRY_UNDO_LABEL]);
  });

  it("names the build area in the dead end, which a valence the build piece can take is not", async () => {
    const { assembly } = await mount(true);
    // Only one valence in the tray could be joined, onto the build piece: no dead end.
    expect(assembly.canJoinAny()).toBe(true);
    expect(BUILD_AREA_DEAD_END_NOTICE).toContain("build area");
    clickPort(2, 0);
    expect(notice()).toBeNull();
  });
});

describe("the build area on phones and tablets", () => {
  let game: MarkGame | undefined;
  const size = { width: window.innerWidth, height: window.innerHeight };

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
    localStorage.clear();
    Object.assign(window, { innerWidth: size.width, innerHeight: size.height });
    // The own properties above shadowed the prototype's (jsdom has no matchMedia of its own).
    for (const [target, key] of [[window, "matchMedia"], [navigator, "platform"], [navigator, "maxTouchPoints"]] as const) {
      Reflect.deleteProperty(target, key);
    }
  });

  it.each([
    ["a phone (a coarse primary pointer)", { coarse: true, platform: "Linux armv8l", maxTouchPoints: 5 }],
    ["an iPad (a Mac with touch points)", { coarse: false, platform: "MacIntel", maxTouchPoints: 5 }]
  ])("is never on for %s, even with the choice stored", async (_, device) => {
    localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
    localStorage.setItem(BUILD_AREA_STORAGE_KEY, "on");
    Object.assign(window, { innerWidth: 1366, innerHeight: 1024 });
    const matchMedia = (query: string) =>
      ({ matches: device.coarse && query === "(pointer: coarse)", media: query, addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList;
    Object.defineProperty(window, "matchMedia", { value: matchMedia, configurable: true, writable: true });
    Object.defineProperty(navigator, "platform", { value: device.platform, configurable: true });
    Object.defineProperty(navigator, "maxTouchPoints", { value: device.maxTouchPoints, configurable: true });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    const predictor: MarkPredictor = { predict: async () => ({ result: fakeResult([]), atomIds: [] }), close: () => undefined };
    game = mountMarkGame(document, { createDrawSurface: () => new FakeDrawSurface(), createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false });
    game.dismissSplashScreen();
    game.setMode("fragments");
    expect(game.buildAreaWanted()).toBe(false);
    expect(game.assembly.buildAnchor).toBeNull();
    expect(game.assembly.buildAreaZones()).toBeNull();
    click("btn-options");
    expect(element("options-build-row").hidden).toBe(true);
  });
});
