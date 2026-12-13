// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { installBrowserReloadGuard, isBrowserReloadChord, wasBrowserReloadPrevented } from "./browserReloadGuard";

afterEach(() => vi.restoreAllMocks());

describe("the reload guard's macOS option (the game's web build)", () => {
  it("cancels Cmd+R and Shift+Cmd+R on macOS, and lets app shortcut routing continue", () => {
    const cleanup = installBrowserReloadGuard("macos", window, { guardMacosReload: true });
    try {
      for (const chord of [{ key: "r", metaKey: true }, { key: "R", metaKey: true, shiftKey: true }]) {
        const event = new KeyboardEvent("keydown", { ...chord, bubbles: true, cancelable: true });
        document.body.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
        expect(wasBrowserReloadPrevented(event)).toBe(true);
      }
    } finally { cleanup(); }
  });

  it("leaves Ctrl+R, Option+Cmd+R and plain R alone on macOS", () => {
    for (const chord of [{ key: "r", ctrlKey: true }, { key: "r", metaKey: true, altKey: true }, { key: "r" }]) {
      expect(isBrowserReloadChord(chord, "macos", { guardMacosReload: true })).toBe(false);
    }
  });

  it("changes nothing without the option (the desktop app) and nothing off macOS", () => {
    expect(isBrowserReloadChord({ key: "r", metaKey: true }, "macos")).toBe(false);
    for (const options of [{}, { guardMacosReload: true }]) {
      expect(isBrowserReloadChord({ key: "r", ctrlKey: true }, "windows", options)).toBe(true);
      expect(isBrowserReloadChord({ key: "F5" }, "windows", options)).toBe(true);
      expect(isBrowserReloadChord({ key: "r", metaKey: true }, "windows", options)).toBe(false);
    }
  });
});
