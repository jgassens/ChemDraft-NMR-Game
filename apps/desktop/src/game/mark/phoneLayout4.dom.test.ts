// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, type MarkGame, type MarkGameOptions } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import { LANDSCAPE_PHONE_MEDIA_QUERY, UPRIGHT_PHONE_MEDIA_QUERY } from "./phoneLayout";
import type { MarkPredictor } from "./predictor";
import { drawnDocument } from "./testMolecules";
import { FakeDrawSurface } from "./testSurface";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

const ETHYL_ACETATE: Parameters<typeof drawnDocument> = [["C", "C", "O", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 2], [3, 5, 1]]];
const ETHANE_BANK = JSON.stringify({ levels: [{ title: "Level 1", problems: [{ name: "Ethane", smiles: "CC", hint: "Ethane", fragments: [{ smiles: "C(*)(*)*" }, { smiles: "C(*)(*)*" }] }] }] });
const TWO_LEVEL_BANK = JSON.stringify({ levels: [
  { title: "Level 1", problems: [{ name: "Ethyl Acetate", smiles: "CCOC(=O)C", hint: "Ethyl Acetate" }] },
  { title: "Level 2: A considerably longer next-problem label", problems: [{ name: "Ethane", smiles: "CC", hint: "Ethane" }] }
] });
const NOTICE_BANK = JSON.stringify({ levels: [{ title: "Level 1", problems: [
  { name: "Radical", smiles: "O=[N]=O" }, { name: "Ethane", smiles: "CC" }
] }] });

const originalSize = { width: window.innerWidth, height: window.innerHeight };
let game: MarkGame | undefined;
let surface: FakeDrawSurface | undefined;

const byId = (id: string) => document.getElementById(id)!;
const resize = (width: number, height: number) => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
  window.dispatchEvent(new Event("resize"));
};

function mount(width: number, height: number, loadBankText?: MarkGameOptions["loadBankText"]): MarkGame {
  resize(width, height);
  const workspace = byId("workspace-container");
  Object.defineProperty(workspace, "clientWidth", { configurable: true, get: () => window.innerWidth });
  Object.defineProperty(workspace, "clientHeight", {
    configurable: true,
    get: () => window.innerHeight - (window.innerWidth <= 600 && window.innerHeight >= window.innerWidth ? 56 : window.innerWidth <= 950 && window.innerHeight <= 500 ? 44 : 52)
  });
  surface = new FakeDrawSurface();
  const predictor: MarkPredictor = { predict: async () => ({ result: fakeResult([]), atomIds: [] }), close: () => undefined };
  game = mountMarkGame(document, {
    createDrawSurface: () => surface!, createPredictor: () => predictor, debounceMs: 0, autoDismissSplash: false,
    ...(loadBankText ? { loadBankText } : {})
  });
  return game;
}

const solveDraw = () => surface!.commit(drawnDocument(...ETHYL_ACETATE));
const surfaceStyles = () => ["draw-surface", "draw-canvas", "draw-editor"].map(id => byId(id).style.cssText);
const cssBlock = (query: string) => {
  const css = document.querySelector("style")!.textContent!;
  const at = css.indexOf(`@media ${query}`);
  const open = css.indexOf("{", at);
  let depth = 0;
  for (let index = open; index < css.length; index++) {
    if (css[index] === "{") depth++;
    else if (css[index] === "}" && --depth === 0) return css.slice(open + 1, index);
  }
  throw new Error(`Unclosed media query ${query}`);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
  localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  document.body.className = MARK_BODY_CLASS;
  document.body.innerHTML = MARK_BODY_HTML;
});

afterEach(() => {
  game?.dispose();
  game = undefined;
  surface = undefined;
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = "";
  localStorage.clear();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: originalSize.width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: originalSize.height });
});

