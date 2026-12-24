// @vitest-environment jsdom
/**
 * The controls of the options panel on the page: loading a structures.js from either mode (the panel closes on the
 * new first problem; a file that cannot be used leaves the problems and the panel as they were), How to play and
 * the debug panel's switch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { mountMarkGame, type MarkGame } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import { LANDSCAPE_PHONE_MEDIA_QUERY, UPRIGHT_PHONE_MEDIA_QUERY } from "./phoneLayout";
import { cascaded, pageRules } from "./testCascade";
import { drawnDocument } from "./testMolecules";
import { FakeDrawSurface } from "./testSurface";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const text = (id: string) => byId(id).textContent?.trim();
const click = (id: string) => byId(id).click();
const settle = () => vi.advanceTimersByTimeAsync(0);
const ALCOHOLS = JSON.stringify({ defaultTimeLimit: 40, levels: [{ title: "Alcohols", problems: [
  { name: "Ethanol", smiles: "CCO", hint: "An alcohol" }, { name: "Methanol", smiles: "CO" }
] }] });

describe("the options panel's controls on the page", () => {
  let game: MarkGame | undefined;
  let surface: FakeDrawSurface;
  let alert: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    alert = vi.spyOn(window, "alert").mockImplementation(() => undefined);
    localStorage.clear();
    localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    surface = new FakeDrawSurface();
    game = mountMarkGame(document, {
      createDrawSurface: () => surface, debounceMs: 0, autoDismissSplash: false,
      createPredictor: () => ({ predict: async () => ({ result: fakeResult([]), atomIds: [] }), close: () => undefined })
    });
    game.dismissSplashScreen();
  });
  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
    localStorage.clear();
  });

  /** Open the gear, press Load structures.js and pick a file. */
  const load = async (source: string, name: string) => {
    const input = byId<HTMLInputElement>("structures-file-input");
    const picker = vi.spyOn(input, "click").mockImplementation(() => undefined);
    if (byId("options-panel").hidden) click("btn-options");
    const button = byId("btn-load-structures");
    button.focus();
    button.click();
    expect(picker).toHaveBeenCalledTimes(1);
    picker.mockRestore();
    Object.defineProperty(input, "files", { configurable: true, value: [new File([source], name)] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect(input.files === null || alert.mock.calls.length > 0 || !byId("options-loaded-file").hidden).toBe(true));
    await settle();
  };

  it("starts a file loaded in Draw mode on its first problem, in Draw, with a clean canvas and its own time", async () => {
    game!.setMode("draw");
    surface.commit(drawnDocument(["C", "C"], [[0, 1, 1]]));
    vi.advanceTimersByTime(3_000);
    const drawing = surface.document;
    await load(ALCOHOLS, "alcohols.js");
    expect(alert).not.toHaveBeenCalled();
    expect(byId("options-panel").hidden).toBe(true);
    // Focus was on the button, now hidden: the gear has it.
    expect(document.activeElement).toBe(byId("btn-options"));
    expect(text("problem-counter")).toBe("Problem 1 / 2");
    expect(text("problem-hint-label")).toBe("An alcohol");
    expect(document.querySelector('.mode-btn[data-mode="draw"]')!.getAttribute("aria-pressed")).toBe("true");
    expect(byId("draw-toolbar").classList.contains("hidden")).toBe(false);
    expect(surface.document).not.toBe(drawing);
    expect(text("remaining-formula-display")).toBe("C2 H6 O");
    expect(text("timer-display")).toBe("40.0s");
    vi.advanceTimersByTime(1_000);
    expect(text("timer-display")).toBe("39.0s");
    // It is solved in Draw, and Fragments deals the same problem.
    surface.commit(drawnDocument(["C", "C", "O"], [[0, 1, 1], [1, 2, 1]]));
    expect(text("match-text")).toBe("Matched!");
    click("btn-next-problem");
    expect(text("problem-counter")).toBe("Problem 2 / 2");
    game!.setMode("fragments");
    expect(game!.assembly.fragments.length).toBeGreaterThan(0);
    // The panel names the file while its problems are in play.
    click("btn-options");
    expect(byId("options-loaded-file").hidden).toBe(false);
    expect(text("options-loaded-file")).toBe("Loaded: alcohols.js");
    expect(text("btn-load-structures")).toBe("Load structures.js");
  });

  it("starts a file loaded in Fragments mode with its cards dealt", async () => {
    await load(ALCOHOLS, "alcohols.js");
    expect(byId("options-panel").hidden).toBe(true);
    expect(text("problem-hint-label")).toBe("An alcohol");
    expect(game!.assembly.fragments).toHaveLength(3);
    expect(text("options-loaded-file")).toBe("Loaded: alcohols.js");
  });

  it.each(["draw", "fragments"] as const)("keeps the problems and the open panel when a file cannot be used, in %s", async mode => {
    game!.setMode(mode);
    const before = [text("problem-counter"), text("problem-hint-label")];
    await load("const LEVELS = [{ title: go(), problems: [] }];", "bad.js");
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toMatch(/^Failed to load structures file: /);
    expect([text("problem-counter"), text("problem-hint-label")]).toEqual(before);
    expect(byId("options-panel").hidden).toBe(false);
    expect(document.activeElement).toBe(byId("btn-load-structures"));
    expect(byId("options-loaded-file").hidden).toBe(true);
  });

  it("keeps naming the file in play when a second file cannot be used", async () => {
    await load(ALCOHOLS, "alcohols.js");
    await load("not a bank", "bad.js");
    expect(alert).toHaveBeenCalledTimes(1);
    expect(text("options-loaded-file")).toBe("Loaded: alcohols.js");
    expect(byId("options-panel").hidden).toBe(false);
  });

  it("opens the guide from the panel, which closes, and gives focus to the gear when the guide closes", () => {
    game!.setMode("draw");
    click("btn-options");
    click("btn-how-to-play");
    expect(byId("options-panel").hidden).toBe(true);
    expect(byId("tutorial-overlay").hidden).toBe(false);
    click("tutorial-skip");
    expect(document.activeElement).toBe(byId("btn-options"));
  });

  it("turns the debug panel on and off, stored nowhere", () => {
    const debug = byId("options-debug");
    const stored = JSON.stringify(localStorage);
    expect(byId("debug-panel").classList.contains("hidden")).toBe(true);
    click("btn-options");
    debug.click();
    expect(debug.getAttribute("aria-checked")).toBe("true");
    expect(byId("debug-panel").classList.contains("hidden")).toBe(false);
    expect(text("debug-target-smiles")).toContain("Ethyl Acetate");
    expect(byId("options-panel").hidden).toBe(false);
    debug.click();
    expect(byId("debug-panel").classList.contains("hidden")).toBe(true);
    expect(JSON.stringify(localStorage)).toBe(stored);
  });

  it("offers Debug nowhere the debug panel itself is hidden: on phones, both ways up", () => {
    const rules = pageRules();
    const row = byId("options-debug-row");
    const debugPanel = byId("debug-panel");
    for (const viewport of [{ width: 390, height: 699 }, { width: 750, height: 326 }]) {
      expect(cascaded(row, "display", viewport, rules), JSON.stringify(viewport)).toBe("none");
      expect(cascaded(debugPanel, "display", viewport, rules)).toBe("none");
    }
    for (const viewport of [{ width: 768, height: 1024 }, { width: 1280, height: 720 }]) {
      expect(cascaded(row, "display", viewport, rules), JSON.stringify(viewport)).not.toBe("none");
    }
    // Every other row is offered there.
    const css = document.querySelector("style")!.textContent!;
    for (const query of [LANDSCAPE_PHONE_MEDIA_QUERY, UPRIGHT_PHONE_MEDIA_QUERY]) expect(css).toContain(`@media ${query}`);
    expect(css.match(/#options-[a-z-]+(?=[^{}]*\{ display: none)/g)).toEqual(["#options-debug-row", "#options-debug-row"]);
  });
});
