/**
 * The game's guard on the browser's own accelerators: the chords that would close the page (and the drawing
 * with it), reload it, or open a competing surface. No ChemDraft UI imports: NMR Match installs it on its
 * page at startup (mark/app.ts), before the drawing editor's code has loaded, so the chords are cancelled
 * in either mode from the first paint. The editor's own guards (MainWindow in the game configuration) stay
 * as they are once it has mounted.
 */
import { detectShortcutPlatform, type ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { installBrowserReloadGuard } from "../browserReloadGuard";

/**
 * Browser accelerators with Cmd (macOS) or Ctrl that open a competing surface (new window or tab, open,
 * print, save, preferences) or close the page and discard the drawing: W closes the tab, Shift+W the
 * window. ChemDraft's own command on the same chord is one the game hides (document.closeTab, …).
 * Browsers honour a page's preventDefault on open, print, save and preferences, but not on the close
 * (W, Shift+W, Ctrl+F4), new-tab or new-window chords (T, N): for closing, Mark's page asks before it is
 * left instead (mark/app.ts, a beforeunload prompt while a puzzle is in progress).
 */
const browserKeys = new Set(["n", "t", "o", "p", "s", ",", "w"]);
/** Of those, the ones whose Shift chord is a browser accelerator too (Save As, close the window). */
const shiftedBrowserKeys = new Set(["s", "w"]);

/** Whether the chord is a browser accelerator the game cancels (see browserKeys); Ctrl+F4 closes a tab off macOS. */
export function isGameBrowserShortcut(
  event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
  platform: ShortcutPlatform = detectShortcutPlatform()
): boolean {
  if (event.altKey) return false;
  if (event.key === "F4" && event.ctrlKey && platform !== "macos") return true;
  const key = event.key.toLowerCase();
  return (event.ctrlKey || event.metaKey) && browserKeys.has(key) && (!event.shiftKey || shiftedBrowserKeys.has(key));
}

/**
 * Cancel, on `target` in the capture phase, the browser's default for its reload chords (Cmd/Ctrl+R, F5,
 * on every platform: `guardMacosReload`) and for the accelerators above. Only the default is cancelled:
 * the key still reaches the page, and the editor's routing (a reload chord this guard cancelled is still
 * routed, `wasBrowserReloadPrevented`). Returns the removal.
 */
export function installGameBrowserGuard(target: Window, platform: ShortcutPlatform): () => void {
  const removeReloadGuard = installBrowserReloadGuard(platform, target, { guardMacosReload: true });
  const guard = (event: KeyboardEvent) => {
    if (isGameBrowserShortcut(event, platform)) event.preventDefault();
  };
  target.addEventListener("keydown", guard, true);
  return () => {
    removeReloadGuard();
    target.removeEventListener("keydown", guard, true);
  };
}
