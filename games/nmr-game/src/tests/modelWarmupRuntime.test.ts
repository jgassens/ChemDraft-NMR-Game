import { readFile } from "node:fs/promises";
import { afterEach, expect, it, vi } from "vitest";
import {
  loadGamePredictor, LOOKUP_BACKEND_ID, nucleusSource, PREDICTION_OPTIONS, sharedLookupPredictor,
  type ModelDownloadProgress
} from "../application/predictor";

const request = {
  structure: { format: "smiles", value: "CCO" }, nuclei: ["1H", "13C"], options: PREDICTION_OPTIONS
} as const;

afterEach(() => vi.unstubAllGlobals());

it("warms both model sessions without a drawing while the lookup can score independently", { timeout: 60_000 }, async () => {
  let resumeDownload!: () => void;
  const gate = new Promise<void>(resolve => { resumeDownload = resolve; });
  const assets = new Set<string>();
  const sizes = new Map<string, number>();
  vi.stubGlobal("fetch", async (url: URL) => {
    assets.add(url.pathname.split("/").at(-1)!);
    await gate;
    const bytes = Uint8Array.from(await readFile(url));
    sizes.set(url.href, bytes.length);
    return new Response(bytes, { headers: { "content-length": String(bytes.length) } });
  });
  const progress: ModelDownloadProgress[] = [];
  const warming = loadGamePredictor(next => progress.push(next));
  // Settle the warmup even when an assertion below fails first, so it never outlives the test.
  const outcome = warming.then(model => ({ model }), (error: unknown) => ({ error }));
  try {
    await vi.waitFor(() => expect(assets).toEqual(new Set([
      "1H.fp16.onnx", "13C.fp16.onnx", "ort-wasm-simd-threaded.wasm"
    ])), { timeout: 20_000 });
    const lookup = await (await sharedLookupPredictor()).predict(request);
    expect(lookup.backend.id).toBe(LOOKUP_BACKEND_ID);
  } finally {
    resumeDownload();
    // On an assertion failure this still waits for the warmup; the assertion's error is what propagates.
    await outcome;
  }
  const settled = await outcome;
  if ("error" in settled) throw settled.error;
  const { model } = settled;
  expect(sizes.size).toBe(3);
  const assetBytes = [...sizes.values()].reduce((total, size) => total + size, 0);
  expect(progress.some(item => item.totalBytes && item.downloadedBytes < item.totalBytes)).toBe(true);
  expect(progress.at(-1)).toEqual({ finished: true, downloadedBytes: assetBytes, totalBytes: assetBytes });
  const result = await model.predict(request);
  expect(nucleusSource(result, "1H")).toBe("gnn");
  expect(nucleusSource(result, "13C")).toBe("gnn");
});
