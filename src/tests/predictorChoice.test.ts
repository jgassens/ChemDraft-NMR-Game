/**
 * The predictor choice card: "Download N MB of model weight files ..., or use ... lookup tables?".
 * Board and command behaviour with a fake predictor; the model-loading guarantees with the real
 * predictor live in predictorChoiceRuntime.test.ts.
 */
import { statSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { createGameCommands, type GameServices } from "../application/game";
import { MODEL_DOWNLOAD_MB, type PredictorChoice } from "../application/predictor";
import { GAME_STATE_KEY, PREDICTOR_CHOICE_KEY, type GameState } from "../application/state";
import type { Spectrum } from "../domain/spectrum";
import { nmrGameUseLookupCommandId, nmrGameUseModelCommandId } from "../manifest";
import { encodePuzzleCode } from "../puzzles/code";
import { hashOclIdCode, oclIdCode } from "../puzzles/identity";
import { PREDICTOR_QUESTION } from "../report/board";
import { FakePredictor, keyValue, makeHarness, molecule, sectionTexts } from "./harness";
import type { PluginPanelReport } from "@chemdraft/plugin-api";

const ETHANOL: Spectrum[] = [
  { nucleus: "1H", peaks: [{ ppm: 3.69, nH: 2, multiplicity: "q", jHz: [7.1] }, { ppm: 1.22, nH: 3, multiplicity: "t", jHz: [7.1] }] },
  { nucleus: "13C", peaks: [{ ppm: 58.3, nC: 1 }, { ppm: 18.4, nC: 1 }] }
];

async function ethanolCode(): Promise<string> {
  return encodePuzzleCode({
    predictor: "gnn-0.4.0",
    spectra: ETHANOL,
    salt: "s",
    hashes: { ocl: await hashOclIdCode("s", oclIdCode({ format: "smiles", value: "CCO" })) }
  });
}

function recordingServices(starter: string): { services: GameServices; choices: PredictorChoice[] } {
  const predictor = new FakePredictor({ CCO: ETHANOL });
  const choices: PredictorChoice[] = [];
  return {
    choices,
    services: {
      getPredictor: async (choice) => {
        choices.push(choice);
        return predictor;
      },
      starterCodes: [starter],
      randomSalt: () => "fixed-salt"
    }
  };
}

function buttons(report: PluginPanelReport, sectionId: string) {
  const section = report.sections.find((candidate) => candidate.kind === "actions" && candidate.id === sectionId);
  return section && section.kind === "actions" ? section.buttons : undefined;
}

const QUESTION = `Download ${MODEL_DOWNLOAD_MB} MB of model weight files for better NMR prediction, or use weaker, but smaller, lookup tables?`;

describe("predictor choice card", () => {
  it("asks the owner's question with the measured size, with the how-to-play card and the full board", async () => {
    const { services, choices } = recordingServices(await ethanolCode());
    const harness = makeHarness({ molecules: [molecule("CCO")] });
    await createGameCommands(services).play(harness.context);

    const report = harness.reports.at(-1)!.report;
    expect(PREDICTOR_QUESTION).toBe(QUESTION);
    expect(MODEL_DOWNLOAD_MB).toBe(19);
    expect(sectionTexts(report)).toContain(QUESTION);
    expect(sectionTexts(report)).toContain("How to play");
    const choice = buttons(report, "predictor-choice")!;
    expect(choice.map((button) => [button.label, button.commandId])).toEqual([
      [`Download model (${MODEL_DOWNLOAD_MB} MB)`, nmrGameUseModelCommandId],
      ["Use lookup tables", nmrGameUseLookupCommandId]
    ]);
    // The board is still all there: target and predicted figures, score, actions, load prompt.
    const figures = report.sections.filter((section) => section.kind === "linkedFigure");
    expect(figures).toHaveLength(4);
    expect(keyValue(report, "Score (0–100)")).not.toBe("—");
    expect(keyValue(report, "Prediction")).toBe("Lookup tables (hose-0.4.0) until you choose");
    expect(buttons(report, "game-actions")!.some((button) => button.id === "switch-predictor")).toBe(false);
    expect(report.sections.some((section) => section.kind === "prompt")).toBe(true);
    // Until the student chooses, predictions use the lookup tables.
    expect(choices).toEqual(["lookup"]);
  });

  it("keeps asking on every play until the student chooses", async () => {
    const { services, choices } = recordingServices(await ethanolCode());
    const harness = makeHarness({ molecules: [molecule("CCO")] });
    const commands = createGameCommands(services);
    await commands.play(harness.context);
    await commands.dismissIntro(harness.context);
    await commands.play(harness.context);
    const report = harness.reports.at(-1)!.report;
    expect(sectionTexts(report)).toContain(QUESTION);
    expect(sectionTexts(report)).not.toContain("How to play\n");
    expect(choices).toEqual(["lookup", "lookup", "lookup"]);
  });

  it("Use lookup tables: stores the choice, keeps the lookup, hides the card, and is not a move", async () => {
    const { services, choices } = recordingServices(await ethanolCode());
    const harness = makeHarness({ molecules: [molecule("CCO")] });
    const commands = createGameCommands(services);
    await commands.play(harness.context);
    expect((harness.storage.get(GAME_STATE_KEY) as GameState).moves).toBe(1);

    const result = await commands.useLookup(harness.context);
    expect(result).toMatchObject({ ok: true, data: { moves: 1 } });
    expect(harness.storage.get(PREDICTOR_CHOICE_KEY)).toEqual({ choice: "lookup" });
    expect((harness.storage.get(GAME_STATE_KEY) as GameState).moves).toBe(1);
    const report = harness.reports.at(-1)!.report;
    expect(sectionTexts(report)).not.toContain(QUESTION);
    expect(buttons(report, "predictor-choice")).toBeUndefined();
    expect(keyValue(report, "Moves")).toBe("1");
    expect(keyValue(report, "Prediction")).toBe("Lookup tables (hose-0.4.0)");
    const toggle = buttons(report, "game-actions")!.find((button) => button.id === "switch-predictor")!;
    expect(toggle.label).toBe(`Prediction: lookup tables (switch to model, ${MODEL_DOWNLOAD_MB} MB)`);
    expect(toggle.commandId).toBe(nmrGameUseModelCommandId);

    await commands.play(harness.context);
    expect(choices).toEqual(["lookup", "lookup", "lookup"]);
  });

  it("Download model: stores the choice, predicts with the model, and is not a move", async () => {
    const { services, choices } = recordingServices(await ethanolCode());
    const harness = makeHarness({ molecules: [molecule("CCO")] });
    const commands = createGameCommands(services);
    const result = await commands.useModel(harness.context);
    expect(result).toMatchObject({ ok: true, data: { moves: 0 } });
    expect(harness.storage.get(PREDICTOR_CHOICE_KEY)).toEqual({ choice: "model" });
    expect(choices).toEqual(["model"]);
    const report = harness.reports.at(-1)!.report;
    expect(sectionTexts(report)).not.toContain(QUESTION);
    expect(keyValue(report, "Moves")).toBe("0");
    expect(keyValue(report, "Prediction")).toBe("Model (gnn-0.4.0)");
    const toggle = buttons(report, "game-actions")!.find((button) => button.id === "switch-predictor")!;
    expect(toggle.label).toBe("Prediction: model (switch to lookup tables)");
    expect(toggle.commandId).toBe(nmrGameUseLookupCommandId);

    // Switching back is the student's action only.
    await commands.useLookup(harness.context);
    expect(choices).toEqual(["model", "lookup"]);
    expect(harness.storage.get(PREDICTOR_CHOICE_KEY)).toEqual({ choice: "lookup" });
    expect(keyValue(harness.reports.at(-1)!.report, "Moves")).toBe("0");
  });

  it("persists across reloads and does not ask again", async () => {
    const starter = await ethanolCode();
    const harness = makeHarness({ molecules: [molecule("CCO")] });
    await createGameCommands(recordingServices(starter).services).useModel(harness.context);

    // A new session (fresh command set, same plugin storage).
    const reloaded = recordingServices(starter);
    await createGameCommands(reloaded.services).play(harness.context);
    expect(reloaded.choices).toEqual(["model"]);
    expect(sectionTexts(harness.reports.at(-1)!.report)).not.toContain(QUESTION);
  });

  it("an unreadable stored value counts as no choice and asks again", async () => {
    const { services, choices } = recordingServices(await ethanolCode());
    const harness = makeHarness({ molecules: [molecule("CCO")] });
    harness.storage.set(PREDICTOR_CHOICE_KEY, { choice: "gnn-please" });
    await createGameCommands(services).play(harness.context);
    expect(choices).toEqual(["lookup"]);
    expect(sectionTexts(harness.reports.at(-1)!.report)).toContain(QUESTION);
  });

  it("Make puzzle uses the student's choice, the lookup tables before any choice", async () => {
    const starter = await ethanolCode();
    const { services, choices } = recordingServices(starter);
    const harness = makeHarness({ selection: [molecule("CCO")] });
    const commands = createGameCommands(services);
    await commands.makePuzzle(harness.context);
    await commands.useModel(harness.context);
    await commands.makePuzzle(harness.context);
    // The page is empty here, so the board shown after Download predicts nothing.
    expect(choices).toEqual(["lookup", "model"]);
  });

  it(`the measured model download is ${MODEL_DOWNLOAD_MB} MB: both model files plus ONNX Runtime's loader and binary`, () => {
    const files = [
      "../../node_modules/@chemdraft/plugin-nmr-predictor/src/providers/gnn/model/1H.fp16.onnx",
      "../../node_modules/@chemdraft/plugin-nmr-predictor/src/providers/gnn/model/13C.fp16.onnx",
      "../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs",
      "../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm"
    ];
    const bytes = files.reduce((sum, file) => sum + statSync(fileURLToPath(new URL(file, import.meta.url))).size, 0);
    expect(Math.round(bytes / 1_000_000)).toBe(MODEL_DOWNLOAD_MB);
  });
});
