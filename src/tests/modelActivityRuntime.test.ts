// @vitest-environment node
/**
 * The real shared GNN predictor behind the registration, with a model load held open: switching to the
 * lookup tables while it is in flight shows the lookup board, says the download may still finish (never
 * "No model file is loaded"), and the late load changes nothing on the board.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const gate = vi.hoisted(() => {
  let release!: () => void;
  const state = { loads: 0, ran: 0, released: Promise.resolve(), release: () => release() };
  state.released = new Promise<void>((done) => {
    release = done;
  });
  return state;
});

vi.mock("onnxruntime-web/wasm", () => {
  throw new Error("ONNX Runtime Web was imported");
});

vi.mock("@chemdraft/plugin-nmr-predictor/src/providers/gnn/runtime", async (importOriginal) => {
  const original = await importOriginal<typeof import("@chemdraft/plugin-nmr-predictor/src/providers/gnn/runtime")>();
  class GatedRuntime {
    async load(nucleus: "1H" | "13C") {
      gate.loads += 1;
      await gate.released;
      return {
        status: "ready" as const,
        model: {
          nucleus,
          sha256: "test",
          run: async () => {
            gate.ran += 1;
            throw new Error("test: the superseded play must not run the model");
          }
        }
      };
    }
  }
  return { ...original, GnnModelRuntime: GatedRuntime };
});

import { modelActivity, resetSharedPredictorForTests } from "../application/predictor";
import { nmrGameUseLookupCommandId, nmrGameUseModelCommandId } from "../manifest";
import { createNmrGameRegistration } from "../register";
import { keyValue, makeHarness, molecule, sectionTexts } from "./harness";

describe("model activity of the shared predictor", () => {
  beforeEach(() => resetSharedPredictorForTests());
  afterAll(() => resetSharedPredictorForTests());

  it("switching to lookup during the first model load", { timeout: 60_000 }, async () => {
    expect(modelActivity()).toBe("idle");
    const handlers = createNmrGameRegistration().commandHandlers;
    const harness = makeHarness({ molecules: [molecule("CCO")] });

    const choosingModel = handlers[nmrGameUseModelCommandId](harness.context);
    for (let i = 0; i < 2000 && gate.loads === 0; i++) await new Promise((done) => setTimeout(done, 5));
    expect(gate.loads).toBeGreaterThan(0);
    expect(modelActivity()).toBe("loading");

    await handlers[nmrGameUseLookupCommandId](harness.context);
    const board = harness.reports.at(-1)!.report;
    expect(sectionTexts(board)).not.toContain("No model file is loaded");
    expect(sectionTexts(board)).toContain("may finish in the background");
    expect(keyValue(board, "Prediction")).toBe("Lookup tables (hose-0.4.0)");
    const shown = harness.reports.length;

    gate.release();
    expect(await choosingModel).toMatchObject({ ok: false, error: { code: "GAME_PLAY_SUPERSEDED" } });
    expect(gate.ran).toBe(0);
    expect(harness.reports).toHaveLength(shown);
    expect(modelActivity()).toBe("loaded");
  });
});
