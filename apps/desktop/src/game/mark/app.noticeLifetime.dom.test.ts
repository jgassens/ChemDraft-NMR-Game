// @vitest-environment jsdom
/**
 * Fragments mode's click notice (#fragment-click-notice: a refused join or break, a dead end)
 * follows one rule: it lives until the player's next action. Any press anywhere on the page (a second finger's
 * too), a bare click on a control, a key on a select, Escape, Ctrl/Cmd+Z, or Enter/Space on a button or checkbox
 * clears it before the action's own handler runs, and so do a mode switch and a new problem; the action may then set a new one. Hovering never clears it, and it is
 * never shown while the problem is matched. It floats over the top or the bottom of the fragment viewport where it
 * covers no open valence (any of them can be joined), else over the top of the spectrum panel, and never moves a
 * card or the viewport.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyPatch } from "@chemdraft/chem-core";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { SAME_ATOM_NOTICE } from "./assembly";
import { DEAD_END_NOTICE, mountMarkGame, type MarkGame } from "./app";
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

const bank = (...problems: { name: string; smiles: string; fragments: string[] }[]) => JSON.stringify({
  levels: [{ title: "L", problems: problems.map(({ name, smiles, fragments }) => ({ name, smiles, hint: name, fragments: fragments.map(f => ({ smiles: f })) })) }]
});

let game: MarkGame | undefined;

beforeEach(() => {
  localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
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
});

const mount = async (bankText?: string) => {
  const predictor: MarkPredictor = { predict: async () => ({ result: fakeResult([]), atomIds: [] }), close: () => undefined };
  if (bankText !== undefined) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
  }
  game = mountMarkGame(document, {
    createDrawSurface: () => new FakeDrawSurface(), createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false,
    ...(bankText !== undefined ? { loadBankText: async () => bankText } : {})
  });
  if (bankText !== undefined) await game.bankLoaded;
  game.dismissSplashScreen();
  game.setMode("fragments");
  return game;
};

const viewport = () => document.getElementById("fragment-viewport")!;
const shown = () => {
  const notice = document.getElementById("fragment-click-notice")!;
  return notice.classList.contains("hidden") ? null : notice.textContent;
};
const pointer = (target: EventTarget, type: string, x: number, y: number, pointerId = 1) => {
  const Ctor = (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
  const event = new Ctor(type, { clientX: x, clientY: y, bubbles: true });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  target.dispatchEvent(event);
};
/** A press on a control, as a player makes it: the pointer goes down on it, then it is clicked. */
const press = (element: HTMLElement) => {
  pointer(element, "pointerdown", 0, 0);
  element.click();
};
const byId = (id: string) => document.getElementById(id)!;
const key = (target: EventTarget, init: KeyboardEventInit) => target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
const clickPort = (fragmentId: number, index = 0) => {
  const fragment = game!.assembly.fragments[fragmentId];
  const point = game!.assembly.portPosition({ fragmentId, portId: fragment.ports[index].id })!;
  pointer(viewport(), "pointerdown", point.x, point.y);
  pointer(window, "pointerup", point.x, point.y);
};
const modeButton = (mode: "draw" | "fragments") => document.querySelector<HTMLButtonElement>(`.mode-btn[data-mode="${mode}"]`)!;
const matchText = () => document.getElementById("match-text")!.textContent;
const escape = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

