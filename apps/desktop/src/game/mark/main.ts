/**
 * Entry of the NMR Match page (the root of the game build). The Vite game build already puts Mark's
 * markup in index.html; this module mounts it when it is missing (a bare dev page) and starts the game.
 * Draw mode's canvas, ChemDraft's editor, is not part of the page's first load: its code is fetched once
 * the page has rendered its first problem and painted, and only for Draw mode (deferredSurface.ts), the
 * editor and its MainWindow at once. The page's browser-shortcut guard is on from the start (app.ts). A
 * structures.js beside the page is loaded as the question bank (fetchBankText), as Mark's v17.7 page meant to.
 * Once the game is mounted it dispatches GAME_STARTED_EVENT; the start guard (startGuard.js) then ignores
 * later load failures.
 */
import "./styles/fonts.css";
import "./styles/tailwind.css";
import "./styles/mark.css";
import { detectShortcutPlatform } from "@chemdraft/shortcut-engine";
import { fetchBankText, mountMarkGame } from "./app";
import { createDeferredDrawSurface } from "./deferredSurface";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import { GAME_STARTED_EVENT } from "./startGuardSignal";

if (!document.getElementById("splash-screen")) {
  document.body.className = MARK_BODY_CLASS;
  document.body.innerHTML = MARK_BODY_HTML;
}
mountMarkGame(document, {
  shortcutPlatform: detectShortcutPlatform(),
  // Mark's v17.7: a structures.js next to the page replaces the built-in question bank.
  loadBankText: fetchBankText(window),
  createDrawSurface: host => createDeferredDrawSurface(host, async () => {
    // Both at once: the surface would otherwise ask for MainWindow only after its own chunk arrived.
    const [surface] = await Promise.all([import("./chemdraftSurface"), import("../../MainWindow")]);
    return editorHost => surface.createChemDraftSurface(editorHost);
  })
});
window.dispatchEvent(new Event(GAME_STARTED_EVENT));
