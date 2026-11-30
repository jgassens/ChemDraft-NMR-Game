import type { ShortcutRegistry } from "@chemdraft/shortcut-engine";
import { KEYBOARD_PREFERENCES_COMMAND_ID, PREFERENCES_COMMAND_ID } from "../commands";

export function isHiddenGameCommand(id: string): boolean {
  return id.startsWith("document.") || id.startsWith("plugin.") || id.startsWith("plugins.") ||
    id === PREFERENCES_COMMAND_ID || id === KEYBOARD_PREFERENCES_COMMAND_ID ||
    id === "view.toggleRulers" || id === "view.toggleCrosshairs" || id === "export.open";
}

const browserKeys = new Set(["n", "t", "o", "p", "s", ","]);

/** Suppress the app commands and the browser accelerators that can open a competing surface. */
export function suppressHiddenGameShortcut(event: KeyboardEvent, registry: ShortcutRegistry): void {
  if (event.isComposing) return;
  const command = registry.resolve({
    key: event.key, code: event.code, ctrlKey: event.ctrlKey, metaKey: event.metaKey,
    altKey: event.altKey, shiftKey: event.shiftKey
  });
  const browserShortcut = (event.ctrlKey || event.metaKey) && !event.altKey &&
    (!event.shiftKey || event.key.toLowerCase() === "s") && browserKeys.has(event.key.toLowerCase());
  if (browserShortcut || (command && isHiddenGameCommand(command))) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}