describe("the click notice lives until the player's next action", () => {
  it("a. Ethyl Acetate: a mode switch, or a click on the mode already shown, clears it", async () => {
    await mount();
    game!.loadProblem(0, 0);
    game!.setMode("fragments");
    // Both valences of the CH2: one atom, refused.
    clickPort(1, 0);
    clickPort(1, 1);
    expect(shown()).toBe(SAME_ATOM_NOTICE);
    modeButton("draw").click();
    expect(shown()).toBeNull();
    modeButton("fragments").click();
    expect(shown()).toBeNull();

    clickPort(1, 0);
    clickPort(1, 1);
    expect(shown()).toBe(SAME_ATOM_NOTICE);
    modeButton("fragments").click();
    expect(shown()).toBeNull();

    // No dead end once the CH3 is joined to the other CH3 (a piece with no open valence left): any other valence
    // still joins any other.
    clickPort(0);
    clickPort(4);
    expect(game!.assembly.openValencesOnCurrent()).toBe(0);
    expect(matchText()).not.toMatch(/Matched/);
    clickPort(1);
    expect(shown()).toBeNull();
  });

  it("b. never shown while matched: ethane joined, then both open valences of the spare O", async () => {
    await mount(bank({ name: "Ethane", smiles: "CC", fragments: ["C*", "C*", "O(*)*"] }));
    expect(document.getElementById("problem-hint-label")!.textContent).toBe("Ethane");
    clickPort(0);
    clickPort(1);
    expect(game!.assembly.hasJoinedBonds()).toBe(true);
    expect(matchText()).toBe("Spectrum Matched!");
    clickPort(2, 0);
    expect(shown()).toBeNull();
    clickPort(2, 1);
    expect(shown()).toBeNull();
    expect(matchText()).toBe("Spectrum Matched!");
  });

  it("c. a drag clears a notice showing but starts nothing before a join; a deal where nothing can join is a dead end", async () => {
    // CC=* alone is ethane (its open double bond counts as two H), but its valence and O*'s differ in order.
    await mount(bank({ name: "Ethane", smiles: "CC", fragments: ["CC=*", "O*"] }));
    expect(document.getElementById("problem-hint-label")!.textContent).toBe("Ethane");
    expect(game!.assembly.untouched).toBe(true);
    expect(matchText()).not.toMatch(/Matched/);
    // Neither open valence has a partner of its order; nothing to break, nothing to undo.
    clickPort(1);
    expect(shown()).toBe(DEAD_END_NOTICE);

    // Drag the CC=* card: the notice goes, but before any join a card with an open valence does not become the
    // current piece, so nothing is predicted or checked.
    const box = game!.assembly.containerBox(game!.assembly.objectOfFragment(0)!);
    const at = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
    expect(game!.assembly.hitTestCluster(at.x, at.y)).toBe(0);
    pointer(viewport(), "pointerdown", at.x, at.y);
    pointer(window, "pointermove", at.x + 30, at.y + 20);
    pointer(window, "pointerup", at.x + 30, at.y + 20);
    expect(game!.assembly.untouched).toBe(false);
    expect(game!.assembly.current).toBeNull();
    expect(matchText()).not.toMatch(/Matched/);
    expect(shown()).toBeNull();
  });

  it("d. propane: the same-atom refusal goes when another valence is selected, and Escape shows nothing", async () => {
    await mount(bank({ name: "Propane", smiles: "CCC", fragments: ["C(*)*", "C*", "C*"] }));
    expect(document.getElementById("problem-hint-label")!.textContent).toBe("Propane");
    clickPort(0, 0);
    clickPort(0, 1);
    expect(game!.assembly.hasJoinedBonds()).toBe(false);
    expect(shown()).toBe(SAME_ATOM_NOTICE);
    clickPort(1);
    expect(shown()).toBeNull();
    escape();
    expect(shown()).toBeNull();
  });

  it("e. a refused join's reason stays through pointer moves until the next action", async () => {
    await mount(bank({ name: "Propane", smiles: "CCC", fragments: ["C(*)*", "C*", "C*"] }));
    clickPort(0, 0);
    clickPort(0, 1);
    expect(shown()).toBe(SAME_ATOM_NOTICE);
    // Hovering over ports, over cards and over empty space, in the viewport and on the page: still there.
    const { assembly } = game!;
    const port = assembly.portPosition({ fragmentId: 1, portId: assembly.fragments[1].ports[0].id })!;
    for (const [x, y] of [[port.x, port.y], [port.x + 40, port.y + 40], [2, 2], [900, 700]]) {
      pointer(viewport(), "pointermove", x, y);
      pointer(window, "pointermove", x, y);
      expect(shown()).toBe(SAME_ATOM_NOTICE);
    }
    // The next action, a press on empty space (a pan), clears it.
    let empty: { x: number; y: number } | undefined;
    for (let y = 2; y < 1500 && !empty; y += 10) {
      for (let x = 2; x < 2000; x += 10) {
        if (assembly.hitTestCluster(x, y) === null && assembly.hitTestOpenPort(x, y) === null) { empty = { x, y }; break; }
      }
    }
    if (!empty) throw new Error("no empty point in the world");
    pointer(viewport(), "pointerdown", empty.x, empty.y);
    expect(shown()).toBeNull();
    pointer(window, "pointerup", empty.x, empty.y);
    expect(shown()).toBeNull();
  });

  it("Undo, Reset and Break a Bond each clear it as they start", async () => {
    await mount(bank({ name: "Propane", smiles: "CCC", fragments: ["C(*)*", "C*", "C*"] }));
    const refuse = () => {
      clickPort(0, 0);
      clickPort(0, 1);
      expect(shown()).toBe(SAME_ATOM_NOTICE);
    };
    refuse();
    press(byId("btn-frag-undo"));
    expect(shown()).toBeNull();
    refuse();
    press(byId("btn-frag-reset"));
    expect(shown()).toBeNull();
    refuse();
    // Nothing joined yet, so Break a Bond does nothing else; it is still an action.
    press(byId("btn-break-bond"));
    expect(shown()).toBeNull();
    refuse();
    // A new problem clears it even with no press (loadProblem).
    byId("btn-next-problem").click();
    expect(shown()).toBeNull();
  });

  it("a bare click (a screen reader's, with no press or key) on a control clears it; the click after the press that set it does not", async () => {
    await mount(bank({ name: "Propane", smiles: "CCC", fragments: ["C(*)*", "C*", "C*"] }));
    const refuse = () => {
      clickPort(0, 0);
      clickPort(0, 1);
      expect(shown()).toBe(SAME_ATOM_NOTICE);
    };
    refuse();
    // The click that follows the press which set the notice leaves it.
    viewport().dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(shown()).toBe(SAME_ATOM_NOTICE);
    byId("btn-frag-reset").click();
    expect(shown()).toBeNull();
    refuse();
    byId("btn-load-structures").click();
    expect(shown()).toBeNull();
    const controls = [
      byId("btn-break-bond"), byId("btn-frag-undo"), byId("btn-how-to-play"),
      document.querySelector<HTMLElement>('.nucleus-btn[data-nucleus="13C"]')!,
      byId("timer-toggle-checkbox"), byId("debug-mode-checkbox"), byId("level-select")
    ];
    for (const control of controls) {
      refuse();
      control.click();
      expect(shown(), control.id || control.textContent!).toBeNull();
      if (control.id === "btn-how-to-play") byId("tutorial-skip").click();
    }
  });

  it("any press on the page clears it: Load structures.js (picker cancelled), 1H/13C, Timer, Debug, How to play", async () => {
    await mount(bank({ name: "Propane", smiles: "CCC", fragments: ["C(*)*", "C*", "C*"] }));
    const refuse = () => {
      clickPort(0, 0);
      clickPort(0, 1);
      expect(shown()).toBe(SAME_ATOM_NOTICE);
    };
    const controls = [
      byId("btn-load-structures"),
      document.querySelector<HTMLElement>('.nucleus-btn[data-nucleus="13C"]')!,
      byId("timer-toggle-checkbox"),
      byId("debug-mode-checkbox"),
      byId("btn-how-to-play")
    ];
    for (const control of controls) {
      refuse();
      // The press alone ends it: a picker opened and cancelled (or a tutorial shown) changes nothing after.
      pointer(control, "pointerdown", 0, 0);
      expect(shown(), control.id || control.textContent!).toBeNull();
    }
    // A press on the page off every control.
    refuse();
    pointer(byId("workspace-container"), "pointerdown", 0, 0);
    expect(shown()).toBeNull();
  });

  it("a second finger's press clears it", async () => {
    await mount(bank({ name: "Propane", smiles: "CCC", fragments: ["C(*)*", "C*", "C*"] }));
    const { assembly } = game!;
    // The first finger taps the same atom's two valences and stays down on the second: refused.
    clickPort(0, 0);
    const second = assembly.portPosition({ fragmentId: 0, portId: assembly.fragments[0].ports[1].id })!;
    pointer(viewport(), "pointerdown", second.x, second.y, 1);
    expect(shown()).toBe(SAME_ATOM_NOTICE);
    // A second finger goes down, anywhere: the notice goes.
    pointer(byId("spectrum-panel"), "pointerdown", 5, 5, 2);
    expect(shown()).toBeNull();
    pointer(window, "pointerup", 0, 0, 1);
  });

  it("Escape, Ctrl/Cmd+Z, control activation keys and keys operating the level select clear it", async () => {
    await mount(bank({ name: "Propane", smiles: "CCC", fragments: ["C(*)*", "C*", "C*"] }));
    const refuse = () => {
      clickPort(0, 0);
      clickPort(0, 1);
      expect(shown()).toBe(SAME_ATOM_NOTICE);
    };
    const presses: [EventTarget, KeyboardEventInit][] = [
      [byId("timer-toggle-checkbox"), { key: "Escape" }],
      [byId("debug-mode-checkbox"), { key: "Escape" }],
      [document.body, { key: "Escape" }],
      [document.body, { key: "z", ctrlKey: true }],
      [document.body, { key: "Z", metaKey: true }],
      [byId("timer-toggle-checkbox"), { key: "z", ctrlKey: true }],
      [byId("btn-frag-reset"), { key: "Enter" }],
      [byId("btn-load-structures"), { key: " " }],
      [byId("debug-mode-checkbox"), { key: " " }],
      [document.querySelector('.nucleus-btn[data-nucleus="1H"]')!, { key: "Enter" }],
      [byId("level-select"), { key: "Enter" }],
      [byId("level-select"), { key: " " }],
      [byId("level-select"), { key: "ArrowDown" }],
      [byId("level-select"), { key: "ArrowUp" }],
      [byId("level-select"), { key: "2" }]
    ];
    for (const [target, init] of presses) {
      refuse();
      key(target, init);
      expect(shown(), `${(target as HTMLElement).id} ${JSON.stringify(init)}`).toBeNull();
    }
    // Other keys are not actions: typing a letter, or Enter on the page itself, leaves it.
    refuse();
    key(document.body, { key: "a" });
    key(document.body, { key: "Enter" });
    expect(shown()).toBe(SAME_ATOM_NOTICE);
  });

  it("dispose removes the page-wide listeners", async () => {
    const removed = vi.spyOn(document.body, "removeEventListener");
    const removedWin = vi.spyOn(window, "removeEventListener");
    await mount();
    game!.dispose();
    game = undefined;
    expect(removed.mock.calls.some(([type, , opts]) => type === "pointerdown" && (opts as AddEventListenerOptions)?.capture)).toBe(true);
    expect(removed.mock.calls.some(([type, , opts]) => type === "click" && (opts as AddEventListenerOptions)?.capture)).toBe(true);
    expect(removedWin.mock.calls.some(([type, , opts]) => type === "keydown" && (opts as AddEventListenerOptions)?.capture)).toBe(true);
  });
});

