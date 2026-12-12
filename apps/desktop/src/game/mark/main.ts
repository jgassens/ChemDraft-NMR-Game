/**
 * Entry of the NMR Match page (the root of the game build). The Vite game build already puts Mark's
 * markup in index.html; this module mounts it when it is missing (a bare dev page) and starts the game.
 */
import "./styles/fonts.css";
import "./styles/tailwind.css";
import "./styles/mark.css";
import { mountMarkGame } from "./app";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";

if (!document.getElementById("splash-screen")) {
  document.body.className = MARK_BODY_CLASS;
  document.body.innerHTML = MARK_BODY_HTML;
}
mountMarkGame(document);
