/**
 * Question boxes (PluginDialogsAPI.ask, API 0.1.29): the one-time how-to-play guide and the predictor
 * question are asked in host question boxes after an explicit play has shown the board, never from the
 * board's live re-run, and fall back to the panel cards on hosts without `ask`.
 */
import type { PluginAskRequest, PluginAskResult, PluginPanelReport } from "@chemdraft/plugin-api";
import { describe, expect, it } from "vitest";

import { createGameCommands, type GameServices } from "../application/game";
import { MODEL_DOWNLOAD_MB, type PredictorChoice } from "../application/predictor";
import { GAME_STATE_KEY, INTRO_KEY, PREDICTOR_CHOICE_KEY, type GameState } from "../application/state";
import type { Spectrum } from "../domain/spectrum";
import { nmrGamePlayCommandId, nmrGameRefreshCommandId, nmrGameShowIntroCommandId, nmrGameUseModelCommandId } from "../manifest";
import { encodePuzzleCode } from "../puzzles/code";
import { hashOclIdCode, oclIdCode } from "../puzzles/identity";
import { createNmrGameRegistration } from "../register";
import { INTRO_LINES, PREDICTOR_QUESTION } from "../report/board";
import { FakePredictor, keyValue, makeHarness, molecule, sectionTexts } from "./harness";

const ETHANOL: Spectrum[] = [
  { nucleus: "1H", peaks: [{ ppm: 3.69, nH: 2, multiplicity: "q", jHz: [7.1] }, { ppm: 1.22, nH: 3, multiplicity: "t", jHz: [7.1] }] },
  { nucleus: "13C", peaks: [{ ppm: 58.3, nC: 1 }, { ppm: 18.4, nC: 1 }] }
];

const QUESTION = `Download ${MODEL_DOWNLOAD_MB} MB of model weight files for better NMR prediction, or use weaker, but smaller, lookup tables?`;

async function ethanolCode(): Promise<string> {
  return encodePuzzleCode({
    predictor: "gnn-0.4.0",
    spectra: ETHANOL,
    salt: "s",
    hashes: { ocl: await hashOclIdCode("s", oclIdCode({ format: "smiles", value: "CCO" })) }
  });
}

async function setup(answer: (request: PluginAskRequest) => Promise<PluginAskResult> | PluginAskResult) {
  const predictor = new FakePredictor({ CCO: ETHANOL });
  const choices: PredictorChoice[] = [];
  const services: GameServices = {
    getPredictor: async (choice) => {
      choices.push(choice);
      return predictor;
    },
    starterCodes: [await ethanolCode()],
    randomSalt: () => "fixed-salt"
  };
  const harness = makeHarness({ molecules: [molecule("CCO")], ask: async (request) => answer(request) });
  return { harness, choices, commands: createGameCommands(services) };
}

const chosen = (buttonId: string): PluginAskResult => ({ status: "chosen", buttonId });
const dismissed: PluginAskResult = { status: "dismissed" };

/** Answer the guide with `intro` and the predictor question with `predictor`. */
function answers(intro: PluginAskResult, predictor: PluginAskResult) {
  return (request: PluginAskRequest) => (request.title === "How to play" ? intro : predictor);
}

function actionButtons(report: PluginPanelReport, sectionId: string) {
  const section = report.sections.find((candidate) => candidate.kind === "actions" && candidate.id === sectionId);
  return section && section.kind === "actions" ? section.buttons : undefined;
}

const moves = (storage: Map<string, unknown>) => (storage.get(GAME_STATE_KEY) as GameState).moves;

