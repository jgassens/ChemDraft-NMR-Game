/**
 * Entry of the Problem Setter page (/builder/, builder/index.html). The page itself is light; ChemDraft's
 * editor (with MainWindow) is fetched after it has painted, and the name index only when a name is looked up.
 * Once the page is mounted it dispatches the game's started event; the start guard (startGuard.js) then ignores
 * later load failures, and the canvas's own are retried (chunkReload.ts).
 */
import "../../mark/styles/fonts.css";
import "./builder.css";
import { appSmilesPasteDeps } from "../core/importStructures";
import { createNameLookup } from "../core/nameLookup";
import { afterFirstPaint } from "../../mark/deferredSurface";
import { GAME_STARTED_EVENT } from "../../mark/startGuardSignal";
import { pageStorage } from "./draft";
import { mountBuilder } from "./page";

/** Save text as a file through a temporary object URL (no inline script, nothing leaves the page). */
function downloadText(text: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/javascript;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const root = document.getElementById("builder-root") ?? document.body.appendChild(document.createElement("main"));
root.id = "builder-root";
document.body.classList.add("builder-body");
let canvas: typeof import("./surface") | undefined;
mountBuilder(root, {
  async loadSurface() {
    await new Promise<void>(resolve => afterFirstPaint(resolve));
    const surface = import("./surface");
    // The editor and the game layout it loads for itself (chemdraftSurface.tsx), so their files are retried too.
    // Every import is waited for, also after one has failed: each failure belongs to this attempt (chunkReload.ts).
    const results = await Promise.allSettled([surface, import("../../../MainWindow"), import("../../ui/GameLayout")]);
    for (const result of results) if (result.status === "rejected") throw result.reason;
    canvas = await surface;
  },
  async createSurface(host, initialDocument) {
    return canvas!.createBuilderSurface(host, initialDocument);
  },
  nameLookup: createNameLookup(),
  storage: pageStorage(window),
  // OpenChemLib only: RDKit's glue evaluates strings at load, which the site's script policy refuses.
  smilesPasteDeps: () => appSmilesPasteDeps(),
  download: downloadText,
  confirm: message => window.confirm(message)
});
window.dispatchEvent(new Event(GAME_STARTED_EVENT));
