import { detectShortcutPlatform, type ShortcutPlatform, type ShortcutRegistry } from "@chemdraft/shortcut-engine";
import { KEYBOARD_PREFERENCES_COMMAND_ID, PREFERENCES_COMMAND_ID } from "../commands";
import { isGameBrowserShortcut } from "./browserShortcuts";

export { isGameBrowserShortcut };

export function isHiddenGameCommand(id: string): boolean {
  return id.startsWith("document.") || id.startsWith("plugin.") || id.startsWith("plugins.") ||
    id === PREFERENCES_COMMAND_ID || id === KEYBOARD_PREFERENCES_COMMAND_ID ||
    id === "view.toggleRulers" || id === "view.toggleCrosshairs" || id === "export.open";
}

/**
 * Suppress the app commands and the browser accelerators that can open a competing surface or close the
 * page. (Reload, Cmd/Ctrl+R and F5, is cancelled by the browser reload guard, which the game installs on
 * every platform: installBrowserReloadGuard's `guardMacosReload`.)
 */
export function suppressHiddenGameShortcut(
  event: KeyboardEvent, registry: ShortcutRegistry, platform: ShortcutPlatform = detectShortcutPlatform()
): void {
  if (event.isComposing) return;
  const command = registry.resolve({
    key: event.key, code: event.code, ctrlKey: event.ctrlKey, metaKey: event.metaKey,
    altKey: event.altKey, shiftKey: event.shiftKey
  });
  if (isGameBrowserShortcut(event, platform) || (command && isHiddenGameCommand(command))) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}
