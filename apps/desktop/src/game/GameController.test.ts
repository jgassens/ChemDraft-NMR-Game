import { applyPatch, createEmptyDocument, MoleculeObjectSchema, type ChemDraftDocument } from "@chemdraft/chem-core";
import {
  decodePuzzleCode, DIASTEREOTOPIC_SPLIT_NOTE, encodePuzzleCode, GAME_RULES_VERSION, getStarterPuzzle, hashCanonicalSmiles,
  hashOclIdCode, hashPredictionInput, oclIdCode, predictionInputIdCode, STARTER_PUZZLES, type Spectrum
} from "@nmr-game/core";
import { GNN_PREDICTOR_ID, LOOKUP_BACKEND_ID } from "@nmr-game/core/predictor";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeResult } from "../../../../games/nmr-game/src/tests/fakePrediction";
import { GameController } from "./GameController";
import { readGameDrawing } from "./gameDrawing";
import type { ModelUpdate, PredictionRequest, WorkerPrediction } from "./predictionProtocol";

const spectra: Spectrum[] = [{ nucleus: "1H", peaks: [{ ppm: 1.25, nH: 3, multiplicity: "s" }] }];
const measured = "1.25, s, 3";
const salt = "testing";

function documentWith(...molecules: string[]): ChemDraftDocument {
  const document = createEmptyDocument({ id: "doc", pageId: "p1" });
  if (!molecules.length) return document;
  return applyPatch(document, {
    op: "batch",
    patches: molecules.map((structure, index) => ({
      op: "addObject", pageId: "p1",
      object: MoleculeObjectSchema.parse({
        type: "molecule", id: `mol${index}`, structure, structureFormat: "smiles",
        atoms: [], bonds: [], x: 0, y: 0, width: 24, height: 24
      })
    }))
  });
}

function setup(options: Partial<ConstructorParameters<typeof GameController>[0]> = {}) {
  const calls: {
    request: PredictionRequest;
    signal: AbortSignal;
    respond: (data: WorkerPrediction) => void;
  }[] = [];
  let modelUpdate: ((update: ModelUpdate) => void) | undefined;
  const loadModel = vi.fn();
  const close = vi.fn();
  const createWorker = vi.fn((notify: (update: ModelUpdate) => void) => {
    modelUpdate = notify;
    return {
      predict: (request: PredictionRequest, signal: AbortSignal) =>
        new Promise<WorkerPrediction>(respond => { calls.push({ request, signal, respond }); }),
      loadModel, close
    };
  });
  const game = new GameController({
    createWorker, storage: () => undefined,
    clearDrawing: document => document.pages[0].objects.length ? applyPatch(document, {
      op: "batch", patches: document.pages[0].objects.map(({ id }) => ({ op: "removeObject", objectId: id }))
    }) : document,
    inspect: async source => ({ canonicalIsomericSmiles: source.value, formula: "C2H6O" }),
    ...options
  });
  game.connect();
  return { game, calls, createWorker, loadModel, close,
    modelState: (state: "loaded" | "unavailable") => modelUpdate?.({ kind: "modelState", state }) };
}

function lookupResult(): WorkerPrediction {
  const result = fakeResult(spectra);
  result.backend.id = LOOKUP_BACKEND_ID;
  return { result, atomIds: ["a1"] };
}

