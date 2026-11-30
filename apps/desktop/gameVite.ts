import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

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
      this.emitFile({
        type: "asset", fileName: "licenses/ChemDraft-NOTICE",
        source: readFileSync(fileURLToPath(new URL("../../NOTICE", import.meta.url)))
      });
    }
  };
}