describe("question boxes on play", () => {
  it("1. first play: the board, then How to play (Got it, dismissible) with the guide as numbered lines", async () => {
    const { harness, commands } = await setup(answers(chosen("got-it"), dismissed));
    await commands.play(harness.context);

    const intro = harness.asks[0];
    expect(intro.request).toEqual({
      title: "How to play",
      message: INTRO_LINES.join("\n"),
      buttons: [{ id: "got-it", label: "Got it", primary: true }],
      dismissible: true
    });
    expect(intro.request.message.split("\n").every((line, index) => line.startsWith(`${index + 1}. `))).toBe(true);
    // The board was shown before the question was asked.
    expect(intro.reportsBefore).toBeGreaterThanOrEqual(1);
    expect(harness.storage.get(INTRO_KEY)).toEqual({ introSeen: true });
  });

  it("1. closing the guide also marks it seen; the next play does not show it again", async () => {
    const { harness, commands } = await setup(answers(dismissed, chosen("lookup")));
    await commands.play(harness.context);
    expect(harness.storage.get(INTRO_KEY)).toEqual({ introSeen: true });
    await commands.play(harness.context);
    expect(harness.asks.map((ask) => ask.request.title)).toEqual(["How to play", "Choose the predictor"]);
  });

  it("2. then the predictor question, exactly as worded, with Download primary", async () => {
    const { harness, commands } = await setup(answers(chosen("got-it"), dismissed));
    await commands.play(harness.context);
    expect(harness.asks.map((ask) => ask.request.title)).toEqual(["How to play", "Choose the predictor"]);
    expect(harness.asks[1].request).toEqual({
      title: "Choose the predictor",
      message: QUESTION,
      buttons: [
        { id: "model", label: `Download model (${MODEL_DOWNLOAD_MB} MB)`, primary: true },
        { id: "lookup", label: "Use lookup tables" }
      ],
      dismissible: true
    });
    expect(PREDICTOR_QUESTION).toBe(QUESTION);
  });

  it("2. Download: stores the model, predicts with it only after the answer, and the answer is not a move", async () => {
    let choicesAtQuestion: PredictorChoice[] = [];
    const setupResult = await setup((request) => {
      if (request.title === "Choose the predictor") choicesAtQuestion = [...setupResult.choices];
      return request.title === "How to play" ? chosen("got-it") : chosen("model");
    });
    const { harness, choices, commands } = setupResult;
    const result = await commands.play(harness.context);

    expect(choicesAtQuestion).toEqual(["lookup"]);
    expect(choices).toEqual(["lookup", "model"]);
    expect(harness.storage.get(PREDICTOR_CHOICE_KEY)).toEqual({ choice: "model" });
    expect(result).toMatchObject({ ok: true, data: { status: "scored", moves: 1 } });
    expect(moves(harness.storage)).toBe(1);
    const report = harness.reports.at(-1)!.report;
    expect(keyValue(report, "Prediction")).toBe("Model (gnn-0.4.0)");
    expect(keyValue(report, "Moves")).toBe("1");
  });

  it("2. Use lookup tables: stores the lookup, never asks for the model, not a move", async () => {
    const { harness, choices, commands } = await setup(answers(chosen("got-it"), chosen("lookup")));
    await commands.play(harness.context);
    expect(harness.storage.get(PREDICTOR_CHOICE_KEY)).toEqual({ choice: "lookup" });
    expect(choices).toEqual(["lookup", "lookup"]);
    expect(moves(harness.storage)).toBe(1);
    expect(keyValue(harness.reports.at(-1)!.report, "Prediction")).toBe("Lookup tables (hose-0.4.0)");

    // Chosen: the next play asks nothing.
    await commands.play(harness.context);
    expect(harness.asks).toHaveLength(2);
  });

  it("2. closing the question stores nothing, keeps the lookup, and the next play asks again", async () => {
    const { harness, choices, commands } = await setup(answers(chosen("got-it"), dismissed));
    await commands.play(harness.context);
    expect(harness.storage.has(PREDICTOR_CHOICE_KEY)).toBe(false);
    expect(choices).toEqual(["lookup"]);
    expect(keyValue(harness.reports.at(-1)!.report, "Prediction")).toBe("Lookup tables (hose-0.4.0) until you choose");

    await commands.play(harness.context);
    expect(harness.asks.map((ask) => ask.request.title)).toEqual(["How to play", "Choose the predictor", "Choose the predictor"]);
    expect(choices).toEqual(["lookup", "lookup"]);
  });

  it("3. the board shows neither card, but has the How to play button and the Prediction switch", async () => {
    const { harness, commands } = await setup(answers(chosen("got-it"), dismissed));
    await commands.play(harness.context);
    for (const { report } of harness.reports) {
      expect(sectionTexts(report)).not.toContain(QUESTION);
      expect(sectionTexts(report)).not.toContain("How to play\n");
      expect(actionButtons(report, "intro-actions")).toBeUndefined();
      expect(actionButtons(report, "predictor-choice")).toBeUndefined();
      const game = actionButtons(report, "game-actions")!;
      expect(game.find((button) => button.id === "how-to-play")!.commandId).toBe(nmrGameShowIntroCommandId);
      const toggle = game.find((button) => button.id === "switch-predictor")!;
      expect(toggle.commandId).toBe(nmrGameUseModelCommandId);
      expect(toggle.label).toBe(`Prediction: lookup tables (switch to model, ${MODEL_DOWNLOAD_MB} MB)`);
    }
  });

  it("3. the How to play button reopens the guide (even when seen) and is not a move", async () => {
    const { harness, commands } = await setup(answers(chosen("got-it"), chosen("lookup")));
    await commands.play(harness.context);
    expect(moves(harness.storage)).toBe(1);
    const before = harness.asks.length;

    const result = await commands.showIntro(harness.context);
    expect(harness.asks.slice(before).map((ask) => ask.request.title)).toEqual(["How to play"]);
    expect(harness.asks.at(-1)!.reportsBefore).toBeGreaterThan(harness.asks[before - 1].reportsBefore);
    expect(result).toMatchObject({ ok: true, data: { moves: 1 } });
    expect(moves(harness.storage)).toBe(1);
    expect(harness.storage.get(INTRO_KEY)).toEqual({ introSeen: true });
    expect(actionButtons(harness.reports.at(-1)!.report, "intro-actions")).toBeUndefined();
  });

  it("3. the live re-run (refresh) never asks, even before the guide was seen or a predictor chosen", async () => {
    const { harness, commands } = await setup(answers(chosen("got-it"), chosen("model")));
    await commands.refresh(harness.context);
    await commands.refresh(harness.context);
    expect(harness.asks).toEqual([]);
    expect(harness.storage.has(INTRO_KEY)).toBe(false);
    expect(harness.storage.has(PREDICTOR_CHOICE_KEY)).toBe(false);
    const report = harness.reports.at(-1)!.report;
    expect(report.rerunCommandId).toBe(nmrGameRefreshCommandId);
    expect(report.liveRerun).toBe(true);
    // Live re-runs after an edit are moves, as before.
    expect(moves(harness.storage)).toBe(2);
  });

  it("3. the registered handlers: play asks, refresh (the board's re-run command) does not", async () => {
    const handlers = createNmrGameRegistration({
      getPredictor: async () => new FakePredictor({ CCO: ETHANOL }),
      starterCodes: [await ethanolCode()]
    }).commandHandlers;
    const asked: string[] = [];
    const harness = makeHarness({
      molecules: [molecule("CCO")],
      ask: async (request) => {
        asked.push(request.title);
        return dismissed;
      }
    });
    await handlers[nmrGameRefreshCommandId](harness.context);
    expect(asked).toEqual([]);
    expect(harness.reports.at(-1)!.report.rerunCommandId).toBe(nmrGameRefreshCommandId);
    await handlers[nmrGamePlayCommandId](harness.context);
    expect(asked).toEqual(["How to play", "Choose the predictor"]);
  });

  it("3. refresh never asks; an update queued behind an open question runs after the answer", async () => {
    let release!: (result: PluginAskResult) => void;
    const { harness, commands } = await setup(
      (request) =>
        request.title === "How to play" ? new Promise<PluginAskResult>((resolve) => (release = resolve)) : dismissed
    );
    const playing = commands.play(harness.context);
    await waitFor(() => harness.asks.length === 1);

    // In production the host queues the board's refresh behind play until the modal box is answered.
    harness.setMolecules([molecule("CCO", { sourceFingerprint: "fp-edited" })]);
    release(chosen("got-it"));
    await expect(playing).resolves.toMatchObject({ ok: true, data: { status: "scored" } });
    const asksAfterPlay = harness.asks.length;
    const reportsAfterPlay = harness.reports.length;
    await expect(commands.refresh(harness.context)).resolves.toMatchObject({ ok: true, data: { status: "scored" } });
    expect(harness.asks.length).toBe(asksAfterPlay);
    expect(harness.reports.length).toBe(reportsAfterPlay + 1);
    expect(harness.storage.get(INTRO_KEY)).toEqual({ introSeen: true });
  });

  it("a rejected question falls back to the panel cards, and later plays use cards directly", async () => {
    const { harness, commands } = await setup(() => {
      throw new Error("this host has no question UI");
    });
    const result = await commands.play(harness.context);
    expect(result).toMatchObject({ ok: true, data: { status: "scored" } });
    expect(harness.storage.has(INTRO_KEY)).toBe(false);
    expect(harness.storage.has(PREDICTOR_CHOICE_KEY)).toBe(false);
    const report = harness.reports.at(-1)!.report;
    expect(sectionTexts(report)).toContain("How to play\n");
    expect(actionButtons(report, "intro-actions")).toBeDefined();
    expect(actionButtons(report, "predictor-choice")).toHaveLength(2);

    // Questions are remembered as unavailable: the next play asks nothing and keeps the cards.
    const asked = harness.asks.length;
    await commands.play(harness.context);
    expect(harness.asks.length).toBe(asked);
    expect(actionButtons(harness.reports.at(-1)!.report, "predictor-choice")).toHaveLength(2);

    // Choosing through the card works.
    await commands.useModel(harness.context);
    expect(harness.storage.get(PREDICTOR_CHOICE_KEY)).toBeDefined();
    expect(actionButtons(harness.reports.at(-1)!.report, "predictor-choice")).toBeUndefined();
  });
});