describe("where the click notice floats", () => {
  // jsdom measures every element as 0 x 0, so the page's own sizes are given here. The click notice is measured
  // from its text: 12 px semibold at about 7 px a character, wrapped to the width the page allows it, 16 px lines
  // and 8 + 12 px of padding and border.
  const SIZES: Record<string, [number, number]> = {
    "fragment-toolbar": [152, 136], "mode-switch": [142, 30], "remaining-formula-card": [240, 60], "fragment-notice": [320, 64]
  };
  const noticeSize = (element: HTMLElement): [number, number] => {
    const maxWidth = parseFloat(element.style.maxWidth) || 320;
    const text = (element.textContent ?? "").length * 7;
    const width = Math.min(maxWidth, text + 26);
    const lines = Math.max(1, Math.ceil(text / (width - 26)));
    return [Math.round(width), 18 + 16 * lines];
  };
  const visibleSize = (element: HTMLElement): [number, number] => {
    if (element.classList.contains("hidden")) return [0, 0];
    if (element.id === "fragment-click-notice") return noticeSize(element);
    if (element.id === "hud-right") {
      const kids = [...element.children].map(child => visibleSize(child as HTMLElement)).filter(([w]) => w > 0);
      return kids.length === 0 ? [0, 0] : [Math.max(...kids.map(([w]) => w)), kids.reduce((sum, [, h]) => sum + h, 0) + 6 * (kids.length - 1)];
    }
    return SIZES[element.id] ?? [0, 0];
  };

  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) { return visibleSize(this)[0]; });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) { return visibleSize(this)[1]; });
  });

  const resizeTo = (width: number, height: number) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
    window.dispatchEvent(new Event("resize"));
  };
  const px = (value: string) => parseFloat(value);
  const snapshot = () => {
    const style = (id: string) => {
      const { left, top, width, height } = document.getElementById(id)!.style;
      return { left, top, width, height };
    };
    return JSON.stringify({
      cards: game!.assembly.molecules.map(molecule => game!.assembly.containerBox(molecule.id)),
      document: game!.assembly.document,
      viewport: style("fragment-viewport"), canvas: style("fragment-canvas"), spectrum: style("spectrum-panel")
    });
  };

  /** The page boxes the test reads back from the elements' styles. */
  const boxOf = (element: HTMLElement, size?: [number, number]) => {
    const { left, top, width, height } = element.style;
    const [w, h] = size ?? [px(width), px(height)];
    return { minX: px(left), minY: px(top), maxX: px(left) + w, maxY: px(top) + h };
  };
  /** Every open valence, where the page shows it. */
  const valences = () => {
    const { assembly } = game!;
    const view = boxOf(viewport());
    return assembly.fragments.flatMap(fragment => fragment.ports.filter(port => !port.connectedTo)
      .map(port => assembly.atomPosition(port.starAtomId)!)
      .map(point => ({ x: view.minX + point.x - viewport().scrollLeft, y: view.minY + point.y - viewport().scrollTop })));
  };
  type Box = ReturnType<typeof boxOf>;
  const covers = (box: Box, point: { x: number; y: number }) => {
    const reach = Math.max(8, 20 * game!.assembly.scale);
    return point.x + reach > box.minX && point.x - reach < box.maxX && point.y + reach > box.minY && point.y - reach < box.maxY;
  };
  const noticeBox = () => {
    const notice = byId("fragment-click-notice");
    return boxOf(notice, noticeSize(notice));
  };

  for (const [width, height] of [[360, 568], [375, 568], [350, 600], [390, 550], [320, 568], [1024, 600], [1440, 900]]) {
    it(`at ${width} x ${height}: Ethyl Acetate's refused-join notice covers no open valence, on screen`, async () => {
      await mount();
      resizeTo(width, height);
      game!.loadProblem(0, 0);
      game!.setMode("fragments");
      const before = snapshot();
      // Both valences of the CH2: refused.
      clickPort(1, 0);
      clickPort(1, 1);
      expect(shown()).toBe(SAME_ATOM_NOTICE);
      expect(snapshot()).toBe(before);

      const notice = byId("fragment-click-notice");
      expect(notice.classList.contains("pointer-events-none")).toBe(true);
      // Above the spectrum panel in z-order (z-30 over its z-20, which it may overlap).
      expect(notice.classList.contains("z-30")).toBe(true);
      expect(byId("spectrum-panel").classList.contains("z-20")).toBe(true);
      const view = boxOf(viewport());
      const spectrum = boxOf(byId("spectrum-panel"));
      const box = noticeBox();
      // Fully on the page: never past its sides, its top, or the spectrum panel's foot; at most 20rem wide.
      expect(box.minX).toBeGreaterThanOrEqual(0);
      expect(box.maxX).toBeLessThanOrEqual(width);
      expect(box.minY).toBeGreaterThanOrEqual(0);
      expect(box.maxY).toBeLessThanOrEqual(spectrum.maxY);
      expect(box.maxX - box.minX).toBeLessThanOrEqual(320);
      if (box.minY >= view.maxY) {
        // Over the spectrum panel, just below the viewport: as wide as 20rem and the page allow, so readable.
        expect(box.minY).toBeLessThan(spectrum.minY + 16);
        expect(box.maxX - box.minX).toBe(Math.min(320, width - 8));
      } else {
        // Over the viewport, inside it, at its top or its bottom.
        expect(box.minX).toBeGreaterThanOrEqual(view.minX);
        expect(box.maxX).toBeLessThanOrEqual(view.maxX + 1);
        expect([view.minY + 4, Math.round(view.maxY - 4 - (box.maxY - box.minY))]).toContain(box.minY);
      }

      const points = valences();
      expect(points.length).toBeGreaterThan(0);
      for (const point of points) expect(covers(box, point), `${JSON.stringify(point)} under ${JSON.stringify(box)}`).toBe(false);
    });
  }

  it("at 360 x 420, a short window whose workspace scrolls: inside the part seen, scrolled or not, covering no open valence", async () => {
    await mount();
    resizeTo(360, 420);
    game!.loadProblem(0, 0);
    game!.setMode("fragments");
    // The Debug panel open in the notices column: too tall a page for the window, so the workspace scrolls.
    byId("debug-mode-checkbox").click();
    clickPort(1, 0);
    clickPort(1, 1);
    expect(shown()).toBe(SAME_ATOM_NOTICE);
    const workspace = byId("workspace-container");
    // jsdom has no scrolling: the workspace's seen height is the window's less the 52 px header, as the page takes it.
    const seen = 420 - 52;
    const contentHeight = px(byId("fragment-canvas").style.height);
    expect(contentHeight).toBeGreaterThan(seen);
    expect(workspace.style.overflowY).toBe("auto");
    let scrollTop = 0;
    Object.defineProperty(workspace, "scrollTop", { configurable: true, get: () => scrollTop, set: (value: number) => { scrollTop = value; } });
    for (const at of [0, Math.round((contentHeight - seen) / 2), contentHeight - seen]) {
      scrollTop = at;
      workspace.dispatchEvent(new Event("scroll"));
      expect(shown()).toBe(SAME_ATOM_NOTICE);
      const box = noticeBox();
      expect(box.minY, `scrolled to ${at}`).toBeGreaterThanOrEqual(at);
      expect(box.maxY, `scrolled to ${at}`).toBeLessThanOrEqual(at + seen);
      expect(box.minX).toBeGreaterThanOrEqual(0);
      expect(box.maxX).toBeLessThanOrEqual(360);
      for (const point of valences()) expect(covers(box, point), `scrolled to ${at}: ${JSON.stringify(point)} under ${JSON.stringify(box)}`).toBe(false);
    }
  });

  it("uses the viewport's stubbed client width and height, inside classic scrollbars", async () => {
    await mount();
    resizeTo(1440, 900);
    game!.loadProblem(0, 0);
    game!.setMode("fragments");
    clickPort(1, 0);
    clickPort(1, 1);
    expect(shown()).toBe(SAME_ATOM_NOTICE);
    const view = boxOf(viewport());
    const clientHeight = view.maxY - view.minY - 17;
    vi.spyOn(viewport(), "clientWidth", "get").mockReturnValue(300);
    vi.spyOn(viewport(), "clientHeight", "get").mockReturnValue(clientHeight);
    // Cover the top candidate so the notice takes the bottom one, which a layout-box calculation puts under the scrollbar.
    const [point] = valences();
    const reach = Math.max(8, 20 * game!.assembly.scale);
    game!.assembly.moveCluster(0, (view.minX + view.maxX) / 2 - point.x, view.minY + 4 + reach - point.y);
    viewport().dispatchEvent(new Event("scroll"));
    const box = noticeBox();
    expect(parseFloat(byId("fragment-click-notice").style.maxWidth)).toBe(292);
    expect(box.minY).toBeGreaterThanOrEqual(view.minY);
    expect(box.maxY).toBeLessThanOrEqual(view.minY + clientHeight + 1);
  });

  it("starts the spectrum fallback below the viewport layout box, clear of a classic scrollbar", async () => {
    await mount(bank(
      { name: "Propane", smiles: "CCC", fragments: ["C(*)(*)*", "C*", "C*"] }
    ));
    resizeTo(1440, 900);
    game!.loadProblem(0, 0);
    game!.setMode("fragments");
    clickPort(0, 0);
    clickPort(0, 1);
    expect(shown()).toBe(SAME_ATOM_NOTICE);
    const view = boxOf(viewport());
    const clientHeight = view.maxY - view.minY - 17;
    vi.spyOn(viewport(), "clientHeight", "get").mockReturnValue(clientHeight);
    const { assembly } = game!;
    const ports = assembly.fragments[0].ports;
    const objectId = assembly.objectOfFragment(0)!;
    const molecule = assembly.molecules.find(candidate => candidate.id === objectId)!;
    const noticeHeight = noticeBox().maxY - noticeBox().minY;
    const centreX = (view.minX + view.maxX) / 2;
    const centreYs = [view.minY + 4 + noticeHeight / 2, view.minY + clientHeight - 4 - noticeHeight / 2];
    // Cover both positions inside the client area, leaving the layout-box fallback itself clear.
    const moved = new Map(ports.slice(0, 2).map((port, index) => {
      const atom = molecule.atoms.find(candidate => candidate.id === port.starAtomId)!;
      const point = assembly.atomPosition(atom.id)!;
      return [atom.id, {
        x: atom.x + (centreX - view.minX + viewport().scrollLeft - point.x) / assembly.zoom,
        y: atom.y + (centreYs[index] - view.minY + viewport().scrollTop - point.y) / assembly.zoom
      }] as const;
    }));
    assembly.document = applyPatch(assembly.document, { op: "updateObject", objectId, changes: {
      atoms: molecule.atoms.map(atom => ({ ...atom, ...moved.get(atom.id) }))
    } });
    viewport().dispatchEvent(new Event("scroll"));
    expect(noticeBox().minY).toBe(view.maxY + 4);
  });

  it("does not count valences scrolled out of the viewport when placing the notice over the spectrum", async () => {
    await mount(bank(
      { name: "Propane", smiles: "CCC", fragments: ["C(*)(*)*", "C*", "C*"] }
    ));
    resizeTo(360, 420);
    game!.loadProblem(0, 0);
    game!.setMode("fragments");
    clickPort(0, 0);
    clickPort(0, 1);
    expect(shown()).toBe(SAME_ATOM_NOTICE);
    const view = boxOf(viewport());
    const { assembly } = game!;
    const ports = assembly.fragments[0].ports;
    const objectId = assembly.objectOfFragment(0)!;
    const molecule = assembly.molecules.find(candidate => candidate.id === objectId)!;
    // Keep port 1 visible. Port 0 is below the viewport's click reach but over the old fallback position;
    // port 2 is farther away. Only their test coordinates change, not the assembly's chemistry.
    assembly.document = applyPatch(assembly.document, { op: "updateObject", objectId, changes: {
      atoms: molecule.atoms.map(atom => ({
        ...atom,
        y: atom.y + (atom.id === ports[0].starAtomId ? 55 : atom.id === ports[2].starAtomId ? 150 : 0) / assembly.zoom
      }))
    } });
    vi.spyOn(viewport(), "clientWidth", "get").mockReturnValue(180);
    const centre = assembly.atomPosition(ports[1].starAtomId)!;
    viewport().scrollTop = view.minY + centre.y - 260;
    viewport().dispatchEvent(new Event("scroll"));
    const box = noticeBox();
    // The spectrum panel's top is not seen whole here (it would be pushed up over the viewport), and valences
    // scrolled out of the viewport count for nothing. The full-width upright board changes which edge is free,
    // so assert the contract rather than one edge: no visible valence or card is covered.
    const visibleValences = valences().filter(point =>
      point.x >= view.minX && point.x <= view.maxX && point.y >= view.minY && point.y <= view.maxY);
    for (const point of visibleValences) expect(covers(box, point)).toBe(false);
    for (const card of cardBoxes()) expect(overlap(box, card)).toBe(false);
  });

  /** Every cluster's card as drawn, in page coordinates, clipped to what the viewport shows. */
  const cardBoxes = () => {
    const { assembly } = game!;
    const view = boxOf(viewport());
    const clientWidth = viewport().clientWidth || view.maxX - view.minX;
    const clientHeight = viewport().clientHeight || view.maxY - view.minY;
    return assembly.clusters().map(cluster => assembly.cardBox(cluster)).map(card => ({
      minX: Math.max(view.minX, view.minX + card.minX - viewport().scrollLeft), minY: Math.max(view.minY, view.minY + card.minY - viewport().scrollTop),
      maxX: Math.min(view.minX + clientWidth, view.minX + card.maxX - viewport().scrollLeft),
      maxY: Math.min(view.minY + clientHeight, view.minY + card.maxY - viewport().scrollTop)
    })).filter(card => card.minX < card.maxX && card.minY < card.maxY);
  };
  const overlap = (a: Box, b: Box) => a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;

  it("at 390 x 699 (an iPhone): the notice for a CH2 valence then a carbonyl valence hides no card", async () => {
    await mount();
    resizeTo(390, 699);
    game!.loadProblem(0, 0);
    game!.setMode("fragments");
    clickPort(1, 0);
    clickPort(1, 1);
    expect(shown()).toBe(SAME_ATOM_NOTICE);
    const box = noticeBox();
    const cards = cardBoxes();
    // Every card of the deal is seen, the CH2 card just tapped among them, and none is under the notice.
    expect(cards.length).toBe(game!.assembly.clusters().length);
    for (const card of cards) expect(overlap(box, card), `${JSON.stringify(card)} under ${JSON.stringify(box)}`).toBe(false);
    for (const point of valences()) expect(covers(box, point)).toBe(false);
    const view = boxOf(viewport());
    const spectrum = boxOf(byId("spectrum-panel"));
    // Where it went: inside the viewport, else over the top of the spectrum panel; never past the page.
    const inViewport = box.minY >= view.minY && box.maxY <= view.maxY;
    const overSpectrum = box.minY === Math.round(view.maxY + 4);
    expect(inViewport || overSpectrum).toBe(true);
    expect(box.maxY).toBeLessThanOrEqual(spectrum.maxY);
  });

  it("prefers the top of the spectrum panel to a place in the viewport that covers a card", async () => {
    await mount();
    resizeTo(1440, 900);
    game!.loadProblem(0, 0);
    game!.setMode("fragments");
    clickPort(1, 0);
    clickPort(1, 1);
    const view = boxOf(viewport());
    const noticeHeight = noticeBox().maxY - noticeBox().minY;
    // Park two cards over the viewport's top and bottom strips: neither is free.
    const { assembly } = game!;
    const clusters = assembly.clusters();
    const strips = [view.minY + 4 + noticeHeight / 2, view.maxY - 4 - noticeHeight / 2];
    const place = (index: number, centreY: number) => {
      const card = assembly.cardBox(clusters[index]);
      const centreX = (view.minX + view.maxX) / 2;
      assembly.moveCluster([...clusters[index]][0], centreX - view.minX - (card.minX + card.maxX) / 2, centreY - view.minY - (card.minY + card.maxY) / 2);
    };
    place(1, strips[0]);
    place(2, strips[1]);
    viewport().dispatchEvent(new Event("scroll"));
    const spectrum = boxOf(byId("spectrum-panel"));
    expect(noticeBox().minY).toBe(Math.round(view.maxY + 4));
    expect(noticeBox().minY).toBeLessThan(spectrum.minY + 16);
    for (const card of cardBoxes()) expect(overlap(noticeBox(), card)).toBe(false);
  });

  /** Park cards 1 and 2 over the viewport's top and bottom strips (neither is free for the notice) at 1440 x 900 or so. */
  const occupyStrips = () => {
    const view = boxOf(viewport());
    const noticeHeight = noticeBox().maxY - noticeBox().minY;
    const { assembly } = game!;
    const clusters = assembly.clusters();
    const strips = [view.minY + 4 + noticeHeight / 2, view.maxY - 4 - noticeHeight / 2];
    const place = (index: number, centreY: number) => {
      const card = assembly.cardBox(clusters[index]);
      const centreX = (view.minX + view.maxX) / 2;
      assembly.moveCluster([...clusters[index]][0], centreX - view.minX - (card.minX + card.maxX) / 2, centreY - view.minY - (card.minY + card.maxY) / 2);
    };
    place(1, strips[0]);
    place(2, strips[1]);
    return view;
  };
  /** Slide fragment 0's piece so that its first open valence is at page height y (and across from the notice). */
  const putValenceAt = (y: number) => {
    const view = boxOf(viewport());
    const [point] = valences();
    game!.assembly.moveCluster(0, (view.minX + view.maxX) / 2 - point.x, y - point.y);
  };

  it("with both viewport strips occupied, a valence 4 px inside the viewport's bottom does not push the notice off the spectrum panel", async () => {
    await mount();
    resizeTo(1440, 900);
    game!.loadProblem(0, 0);
    game!.setMode("fragments");
    clickPort(1, 0);
    clickPort(1, 1);
    const view = occupyStrips();
    putValenceAt(view.maxY - 4);
    viewport().dispatchEvent(new Event("scroll"));
    // Over the spectrum panel, whose notice reaches the valence only past the viewport's edge, where it cannot be clicked.
    expect(noticeBox().minY).toBe(Math.round(view.maxY + 4));
  });

  it("does not count a valence scrolled out of the viewport when the notice goes over the spectrum panel", async () => {
    await mount();
    resizeTo(1440, 900);
    game!.loadProblem(0, 0);
    game!.setMode("fragments");
    clickPort(1, 0);
    clickPort(1, 1);
    const view = occupyStrips();
    // Well below the viewport (its click reach does not touch it), but over where the spectrum panel's place is.
    putValenceAt(view.maxY + 30);
    viewport().dispatchEvent(new Event("scroll"));
    expect(noticeBox().minY).toBe(Math.round(view.maxY + 4));
  });

  it.each([280, 326])("at 750 x %i with both viewport strips occupied, uses the top of the spectrum beside the board", async height => {
    await mount();
    resizeTo(750, height);
    game!.loadProblem(0, 0);
    game!.setMode("fragments");
    clickPort(1, 0);
    clickPort(1, 1);
    occupyStrips();
    viewport().dispatchEvent(new Event("scroll"));
    const box = noticeBox();
    const spectrum = boxOf(byId("spectrum-panel"));
    expect(box.minY).toBe(Math.round(spectrum.minY + 4));
    expect(box.minX).toBeGreaterThanOrEqual(spectrum.minX);
    expect(box.maxX).toBeLessThanOrEqual(spectrum.maxX);
    expect(box.maxY).toBeLessThanOrEqual(spectrum.maxY - 4);
    for (const card of cardBoxes()) expect(overlap(box, card)).toBe(false);
  });

  it("scores the rounded position: a card 0.25 px past the notice's unrounded edge is still covered", async () => {
    await mount();
    let width = 1441;
    resizeTo(width, 900);
    game!.loadProblem(0, 0);
    game!.setMode("fragments");
    clickPort(1, 0);
    clickPort(1, 1);
    const view = boxOf(viewport());
    const noticeWidth = noticeBox().maxX - noticeBox().minX;
    // Needs a half pixel in the notice's centred left edge, which rounding moves.
    if (((view.minX + view.maxX - noticeWidth) / 2) % 1 !== 0.5) {
      width = 1442;
      resizeTo(width, 900);
    }
    const unrounded = (boxOf(viewport()).minX + boxOf(viewport()).maxX - noticeWidth) / 2;
    expect(unrounded % 1).toBe(0.5);
    const { assembly } = game!;
    const clusters = assembly.clusters();
    // Card 1 starts 0.25 px past the notice's unrounded right edge, at the viewport's top strip.
    const card = assembly.cardBox(clusters[1]);
    const v = boxOf(viewport());
    assembly.moveCluster([...clusters[1]][0], unrounded + noticeWidth + 0.25 - v.minX - card.minX, v.minY + 4 - v.minY - card.minY);
    viewport().dispatchEvent(new Event("scroll"));
    const box = noticeBox();
    for (const other of cardBoxes()) expect(overlap(box, other), `${JSON.stringify(other)} under ${JSON.stringify(box)}`).toBe(false);
  });

  it("on a full board, in a portrait window too short for the spectrum panel to be seen, covers the fewest cards and no open valence", async () => {
    await mount();
    resizeTo(300, 360);
    game!.loadProblem(0, 0);
    game!.setMode("fragments");
    clickPort(1, 0);
    clickPort(1, 1);
    expect(shown()).toBe(SAME_ATOM_NOTICE);
    const workspace = byId("workspace-container");
    const seen = 360 - 52;
    let scrollTop = 0;
    Object.defineProperty(workspace, "scrollTop", { configurable: true, get: () => scrollTop, set: (value: number) => { scrollTop = value; } });
    const contentHeight = px(byId("fragment-canvas").style.height);
    expect(contentHeight).toBeGreaterThan(seen);
    const view = boxOf(viewport());
    for (const at of [0, contentHeight - seen]) {
      scrollTop = at;
      workspace.dispatchEvent(new Event("scroll"));
      const box = noticeBox();
      const height = box.maxY - box.minY;
      expect(box.minY, `scrolled to ${at}`).toBeGreaterThanOrEqual(at);
      expect(box.maxY, `scrolled to ${at}`).toBeLessThanOrEqual(at + seen);
      for (const point of valences()) expect(covers(box, point), `scrolled to ${at}`).toBe(false);
      // No other seen place of the same size, in the viewport or at the edge of what is seen, covers fewer cards.
      const count = (minY: number) => cardBoxes().filter(card => overlap({ ...box, minY, maxY: minY + height }, card)).length;
      for (const other of [view.minY + 4, view.maxY - 4 - height, at + 4, at + seen - 4 - height]) {
        if (other < at || other + height > at + seen) continue;
        const clear = valences().every(point => !covers({ ...box, minY: other, maxY: other + height }, point));
        if (clear) expect(count(box.minY), `scrolled to ${at}, against ${other}`).toBeLessThanOrEqual(count(other));
      }
    }
  });

  it("moves out of the way when the drawing slides under it (a drag or a scroll redraws it)", async () => {
    await mount();
    resizeTo(1440, 900);
    game!.loadProblem(0, 0);
    game!.setMode("fragments");
    clickPort(1, 0);
    clickPort(1, 1);
    expect(shown()).toBe(SAME_ATOM_NOTICE);
    const old = noticeBox();
    // Slide an open valence to the middle of where the notice is.
    const [point] = valences();
    expect(covers(old, point)).toBe(false);
    const { assembly } = game!;
    assembly.moveCluster(0, (old.minX + old.maxX) / 2 - point.x, (old.minY + old.maxY) / 2 - point.y);
    expect(valences().some(moved => covers(old, moved))).toBe(true);
    // Redrawn (as a drag or a scroll redraws): placed again, clear of every valence.
    viewport().dispatchEvent(new Event("scroll"));
    expect(shown()).toBe(SAME_ATOM_NOTICE);
    const box = noticeBox();
    for (const moved of valences()) expect(covers(box, moved), `${JSON.stringify(moved)} under ${JSON.stringify(box)}`).toBe(false);
  });
});