describe("GameController", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("debounces edits for 250 ms and ignores selections on the same page", async () => {
    const { game, calls } = setup();
    await game.loadFromText(measured);
    game.setDocument(documentWith("CCO"));
    await vi.advanceTimersByTimeAsync(249);
    expect(calls).toHaveLength(0);

    const latest = documentWith("CC");
    game.setDocument(latest);
    await vi.advanceTimersByTimeAsync(200);
    game.setDocument(applyPatch(latest, { op: "setSelection", objectIds: ["mol0"] }));
    await vi.advanceTimersByTimeAsync(49);
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls.map(call => call.request.structure.value)).toEqual(["CC"]);
    calls[0].respond(lookupResult());
    await vi.advanceTimersByTimeAsync(0);
    expect(game.getSnapshot()).toMatchObject({ status: "scored", moves: 1, solved: false });
  });

  it("cancels an in-flight prediction and discards it even if the worker returns late", async () => {
    const { game, calls } = setup();
    await game.loadFromText(measured);
    game.setDocument(documentWith("CC"));
    await vi.advanceTimersByTimeAsync(250);
    game.setDocument(documentWith("CCO"));
    expect(calls[0].signal.aborted).toBe(true);
    expect(game.getSnapshot()).toMatchObject({ status: "pending", score: null, solved: false });
    await vi.advanceTimersByTimeAsync(250);

    calls[1].respond(lookupResult());
    await vi.advanceTimersByTimeAsync(0);
    const latest = game.getSnapshot();
    expect(latest).toMatchObject({ status: "scored", score: { score: 100 }, moves: 1 });
    calls[0].respond({ result: fakeResult([]), atomIds: [] });
    await vi.advanceTimersByTimeAsync(0);
    expect(game.getSnapshot()).toBe(latest);
  });

  it("starts one worker before any document arrives and skips scoring an empty or crowded page", async () => {
    const { game, createWorker, loadModel, calls, close } = setup();
    expect(createWorker).toHaveBeenCalledOnce();
    expect(loadModel).toHaveBeenCalledOnce();
    await game.setPuzzle(0);
    game.setDocument(documentWith());
    await vi.advanceTimersByTimeAsync(250);
    expect(game.getSnapshot()).toMatchObject({ status: "empty", moves: 0 });
    game.setDocument(documentWith("CC", "CCO"));
    await vi.advanceTimersByTimeAsync(250);
    expect(game.getSnapshot()).toMatchObject({ status: "tooMany", moves: 0 });
    await game.next();
    game.connect();
    game.setDocument(documentWith("CC"));
    await vi.advanceTimersByTimeAsync(250);
    expect(calls).toHaveLength(1);
    expect(createWorker).toHaveBeenCalledOnce();
    expect(loadModel).toHaveBeenCalledOnce();
    game.disconnect();
    expect(close).toHaveBeenCalledOnce();
  });

  it("discards the old drawing and aborts its score when opening another puzzle", async () => {
    const blank = documentWith();
    const clearDrawing = vi.fn(() => blank);
    const { game, calls, modelState } = setup({ clearDrawing });
    game.setDocument(blank);
    await game.setPuzzle(0);
    const drawn = documentWith("CC");
    game.setDocument(drawn);
    await vi.advanceTimersByTimeAsync(250);
    expect(calls).toHaveLength(1);

    await game.next();
    expect(clearDrawing).toHaveBeenLastCalledWith(drawn);
    expect(calls[0].signal.aborted).toBe(true);
    game.setDocument(blank); // The parent publishes the committed clear.
    modelState("loaded");
    calls[0].respond(lookupResult());
    await vi.advanceTimersByTimeAsync(250);
    expect(calls).toHaveLength(1);
    expect(game.getSnapshot()).toMatchObject({
      status: "empty", puzzle: { index: 1 }, moves: 0, prediction: null, score: null
    });

    game.setDocument(drawn);
    expect(await game.loadFromText(measured)).toBe(true);
    await vi.advanceTimersByTimeAsync(250);
    expect(calls).toHaveLength(1);
    expect(game.getSnapshot()).toMatchObject({ status: "empty", puzzle: { kind: "measured" }, moves: 0 });
  });

  it("uses the active page and resets on a tab switch", async () => {
    const { game, calls } = setup();
    await game.loadFromText(measured);
    const drawing = documentWith("CC");
    const doc = { ...drawing, pages: [...drawing.pages, { ...drawing.pages[0], id: "second", objects: [] }] };
    game.setDocument(doc, "one");
    await vi.advanceTimersByTimeAsync(250);
    game.setDocument({ ...doc, selection: { ...doc.selection, pageId: "second" } }, "one");
    expect(calls[0].signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(250);
    expect(game.getSnapshot().status).toBe("empty");
    game.setDocument(doc, "two");
    await vi.advanceTimersByTimeAsync(250);
    expect(calls).toHaveLength(2);
  });

  it("uses salted canonical SMILES even at a low score, and never solves by score", async () => {
    const { game, calls } = setup();
    const code = await encodePuzzleCode({
      spectra, salt, hashes: { smiles: await hashCanonicalSmiles(salt, "CCO") }, predictor: "gnn-0.4.0"
    });
    await game.loadFromText(code);
    game.setDocument(documentWith("CC"));
    await vi.advanceTimersByTimeAsync(250);
    calls[0].respond(lookupResult());
    await vi.waitFor(() => expect(game.getSnapshot()).toMatchObject({ score: { score: 100 }, solved: false, moves: 1 }));
    game.setDocument(documentWith("CCO"));
    await vi.advanceTimersByTimeAsync(250);
    calls[1].respond({ result: fakeResult([]), atomIds: [] });
    await vi.waitFor(() => expect(game.getSnapshot()).toMatchObject({
      score: { score: 0, unmatchedTargetPeaks: 1 }, solved: true, moves: 2, solvedInMoves: 2
    }));
  });

  it("replaces the lookup result with a model result when loading finishes without counting another move", async () => {
    const { game, calls, loadModel, modelState } = setup();
    await game.loadFromText(measured);
    game.setDocument(documentWith("CCO"));
    expect(loadModel).toHaveBeenCalledOnce();
    expect(game.getSnapshot().modelLoadState).toBe("loading");

    await vi.advanceTimersByTimeAsync(250);
    calls[0].respond(lookupResult());
    await vi.advanceTimersByTimeAsync(0);
    expect(game.getSnapshot()).toMatchObject({
      moves: 1, prediction: { predictorId: "hose-0.4.0", spectra: [{ provenance: "lookup" }] }
    });

    const automatic = game.makePuzzleCodeFromDrawing();
    expect(calls[1].request.nuclei).toEqual(["1H", "13C"]);
    calls[1].respond(lookupResult());
    const made = await automatic;
    const decoded = await decodePuzzleCode(made!.code);
    expect(decoded).toMatchObject({ formula: "C2H6O", predictor: "hose-0.4.0", kind: "code" });

    modelState("loaded");
    await vi.advanceTimersByTimeAsync(0);
    expect(calls[2].request.structure).toEqual(calls[0].request.structure);
    const model = fakeResult([{ nucleus: "1H", peaks: [...spectra[0].peaks, { ppm: 2.1, nH: 1 }] }]);
    calls[2].respond({ result: model, atomIds: ["a1"] });
    await vi.advanceTimersByTimeAsync(0);
    expect(game.getSnapshot()).toMatchObject({
      status: "scored", moves: 1, modelLoadState: "loaded",
      prediction: { predictorId: GNN_PREDICTOR_ID, spectra: [{ provenance: "model" }] }
    });
  });

  it("solves a code only with a drawing whose prediction input is the answer's", async () => {
    const answer = (value: string) => ({ format: "smiles", value } as const);
    const current = async (value: string) => encodePuzzleCode({
      spectra, salt, predictor: "gnn-0.4.0", rules: GAME_RULES_VERSION,
      hashes: { predictionInput: await hashPredictionInput(salt, predictionInputIdCode(answer(value))) }
    });
    const racemic = await current("CCC(C)O");
    const ene = await current("C/C=C/C(C)O");
    const eneWedged = await current("C/C=C/[C@H](C)O");
    const ring = await current("CC(O)[C@H]1CC[C@H](C)CC1");
    // A code without the rules marker is scored with the drawing as drawn: only the exact stereoisomer.
    const legacy = await encodePuzzleCode({
      spectra, salt, predictor: "gnn-0.4.0", hashes: { ocl: await hashOclIdCode(salt, oclIdCode(answer("CC[C@H](C)O"))) }
    });
    for (const [code, drawn, solved] of [
      [racemic, "CC[C@@H](C)O", true], [racemic, "CC[C@H](C)O", true], [racemic, "CCC(C)O", true], [racemic, "CCCCO", false],
      [ene, "C/C=C/C(C)O", true], [ene, "C/C=C/[C@@H](C)O", false], [ene, "C/C=C/[C@H](C)O", false],
      [eneWedged, "C/C=C/[C@@H](C)O", true], [eneWedged, "C/C=C/C(C)O", false], [eneWedged, "C/C=C\\[C@@H](C)O", false],
      [ring, "CC(O)[C@H]1CC[C@H](C)CC1", true], [ring, "C[C@H](O)[C@H]1CC[C@H](C)CC1", false],
      [ring, "CC(O)[C@H]1CC[C@@H](C)CC1", false],
      [legacy, "CC[C@H](C)O", true], [legacy, "CC[C@@H](C)O", false], [legacy, "CCC(C)O", false],
      [B6BB150_2_BUTANOL_CODE, "CC[C@H](C)O", true], [B6BB150_2_BUTANOL_CODE, "CC[C@@H](C)O", true],
      [B6BB150_2_BUTANOL_CODE, "CCC(C)O", true], [B6BB150_2_BUTANOL_CODE, "CCCCO", false]
    ] as const) {
      const { game, calls } = setup({ inspect: async () => { throw new Error("no host identity"); } });
      await game.loadFromText(code);
      game.setDocument(documentWith(drawn));
      await vi.advanceTimersByTimeAsync(250);
      calls[0].respond(lookupResult());
      await vi.waitFor(() => expect(game.getSnapshot(), `${drawn}`).toMatchObject({ status: "scored", solved }));
    }
  });

  it("makes a teacher's code with the rules marker and only the prediction-input hash", async () => {
    for (const drawn of ["CCC(C)O", "CCO"]) {
      const { game, calls } = setup();
      await game.loadFromText(measured);
      game.setDocument(documentWith(drawn));
      await vi.advanceTimersByTimeAsync(250);
      calls[0].respond(lookupResult());
      await vi.advanceTimersByTimeAsync(0);
      const before = calls.length;
      const making = game.makePuzzleCodeFromDrawing();
      await vi.waitFor(() => expect(calls.length).toBe(before + 1));
      expect(calls.at(-1)!.request.legacyPipeline).toBeUndefined();
      calls.at(-1)!.respond(lookupResult());
      const made = await making;
      expect(made, game.getSnapshot().errors.teacher).not.toBeNull();
      const puzzle = await decodePuzzleCode(made!.code);
      expect(puzzle.rules, drawn).toBe(GAME_RULES_VERSION);
      expect(puzzle.hashes, drawn).toEqual({
        predictionInput: await hashPredictionInput(puzzle.salt!, predictionInputIdCode({ format: "smiles", value: drawn }))
      });
    }
  });

  it("scores a code without the rules marker with the legacy pipeline, whatever peaks it carries", async () => {
    const splitPeaks: Spectrum[] = [{ nucleus: "1H", peaks: [
      { ppm: 1.52, nH: 1, multiplicity: "m", jHz: [14, 7], estimated: true, estimate: true, diastereotopic: true, note: DIASTEREOTOPIC_SPLIT_NOTE },
      { ppm: 1.32, nH: 1, multiplicity: "m", jHz: [14, 7], estimated: true, estimate: true, diastereotopic: true, note: DIASTEREOTOPIC_SPLIT_NOTE }
    ] }];
    const old = await encodePuzzleCode({ spectra, salt, predictor: "gnn-0.4.0", hashes: {} });
    const unmarkedSplit = await encodePuzzleCode({ spectra: splitPeaks, salt, predictor: "gnn-0.4.0", hashes: {} });
    const current = await encodePuzzleCode({
      spectra: splitPeaks, salt, predictor: "gnn-0.4.0", rules: GAME_RULES_VERSION, hashes: { predictionInput: "a".repeat(64) }
    });
    for (const [text, expected] of [[old, true], [unmarkedSplit, true], [current, undefined], ["1.25, s, 3", undefined]] as const) {
      const { game, calls } = setup();
      await game.loadFromText(text);
      game.setDocument(documentWith("CCC(C)O"));
      await vi.advanceTimersByTimeAsync(250);
      expect(calls[0].request.legacyPipeline, text.slice(0, 12)).toBe(expected);
    }
  });

  it("records the first solve when the model's rescore matches without counting a move", async () => {
    const { values, storage } = memoryStorage();
    let identityFails = true;
    const { game, calls, modelState } = setup({
      storage,
      inspect: async source => {
        if (identityFails) throw new Error("identity check unavailable");
        return { canonicalIsomericSmiles: source.value, formula: "C2H6O" };
      }
    });
    const code = await encodePuzzleCode({
      spectra, salt, hashes: { smiles: await hashCanonicalSmiles(salt, "CCO") }, predictor: "gnn-0.4.0"
    });
    await game.loadFromText(code);
    game.setDocument(documentWith("CCO"));
    await vi.advanceTimersByTimeAsync(250);
    calls[0].respond(lookupResult());
    await vi.waitFor(() => expect(game.getSnapshot()).toMatchObject({ status: "scored", solved: false, moves: 1, solvedInMoves: null }));

    identityFails = false;
    modelState("loaded");
    await vi.advanceTimersByTimeAsync(0);
    calls[1].respond(lookupResult());
    await vi.waitFor(() => expect(game.getSnapshot()).toMatchObject({ solved: true, moves: 1, solvedInMoves: 1 }));
    expect(JSON.parse(values.get("spectrumMatch.progress.v1")!)).toMatchObject({ moves: 1, solvedInMoves: 1 });
  });

  it("clears the drawing error when the model's rescore succeeds", async () => {
    const replies: ((reply: WorkerPrediction | Error) => void)[] = [];
    let notify: ((update: ModelUpdate) => void) | undefined;
    const createWorker = vi.fn((update: (update: ModelUpdate) => void) => {
      notify = update;
      return {
        predict: () => new Promise<WorkerPrediction>((resolve, reject) => {
          replies.push(reply => reply instanceof Error ? reject(reply) : resolve(reply));
        }),
        loadModel: vi.fn(), close: vi.fn()
      };
    });
    const { game } = setup({ createWorker });
    await game.loadFromText(measured);
    game.setDocument(documentWith("CCO"));
    await vi.advanceTimersByTimeAsync(250);
    replies[0](new Error("lookup tables failed"));
    await vi.advanceTimersByTimeAsync(0);
    expect(game.getSnapshot()).toMatchObject({
      status: "predictionFailed", errors: { drawing: "The drawing could not be scored. lookup tables failed" }
    });

    notify!({ kind: "modelState", state: "loaded" });
    await vi.advanceTimersByTimeAsync(0);
    expect(replies).toHaveLength(2);
    replies[1](lookupResult());
    await vi.advanceTimersByTimeAsync(0);
    expect(game.getSnapshot()).toMatchObject({ status: "scored", moves: 1, errors: { drawing: undefined } });
  });

  it("retries a failed model in a fresh worker and rescores an in-flight drawing without a failure", async () => {
    const { game, calls, createWorker, close, loadModel, modelState } = setup();
    await game.loadFromText(measured);
    game.setDocument(documentWith("CCO"));
    modelState("unavailable");
    await vi.advanceTimersByTimeAsync(250);
    calls[0].respond(lookupResult());
    await vi.advanceTimersByTimeAsync(0);
    const fallback = game.getSnapshot().prediction;
    const staleUpdate = createWorker.mock.calls[0][0];

    game.retryModel();
    expect(close).toHaveBeenCalledOnce();
    expect(createWorker).toHaveBeenCalledTimes(2);
    expect(loadModel).toHaveBeenCalledTimes(2);
    expect(game.getSnapshot()).toMatchObject({ modelLoadState: "loading", prediction: fallback });

    // The replaced worker's late failure must not mark the fresh load unavailable.
    staleUpdate({ kind: "modelState", state: "unavailable" });
    expect(game.getSnapshot().modelLoadState).toBe("loading");
    modelState("unavailable");
    expect(game.getSnapshot().modelLoadState).toBe("unavailable");

    // An edit in flight when the student retries moves to the new worker and still counts once.
    game.setDocument(documentWith("CC"));
    await vi.advanceTimersByTimeAsync(250);
    expect(calls).toHaveLength(2);
    game.retryModel();
    expect(calls[1].signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(3);
    expect(calls[2].request.structure.value).toBe("CC");
    calls[2].respond(lookupResult());
    await vi.advanceTimersByTimeAsync(0);
    expect(game.getSnapshot()).toMatchObject({ status: "scored", moves: 2, modelLoadState: "loading", errors: { drawing: undefined } });
  });

  it("persists progress and intro while ignoring an old predictor setting", async () => {
    const values = new Map([["spectrumMatch.predictor.v1", JSON.stringify("lookup")]]);
    const storage = () => ({ getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } });
    const { game, calls } = setup({ storage });
    await game.loadFromText(measured);
    game.dismissIntro();
    game.setDocument(documentWith("CC"));
    await vi.advanceTimersByTimeAsync(250);
    calls[0].respond(lookupResult());
    await vi.advanceTimersByTimeAsync(0);
    game.giveUp();
    game.disconnect();

    const restored = setup({ storage }).game;
    restored.setDocument(documentWith());
    await vi.waitFor(() => expect(restored.getSnapshot()).toMatchObject({
      status: "empty", puzzle: { kind: "measured", index: null }, moves: 1, givenUp: true,
      modelLoadState: "loading", showIntro: false
    }));
    expect(await restored.resetProgress()).toBe(true);
    expect(restored.getSnapshot()).toMatchObject({ puzzle: { index: 0 }, moves: 0, givenUp: false });
    expect([...values.keys()].every(key => key.startsWith("spectrumMatch."))).toBe(true);
  });

  it("keeps playing when accessing storage throws", async () => {
    const { game, calls } = setup({ storage: () => { throw new Error("SecurityError"); } });
    await game.setPuzzle(0);
    await game.previous();
    expect(STARTER_PUZZLES.codes).toHaveLength(40);
    expect(game.getSnapshot().puzzle).toMatchObject({ index: 39, level: 5, levelPosition: { index: 7, total: 8 } });
    await game.next();
    expect(game.getSnapshot().puzzle?.index).toBe(0);

    await game.loadFromText(measured);
    expect(await game.loadFromText("12, invalid, 1")).toBe(false);
    expect(game.getSnapshot().errors.puzzle).toMatch(/Line 1/);
    game.dismissIntro();
    game.setDocument(documentWith("CC"));
    await vi.advanceTimersByTimeAsync(250);
    calls[0].respond(lookupResult());
    await vi.advanceTimersByTimeAsync(0);
    const snapshot = game.getSnapshot();
    expect(snapshot).toMatchObject({ status: "scored", puzzle: { kind: "measured" }, showIntro: false, moves: 1 });
    expect(JSON.parse(JSON.stringify(snapshot))).toMatchObject({
      prediction: { spectra: [{ label: "Predicted ¹H spectrum", provenance: "lookup",
        peaks: [{ atomIds: ["a1"], label: "≈1.25 (s, 3H)", estimated: true }] }] }
    });
  });
});

