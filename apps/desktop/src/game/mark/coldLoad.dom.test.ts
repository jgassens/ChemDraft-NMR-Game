// @vitest-environment jsdom
/**
 * A cold load: Mark's page is up while ChemDraft's editor code is still being fetched (deferredSurface.ts).
 * The fetch starts only once the page has rendered its first problem and painted, and only for Draw mode.
 * Until the editor is ready his toolbar is disabled with a loading hint, nothing pressed on it is lost into
 * a half-loaded editor, and Start Now does not start Draw's time; once it is ready the toolbar works and
 * the time starts. Fragments mode needs no editor: its time runs at once, and runs even when the editor
 * cannot be loaded. The browser's close and reload chords are cancelled from the start.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TUTORIAL_SEEN_KEY } from "./tutorial";
import { mountMarkGame, EDITOR_LOADING_HINT, type MarkGame } from "./app";
import { createDeferredDrawSurface, EDITOR_LOAD_FAILED_NOTICE } from "./deferredSurface";
import type { DrawSurfaceFactory } from "./drawSurface";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import type { MarkPredictor } from "./predictor";
import { FakeDrawSurface } from "./testSurface";
import { drawnDocument } from "./testMolecules";

const silentPredictor: MarkPredictor = { predict: () => new Promise(() => undefined), close: () => undefined };
const text = (id: string) => document.getElementById(id)?.textContent?.trim();
const toolbarButtons = () => [...document.querySelectorAll<HTMLButtonElement>("#draw-toolbar button")];

describe("NMR Match while the drawing editor loads", () => {
  let game: MarkGame | undefined;
  let resolveLoad: (factory: DrawSurfaceFactory) => void;
  let rejectLoad: (error: Error) => void;
  let editor: FakeDrawSurface;
  /** What the page showed each time the editor's code was asked for. */
  let loads: { problem: string | undefined; toolbar: number }[];

  /** One frame and the task after it: the page has painted. */
  const paint = () => vi.advanceTimersByTimeAsync(50);

  beforeEach(() => {
    localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    editor = new FakeDrawSurface();
    // The editor's chunk arrives, then MainWindow takes a moment more to publish (ready).
    editor.ready = false;
    const loading = new Promise<DrawSurfaceFactory>((resolve, reject) => { resolveLoad = resolve; rejectLoad = reject; });
    loads = [];
    game = mountMarkGame(document, {
      createDrawSurface: host => createDeferredDrawSurface(host, () => {
        loads.push({ problem: text("problem-hint-label"), toolbar: toolbarButtons().length });
        return loading;
      }),
      createPredictor: () => silentPredictor, debounceMs: 0, autoDismissSplash: false, shortcutPlatform: "macos"
    });
    // Fragments is the starting mode; these tests begin in Draw.
    game.setMode("draw");
  });

  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("fetches the editor only after the page has rendered its first problem and painted", async () => {
    // Mounted, first problem rendered, nothing fetched yet.
    expect(text("problem-hint-label")).toBeTruthy();
    expect(loads).toEqual([]);
    await paint();
    expect(loads).toEqual([{ problem: text("problem-hint-label"), toolbar: toolbarButtons().length }]);
    expect(loads[0]!.problem).toBeTruthy();
    expect(loads[0]!.toolbar).toBeGreaterThan(8);
    // Once only.
    game!.setMode("fragments");
    game!.setMode("draw");
    await paint();
    expect(loads).toHaveLength(1);
  });

  it("does not fetch the editor for a player in Fragments mode, and fetches it on the first switch to Draw", async () => {
    game!.setMode("fragments");
    await paint();
    vi.advanceTimersByTime(60_000);
    expect(loads).toEqual([]);
    game!.setMode("draw");
    expect(loads).toHaveLength(1);
    resolveLoad(() => editor);
    editor.ready = true;
    await vi.advanceTimersByTimeAsync(0);
    expect([...document.querySelectorAll<HTMLButtonElement>("#draw-toolbar .tool-btn")].every(button => !button.disabled)).toBe(true);
  });

  it("runs Fragments mode's clock while the editor loads, and holds it in Draw until the editor is ready", async () => {
    await paint();
    document.getElementById("btn-skip-splash")!.click();
    vi.advanceTimersByTime(5_000);
    expect(text("timer-display")).toBe("20.0s");
    // Fragments needs no editor: its time runs now (Ethyl Acetate's 20 s, then his 10 s grace period).
    game!.setMode("fragments");
    vi.advanceTimersByTime(5_000);
    expect(text("timer-display")).toBe("15.0s");
    // Back to Draw, still loading: held, the time kept.
    game!.setMode("draw");
    vi.advanceTimersByTime(30_000);
    expect(text("timer-display")).toBe("15.0s");
    // Ready: it runs on from where it was.
    resolveLoad(() => editor);
    await vi.advanceTimersByTimeAsync(0);
    editor.load();
    vi.advanceTimersByTime(5_000);
    expect(text("timer-display")).toBe("10.0s");
  });

  it("says so in Draw when the editor cannot be loaded, and Fragments plays on with its clock", async () => {
    await paint();
    game!.dismissSplashScreen();
    rejectLoad(new Error("network"));
    await vi.advanceTimersByTimeAsync(0);
    expect(text("draw-hint-text")).toBe(EDITOR_LOAD_FAILED_NOTICE);
    expect(document.getElementById("draw-hint")!.classList.contains("hidden")).toBe(false);
    vi.advanceTimersByTime(30_000);
    expect(text("timer-display")).toBe("20.0s");
    game!.setMode("fragments");
    expect(document.getElementById("fragment-toolbar")!.classList.contains("hidden")).toBe(false);
    vi.advanceTimersByTime(5_000);
    expect(text("timer-display")).toBe("15.0s");
  });

  it("keeps the toolbar disabled with a loading hint and the clock stopped until the editor is ready", async () => {
    await paint();
    expect(toolbarButtons().length).toBeGreaterThan(8);
    expect(toolbarButtons().every(button => button.disabled)).toBe(true);
    expect(document.getElementById("draw-toolbar")!.hasAttribute("aria-busy")).toBe(true);
    expect(text("draw-hint-text")).toBe(EDITOR_LOADING_HINT);

    // Start Now while the editor's code is still loading: the time does not run.
    document.getElementById("btn-skip-splash")!.click();
    expect(document.getElementById("splash-screen")!.dataset.dismissed).toBe("true");
    vi.advanceTimersByTime(30_000);
    expect(text("timer-display")).toBe("20.0s");

    // The chunk has arrived, the editor has not published yet: still loading.
    resolveLoad(() => editor);
    await vi.advanceTimersByTimeAsync(0);
    expect(toolbarButtons().every(button => button.disabled)).toBe(true);
    // A click on a disabled button reaches no tool.
    document.querySelector<HTMLButtonElement>('#draw-toolbar [data-tool="bond-2"]')!.click();
    expect(editor.selected).toEqual([]);
    vi.advanceTimersByTime(30_000);
    expect(text("timer-display")).toBe("20.0s");

    // Ready: the toolbar works, Clear waits for a drawing, and the time starts now.
    editor.load();
    expect(document.getElementById("draw-toolbar")!.hasAttribute("aria-busy")).toBe(false);
    expect(document.querySelectorAll<HTMLButtonElement>("#draw-toolbar .tool-btn")).not.toHaveLength(0);
    expect([...document.querySelectorAll<HTMLButtonElement>("#draw-toolbar .tool-btn")].every(button => !button.disabled)).toBe(true);
    expect((document.getElementById("btn-undo") as HTMLButtonElement).disabled).toBe(false);
    expect((document.getElementById("btn-clear") as HTMLButtonElement).disabled).toBe(true);
    expect(text("draw-hint-text")).not.toBe(EDITOR_LOADING_HINT);
    document.querySelector<HTMLButtonElement>('#draw-toolbar [data-tool="bond-2"]')!.click();
    expect(editor.selected).toEqual(["bond-2"]);
    editor.commit(drawnDocument(["C", "C"], [[0, 1, 1]]));
    expect((document.getElementById("btn-clear") as HTMLButtonElement).disabled).toBe(false);
    // Ethyl Acetate: 20 s (then a 10 s grace period), counted from now.
    vi.advanceTimersByTime(5_000);
    expect(text("timer-display")).toBe("15.0s");
  });

  it("starts the clock at Start Now when the editor is already ready", async () => {
    await paint();
    editor.ready = true;
    resolveLoad(() => editor);
    await vi.advanceTimersByTimeAsync(0);
    expect(toolbarButtons().filter(button => button.id !== "btn-clear").every(button => !button.disabled)).toBe(true);
    game!.dismissSplashScreen();
    vi.advanceTimersByTime(5_000);
    expect(text("timer-display")).toBe("15.0s");
  });

  it("says so when the editor's code cannot be fetched, and keeps the toolbar disabled", async () => {
    await paint();
    rejectLoad(new Error("network"));
    await vi.advanceTimersByTimeAsync(0);
    expect(text("draw-hint-text")).toBe(EDITOR_LOAD_FAILED_NOTICE);
    expect(toolbarButtons().every(button => button.disabled)).toBe(true);
  });

  it.each([
    ["macos", [{ key: "r", metaKey: true }, { key: "R", metaKey: true, shiftKey: true }, { key: "w", metaKey: true }, { key: "W", metaKey: true, shiftKey: true }]],
    ["windows", [{ key: "r", ctrlKey: true }, { key: "F5" }, { key: "w", ctrlKey: true }, { key: "W", ctrlKey: true, shiftKey: true }, { key: "F4", ctrlKey: true }]]
  ] as const)("cancels the browser's reload and close chords (%s) before the editor has loaded, in Draw and Fragments mode", async (os, chords) => {
    game!.dispose();
    document.body.innerHTML = MARK_BODY_HTML;
    let fetched = 0;
    game = mountMarkGame(document, {
      createDrawSurface: host => createDeferredDrawSurface(host, () => { fetched++; return new Promise(() => undefined); }),
      createPredictor: () => silentPredictor, debounceMs: 0, autoDismissSplash: false, shortcutPlatform: os
    });
    // Start Now, then Fragments, before the editor's code has arrived (on a slow load, it never does here).
    game.dismissSplashScreen();
    await paint();
    for (const mode of ["draw", "fragments"] as const) {
      game.setMode(mode);
      for (const chord of chords) {
        const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...chord });
        document.body.dispatchEvent(event);
        expect(event.defaultPrevented, `${os} ${mode} ${JSON.stringify(chord)}`).toBe(true);
      }
      // Typing is left alone.
      const typing = new KeyboardEvent("keydown", { key: "w", bubbles: true, cancelable: true });
      document.body.dispatchEvent(typing);
      expect(typing.defaultPrevented).toBe(false);
    }
    expect(fetched).toBe(1);
    expect(document.querySelector("#draw-editor main")).toBeNull();
  });
});