describe("hosts without question boxes (before API 0.1.29)", () => {
  it("4. keep both cards on the board and never call ask", async () => {
    const predictor = new FakePredictor({ CCO: ETHANOL });
    const commands = createGameCommands({ getPredictor: async () => predictor, starterCodes: [await ethanolCode()] });
    // A 0.1.28 host: dialogs with promptText only.
    const harness = makeHarness({ molecules: [molecule("CCO")] });
    (harness.context as { dialogs?: unknown }).dialogs = { promptText: async () => ({ status: "cancelled" }) };
    await commands.play(harness.context);
    const report = harness.reports.at(-1)!.report;
    expect(sectionTexts(report)).toContain("How to play\n");
    expect(sectionTexts(report)).toContain(QUESTION);
    expect(actionButtons(report, "intro-actions")!.map((button) => button.label)).toEqual(["Got it"]);
    expect(actionButtons(report, "predictor-choice")).toHaveLength(2);
    expect(actionButtons(report, "game-actions")!.some((button) => button.id === "switch-predictor")).toBe(false);

    // The How to play button brings the card back instead of asking.
    await commands.dismissIntro(harness.context);
    expect(sectionTexts(harness.reports.at(-1)!.report)).not.toContain("How to play\n");
    await commands.showIntro(harness.context);
    expect(sectionTexts(harness.reports.at(-1)!.report)).toContain("How to play\n");
  });
});

async function waitFor(condition: () => boolean): Promise<void> {
  for (let tries = 0; tries < 200 && !condition(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 1));
  expect(condition()).toBe(true);
}
