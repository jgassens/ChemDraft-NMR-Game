// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isBlockedByModalDialog } from "@chemdraft/shortcut-engine";
import { mountMarkGame, type MarkGame } from "./app";
import { MARK_BODY_HTML } from "./markup";
import { FakeDrawSurface } from "./testSurface";
import { createTutorial, TUTORIAL_SEEN_KEY } from "./tutorial";

describe("How to play", () => {
  let game: MarkGame | undefined;
  const element = (id: string) => document.getElementById(id)!;
  const click = (id: string) => element(id).click();
  const mount = (platform: "macos" | "windows" = "windows") => {
    game = mountMarkGame(document, {
      createDrawSurface: () => new FakeDrawSurface(), autoDismissSplash: false, shortcutPlatform: platform,
      createPredictor: onStatus => {
        onStatus({ state: "unavailable" });
        return { predict: async () => { throw new Error("unavailable"); }, close: () => {} };
      }
    });
    game.dismissSplashScreen();
  };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    localStorage.clear();
    document.body.innerHTML = MARK_BODY_HTML;
  });
  afterEach(() => {
    game?.dispose();
    game = undefined;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    document.body.innerHTML = "";
  });
  it("opens once after the splash, navigates and remembers completion", () => {
    mount();
    expect(element("tutorial-overlay").hidden).toBe(false);
    expect(document.activeElement).toBe(element("tutorial-dialog"));
    expect(element("tutorial-counter").textContent).toBe("Step 1 of 9");
    click("tutorial-next");
    expect(element("tutorial-counter").textContent).toBe("Step 2 of 9");
    click("tutorial-back");
    expect(element("tutorial-counter").textContent).toBe("Step 1 of 9");
    for (let i = 0; i < 6; i++) click("tutorial-next");
    expect(element("tutorial-content").textContent).toContain("Click a lettered peak to see why it appears there.");
    for (let i = 0; i < 2; i++) click("tutorial-next");
    expect(element("tutorial-next").textContent).toBe("Start playing");
    expect(element("tutorial-content").textContent).toContain("To reopen this guide, open Options (the gear) and choose How to play.");
    click("tutorial-next");
    expect(localStorage.getItem(TUTORIAL_SEEN_KEY)).toBe("1");
    // How to play is in the closed options panel, so focus goes to the gear, after the first run too.
    expect(document.activeElement).toBe(element("btn-options"));
    click("btn-options");
    expect(element("options-panel").hidden).toBe(false);
    click("btn-how-to-play");
    expect(element("options-panel").hidden).toBe(true);
    expect(element("tutorial-overlay").hidden).toBe(false);
    expect(document.activeElement).toBe(element("tutorial-dialog"));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(element("tutorial-overlay").hidden).toBe(true);
    expect(element("options-panel").hidden).toBe(true);
    expect(document.activeElement).toBe(element("btn-options"));
    expect(localStorage.getItem(TUTORIAL_SEEN_KEY)).toBe("1");
  });
  it("does not open automatically when already seen", () => {
    localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
    mount();
    expect(element("tutorial-overlay").hidden).toBe(true);
    expect(isBlockedByModalDialog(document.body)).toBe(false);
    click("btn-how-to-play");
    expect(element("tutorial-overlay").hidden).toBe(false);
    expect(isBlockedByModalDialog(document.body)).toBe(true);
  });
  it("blocks game keys while open and leaves them alone after closing", () => {
    const tutorial = createTutorial(document, () => {});
    tutorial.showFirstRun();
    const listener = vi.fn();
    document.addEventListener("keydown", listener);
    const sendKey = (blocked: boolean) => {
      const event = new KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true });
      document.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(blocked);
    };
    sendKey(true);
    expect(listener).not.toHaveBeenCalled();
    click("tutorial-skip");
    expect(isBlockedByModalDialog(document.body)).toBe(false);
    const focused = document.activeElement;
    sendKey(false);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(focused);
    document.removeEventListener("keydown", listener);
    tutorial.dispose();
  });
  it("allows button activation and browser chords while blocking drawing and history keys", () => {
    const tutorial = createTutorial(document, () => {});
    tutorial.showFirstRun();
    const next = element("tutorial-next");
    next.focus();
    const send = (key: string, options: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options });
      next.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const received = vi.fn();
    next.addEventListener("keydown", received);
    for (const key of [" ", "Enter", "F5"]) expect(send(key)).toBe(false);
    expect(send("Tab", { shiftKey: true })).toBe(false);
    for (const key of ["r", "+", "-"]) expect(send(key, { ctrlKey: true })).toBe(false);
    expect(received).toHaveBeenCalledTimes(7);
    for (const key of ["1", "e", "o", "n", "+", "Delete"]) expect(send(key)).toBe(true);
    for (const key of ["z", "y"]) expect(send(key, { ctrlKey: true })).toBe(true);
    expect(send("Z", { metaKey: true, shiftKey: true })).toBe(true);
    expect(received).toHaveBeenCalledTimes(7);
    tutorial.dispose();
  });
  it.each(["macos", "windows"] as const)("keeps the reload guard active while the tutorial is open on %s", platform => {
    mount(platform);
    const chords = platform === "macos" ? [{ key: "r", metaKey: true }] : [{ key: "r", ctrlKey: true }, { key: "F5" }];
    for (const options of chords) {
      const event = new KeyboardEvent("keydown", { ...options, bubbles: true, cancelable: true });
      element("tutorial-next").dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
  });
  it("pauses and resumes the timer without resetting it", () => {
    mount();
    const initial = element("timer-display").textContent;
    vi.advanceTimersByTime(2000);
    expect(element("timer-display").textContent).toBe(initial);
    click("tutorial-skip");
    vi.advanceTimersByTime(1000);
    const running = element("timer-display").textContent;
    expect(running).not.toBe(initial);
    click("btn-how-to-play");
    vi.advanceTimersByTime(2000);
    expect(element("timer-display").textContent).toBe(running);
    click("tutorial-skip");
    vi.advanceTimersByTime(1000);
    expect(element("timer-display").textContent).not.toBe(running);
  });
  it("uses tap instructions when the primary pointer is coarse", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(pointer: coarse)", media: query,
      addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}
    }));
    mount();
    click("tutorial-next");
    click("tutorial-next");
    expect(element("tutorial-content").textContent).toContain("Tap empty canvas");
    expect(element("tutorial-content").textContent).not.toContain("Click empty canvas");
  });

  it("describes the shared axis on phones and the stacked tracks on desktop", () => {
    const original = { width: window.innerWidth, height: window.innerHeight };
    const resize = (width: number, height: number) => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
      window.dispatchEvent(new Event("resize"));
    };
    const tutorial = createTutorial(document, () => {});
    try {
      resize(390, 699);
      tutorial.showFirstRun();
      expect(element("tutorial-content").textContent).toContain("share one spectrum axis");
      expect(element("tutorial-content").textContent).not.toContain("green spectrum below");
      resize(1024, 768);
      expect(element("tutorial-content").textContent).toContain("green spectrum below");
    } finally {
      tutorial.dispose();
      resize(original.width, original.height);
    }
  });

  it("says switching from Fragments to an empty Draw canvas brings the structure along", () => {
    mount();
    click("tutorial-next");
    expect(element("tutorial-content").textContent).toContain("Switching from Fragments to an empty Draw canvas brings your Fragments structure along");
    expect(element("tutorial-content").textContent).toContain("otherwise each mode keeps its own work");
  });
  it.each([["macos", "Cmd+Z"], ["windows", "Ctrl+Z"]] as const)("shows %s undo wording", (platform, shortcut) => {
    mount(platform);
    click("tutorial-next");
    click("tutorial-next");
    expect(element("tutorial-content").textContent).toContain("Click empty canvas to draw a C-C bond");
    expect(element("tutorial-content").textContent).toContain("press lowercase o");
    click("tutorial-next");
    expect(element("tutorial-content").textContent).toContain("ketone");
    click("tutorial-next");
    expect(element("tutorial-content").textContent).toContain(shortcut);
    expect(element("tutorial-content").textContent).toContain("stay selected until you pick another tool, press Clear, or press Escape");
  });
  it("shows Draw for the drawing steps and Fragments for the fragment step, then puts the student's mode back", () => {
    const hidden = (id: string) => element(id).classList.contains("hidden");
    const pressed = () => [...document.querySelectorAll<HTMLButtonElement>(".mode-btn")]
      .filter(button => button.getAttribute("aria-pressed") === "true").map(button => button.dataset.mode);
    mount();
    expect(pressed()).toEqual(["fragments"]);
    click("tutorial-next");
    expect(pressed()).toEqual(["fragments"]);
    // Steps 3-5 point at Draw's toolbar: the game shows Draw for them.
    for (let i = 3; i <= 5; i++) {
      click("tutorial-next");
      expect(element("tutorial-counter").textContent).toBe(`Step ${i} of 9`);
      expect(pressed()).toEqual(["draw"]);
      expect(hidden("draw-toolbar")).toBe(false);
    }
    // Step 6 points at Fragments' toolbar.
    click("tutorial-next");
    expect(pressed()).toEqual(["fragments"]);
    expect(hidden("fragment-toolbar")).toBe(false);
    click("tutorial-back");
    expect(pressed()).toEqual(["draw"]);
    // Closed on a Draw step: back to Fragments, the mode the student was in, with the deal untouched.
    click("tutorial-skip");
    expect(pressed()).toEqual(["fragments"]);
    expect(hidden("draw-toolbar")).toBe(true);
    expect(game!.assembly.untouched).toBe(true);

    // A student in Draw gets Draw back after the guide showed them Fragments.
    game!.setMode("draw");
    click("btn-how-to-play");
    for (let i = 0; i < 5; i++) click("tutorial-next");
    expect(pressed()).toEqual(["fragments"]);
    click("tutorial-skip");
    expect(pressed()).toEqual(["draw"]);

    // A mode the student picked themselves while the guide was open stays.
    game!.setMode("fragments");
    click("btn-how-to-play");
    for (let i = 0; i < 2; i++) click("tutorial-next");
    expect(pressed()).toEqual(["draw"]);
    (document.querySelector<HTMLButtonElement>(".mode-btn[data-mode='fragments']")!).click();
    click("tutorial-next");
    expect(pressed()).toEqual(["draw"]);
    (document.querySelector<HTMLButtonElement>(".mode-btn[data-mode='fragments']")!).click();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(pressed()).toEqual(["fragments"]);
  });
  it("keeps a mode the student switched to themselves after the guide's last switch", () => {
    const pressed = () => [...document.querySelectorAll<HTMLButtonElement>(".mode-btn")]
      .filter(button => button.getAttribute("aria-pressed") === "true").map(button => button.dataset.mode);
    mount();
    for (let i = 0; i < 5; i++) click("tutorial-next");
    expect(pressed()).toEqual(["fragments"]);
    // The guide showed Draw, then Fragments; the student then chose Draw: Draw stays on close.
    (document.querySelector<HTMLButtonElement>(".mode-btn[data-mode='draw']")!).click();
    click("tutorial-skip");
    expect(pressed()).toEqual(["draw"]);
  });
  it("continues when storage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("private"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("private"); });
    mount();
    expect(element("tutorial-overlay").hidden).toBe(false);
    expect(() => click("tutorial-skip")).not.toThrow();
    expect(element("tutorial-overlay").hidden).toBe(true);
  });
});