function memoryStorage(initial: Record<string, unknown> = {}) {
  const values = new Map(Object.entries(initial).map(([key, value]) => [key, JSON.stringify(value)]));
  return {
    values,
    storage: () => ({ getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } })
  };
}

describe("GameController progression", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function walk(game: GameController, steps: number) {
    const visited = [game.getSnapshot().puzzle!];
    for (let step = 0; step < steps; step++) {
      expect(await game.next()).toBe(true);
      visited.push(game.getSnapshot().puzzle!);
    }
    return visited;
  }

  it("plays every level in its seeded order before the next level, with Next level only at a level's end", async () => {
    const { game } = setup({ random: () => 0.25 });
    game.setDocument(documentWith());
    await vi.waitFor(() => expect(game.getSnapshot().puzzle).not.toBeNull());
    const visited = await walk(game, 39);
    expect(visited.map(puzzle => puzzle.level)).toEqual([1, 2, 3, 4, 5].flatMap(level => Array(8).fill(level)));
    expect(visited.map(puzzle => puzzle.index)).toEqual([...Array(40).keys()]);
    expect(visited.map(puzzle => puzzle.levelPosition?.index)).toEqual([0, 1, 2, 3, 4].flatMap(() => [...Array(8).keys()]));
    expect(visited.flatMap((puzzle, position) => puzzle.endsLevel ? [position] : [])).toEqual([7, 15, 23, 31, 39]);
    // Every starter once, and not the bank's flat order (which mixes levels).
    const names = new Set(visited.map(puzzle => puzzle.name));
    expect(names.size).toBe(40);
    expect(visited.map(puzzle => puzzle.label)).toContain("Starter puzzle 40 of 40");

    await game.next();
    expect(game.getSnapshot().puzzle).toMatchObject({ index: 0, name: visited[0].name });
    await game.previous();
    expect(game.getSnapshot().puzzle).toMatchObject({ index: 39, name: visited[39].name, endsLevel: true });
  });

  it("saves the seeded order with progress and continues it after a reload", async () => {
    const { values, storage } = memoryStorage();
    const first = setup({ storage, random: () => 0.75 }).game;
    first.setDocument(documentWith());
    await vi.waitFor(() => expect(first.getSnapshot().puzzle).not.toBeNull());
    const visited = await walk(first, 9);
    const saved = JSON.parse(values.get("spectrumMatch.progress.v1")!);
    expect(saved).toMatchObject({ seed: expect.any(Number), orders: { 1: expect.any(Array), 4: expect.any(Array) } });
    first.disconnect();

    // A different random source must not reshuffle a saved playthrough.
    const restored = setup({ storage, random: () => 0.1 }).game;
    restored.setDocument(documentWith());
    await vi.waitFor(() => expect(restored.getSnapshot().puzzle).toMatchObject({ index: 9, name: visited[9].name }));
    await restored.next();
    const tenth = restored.getSnapshot().puzzle!;
    const control = setup({ random: () => 0.75 }).game;
    control.setDocument(documentWith());
    await vi.waitFor(() => expect(control.getSnapshot().puzzle).not.toBeNull());
    expect((await walk(control, 10))[10].name).toBe(tenth.name);
  });

  it("starts a new seeded order on Play again", async () => {
    let seed = 0.2;
    const { game } = setup({ random: () => seed });
    game.setDocument(documentWith());
    await vi.waitFor(() => expect(game.getSnapshot().puzzle).not.toBeNull());
    const before = (await walk(game, 31)).map(puzzle => puzzle.name);
    seed = 0.9;
    expect(await game.resetProgress()).toBe(true);
    expect(game.getSnapshot()).toMatchObject({ puzzle: { index: 0, level: 1 }, moves: 0 });
    const after = (await walk(game, 31)).map(puzzle => puzzle.name);
    expect(after).not.toEqual(before);
    expect(new Set(after.slice(0, 8))).toEqual(new Set(before.slice(0, 8)));
  });

  it("migrates the plugin build's save once, keeping the starter, moves, first solve, hint and intro", async () => {
    const butanone = await getStarterPuzzle(4);
    const legacyKey = "chemdraft.pluginStorage.org.chemdraft.nmr.game";
    const { values, storage } = memoryStorage({
      [legacyKey]: {
        "game.state.v1": { puzzle: { ...butanone, label: "Starter puzzle 5 of 8" }, moves: 7, solvedInMoves: 5, hintShown: true, starterIndex: 4 },
        "game.intro.v1": { introSeen: true },
        "game.predictor.v1": { choice: "lookup" }
      }
    });
    const { game } = setup({ storage });
    expect(game.getSnapshot().showIntro).toBe(false);
    game.setDocument(documentWith());
    await vi.waitFor(() => expect(game.getSnapshot()).toMatchObject({
      puzzle: { name: "2-Butanone", level: 3 }, moves: 7, solvedInMoves: 5, givenUp: true, showIntro: false
    }));
    expect(JSON.parse(values.get("spectrumMatch.progress.v1")!)).toMatchObject({ starterIndex: 4, moves: 7 });
    expect(values.get("spectrumMatch.intro.v1")).toBe("true");

    // Once this build has its own progress, the old key is never read again.
    values.set(legacyKey, JSON.stringify({ "game.state.v1": { puzzle: butanone, moves: 99, starterIndex: 4 } }));
    await game.next();
    game.disconnect();
    const restored = setup({ storage }).game;
    restored.setDocument(documentWith());
    await vi.waitFor(() => expect(restored.getSnapshot()).toMatchObject({ status: "empty", moves: 0 }));
    expect(restored.getSnapshot().puzzle?.name).not.toBe("2-Butanone");
  });

  it("keeps the plugin build's save when a disconnect interrupts its migration", async () => {
    const butanone = await getStarterPuzzle(4);
    const { storage } = memoryStorage({
      "chemdraft.pluginStorage.org.chemdraft.nmr.game": {
        "game.state.v1": { puzzle: { ...butanone, label: "Starter puzzle 5 of 8" }, moves: 7, solvedInMoves: 5, starterIndex: 4 }
      }
    });
    const { game } = setup({ storage });
    // React Strict Mode: mount, unmount before the migration resolves, then mount again.
    game.setDocument(documentWith());
    game.disconnect();
    game.connect();
    game.setDocument(documentWith());
    await vi.waitFor(() => expect(game.getSnapshot()).toMatchObject({
      puzzle: { name: "2-Butanone", level: 3 }, moves: 7, solvedInMoves: 5
    }));
  });

  it("migrates a pasted puzzle code from the plugin build with its moves", async () => {
    const code = await encodePuzzleCode({
      spectra, salt, hashes: { smiles: await hashCanonicalSmiles(salt, "CCO") }, predictor: "gnn-0.4.0", formula: "C2H6O"
    });
    const pasted = await decodePuzzleCode(code);
    const { storage } = memoryStorage({
      "chemdraft.pluginStorage.org.chemdraft.nmr.game": { "game.state.v1": { puzzle: pasted, moves: 3, hintShown: false, starterIndex: 2 } }
    });
    const { game } = setup({ storage });
    game.setDocument(documentWith());
    await vi.waitFor(() => expect(game.getSnapshot()).toMatchObject({
      puzzle: { kind: "code", index: null, id: salt, formulaHint: "C2H6O", predictorId: "gnn-0.4.0",
        target: [{ peaks: [{ ppm: 1.25, nH: 3, multiplicity: "s" }] }] },
      moves: 3, showIntro: true
    }));
  });

  it("predicts but never solves or encodes a lossy drawing, and reports why", async () => {
    const reason = "The drawing's query bond was dropped in conversion.";
    let lossy = true;
    const readDrawing = (document: ChemDraftDocument) => {
      const result = readGameDrawing(document);
      return (lossy && result.status === "ready" ? { kind: "lossy", reason, drawing: result.drawing } : result) as ReturnType<typeof readGameDrawing>;
    };
    const { game, calls } = setup({ readDrawing });
    const code = await encodePuzzleCode({
      spectra, salt, hashes: { smiles: await hashCanonicalSmiles(salt, "CCO") }, predictor: "hose-0.4.0"
    });
    await game.loadFromText(code);
    game.setDocument(documentWith("CCO"));
    await vi.advanceTimersByTimeAsync(250);
    calls[0].respond(lookupResult());
    await vi.waitFor(() => expect(game.getSnapshot()).toMatchObject({
      status: "scored", score: { score: 100 }, solved: false, solvedInMoves: null, moves: 1, errors: { drawing: reason }
    }));
    expect(await game.makePuzzleCodeFromDrawing()).toBeNull();
    expect(game.getSnapshot().errors.teacher).toBe(reason);
    expect(calls).toHaveLength(1);

    lossy = false;
    game.setDocument(documentWith("CCO", ""));
    game.setDocument(documentWith("CCO"));
    await vi.advanceTimersByTimeAsync(250);
    calls[1].respond(lookupResult());
    await vi.waitFor(() => expect(game.getSnapshot()).toMatchObject({ solved: true, errors: { drawing: undefined } }));
  });

  it("honours a lossy report nested on a ready result", async () => {
    const reason = "Stereo was lost.";
    const readDrawing = (document: ChemDraftDocument) => {
      const result = readGameDrawing(document);
      return (result.status === "ready" ? { ...result, lossy: { kind: "lossy", reason } } : result) as ReturnType<typeof readGameDrawing>;
    };
    const { game, calls } = setup({ readDrawing });
    await game.loadFromText(await encodePuzzleCode({
      spectra, salt, hashes: { smiles: await hashCanonicalSmiles(salt, "CCO") }, predictor: "hose-0.4.0"
    }));
    game.setDocument(documentWith("CCO"));
    await vi.advanceTimersByTimeAsync(250);
    calls[0].respond(lookupResult());
    await vi.waitFor(() => expect(game.getSnapshot()).toMatchObject({ status: "scored", solved: false, errors: { drawing: reason } }));
    expect(await game.makePuzzleCodeFromDrawing()).toBeNull();
    expect(game.getSnapshot().errors.teacher).toBe(reason);
  });

  it("treats a lossy report without a drawing as unsupported", async () => {
    const reason = "Unsupported abbreviation.";
    const { game, calls } = setup({ readDrawing: () => ({ kind: "lossy", reason }) as unknown as ReturnType<typeof readGameDrawing> });
    await game.loadFromText(measured);
    game.setDocument(documentWith("CCO"));
    await vi.advanceTimersByTimeAsync(250);
    expect(calls).toHaveLength(0);
    expect(game.getSnapshot()).toMatchObject({ status: "unsupported", solved: false, errors: { drawing: reason } });
  });

  it("notes when the live predictor differs from the target's, and only then", async () => {
    const { game, calls, modelState } = setup();
    const code = await encodePuzzleCode({ spectra, salt, hashes: { smiles: await hashCanonicalSmiles(salt, "CCCC") }, predictor: GNN_PREDICTOR_ID });
    await game.loadFromText(code);
    game.setDocument(documentWith("CCO"));
    await vi.advanceTimersByTimeAsync(250);
    calls[0].respond(lookupResult());
    await vi.waitFor(() => expect(game.getSnapshot()).toMatchObject({
      status: "scored", predictorNote: { target: GNN_PREDICTOR_ID, live: "hose-0.4.0" }
    }));
    modelState("loaded");
    await vi.advanceTimersByTimeAsync(0);
    calls[1].respond({ result: fakeResult(spectra), atomIds: ["a1"] });
    await vi.waitFor(() => expect(game.getSnapshot().prediction?.predictorId).toBe(GNN_PREDICTOR_ID));
    expect("predictorNote" in game.getSnapshot()).toBe(false);

    await game.loadFromText(measured);
    game.setDocument(documentWith("CC"));
    await vi.advanceTimersByTimeAsync(250);
    calls[2].respond(lookupResult());
    await vi.waitFor(() => expect(game.getSnapshot().status).toBe("scored"));
    expect("predictorNote" in game.getSnapshot()).toBe(false);
  });
});

