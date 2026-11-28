/**
 * Type-only view of @chemdraft/plugin-nmr-predictor@0.4.0's GNN model runtime (see
 * gnnShiftPredictor.d.ts for why). Only what the game and its tests use is declared.
 */
export type GnnModelKey = "1H" | "13C" | "19F";
export type GnnModelUnavailableReason = "missing" | "checksum-mismatch" | "load-failed";

export interface GnnModelInput {
  features: unknown;
  tensors: { atomCount: number } & Record<string, unknown>;
}

export interface GnnModel {
  nucleus: GnnModelKey;
  sha256: string;
  /** One de-normalized ppm value per graph node, in node order. */
  run(input: GnnModelInput): Promise<Float32Array>;
}

export type GnnModelState =
  | { status: "ready"; model: GnnModel }
  | { status: "unavailable"; nucleus: GnnModelKey; reason: GnnModelUnavailableReason; message: string };

export interface GnnModelProvider {
  load(nucleus: GnnModelKey): Promise<GnnModelState>;
}

export interface GnnModelRuntimeOptions {
  fetchAsset?: (url: URL) => Promise<ArrayBuffer | Uint8Array>;
  loadOrt?: () => Promise<unknown>;
  modelUrl?: (nucleus: GnnModelKey) => URL;
  runtimeUrls?: () => { mjs: URL; wasm: URL };
  expectedSha256?: (nucleus: GnnModelKey) => string;
}

export declare const ONNX_RUNTIME_WEB_VERSION: string;
export declare function bundledModelUrl(nucleus: GnnModelKey): URL;

export declare class GnnModelRuntime implements GnnModelProvider {
  constructor(options?: GnnModelRuntimeOptions);
  readonly requested: readonly GnnModelKey[];
  load(nucleus: GnnModelKey): Promise<GnnModelState>;
}
