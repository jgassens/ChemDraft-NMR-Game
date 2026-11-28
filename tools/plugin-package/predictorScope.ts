/**
 * SPECTRUM MATCH ADAPTATION: what of @chemdraft/plugin-nmr-predictor v0.4.0 the game's package carries.
 *
 * The game only ever asks the predictor for ¹H and ¹³C (GnnShiftPredictor with `phosphorusDatabase:
 * null`). The predictor's other data is reachable from its source but never read on that path:
 *
 *  - the ¹⁹F model (`model-19F/19F.fp16.onnx`), a `new URL(...)` literal the build would emit as a file;
 *  - the ¹⁹F training domain and gate HOSE table (`gnn/f19/assets.ts`), a dynamic-import chunk;
 *  - the ³¹P table (`ocl/ilm-nmr-p31.database.json`), a static import of OclHosePredictor.
 *
 * This Vite plugin leaves all three out of the build: the ¹⁹F URL becomes a throw, `f19/assets.ts`
 * becomes a module that throws when (never) imported, and the ³¹P JSON becomes `null` (the value the
 * predictor documents for "run without a ³¹P table"). Their CC BY 4.0 licences are then not declared.
 *
 * It also points the predictor's default ONNX Runtime Web URLs at the hoisted `onnxruntime-web` (the
 * predictor names a nested `node_modules` that npm does not create), so the build emits the WebAssembly
 * loader and binary once whichever default is used.
 *
 * Every rewrite must match exactly once; a predictor upgrade that moves any of these fails packaging
 * instead of silently shipping (or dropping) something.
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, sep } from "node:path";

/**
 * The installed root directory of `name`, resolved from the repo. Walks up from its resolved entry,
 * because packages with an exports map (onnxruntime-web) do not export their package.json.
 */
export function packageRoot(repoRoot: string, name: string): string {
  const requireFromRepo = createRequire(join(repoRoot, "package.json"));
  let dir = dirname(requireFromRepo.resolve(name));
  for (;;) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest) && (JSON.parse(readFileSync(manifest, "utf8")) as { name?: string }).name === name) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`could not find the installed root of ${name}`);
    dir = parent;
  }
}

const PREDICTOR = `${sep}@chemdraft${sep}plugin-nmr-predictor${sep}src${sep}`;
const RUNTIME = join("providers", "gnn", "runtime.ts");
const F19_ASSETS = join("providers", "gnn", "f19", "assets.ts");
const P31_TABLE = join("providers", "ocl", "ilm-nmr-p31.database.json");

const F19_MODEL_URL = 'new URL("./model-19F/19F.fp16.onnx", import.meta.url)';
const NESTED_ORT_DIST = '"../../../node_modules/onnxruntime-web/dist/';

/** Files this scope removed, for the packaging report. */
export const OMITTED_PREDICTOR_DATA = [
  "¹⁹F GNN model (model-19F/19F.fp16.onnx)",
  "¹⁹F training domain and HOSE table (model-19F/domain.json, model-19F/hose-table.json)",
  "³¹P HOSE table (ocl/ilm-nmr-p31.database.json)"
] as const;

interface VitePluginLike {
  name: string;
  enforce: "pre";
  load(id: string): string | null;
  transform(code: string, id: string): string | null;
  buildEnd(error?: Error): void;
}

function predictorPath(id: string): string | undefined {
  const file = id.split("?")[0];
  const index = file.lastIndexOf(PREDICTOR);
  return index < 0 ? undefined : file.slice(index + PREDICTOR.length);
}

function replaceExactlyOnce(code: string, search: string, replacement: string, what: string): string {
  const count = code.split(search).length - 1;
  if (count !== 1) {
    throw new Error(`predictor scope: expected the ${what} exactly once in runtime.ts, found ${count}; review tools/plugin-package/predictorScope.ts`);
  }
  return code.replace(search, replacement);
}

export function predictorScopePlugin(repoRoot: string): VitePluginLike {
  const ortDist = join(packageRoot(repoRoot, "onnxruntime-web"), "dist");
  const seen = new Set<string>();
  return {
    name: "spectrum-match-predictor-scope",
    enforce: "pre",
    load(id) {
      const path = predictorPath(id);
      if (path === P31_TABLE) {
        seen.add(P31_TABLE);
        return "null";
      }
      if (path === F19_ASSETS) {
        seen.add(F19_ASSETS);
        return 'throw new Error("Spectrum Match does not ship the predictor\'s 19F data.");\nexport const F19_ASSETS = undefined;\n';
      }
      return null;
    },
    transform(code, id) {
      if (predictorPath(id) !== RUNTIME) return null;
      seen.add(RUNTIME);
      const file = id.split("?")[0];
      let out = replaceExactlyOnce(
        code,
        F19_MODEL_URL,
        '(() => { throw new Error("Spectrum Match does not ship the predictor\'s 19F model."); })()',
        "19F model URL"
      );
      const hoisted = relative(dirname(file), ortDist).split(sep).join("/");
      const count = out.split(NESTED_ORT_DIST).length - 1;
      if (count !== 2) {
        throw new Error(`predictor scope: expected 2 ONNX Runtime URLs in runtime.ts, found ${count}`);
      }
      out = out.split(NESTED_ORT_DIST).join(`"${hoisted}/`);
      return out;
    },
    buildEnd(error) {
      if (error) return;
      // The game's predictor imports all three; if one was never seen the predictor's layout changed.
      for (const path of [RUNTIME, P31_TABLE, F19_ASSETS]) {
        if (!seen.has(path)) throw new Error(`predictor scope: ${path} was never built; review predictorScope.ts`);
      }
    }
  };
}