describe("round-4 phone Draw controls", () => {
  it("puts three actions in row 1 and all ten drawing tools in a non-scrolling row 2 at 360px", () => {
    mount(360, 699).setMode("draw");
    const actions = byId("draw-action-tools");
    expect([...actions.querySelectorAll("button")].map(button => button.dataset.tool ?? button.id)).toEqual(["erase", "btn-undo", "btn-clear"]);
    const tools = [...byId("draw-toolbar").querySelectorAll<HTMLButtonElement>("#draw-bond-tools button, #draw-atom-tools button")];
    expect(tools.map(button => button.dataset.tool)).toEqual(["bond-1", "bond-2", "bond-3", "ring-6", "atom-C", "atom-O", "atom-N", "atom-F", "atom-Cl", "atom-Br"]);
    const css = cssBlock(UPRIGHT_PHONE_MEDIA_QUERY);
    expect(css).toContain("#draw-toolbar > #draw-action-tools { position: absolute; box-sizing: border-box; left: 4px; top: -54px; width: 134px; height: 50px;");
    expect(css).toContain("#draw-toolbar button { box-sizing: border-box; min-width: 32px; height: 40px; min-height: 40px; flex: 1 1 32px; }");
    expect(css).toContain("gap: 1px; padding: 4px; overflow: visible;");
    expect(css).toContain("#workspace-container:has(#draw-toolbar:not(.hidden)) #mode-switch { left: auto; right: 12px; transform: none; }");
    const rowContentWidth = (360 - 16) - 10;
    expect((rowContentWidth - 9) / 10).toBeGreaterThanOrEqual(32);
  });

  it.each([280, 326])("fits all 13 tools in two 32px rail columns at 750 x %i without moving the switch", height => {
    const mounted = mount(750, height);
    mounted.setMode("draw");
    expect(byId("draw-toolbar").querySelectorAll("button")).toHaveLength(13);
    expect(byId("mode-switch").style.left).toBe("84px");
    expect(byId("mode-switch").style.top).toBe("12px");
    const css = cssBlock(LANDSCAPE_PHONE_MEDIA_QUERY);
    expect(css).toContain("grid-template-columns: repeat(2, 32px); grid-auto-rows: 32px;");
    expect(css).toContain("height: 234px;");
    expect(css).toContain("#draw-toolbar.hidden { display: none; }");
    expect(css).toContain("width: 32px; min-width: 32px; height: 32px; min-height: 32px;");
    expect(css).toContain("overflow: visible;");
    expect(2 + 234).toBeLessThanOrEqual(height - 44);
    expect(css).toContain("#draw-surface { top: 66px; right: auto; bottom: 8px; left: 84px;");
  });

  it("caps only the short desktop spectrum so the 1024 x 480 toolbar stays above it", () => {
    mount(1024, 480).setMode("draw");
    const css = document.querySelector("style")!.textContent!;
    expect(css).toContain("@media (min-width: 951px) and (max-width: 1233px) and (max-height: 540px)");
    expect(css).toContain("#workspace-container:has(#draw-toolbar:not(.hidden)) #spectrum-panel { height: min(315px, calc(100% - 124px)); max-height: calc(100% - 124px); }");
    const workspaceHeight = 480 - 52;
    const spectrumHeight = Math.min(315, workspaceHeight - 124);
    const spectrumTop = workspaceHeight - 12 - spectrumHeight;
    expect(spectrumTop).toBeGreaterThanOrEqual(60 + 44 + 8);
  });
});

describe("the phone atoms chip", () => {
  it("stays in the spectrum header and keeps full accessible names in all three states", () => {
    mount(390, 699).setMode("draw");
    const card = byId("remaining-formula-card");
    const display = byId("remaining-formula-display");
    expect(card.parentElement).toBe(byId("spectrum-atoms-slot"));
    expect(display.textContent).toBe("C4 H8 O2");
    expect(card.getAttribute("aria-label")).toBe("Atoms remaining: C4 H8 O2");

    surface!.commit(drawnDocument(["O", "O", "O"], [[0, 1, 1], [1, 2, 1]]));
    expect(display.textContent).toBe("O +1");
    expect(card.getAttribute("aria-label")).toContain("Used too much O");

    solveDraw();
    expect(display.textContent).toBe("✓");
    expect(card.getAttribute("aria-label")).toBe("All atoms placed");
    const css = cssBlock(UPRIGHT_PHONE_MEDIA_QUERY);
    expect(css).toContain("max-height: 36px;");
    expect(css).toContain("min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;");

    resize(1024, 768);
    expect(card.parentElement).toBe(byId("hud-right"));
    expect(display.textContent).toBe("All atoms placed ✓");
  });
});

