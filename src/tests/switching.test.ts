/**
 * Switching the predictor while work is in flight: makePuzzle shares play's abort generation, so an
 * older makePuzzle never overwrites a newer board; a model load that cannot be aborted is ignored, and
 * the lookup notice never claims no model file is loaded while one is still being fetched.
 */
import { describe, expect, it } from "vitest";

import { createGameCommands, lookupNotice, type GameServices } from "../application/game";
import type { ModelActivity, NmrPredictor, PredictorChoice } from "../application/predictor";
import type { Spectrum } from "../domain/spectrum";
import { encodePuzzleCode } from "../puzzles/code";
import { FakePredictor, keyValue, makeHarness, molecule, sectionTexts } from "./harness";

const ETHANOL: Spectrum[] = [
  { nucleus: "1H", peaks: [{ ppm: 3.69, nH: 2, multiplicity: "q", jHz: [7.1] }, { ppm: 1.22, nH: 3, multiplicity: "t", jHz: [7.1] }] },
  { nucleus: "13C", peaks: [{ ppm: 58.3, nC: 1 }, { ppm: 18.4, nC: 1 }] }
];

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise((done) => setTimeout(done, 1));
  expect(condition()).toBe(true);
}

async function starter(): Promise<string> {
  return encodePuzzleCode({ predictor: "gnn-0.4.0", spectra: ETHANOL, salt: "s", hashes: {} });
}

describe("switching while a makePuzzle runs", () => {
  it("a newer play aborts the older makePuzzle, which never shows its report", async () => {
    const slow = new FakePredictor({ CCO: ETHANOL });
    const gate = deferred();
    slow.gate = gate.promise;
    const fast = new FakePredictor({ CCO: ETHANOL });
    let calls = 0;
    const services: GameServices = {
      getPredictor: async () => (calls++ === 0 ? slow : fast),
      starterCodes: [await starter()],
      randomSalt: () => "salt"
    };
    const harness = makeHarness({ molecules: [molecule("CCO")], selection: [molecule("CCO")] });
    const commands = createGameCommands(services);

    const making = commands.makePuzzle(harness.context);
    await until(() => slow.calls.length === 1);
    const switched = await commands.useLookup(harness.context);
    expect(switched.ok).toBe(true);
    const shown = harness.reports.length;
    expect(slow.calls[0].signal?.aborted).toBe(true);

    gate.resolve();
    expect(await making).toEqual({ ok: false, error: { code: "GAME_PLAY_SUPERSEDED", message: expect.any(String) } });
    expect(harness.reports).toHaveLength(shown);
    expect(harness.reports.at(-1)!.report.title).not.toMatch(/new puzzle/);
  });

  it("a newer makePuzzle aborts an older play", async () => {
    const slow = new FakePredictor({ CCO: ETHANOL });
    const gate = deferred();
    slow.gate = gate.promise;
    const fast = new FakePredictor({ CCO: ETHANOL });
    let calls = 0;
    const services: GameServices = {
      getPredictor: async () => (calls++ === 0 ? slow : fast),
      starterCodes: [await starter()],
      randomSalt: () => "salt"
    };
    const harness = makeHarness({ molecules: [molecule("CCO")], selection: [molecule("CCO")] });
    const commands = createGameCommands(services);

    const playing = commands.play(harness.context);
    await until(() => slow.calls.length === 1);
    expect((await commands.makePuzzle(harness.context)).ok).toBe(true);
    gate.resolve();
    expect(await playing).toMatchObject({ ok: false, error: { code: "GAME_PLAY_SUPERSEDED" } });
    expect(harness.reports.at(-1)!.report.title).toBe("Spectrum Match: new puzzle");
  });
});

describe("switching while the model first loads", () => {
  it("ignores the late model and words the lookup notice honestly while the fetch is in flight", async () => {
    const lookup = new FakePredictor({ CCO: ETHANOL });
    const model = new FakePredictor({ CCO: ETHANOL });
    const load = deferred<NmrPredictor>();
    let activity: ModelActivity = "idle";
    const services: GameServices = {
      getPredictor: (choice: PredictorChoice) => {
        if (choice === "lookup") return Promise.resolve(lookup);
        activity = "loading"; // the import and fetch run; nothing can abort them
        return load.promise.then((predictor) => {
          activity = "loaded";
          return predictor;
        });
      },
      starterCodes: [await starter()],
      modelActivity: () => activity
    };
    const harness = makeHarness({ molecules: [molecule("CCO")] });
    const commands = createGameCommands(services);

    const choosingModel = commands.useModel(harness.context);
    await until(() => activity === "loading");
    await commands.useLookup(harness.context);
    const lookupBoard = harness.reports.at(-1)!.report;
    const texts = sectionTexts(lookupBoard);
    expect(texts).not.toContain("No model file is loaded");
    expect(texts).toContain("A model download that had already started may finish in the background");
    expect(keyValue(lookupBoard, "Prediction")).toBe("Lookup tables (hose-0.4.0)");
    const shown = harness.reports.length;

    load.resolve(model);
    expect(await choosingModel).toMatchObject({ ok: false, error: { code: "GAME_PLAY_SUPERSEDED" } });
    expect(model.calls).toHaveLength(0);
    expect(harness.reports).toHaveLength(shown);

    await commands.useLookup(harness.context);
    expect(sectionTexts(harness.reports.at(-1)!.report)).toContain("The model files already downloaded are not used.");
  });

  it("words each model state", () => {
    expect(lookupNotice("idle")).toBe("Prediction: lookup tables. No model file is loaded.");
    expect(lookupNotice("loading")).not.toMatch(/No model file is loaded/);
    expect(lookupNotice("loaded")).not.toMatch(/No model file is loaded/);
    expect(lookupNotice(undefined)).not.toMatch(/No model file is loaded/);
  });
});
