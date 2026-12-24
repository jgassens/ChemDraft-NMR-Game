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

/** The start guard (src/game/mark/startGuard.js): a fixed URL without a hash, so old and new deploys both have it. */
export const START_GUARD_URL = "/start-guard.js";
const startGuardFile = new URL("./src/game/mark/startGuard.js", import.meta.url);
const startGuardTag = `<script src="${START_GUARD_URL}"></script>`;
/** The Problem Setter's tag: the attribute gives the guard that page's wording, loading line and flag. */
const builderStartGuardTag = `<script src="${START_GUARD_URL}" data-page="builder"></script>`;

/**
 * In the game build the root index.html (the desktop app's page in every other mode) becomes the NMR Match
 * page; the other pages' markup (classic/index.html, builder/index.html) is left alone. The root page and the
 * Problem Setter (builder/index.html) also get the start guard as a classic blocking script in the head,
 * inserted after Vite has added the entry module, its modulepreload links and stylesheets (all before
 * `</head>`), right after the title, so it runs first. /classic/ gets none. The build emits the guard at the
 * root of dist; the dev server serves it at the same URL.
 */
export function markGamePage(
  rootIndex = fileURLToPath(new URL("./index.html", import.meta.url)),
  builderIndex = fileURLToPath(new URL("./builder/index.html", import.meta.url))
): Plugin[] {
  const isRoot = (filename: string) => resolve(filename) === resolve(rootIndex);
  const isBuilder = (filename: string) => resolve(filename) === resolve(builderIndex);
  return [{
    name: "spectrum-match-mark-page",
    transformIndexHtml: {
      order: "pre",
      handler: (html, context) => isRoot(context.filename) ? markGameHtml() : html
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url?.split("?")[0] !== START_GUARD_URL) return next();
        response.setHeader("Content-Type", "text/javascript; charset=utf-8");
        response.setHeader("Cache-Control", "no-cache");
        response.end(readFileSync(startGuardFile));
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: START_GUARD_URL.slice(1), source: readFileSync(startGuardFile) });
    }
  }, {
    name: "spectrum-match-start-guard-tag",
    transformIndexHtml: {
      order: "post",
      handler(html, context) {
        const tag = isRoot(context.filename) ? startGuardTag : isBuilder(context.filename) ? builderStartGuardTag : undefined;
        if (!tag) return html;
        const parts = html.split("</title>\n");
        if (parts.length !== 2) throw new Error(`${context.filename} needs one title to place the start guard after.`);
        // Indented like the title's line.
        const indent = /[ \t]*$/.exec(parts[0]!.slice(0, parts[0]!.lastIndexOf("<title>")))![0];
        return `${parts[0]}</title>\n${indent}${tag}\n${parts[1]}`;
      }
    }
  }];
}