describe("solving never moves the drawing", () => {
  it("swaps upright Draw row 2 for the solved bar and restores tools after Undo, Erase and Clear", () => {
    mount(390, 699).setMode("draw");
    const before = surfaceStyles();
    solveDraw();
    expect(byId("match-text").textContent).toBe("Matched!");
    expect(byId("congrats-overlay").classList.contains("hidden")).toBe(false);
    expect(surfaceStyles()).toEqual(before);
    vi.advanceTimersByTime(450);
    expect(byId("next-problem-cta-wrap").classList.contains("hidden")).toBe(false);
    const css = cssBlock(UPRIGHT_PHONE_MEDIA_QUERY);
    expect(css).toContain("#workspace-container:has(#draw-toolbar:not(.hidden)) #congrats-overlay { top: 66px; height: 50px; }");
    expect(css).toContain("#draw-toolbar > :is(#draw-bond-tools, #draw-atom-tools) { visibility: hidden; }");
    expect(css).not.toContain("#workspace-container:has(#congrats-overlay:not(.hidden)) #draw-surface");
    expect(css).toContain("#draw-tool-notice { left: 8px; top: 120px;");

    surface!.undo();
    expect(byId("congrats-overlay").classList.contains("hidden")).toBe(true);
    expect(surfaceStyles()).toEqual(before);
    solveDraw();
    surface!.clear();
    expect(byId("congrats-overlay").classList.contains("hidden")).toBe(true);
    solveDraw();
    surface!.commit(drawnDocument(["C", "C"], [[0, 1, 1]]));
    expect(byId("congrats-overlay").classList.contains("hidden")).toBe(true);
    expect(surfaceStyles()).toEqual(before);
  });

  it("uses the sideways page header for a long Draw solved label without changing any canvas box", async () => {
    const mounted = mount(750, 280, async () => TWO_LEVEL_BANK);
    await mounted.bankLoaded;
    mounted.setMode("draw");
    const before = surfaceStyles();
    solveDraw();
    const overlay = byId("congrats-overlay");
    expect(overlay.parentElement).toBe(document.querySelector(".hdr-problem-info"));
    expect(overlay.classList.contains("header-solved")).toBe(true);
    expect(surfaceStyles()).toEqual(before);
    vi.advanceTimersByTime(450);
    const next = byId("btn-congrats-next");
    expect(next.textContent).toContain("Start Level 2: A considerably longer next-problem label");
    expect(byId("next-problem-cta-wrap").classList.contains("hidden")).toBe(false);
    const css = cssBlock(LANDSCAPE_PHONE_MEDIA_QUERY);
    expect(css).toContain(".hdr-problem-info:has(> #congrats-overlay.header-solved) { flex: 1 1 auto; min-width: 100px; height: 40px; padding: 0; }");
    expect(css).toContain("#btn-congrats-next span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }");
    expect(css).toContain("#btn-congrats-next { box-sizing: border-box; min-width: 40px; max-width: 100%; min-height: 40px;");
    expect(css).not.toContain("#workspace-container:has(#congrats-overlay:not(.hidden)) #draw-surface");
  });

  it("uses the same sideways header in Fragments without resizing its board, before or after Next appears", async () => {
    const mounted = mount(750, 326, async () => ETHANE_BANK);
    await mounted.bankLoaded;
    mounted.setMode("fragments");
    const before = [byId("fragment-viewport").style.cssText, byId("fragment-canvas").style.cssText, byId("spectrum-panel").style.cssText];
    expect(mounted.assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" })).toBe(true);
    mounted.refresh();
    expect(byId("match-text").textContent).toBe("Spectrum Matched!");
    expect(byId("congrats-overlay").parentElement).toBe(document.querySelector(".hdr-problem-info"));
    expect([byId("fragment-viewport").style.cssText, byId("fragment-canvas").style.cssText, byId("spectrum-panel").style.cssText]).toEqual(before);
    vi.advanceTimersByTime(450);
    expect([byId("fragment-viewport").style.cssText, byId("fragment-canvas").style.cssText, byId("spectrum-panel").style.cssText]).toEqual(before);
    byId("btn-frag-undo").click();
    expect(byId("congrats-overlay").classList.contains("hidden")).toBe(true);
    expect([byId("fragment-viewport").style.cssText, byId("fragment-canvas").style.cssText, byId("spectrum-panel").style.cssText]).toEqual(before);
  });
});

describe("phone notices", () => {
  it("puts an upright Fragments question-bank notice over the spectrum without shrinking the board", async () => {
    const mounted = mount(390, 699, async () => NOTICE_BANK);
    await mounted.bankLoaded;
    mounted.setMode("fragments");
    const notice = byId("bank-notice");
    expect(notice.classList.contains("hidden")).toBe(false);
    expect(notice.parentElement).toBe(byId("spectrum-panel"));
    expect(notice.classList.contains("phone-spectrum-notice")).toBe(true);
    const before = byId("fragment-viewport").style.cssText;
    byId("btn-dismiss-bank-notice").click();
    expect(byId("fragment-viewport").style.cssText).toBe(before);
  });
});
