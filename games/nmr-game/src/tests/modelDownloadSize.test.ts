import { statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MODEL_DOWNLOAD_MB } from "../application/predictor";

describe("model download size", () => {
  it(`the measured model download is ${MODEL_DOWNLOAD_MB} MB: both model files plus ONNX Runtime's loader and binary`, () => {
    const files = [
      "../../node_modules/@chemdraft/plugin-nmr-predictor/src/providers/gnn/model/1H.fp16.onnx",
      "../../node_modules/@chemdraft/plugin-nmr-predictor/src/providers/gnn/model/13C.fp16.onnx",
      "../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs",
      "../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm"
    ];
    const bytes = files.reduce((sum, file) => sum + statSync(new URL(file, import.meta.url)).size, 0);
    expect(Math.round(bytes / 1_000_000)).toBe(MODEL_DOWNLOAD_MB);
  });
});