/** The 2-butanol starter code as committed in b6bb150, whose `h.r` is SHA-256(salt + "ocl-racemic:" + stereo-free ID code). */
const B6BB150_2_BUTANOL_CODE =
  "SM4.eyJkIjp7Im4iOlsiMUgiLCIxM0MiXSwicCI6eyIxSCI6W1szLjY0LDEsInNleHQiLFs3XV0sWzIsMSwiYnIgcyIsW11dLFsxLjUyLDEsIm0iLFsxNCw3XV0sWzEuMzIsMSwibSIsWzE0LDddXSxbMS4xNSwzLCJkIixbN11dLFswLjk1LDMsInQiLFs3XV1dLCIxM0MiOltbNjguOSwxXSxbMzIsMV0sWzIzLjMsMV0sWzkuNywxXV19LCJzIjoiM2QzZWE0MzRmYWQ5YTU0NyIsImgiOnsibyI6IjVkODM0ZWIwMzI5OTRlMTcyMjQxYmI2YjIwMGZhOTNiMDhmNjQ4NzQ2MTYxZGViYmJhNGZkNzQ2NTJkNGM2NzkiLCJyIjoiOGM3NGVjNjkxYzY1Y2E3OGQ1YzlkZDk3NDAxYzcxYWU0Y2Y2MWUyMmRkMDdmM2JjZTViNmZjZWNhODQxOWMyMyJ9LCJlIjp7IjFIIjpbMSwyLDNdfSwiYSI6eyIxSCI6W1swLDMuODJdLFsyLDEuNTZdLFszLDEuNTZdLFs0LDEuMTddLFs1LDAuOV1dLCIxM0MiOltbMCw2Ny4xXSxbMSwyNi4yXSxbMiwyMy40XSxbMywxMS40XV19LCJ4IjpbWzEsImFsY29ob2wiXV0sInQiOlsyLDNdLCJ2IjoiZ25uLTAuNC4wIiwiZiI6IkM0SDEwTyJ9LCJjIjoiZjM4ZmZmMDEzOWFjNTVmYSJ9";
