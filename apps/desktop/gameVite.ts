import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { MARK_BODY_CLASS, MARK_BODY_HTML, MARK_PAGE_TITLE } from "./src/game/mark/markup";

const gameRoot = new URL("../../games/nmr-game/", import.meta.url);
const gameRequire = createRequire(new URL("package.json", gameRoot));

/** Limit the pinned predictor's browser assets to the two nuclei Spectrum Match uses. */
export function gamePredictorAssets(): Plugin {
  const ortDist = dirname(gameRequire.resolve("onnxruntime-web/wasm"));
  const inPredictor = (id: string, path: string) =>
    id.split("?")[0].endsWith(`/@chemdraft/plugin-nmr-predictor/src/${path}`);
  return {
    name: "spectrum-match-predictor-assets",
    enforce: "pre",
    load(id) {
      if (inPredictor(id, "providers/ocl/ilm-nmr-p31.database.json")) return "null";
      if (inPredictor(id, "providers/gnn/f19/assets.ts")) {
        return 'export const F19_ASSETS = undefined; throw new Error("Spectrum Match ships ¹H and ¹³C data.");';
      }
      if (!inPredictor(id, "providers/gnn/runtime.ts")) return;
      // Read the source here so Vite discovers only the intended URLs during its asset transform.
      const path = id.split("?")[0];
      const code = readFileSync(path, "utf8");
      const fluorineUrl = 'new URL("./model-19F/19F.fp16.onnx", import.meta.url)';
      const nestedRuntime = "../../../node_modules/onnxruntime-web/dist/";
      if (code.split(fluorineUrl).length !== 2 || code.split(nestedRuntime).length !== 3) {
        throw new Error("The pinned NMR predictor's asset paths changed. Review the Spectrum Match asset scope.");
      }
      const ortRelative = relative(dirname(path), ortDist).replaceAll("\\", "/");
      return code.replace(fluorineUrl, '(() => { throw new Error("Spectrum Match ships ¹H and ¹³C models."); })()')
        .replaceAll(nestedRuntime, ortRelative + "/");
    }
  };
}

export function gameNotices(): Plugin {
  return {
    name: "spectrum-match-notices",
    apply: "build",
    generateBundle() {
      for (const name of ["LICENSE", "NMRSHIFTDB2_LICENSE.md", "THIRD_PARTY_NOTICES.md"]) {
        this.emitFile({
          type: "asset", fileName: `licenses/spectrum-match/${name}`,
          source: readFileSync(new URL(name, gameRoot))
        });
      }
      const predictorRoot = dirname(gameRequire.resolve("@chemdraft/plugin-nmr-predictor/package.json"));
      for (const name of ["LICENSE", "THIRD_PARTY_NOTICES.md"]) {
        this.emitFile({
          type: "asset", fileName: `licenses/spectrum-match/nmr-predictor/${name}`,
          source: readFileSync(join(predictorRoot, name))
        });
      }
      for (const name of ["Inter-OFL.txt", "JetBrainsMono-OFL.txt"]) {
        this.emitFile({
          type: "asset", fileName: `licenses/fonts/${name}`,
          source: readFileSync(new URL(`./src/game/mark/styles/fonts/${name}`, import.meta.url))
        });
      }
      this.emitFile({
        type: "asset", fileName: "licenses/ChemDraft-NOTICE",
        source: readFileSync(fileURLToPath(new URL("../../NOTICE", import.meta.url)))
      });
    }
  };
}

/**
 * The game build's three pages: NMR Match (Mark Elliott's front end) at the root, the ChemDraft-editor game at
 * /classic/, and the tutors' Problem Setter (the problem-set builder) at /builder/ (src/game/builder/ui). The
 * Problem Setter's chemistry checks run in a module Web Worker (src/game/builder/core/checksWorker.ts), which the
 * game build bundles like every other worker: vite.config.ts sets `worker.format: "es"` for all modes, the game's
 * included (core/checks.test.ts keeps it so).
 */
export function gameBuildInputs(): Record<string, string> {
  return {
    main: fileURLToPath(new URL("./index.html", import.meta.url)),
    classic: fileURLToPath(new URL("./classic/index.html", import.meta.url)),
    builder: fileURLToPath(new URL("./builder/index.html", import.meta.url))
  };
}

/** NMR Match's index.html: his markup inline (first paint without JavaScript), one module script, no inline script. */
export function markGameHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${MARK_PAGE_TITLE}</title>
</head>
<body class="${MARK_BODY_CLASS}">
${MARK_BODY_HTML}
  <script type="module" src="/src/game/mark/main.ts"></script>
</body>
</html>
`;
}

/**
 * In the game build the root index.html (the desktop app's page in every other mode) becomes the NMR Match
 * page. Pages other than the root one (classic/index.html, builder/index.html) are left alone.
 */
export function markGamePage(): Plugin {
  const rootIndex = resolve(fileURLToPath(new URL("./index.html", import.meta.url)));
  return {
    name: "spectrum-match-mark-page",
    transformIndexHtml: {
      order: "pre",
      handler(html, context) {
        return resolve(context.filename) === rootIndex ? markGameHtml() : html;
      }
    }
  };
}
