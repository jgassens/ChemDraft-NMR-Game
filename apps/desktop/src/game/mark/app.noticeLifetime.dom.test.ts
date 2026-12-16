// @vitest-environment jsdom
/**
 * Fragments mode's click notice (#fragment-click-notice: a refused join or break, an unanchored join, a dead end)
 * follows one rule: it lives until the player's next action. Every action clears it as it starts (a press in the
 * fragment viewport, a drag or a pan among them; Escape; Undo, Reset, Break a Bond; a mode switch, even to the
 * mode already shown; a new problem) and may then set a new one; hovering never clears it, and it is never shown
 * while the problem is matched. It floats over the fragment viewport where it covers no open valence of the
 * structure being built, and never moves a card or the viewport.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { SAME_ATOM_NOTICE } from "./assembly";
import { DEAD_END_NOTICE, DEAD_END_STUCK_NOTICE, mountMarkGame, UNANCHORED_JOIN_NOTICE, type MarkGame } from "./app";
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
const pointer = (target: EventTarget, type: string, x: number, y: number) => {
  const Ctor = (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
  const event = new Ctor(type, { clientX: x, clientY: y, bubbles: true });
  Object.defineProperty(event, "pointerId", { value: 1 });
  target.dispatchEvent(event);
};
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
  it("a. Ethyl Acetate: a mode switch, or a click on the mode already shown, clears it, also from a dead end", async () => {
    await mount();
    game!.loadProblem(0, 0);
    game!.setMode("fragments");
    // Loose CH2, then loose CO.
    clickPort(1);
    clickPort(3);
    expect(shown()).toBe(UNANCHORED_JOIN_NOTICE);
    modeButton("draw").click();
    expect(shown()).toBeNull();
    modeButton("fragments").click();
    expect(shown()).toBeNull();

    clickPort(1);
    clickPort(3);
    expect(shown()).toBe(UNANCHORED_JOIN_NOTICE);
    modeButton("fragments").click();
    expect(shown()).toBeNull();

    // A dead end: the primary CH3 joined to the other CH3, then a loose valence clicked. Break or Undo can free one.
    clickPort(0);
    clickPort(4);
    expect(game!.assembly.openValencesOnPrimary()).toBe(0);
    expect(matchText()).not.toMatch(/Matched/);
    clickPort(1);
    expect(shown()).toBe(DEAD_END_NOTICE);
    modeButton("fragments").click();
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

  it("c. a drag that solves the deal clears a notice showing; the stuck dead end says only that", async () => {
    await mount(bank({ name: "Ethane", smiles: "CC", fragments: ["CC", "O*"] }));
    expect(document.getElementById("problem-hint-label")!.textContent).toBe("Ethane");
    expect(game!.assembly.untouched).toBe(true);
    expect(matchText()).not.toMatch(/Matched/);
    // Untouched: nothing to break, nothing to undo.
    clickPort(1);
    expect(shown()).toBe(DEAD_END_STUCK_NOTICE);

    // Drag the primary CC card: the deal becomes the player's, and is ethane.
    const box = game!.assembly.containerBox(game!.assembly.objectOfFragment(0)!);
    const at = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
    expect(game!.assembly.hitTestCluster(at.x, at.y)).toBe(0);
    pointer(viewport(), "pointerdown", at.x, at.y);
    pointer(window, "pointermove", at.x + 30, at.y + 20);
    pointer(window, "pointerup", at.x + 30, at.y + 20);
    expect(game!.assembly.untouched).toBe(false);
    expect(matchText()).toBe("Spectrum Matched!");
    expect(shown()).toBeNull();
  });

  it("d. propane: the same-atom refusal goes when a loose valence is selected, and Escape shows nothing", async () => {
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
    (document.getElementById("btn-frag-undo") as HTMLButtonElement).click();
    expect(shown()).toBeNull();
    refuse();
    (document.getElementById("btn-frag-reset") as HTMLButtonElement).click();
    expect(shown()).toBeNull();
    refuse();
    // Nothing joined yet, so Break a Bond does nothing else; it is still an action.
    (document.getElementById("btn-break-bond") as HTMLButtonElement).click();
    expect(shown()).toBeNull();
    refuse();
    (document.getElementById("btn-next-problem") as HTMLButtonElement).click();
    expect(shown()).toBeNull();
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

  for (const [width, height] of [[320, 568], [375, 667], [1024, 600], [1440, 900]]) {
    it(`at ${width} x ${height}: Ethyl Acetate's unanchored-join notice covers no open valence of the primary`, async () => {
      await mount();
      resizeTo(width, height);
      game!.loadProblem(0, 0);
      game!.setMode("fragments");
      const before = snapshot();
      clickPort(1);
      clickPort(3);
      expect(shown()).toBe(UNANCHORED_JOIN_NOTICE);
      expect(snapshot()).toBe(before);

      const notice = document.getElementById("fragment-click-notice")!;
      expect(notice.classList.contains("pointer-events-none")).toBe(true);
      const view = viewport().style;
      const viewBox = { minX: px(view.left), minY: px(view.top), maxX: px(view.left) + px(view.width), maxY: px(view.top) + px(view.height) };
      const [noticeWidth, noticeHeight] = noticeSize(notice);
      const box = { minX: px(notice.style.left), minY: px(notice.style.top), maxX: px(notice.style.left) + noticeWidth, maxY: px(notice.style.top) + noticeHeight };
      // Inside the viewport, which it may overlap (it takes no click), never past its edges.
      expect(box.minX).toBeGreaterThanOrEqual(viewBox.minX);
      expect(box.maxX).toBeLessThanOrEqual(viewBox.maxX + 1);
      expect(box.minY).toBeGreaterThanOrEqual(viewBox.minY);

      // The primary's open valences, where the page shows them, with the radius a click reaches.
      const { assembly } = game!;
      const reach = Math.max(8, 20 * assembly.scale);
      const valences = [...assembly.cluster(0)].flatMap(id => assembly.fragments[id].ports.filter(port => !port.connectedTo)
        .map(port => assembly.atomPosition(port.starAtomId)!)
        .map(point => ({ x: viewBox.minX + point.x - viewport().scrollLeft, y: viewBox.minY + point.y - viewport().scrollTop })));
      expect(valences.length).toBeGreaterThan(0);
      for (const point of valences) {
        const covered = point.x + reach > box.minX && point.x - reach < box.maxX && point.y + reach > box.minY && point.y - reach < box.maxY;
        expect(covered, `${JSON.stringify(point)} under ${JSON.stringify(box)}`).toBe(false);
      }
    });
  }
});
