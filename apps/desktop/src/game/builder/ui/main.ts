/**
 * Entry of the Problem Setter page (/builder/, builder/index.html). The page itself is light; ChemDraft's
 * editor (with MainWindow) is fetched after it has painted, and the name index only when a name is looked up.
 */
import "../../mark/styles/fonts.css";
import "./builder.css";
import { appSmilesPasteDeps } from "../core/importStructures";
import { createNameLookup } from "../core/nameLookup";
import { afterFirstPaint } from "../../mark/deferredSurface";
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
mountBuilder(root, {
  async createSurface(host, initialDocument) {
    await new Promise<void>(resolve => afterFirstPaint(resolve));
    const [{ createBuilderSurface }] = await Promise.all([import("./surface"), import("../../../MainWindow")]);
    return createBuilderSurface(host, initialDocument);
  },
  nameLookup: createNameLookup(),
  storage: pageStorage(window),
  // OpenChemLib only: RDKit's glue evaluates strings at load, which the site's script policy refuses.
  smilesPasteDeps: () => appSmilesPasteDeps(),
  download: downloadText,
  confirm: message => window.confirm(message)
});
