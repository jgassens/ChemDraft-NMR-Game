// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { isGameBrowserShortcut, suppressHiddenGameShortcut } from "./gameShortcuts";
import type { ShortcutRegistry } from "@chemdraft/shortcut-engine";

const noCommands = { resolve: () => undefined } as unknown as ShortcutRegistry;

function suppressed(init: KeyboardEventInit, platform: "macos" | "windows"): boolean {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  suppressHiddenGameShortcut(event, noCommands, platform);
  return event.defaultPrevented;
}

describe("the game's browser-shortcut guard", () => {
  it("cancels closing the tab (Cmd+W) and the window (Shift+Cmd+W) on macOS", () => {
    expect(suppressed({ key: "w", metaKey: true }, "macos")).toBe(true);
    expect(suppressed({ key: "W", metaKey: true, shiftKey: true }, "macos")).toBe(true);
    // Ctrl+F4 closes nothing on macOS.
    expect(isGameBrowserShortcut({ key: "F4", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }, "macos")).toBe(false);
  });

  it("cancels Ctrl+W, Ctrl+Shift+W and Ctrl+F4 on Windows", () => {
    expect(suppressed({ key: "w", ctrlKey: true }, "windows")).toBe(true);
    expect(suppressed({ key: "W", ctrlKey: true, shiftKey: true }, "windows")).toBe(true);
    expect(suppressed({ key: "F4", ctrlKey: true }, "windows")).toBe(true);
  });

  it("leaves typing, AltGr chords and other shifted chords alone", () => {
    for (const platform of ["macos", "windows"] as const) {
      expect(suppressed({ key: "w" }, platform)).toBe(false);
      expect(suppressed({ key: "w", ctrlKey: true, altKey: true }, platform)).toBe(false);
      expect(suppressed({ key: "O", ctrlKey: true, metaKey: true, shiftKey: true }, platform)).toBe(false);
      expect(suppressed({ key: "F4" }, platform)).toBe(false);
    }
  });
});
