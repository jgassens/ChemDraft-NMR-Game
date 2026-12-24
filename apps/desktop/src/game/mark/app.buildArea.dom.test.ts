// @vitest-environment jsdom
/**
 * The build area on the page: the options panel's switch and the window's width put Fragments' board in build mode
 * (from the deal, or mid-problem with nothing joined lost), never while a problem is solved or a card is dragged, and
 * as the tutorial shows the board; nothing is scored before the player's first action on the board, and a build piece
 * that already is the answer is scored by a tap. Played through pointer events, as the player plays it.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { BUILD_AREA_DEAD_END_NOTICE, DEAD_END_NOTICE, JOIN_TO_PREDICT_TEXT, mountMarkGame, type MarkGame } from "./app";
import type { Box } from "./assembly";
import { BUILD_AREA_CHECK_PROMPT, BUILD_AREA_DROP_HINT, BUILD_AREA_FIRST_STEP, BUILD_AREA_JOIN_NOTICE } from "./buildArea";
import { CARRY_UNDO_LABEL } from "./fragmentsToDraw";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import { pageRules } from "./testCascade";
import { BUILD_AREA_STORAGE_KEY } from "./options";
import type { MarkPredictor } from "./predictor";
import { fakeContext2d } from "./testContext2d";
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
/** Methanol from *C* and O*, dealt with a spare pentyl card the answer does not use. */
const SPARE_BANK = JSON.stringify({ defaultTimeLimit: 60, levels: [{ title: "L", problems: [
  { name: "Methanol", smiles: "CO", hint: "an alcohol", fragments: [{ smiles: "*C*" }, { smiles: "O*" }, { smiles: "CCCCC*" }] }
] }] });
/** Methanol dealt as one CO* card. */
const ONE_CARD_BANK = JSON.stringify({ defaultTimeLimit: 60, levels: [{ title: "L", problems: [
  { name: "Methanol", smiles: "CO", hint: "an alcohol", fragments: [{ smiles: "CO*" }] }
] }] });
/** Ethane dealt as CC with a lone O*: nothing can join on either board; in build mode CC waits for its tap. */
const DEAD_BANK = JSON.stringify({ defaultTimeLimit: 60, levels: [{ title: "L", problems: [
  { name: "Ethane", smiles: "CC", hint: "an alkane", fragments: [{ smiles: "CC" }, { smiles: "O*" }] }
] }] });
/** The board's accessible description in build mode, without the line under the build area's title. */
const BOARD_DESCRIPTION = "Fragments on the left; the build area on the right holds the piece you build.";
/** The match pill while the build piece already is the answer: short, with the whole sentence as its title. */
const CHECK_PILL = "Tap to check";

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
  /** Predictions of the board's structure (the target's carry no atom ids). */
  let livePredictions: number;
  const size = { width: window.innerWidth, height: window.innerHeight };

  const mount = async (on: boolean, bank = BANK) => {
    if (on) localStorage.setItem(BUILD_AREA_STORAGE_KEY, "on");
    surface = new FakeDrawSurface();
    const predictor: MarkPredictor = {
      predict: async (_structure, atomIds) => {
        requests++;
        if (atomIds.length > 0) livePredictions++;
        return { result: fakeResult([]), atomIds: [] };
      },
      close: () => undefined
    };
    game = mountMarkGame(document, {
      createDrawSurface: () => surface, createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false, loadBankText: async () => bank
    });
    await game.bankLoaded;
    game.dismissSplashScreen();
    game.setMode("fragments");
    expect(text("problem-hint-label")).toBe(JSON.parse(bank).levels[0].problems[0].hint);
    return game;
  };

  const pointer = (target: EventTarget, type: string, point: { x: number; y: number }, pointerId = 1) => {
    const Ctor = (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
    const event = new Ctor(type, { clientX: point.x, clientY: point.y, bubbles: true, cancelable: true });
    Object.defineProperty(event, "pointerId", { value: pointerId });
    target.dispatchEvent(event);
  };
  const viewport = () => element("fragment-viewport");
  const clickPort = (fragmentId: number, index: number) => {
    const fragment = game!.assembly.fragments[fragmentId];
    pointer(viewport(), "pointerdown", game!.assembly.portPosition({ fragmentId, portId: fragment.ports[index].id })!);
    pointer(window, "pointerup", game!.assembly.portPosition({ fragmentId, portId: fragment.ports[index].id }) ?? { x: 0, y: 0 });
  };
  /** A point on a card away from every open valence. */
  const cardSpot = (fragmentId: number) => {
    const { assembly } = game!;
    const box = assembly.cardBox(assembly.cluster(fragmentId));
    const ports = assembly.fragments.flatMap(fragment => fragment.ports.filter(port => !port.connectedTo)
      .map(port => assembly.portPosition({ fragmentId: fragment.id, portId: port.id })!));
    const spots = [centre(box), { x: box.minX + 6, y: box.minY + 6 }, { x: box.maxX - 6, y: box.maxY - 6 }, { x: box.minX + 6, y: box.maxY - 6 }];
    const at = spots.find(spot => ports.every(port => Math.hypot(port.x - spot.x, port.y - spot.y) > 24) && assembly.hitTestCluster(spot.x, spot.y) === fragmentId)!;
    expect(at).toBeDefined();
    return at;
  };
  /** A press on a card away from its open valences, and its release: a tap, or a drag to `to`. */
  const pressCard = (fragmentId: number, to?: { x: number; y: number }) => {
    const at = cardSpot(fragmentId);
    pointer(viewport(), "pointerdown", at);
    if (to) pointer(window, "pointermove", to);
    pointer(window, "pointerup", to ?? at);
  };

  beforeEach(() => {
    localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
    requests = 0;
    livePredictions = 0;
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

  it("is on from the deal when chosen: the start card is the build piece and current, and nothing is scored", async () => {
    const { assembly } = await mount(true);
    expect(game!.buildAreaWanted()).toBe(true);
    expect(assembly.buildAnchor).toBe(0);
    expect(assembly.current).toBe(0);
    expect(assembly.awaitingFirstAction).toBe(true);
    expect(assembly.buildAreaZones()).not.toBeNull();
    expect(text("match-text")).toBe("In Progress");
    expect(viewport().getAttribute("aria-label")).toBe(`${BOARD_DESCRIPTION} ${BUILD_AREA_FIRST_STEP}`);
    await vi.advanceTimersByTimeAsync(0);
    // The target is predicted; the build piece, with no join, waits for the player's first action.
    expect(requests).toBeGreaterThan(0);
    expect(livePredictions).toBe(0);
  });

  it("draws no predicted spectrum for a build piece with no join before the first action, and says to join or to tap", async () => {
    const canvas2d = fakeContext2d();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(canvas2d.context as never);
    // Every canvas has a size to draw in (jsdom lays nothing out).
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect")
      .mockReturnValue({ left: 0, top: 0, width: 600, height: 300, right: 600, bottom: 300, x: 0, y: 0, toJSON: () => ({}) });
    const shownTexts = () => canvas2d.calls.filter(call => call.name === "fillText").map(call => String(call.args[0]));
    const { assembly } = await mount(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(livePredictions).toBe(0);
    expect(shownTexts()).toContain(JOIN_TO_PREDICT_TEXT);
    // The first action, a press on the build piece: it is predicted now.
    pressCard(0);
    expect(assembly.awaitingFirstAction).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(livePredictions).toBe(1);
    // A build piece that already is the answer, with no join: no spectrum, and the tap is still asked for.
    click("btn-next-problem");
    canvas2d.reset();
    await vi.advanceTimersByTimeAsync(0);
    expect(livePredictions).toBe(1);
    // The empty predicted track asks for the tap too: there may be nothing to join.
    expect(shownTexts()).not.toContain(JOIN_TO_PREDICT_TEXT);
    // The canvas line keeps the whole sentence; the match pill says it short.
    expect(shownTexts()).toContain(BUILD_AREA_CHECK_PROMPT);
    expect(text("match-text")).toBe(CHECK_PILL);
    // Switched on mid-problem with a join: that piece is predicted as ever, before any action.
    click("btn-prev-problem");
    toggleBuildArea();
    clickPort(1, 0);
    clickPort(0, 0);
    await vi.advanceTimersByTimeAsync(0);
    const joined = livePredictions;
    toggleBuildArea();
    expect(assembly.awaitingFirstAction).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(livePredictions).toBeGreaterThan(joined);
  });

  it("asks for no join that cannot be made: none with no other card left, nor once solved", async () => {
    const { assembly } = await mount(true, ONE_CARD_BANK);
    expect(assembly.fragments).toHaveLength(1);
    expect(viewport().getAttribute("aria-label")).toBe(`${BOARD_DESCRIPTION} ${BUILD_AREA_CHECK_PROMPT}`);
    pressCard(0);
    expect(text("match-text")).toBe("Spectrum Matched!");
    expect(viewport().getAttribute("aria-label")).toBe(BOARD_DESCRIPTION);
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
    expect(text("match-text")).toBe(CHECK_PILL);
    expect(element("match-text").title).toBe(BUILD_AREA_CHECK_PROMPT);
    expect(element("match-pill").getAttribute("aria-label")).toBe(BUILD_AREA_CHECK_PROMPT);
    expect(viewport().getAttribute("aria-label")).toContain(BUILD_AREA_CHECK_PROMPT);
    vi.advanceTimersByTime(3_000);
    expect(score()).toBe(0);
    expect(element("congrats-overlay").classList.contains("hidden")).toBe(true);
    expect(notice()).toBeNull();
    // A Reset deals it again, still unscored.
    click("btn-frag-reset");
    expect(text("match-text")).toBe(CHECK_PILL);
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

  it("ignores a second pointer's press during a drag: the first pointer's release ends the drag", async () => {
    const { assembly } = await mount(true);
    const zones = assembly.buildAreaZones()!;
    const port = (fragmentId: number) => assembly.portPosition({ fragmentId, portId: assembly.fragments[fragmentId].ports[0].id })!;
    pointer(viewport(), "pointerdown", cardSpot(2));
    pointer(window, "pointermove", centre(zones.build));
    // A second finger on the build piece's valence, then on a tray card: no selection, no first action, no drag.
    pointer(viewport(), "pointerdown", port(0), 2);
    pointer(window, "pointerup", port(0), 2);
    pointer(viewport(), "pointerdown", cardSpot(1), 2);
    pointer(window, "pointermove", centre(zones.panel), 2);
    pointer(window, "pointerup", centre(zones.panel), 2);
    expect(assembly.awaitingFirstAction).toBe(true);
    pointer(window, "pointerup", centre(zones.build));
    expect(notice()).toBe(BUILD_AREA_DROP_HINT);
    for (const id of [1, 2]) expect(assembly.cardBox(assembly.cluster(id)).maxX).toBeLessThanOrEqual(zones.tray.maxX + 0.001);
    // Nothing was selected by the second finger: a click on *C* selects it, and joins nothing.
    clickPort(1, 0);
    expect(assembly.hasJoinedBonds()).toBe(false);
  });

  it.each(["pointercancel", "lostpointercapture"])("ends a drag on %s", async type => {
    const { assembly } = await mount(true);
    const zones = assembly.buildAreaZones()!;
    pointer(viewport(), "pointerdown", cardSpot(2));
    pointer(window, "pointermove", centre(zones.build));
    pointer(type === "pointercancel" ? window : viewport(), type, centre(zones.build));
    expect(assembly.cardBox(assembly.cluster(2)).maxX).toBeLessThanOrEqual(zones.tray.maxX + 0.001);
    // A new press starts afresh.
    clickPort(1, 0);
    clickPort(0, 0);
    expect(assembly.cluster(0)).toEqual(new Set([0, 1]));
  });

  it("keeps a drag on when a lostpointercapture bubbles up from inside the viewport", async () => {
    const { assembly } = await mount(true);
    const zones = assembly.buildAreaZones()!;
    pointer(viewport(), "pointerdown", cardSpot(2));
    pointer(window, "pointermove", centre(zones.build));
    pointer(element("fragment-world"), "lostpointercapture", centre(zones.build));
    pointer(window, "pointermove", centre(zones.panel));
    // Still dragged: the card follows the pointer to the panel's centre.
    expect(assembly.cardBox(assembly.cluster(2)).minX).toBeGreaterThan(zones.tray.maxX);
    pointer(window, "pointerup", centre(zones.panel));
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

  it("carries and scores nothing through Draw before the first action, when a joined build piece already is the answer", async () => {
    const { assembly } = await mount(false, SPARE_BANK);
    // Pentyl-C-O, then the pentyl part broken off: it stays, current and unjoined; *C-O* (methanol) is not current.
    clickPort(2, 0);
    clickPort(0, 0);
    clickPort(1, 0);
    clickPort(0, 1);
    click("btn-break-bond");
    const bond = assembly.joinedBonds().find(({ fragment, other }) => [fragment.id, other.id].sort().join() === "0,2")!;
    const a = assembly.atomPosition(bond.port.hostAtomId)!;
    const b = assembly.atomPosition(bond.otherPort.hostAtomId)!;
    pointer(viewport(), "pointerdown", { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    pointer(window, "pointerup", { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    expect(assembly.currentCluster()).toEqual(new Set([2]));
    expect(score()).toBe(0);
    toggleBuildArea();
    expect(assembly.cluster(assembly.buildAnchor!)).toEqual(new Set([0, 1]));
    expect(text("match-text")).toBe(CHECK_PILL);
    game!.setMode("draw");
    expect(surface.replaced).toEqual([]);
    expect(score()).toBe(0);
    // After the first action the build piece is carried as ever.
    game!.setMode("fragments");
    pressCard(0);
    const earned = score();
    expect(earned).toBeGreaterThan(500);
    game!.setMode("draw");
    expect(surface.replaced).toEqual([CARRY_UNDO_LABEL]);
  });

  it("hides the click notice when the board switches, and works the dead end out again for the board now shown", async () => {
    const { assembly } = await mount(true);
    clickPort(2, 0);
    clickPort(1, 0);
    expect(notice()).toBe(BUILD_AREA_JOIN_NOTICE);
    resize(1100);
    expect(assembly.buildAnchor).toBeNull();
    expect(notice()).toBeNull();
    game!.dispose();
    document.body.innerHTML = MARK_BODY_HTML;
    // A dead end on today's board is none in build mode, where the build piece waits for its tap.
    const dead = (await mount(true, DEAD_BANK)).assembly;
    expect(dead.buildAnchor).toBeNull();
    clickPort(1, 0);
    expect(notice()).toBe(DEAD_END_NOTICE);
    resize(1300);
    expect(dead.buildAnchor).toBe(0);
    expect(text("match-text")).toBe(CHECK_PILL);
    expect(notice()).toBeNull();
  });

  it("has no build piece waiting for its tap once the tutorial's preview of Fragments ends with Draw behind it", async () => {
    await mount(true, ONE_CARD_BANK);
    expect(text("match-text")).toBe(CHECK_PILL);
    game!.setMode("draw");
    expect(text("match-text")).toBe("Ready");
    tutorialStep(6);
    click("tutorial-skip");
    // Draw's time runs out: it says so.
    vi.advanceTimersByTime(120_000);
    expect(text("match-text")).toMatch(/^Time's Up/);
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

describe("the match pill's dot", () => {
  it("has a rule on the page for every class app.ts or the markup gives it", () => {
    const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "app.ts"), "utf8");
    const given = [...source.matchAll(/(?:matchDot|\$\("match-dot"\))\.className = "([^"]+)"/g)].map(match => match[1]);
    const markupClass = /id="match-dot" class="([^"]+)"/.exec(MARK_BODY_HTML)![1];
    expect(given.length).toBeGreaterThan(3);
    const selectors = pageRules().flatMap(rule => rule.selectors);
    const classes = [...new Set([...given, markupClass].flatMap(names => names.split(/\s+/)))];
    for (const name of classes) {
      expect(selectors.some(selector => new RegExp(`^\\.${name.replace(/[-.]/g, "\\$&")}(?![\\w-])`).test(selector)), name).toBe(true);
    }
  });
});
