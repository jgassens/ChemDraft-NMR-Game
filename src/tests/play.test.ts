import { beforeAll, describe, expect, it } from "vitest";

import { createGameCommands, type GameServices } from "../application/game";
import { GAME_STATE_KEY, type GameState } from "../application/state";
import type { Spectrum } from "../domain/spectrum";
import { nmrGameBoardPanelId, nmrGameLoadPuzzleCommandId, nmrGamePlayCommandId } from "../manifest";
import { decodePuzzleCode, encodePuzzleCode } from "../puzzles/code";
import { base64UrlDecode, base64UrlEncode, sha256Hex } from "../puzzles/encoding";
import { hashCanonicalSmiles, hashOclIdCode, oclIdCode } from "../puzzles/identity";
import { MODEL_UNAVAILABLE_NOTICE } from "../report/board";
import { FakePredictor, keyValue, makeHarness, molecule, sectionTexts } from "./harness";

const ETHANOL: Spectrum[] = [
  {
    nucleus: "1H",
    peaks: [
      { ppm: 3.69, nH: 2, multiplicity: "q", jHz: [7.1] },
      { ppm: 1.22, nH: 3, multiplicity: "t", jHz: [7.1] }
    ]
  },
  { nucleus: "13C", peaks: [{ ppm: 58.3, nC: 1 }, { ppm: 18.4, nC: 1 }] }
];
const DIMETHYL_ETHER: Spectrum[] = [
  { nucleus: "1H", peaks: [{ ppm: 3.24, nH: 6, multiplicity: "s", jHz: [] }] },
  { nucleus: "13C", peaks: [{ ppm: 59.7, nC: 2 }] }
];
const ACETONE: Spectrum[] = [
  { nucleus: "1H", peaks: [{ ppm: 2.15, nH: 6, multiplicity: "s", jHz: [] }] },
  { nucleus: "13C", peaks: [{ ppm: 205, nC: 1 }, { ppm: 22.7, nC: 2 }] }
];

let ethanolOclCode: string;
let ethanolSmilesOnlyCode: string;
let acetoneCode: string;

beforeAll(async () => {
  const salt = "salt-ethanol";
  ethanolOclCode = await encodePuzzleCode({
    predictor: "gnn-0.4.0",
    spectra: ETHANOL,
    formula: "C2H6O",
    salt,
    hashes: { ocl: await hashOclIdCode(salt, oclIdCode({ format: "smiles", value: "CCO" })) }
  });
  ethanolSmilesOnlyCode = await encodePuzzleCode({
    predictor: "gnn-0.4.0",
    spectra: ETHANOL,
    salt,
    hashes: { smiles: await hashCanonicalSmiles(salt, "CCO") }
  });
  acetoneCode = await encodePuzzleCode({
    predictor: "gnn-0.4.0",
    spectra: ACETONE,
    formula: "C3H6O",
    salt: "salt-acetone",
    hashes: { ocl: await hashOclIdCode("salt-acetone", oclIdCode({ format: "smiles", value: "CC(C)=O" })) }
  });
});

function services(predictor: FakePredictor, overrides: Partial<GameServices> = {}): GameServices {
  return {
    getPredictor: async () => predictor,
    starterCodes: [ethanolOclCode, acetoneCode],
    randomSalt: () => "fixed-salt",
    ...overrides
  };
}

const predictorTable = () => new FakePredictor({ CCO: ETHANOL, COC: DIMETHYL_ETHER, "CC(C)=O": ACETONE });

describe("play", () => {
  it("with no molecule shows the target and 'Start drawing'", async () => {
    const predictor = predictorTable();
    const harness = makeHarness({ molecules: [] });
    const result = await createGameCommands(services(predictor)).play(harness.context);

    expect(result).toMatchObject({ ok: true, data: { status: "noMolecule", moves: 0 } });
    expect(predictor.calls).toHaveLength(0);
    const { panelId, report } = harness.reports.at(-1)!;
    expect(panelId).toBe(nmrGameBoardPanelId);
    expect(report.rerunCommandId).toBe(nmrGamePlayCommandId);
    expect(report.liveRerun).toBe(true);
    expect(sectionTexts(report)).toContain("Start drawing");
    expect(sectionTexts(report)).toContain("Starter puzzle 1 of 2");
    const figures = report.sections.filter((section) => section.kind === "linkedFigure");
    expect(figures.map((figure) => figure.title)).toEqual(["Target spectrum · ¹H", "Target spectrum · ¹³C"]);
    for (const figure of figures) {
      if (figure.kind !== "linkedFigure") continue;
      expect(figure.structure).toBeUndefined();
      expect(figure.spectrum.peaks.every((peak) => peak.atomIndices.length === 0)).toBe(true);
    }
    expect(report.sections.some((section) => section.kind === "prompt" && section.commandId === nmrGameLoadPuzzleCommandId)).toBe(true);
    expect(report.sections.some((section) => section.kind === "actions")).toBe(true);
  });

  it("with two molecules asks to keep one", async () => {
    const harness = makeHarness({ molecules: [molecule("CCO"), molecule("COC", { objectId: "m2" })] });
    const result = await createGameCommands(services(predictorTable())).play(harness.context);
    expect(result).toMatchObject({ ok: true, data: { status: "multipleMolecules" } });
    expect(sectionTexts(harness.reports.at(-1)!.report)).toContain("Keep one molecule on the page");
  });

  it("with one molecule predicts, scores, links atoms and counts the move", async () => {
    const predictor = predictorTable();
    const harness = makeHarness({ molecules: [molecule("COC")] });
    const commands = createGameCommands(services(predictor));
    const result = await commands.play(harness.context);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data?.status).toBe("scored");
    expect(result.data?.solved).toBe(false);
    expect(result.data?.score?.score).toBeLessThan(100);
    expect(predictor.calls[0].request.nuclei).toEqual(["1H", "13C"]);
    expect(predictor.calls[0].request.options).toEqual({ statistic: "median", hoseLevels: [4, 3, 2, 1], ignoreLabileHydrogens: true });

    const report = harness.reports.at(-1)!.report;
    expect(report.source).toEqual({ objectId: "m1", sourceFingerprint: "fp-COC" });
    const figures = report.sections.filter((section) => section.kind === "linkedFigure");
    expect(figures.map((figure) => figure.title)).toEqual([
      "Target spectrum · ¹H",
      "Your molecule (predicted) · ¹H",
      "Target spectrum · ¹³C",
      "Your molecule (predicted) · ¹³C"
    ]);
    const [targetH, predictedH] = figures;
    if (targetH.kind !== "linkedFigure" || predictedH.kind !== "linkedFigure") throw new Error("unreachable");
    expect(predictedH.spectrum.domain).toEqual(targetH.spectrum.domain);
    expect(predictedH.structure).toBeDefined();
    expect(predictedH.spectrum.peaks[0].atomIndices.length).toBeGreaterThan(0);
    expect(predictedH.spectrum.peaks.some((peak) => peak.estimated)).toBe(false);
    expect(predictedH.spectrum.peaks[0]?.label?.startsWith("≈")).toBe(true);
    expect(predictedH.spectrum.peaks.slice(1).every((peak) => !peak.label?.startsWith("≈"))).toBe(true);
    expect(predictedH.caption).toContain("≈ marks a rough estimate (no database match).");
    expect(predictedH.caption).toMatch(/predicted|Predicted/);

    expect(keyValue(report, "Moves")).toBe("1");
    expect(keyValue(report, "Target type")).toBe("Puzzle code");
    expect(keyValue(report, "Peaks matched")).toBe("0 of 4");
    expect(keyValue(report, "Score (0–100)")).toBe(String(result.data?.score?.score));
    expect(keyValue(report, "Solved")).toBeUndefined();
    expect(sectionTexts(report)).toMatch(/game score/);
    // Described as a game score, explicitly not a confidence or probability, and never as a percentage.
    expect(sectionTexts(report)).toContain("It is not a confidence or a probability");
    expect(sectionTexts(report)).not.toMatch(/%|confidence of|probability of/i);

    await commands.play(harness.context);
    expect(keyValue(harness.reports.at(-1)!.report, "Moves")).toBe("2");
    expect((harness.storage.get(GAME_STATE_KEY) as GameState).moves).toBe(2);
  });

  it("recognises the solved puzzle through the OCL hash and reports the move count", async () => {
    const harness = makeHarness({ molecules: [molecule("COC")] });
    const commands = createGameCommands(services(predictorTable()));
    await commands.play(harness.context);
    harness.setMolecules([molecule("CCO")]);
    const result = await commands.play(harness.context);

    expect(result).toMatchObject({ ok: true, data: { solved: true, moves: 2 } });
    if (result.ok) expect(result.data?.score?.score).toBe(100);
    const report = harness.reports.at(-1)!.report;
    expect(keyValue(report, "Score (0–100)")).toBe("100");
    expect(keyValue(report, "Peaks matched")).toBe("4 of 4");
    expect(keyValue(report, "Solved")).toBe("Yes, in 2 moves");
    expect(sectionTexts(report)).toContain("You found it in 2 moves");

    // Further moves do not change when it was solved.
    await commands.play(harness.context);
    expect(keyValue(harness.reports.at(-1)!.report, "Solved")).toBe("Yes, in 2 moves");
  });

  it("recognises the solved puzzle through the host's canonical SMILES hash", async () => {
    const harness = makeHarness({
      molecules: [molecule("OCC")],
      canonicalSmiles: (structure) => (structure === "OCC" || structure === "CCO" ? "CCO" : structure)
    });
    const fake = new FakePredictor({ OCC: ETHANOL });
    const commands = createGameCommands(services(fake, { starterCodes: [ethanolSmilesOnlyCode] }));
    const result = await commands.play(harness.context);
    expect(result).toMatchObject({ ok: true, data: { solved: true } });
  });

  it("aborts a play still predicting when a newer play starts", async () => {
    const predictor = predictorTable();
    let release!: () => void;
    predictor.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const firstPredictStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    predictor.onPredict = () => started();

    const harness = makeHarness({ molecules: [molecule("COC")] });
    const commands = createGameCommands(services(predictor));
    const first = commands.play(harness.context);
    await firstPredictStarted;
    const firstSignal = predictor.calls[0].signal!;
    expect(firstSignal.aborted).toBe(false);

    harness.setMolecules([molecule("CCO")]);
    predictor.onPredict = undefined;
    const second = commands.play(harness.context);
    expect(firstSignal.aborted).toBe(true);
    release();

    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(firstResult).toEqual({ ok: false, error: { code: "GAME_PLAY_SUPERSEDED", message: expect.any(String) } });
    expect(secondResult).toMatchObject({ ok: true, data: { status: "scored", solved: true, moves: 1 } });
    // Only the newer play reported a scored board, and only it counted as a move.
    const scored = harness.reports.filter((entry) => keyValue(entry.report, "Moves") !== undefined && entry.report.source);
    expect(scored).toHaveLength(1);
    expect(scored[0].report.source?.sourceFingerprint).toBe("fp-CCO");
    expect((harness.storage.get(GAME_STATE_KEY) as GameState).moves).toBe(1);
  });

  it("shows the predictor's failure as text instead of a spectrum", async () => {
    const harness = makeHarness({ molecules: [molecule("[Xe]")] });
    const result = await createGameCommands(services(predictorTable())).play(harness.context);
    expect(result).toMatchObject({ ok: true, data: { status: "predictionFailed" } });
    const report = harness.reports.at(-1)!.report;
    expect(sectionTexts(report)).toContain("could not be predicted");
    expect(report.sections.filter((section) => section.kind === "linkedFigure")).toHaveLength(2);
  });
});

describe("loadPuzzle, nextPuzzle, giveUp", () => {
  it("loads a measured peak list, scores with the wide tolerance, and never says Solved", async () => {
    const harness = makeHarness({ molecules: [molecule("CCO")] });
    const commands = createGameCommands(services(predictorTable()));
    harness.setInput("# ethanol, measured\n3.72, q, 2, 7.0\n1.24, t, 3, 7.0\n2.61, s, 1");
    const result = await commands.loadPuzzle(harness.context);

    expect(result.ok).toBe(true);
    const report = harness.reports.at(-1)!.report;
    expect(keyValue(report, "Target type")).toBe("Measured spectrum");
    expect(keyValue(report, "Solved")).toBeUndefined();
    expect(keyValue(report, "Moves")).toBe("1");
    expect(sectionTexts(report)).toContain("closeness to a measured spectrum");
    expect(sectionTexts(report)).toContain("Measured 1H peak list loaded.");
    // Only the 1H list is predicted.
    const figures = report.sections.filter((section) => section.kind === "linkedFigure");
    expect(figures).toHaveLength(2);
    // OH missing (1 of 6 protons) plus small shift errors: below 100 but high.
    if (result.ok) {
      expect(result.data?.score?.score).toBeGreaterThan(70);
      expect(result.data?.score?.score).toBeLessThan(100);
    }
  });

  it("rejects a bad peak list with line-numbered errors and keeps the puzzle", async () => {
    const harness = makeHarness({ molecules: [] });
    const commands = createGameCommands(services(predictorTable()));
    await commands.play(harness.context);
    harness.setInput("1.2, t, 3\n1.5, w, 2");
    const result = await commands.loadPuzzle(harness.context);
    expect(result).toMatchObject({ ok: false, error: { code: "GAME_BAD_PEAK_LIST" } });
    expect(sectionTexts(harness.reports.at(-1)!.report)).toContain('Line 2: "w" is not a multiplicity');
    expect(keyValue(harness.reports.at(-1)!.report, "Target type")).toBe("Puzzle code");
  });

  it("rejects a tampered code with the checksum message", async () => {
    const harness = makeHarness({ molecules: [] });
    const commands = createGameCommands(services(predictorTable()));
    const json = JSON.parse(base64UrlDecode(acetoneCode.slice(4))!);
    json.d.f = "C4H8O";
    harness.setInput(`SM1.${Buffer.from(JSON.stringify(json)).toString("base64url")}`);
    const result = await commands.loadPuzzle(harness.context);
    expect(result).toMatchObject({ ok: false, error: { code: "GAME_BAD_PUZZLE_CODE" } });
    if (!result.ok) expect(result.error.message).toMatch(/checksum/);
  });

  it("shows a checksum-valid but invalid code as a puzzle-code error in the board", async () => {
    const harness = makeHarness({ molecules: [molecule("CCO")] });
    const commands = createGameCommands(services(predictorTable()));
    await commands.play(harness.context);
    const d = { n: ["1H"], p: { "1H": [[1, -1, "s", []]] } };
    const c = (await sha256Hex(`SM1|${JSON.stringify(d)}`)).slice(0, 16);
    harness.setInput(`SM1.${Buffer.from(JSON.stringify({ d, c })).toString("base64url")}`);
    const result = await commands.loadPuzzle(harness.context);
    expect(result).toMatchObject({ ok: false, error: { code: "GAME_BAD_PUZZLE_CODE" } });
    if (!result.ok) expect(result.error.message).toMatch(/1H peak 1 has -1 protons/);
    const report = harness.reports.at(-1)!.report;
    expect(sectionTexts(report)).toMatch(/This puzzle code cannot be used: 1H peak 1 has -1 protons/);
    // The previous puzzle stays loaded and still scores.
    expect(keyValue(report, "Target type")).toBe("Puzzle code");
  });

  it("loads a code, resets moves, and cycles the starter set", async () => {
    const harness = makeHarness({ molecules: [molecule("COC")] });
    const commands = createGameCommands(services(predictorTable()));
    await commands.play(harness.context);
    await commands.play(harness.context);
    harness.setInput(acetoneCode);
    await commands.loadPuzzle(harness.context);
    let report = harness.reports.at(-1)!.report;
    expect(keyValue(report, "Moves")).toBe("1");
    expect(sectionTexts(report)).toContain("Puzzle code loaded.");

    await commands.nextPuzzle(harness.context); // starter index -1+... → after the auto-loaded #1, #2
    report = harness.reports.at(-1)!.report;
    expect(sectionTexts(report)).toContain("Starter puzzle 2 of 2 loaded.");
    await commands.nextPuzzle(harness.context);
    expect(sectionTexts(harness.reports.at(-1)!.report)).toContain("Starter puzzle 1 of 2 loaded.");
  });

  it("says the puzzle label once in the opening message and shows the element hint", async () => {
    const harness = makeHarness({ molecules: [] });
    harness.storage.set("game.intro.v1", { introSeen: true });
    const commands = createGameCommands(services(predictorTable()));
    await commands.nextPuzzle(harness.context);
    const text = JSON.stringify(harness.reports.at(-1)!.report.sections);
    expect(text.match(/Starter puzzle 1 of 2/g)).toHaveLength(1);
    expect(text).toContain("hover over it and type its symbol");
  });

  it("give up shows the formula hint for codes and reveals nothing structural", async () => {
    const harness = makeHarness({ molecules: [] });
    const commands = createGameCommands(services(predictorTable()));
    await commands.giveUp(harness.context);
    const text = sectionTexts(harness.reports.at(-1)!.report);
    expect(text).toContain("hidden in the puzzle code by design");
    expect(text).toContain("Formula hint: C2H6O");
    expect(text).not.toContain("CCO");

    harness.setInput("13C\n58.3\n18.4");
    await commands.loadPuzzle(harness.context);
    expect(sectionTexts(harness.reports.at(-1)!.report)).not.toContain("Given up");
    await commands.giveUp(harness.context);
    const measured = sectionTexts(harness.reports.at(-1)!.report);
    expect(measured).toContain("measured peak list, so the game holds no answer");
    expect(measured).not.toContain("Formula hint");
  });
});

describe("makePuzzle", () => {
  const ETHANOL_MOLFILE = `
  ChemDraft

  3  2  0  0  0  0  0  0  0  0999 V2000
    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    1.2990    0.7500    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    2.5981    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0
  1  2  1  0
  2  3  1  0
M  END
`;

  it("needs exactly one selected molecule", async () => {
    const harness = makeHarness({ selection: [] });
    const result = await createGameCommands(services(predictorTable())).makePuzzle(harness.context);
    expect(result).toMatchObject({ ok: false, error: { code: "GAME_NEED_ONE_MOLECULE" } });
    const two = makeHarness({ selection: [molecule("CCO"), molecule("COC", { objectId: "m2" })] });
    expect(await createGameCommands(services(predictorTable())).makePuzzle(two.context)).toMatchObject({ ok: false });
  });

  it("without selection access refuses, even with one molecule on the page", async () => {
    const harness = makeHarness({ molecules: [molecule("CCO")] });
    const result = await createGameCommands(services(predictorTable())).makePuzzle(harness.context);
    expect(result).toMatchObject({ ok: false, error: { code: "GAME_NEED_ONE_MOLECULE" } });
    if (!result.ok) expect(result.error.message).toMatch(/selection/);
  });

  it("reports how many molecules are selected", async () => {
    const two = makeHarness({ selection: [molecule("CCO"), molecule("COC", { objectId: "m2" })] });
    const result = await createGameCommands(services(predictorTable())).makePuzzle(two.context);
    if (!result.ok) expect(result.error.message).toMatch(/2 are selected/);
    expect(result.ok).toBe(false);
  });

  it("makes a code holding peaks, formula and hashes but never the structure", async () => {
    const selected = molecule(ETHANOL_MOLFILE, { structureFormat: "molfile-v2000" });
    const harness = makeHarness({ selection: [selected], canonicalSmiles: () => "CCO", formula: "C2H6O" });
    const predictor = new FakePredictor({ [ETHANOL_MOLFILE]: ETHANOL });
    const commands = createGameCommands(services(predictor));
    const result = await commands.makePuzzle(harness.context);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const code = result.data!.code;
    expect(predictor.calls[0].request.nuclei).toEqual(["1H", "13C"]);
    const report = harness.reports.at(-1)!.report;
    expect(report.liveRerun).toBeUndefined();
    expect(report.sections[0]).toEqual({ kind: "text", title: "Puzzle code", body: code });
    expect(keyValue(report, "Predictor")).toBe("gnn-0.4.0");

    const json = base64UrlDecode(code.slice(4))!;
    for (const forbidden of ["CCO", "V2000", "M  END", "ChemDraft", "0.0000"]) expect(json).not.toContain(forbidden);
    const puzzle = await decodePuzzleCode(code);
    expect(puzzle.formula).toBe("C2H6O");
    expect(code.startsWith("SM4.")).toBe(true);
    expect(puzzle.predictor).toBe("gnn-0.4.0");
    expect(puzzle.salt).toBe("fixed-salt");
    expect(puzzle.hashes?.smiles).toBe(await hashCanonicalSmiles("fixed-salt", "CCO"));
    expect(puzzle.hashes?.ocl).toMatch(/^[0-9a-f]{64}$/);

    // A student who draws ethanol (as SMILES this time) solves it.
    const student = makeHarness({ molecules: [molecule("OCC")], canonicalSmiles: () => "CCO" });
    const studentCommands = createGameCommands(services(new FakePredictor({ OCC: ETHANOL })));
    student.setInput(code);
    const played = await studentCommands.loadPuzzle(student.context);
    expect(played).toMatchObject({ ok: true, data: { solved: true } });
  });
});

describe("makePuzzle with the model unavailable", () => {
  it("stamps the code hose-0.4.0 and says the model could not load", async () => {
    const harness = makeHarness({ selection: [molecule("CCO")] });
    const predictor = predictorTable();
    predictor.modelUnavailable = true;
    const result = await createGameCommands(services(predictor)).makePuzzle(harness.context);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect((await decodePuzzleCode(result.data!.code)).predictor).toBe("hose-0.4.0");
    const report = harness.reports.at(-1)!.report;
    expect(report.sections[0]).toEqual({ kind: "text", body: MODEL_UNAVAILABLE_NOTICE });
    expect(keyValue(report, "Predictor")).toBe("hose-0.4.0");
  });
});

describe("GNN predictor notices", () => {
  /** An SM3 code (always made by the HOSE predictor v0.2.0), with a correct checksum. */
  async function sm3Code(): Promise<string> {
    const salt = "salt-ethanol";
    const d = {
      n: ["1H", "13C"],
      p: { "1H": [[3.69, 2, "q", [7.1]], [1.22, 3, "t", [7.1]]], "13C": [[58.3, 1], [18.4, 1]] },
      a: { "13C": [[0, 60.1]] },
      s: salt,
      h: { o: await hashOclIdCode(salt, oclIdCode({ format: "smiles", value: "CCO" })) }
    };
    const c = (await sha256Hex(`SM3|${JSON.stringify(d)}`)).slice(0, 16);
    return `SM3.${base64UrlEncode(JSON.stringify({ d, c }))}`;
  }

  it("shows the plain model-unavailable notice and keeps playing on the HOSE lookup", async () => {
    const predictor = predictorTable();
    predictor.modelUnavailable = true;
    const harness = makeHarness({ molecules: [molecule("COC")] });
    const result = await createGameCommands(services(predictor)).play(harness.context);
    expect(result).toMatchObject({ ok: true, data: { status: "scored", moves: 1 } });
    const report = harness.reports.at(-1)!.report;
    expect(report.sections.filter((section) => section.kind === "text" && section.body === MODEL_UNAVAILABLE_NOTICE)).toHaveLength(1);
    const predicted = report.sections.find((section) => section.kind === "linkedFigure" && section.title?.startsWith("Your molecule"));
    expect(predicted?.kind === "linkedFigure" && predicted.caption).toMatch(/neural-network model could not load/);
  });

  it("shows no model notice while the GNN runs", async () => {
    const harness = makeHarness({ molecules: [molecule("COC")] });
    await createGameCommands(services(predictorTable())).play(harness.context);
    const texts = sectionTexts(harness.reports.at(-1)!.report);
    expect(texts).not.toContain(MODEL_UNAVAILABLE_NOTICE);
    expect(texts).not.toMatch(/older predictor|different predictor/);
  });

  it("says in one line that an SM3 target was made with an older predictor, and Solved still works", async () => {
    const harness = makeHarness({ molecules: [molecule("CCO")] });
    harness.setInput(await sm3Code());
    const result = await createGameCommands(services(predictorTable())).loadPuzzle(harness.context);
    expect(result).toMatchObject({ ok: true, data: { status: "scored", solved: true } });
    const report = harness.reports.at(-1)!.report;
    const lines = report.sections.filter(
      (section) => section.kind === "text" && section.body.includes("made with an older predictor")
    );
    expect(lines).toHaveLength(1);
    expect(lines[0].kind === "text" && lines[0].body).toBe(
      "This puzzle was made with an older predictor (hose-0.2.0; now gnn-0.4.0), so even the right molecule may score below 100; Solved still recognises the answer."
    );
    // Its alternatives are increments, labelled as such.
    const target = report.sections.find((section) => section.kind === "linkedFigure" && section.title === "Target spectrum · ¹³C");
    expect(target?.kind === "linkedFigure" && target.spectrum.comparison?.primaryLabel).toBe("HOSE");
  });

  it("treats a stored code puzzle from before SM4 as hose-0.2.0", async () => {
    const harness = makeHarness({ molecules: [] });
    const legacy = await decodePuzzleCode(ethanolOclCode);
    delete legacy.predictor;
    const state: GameState = { puzzle: legacy, moves: 0, hintShown: false, starterIndex: 0 };
    harness.storage.set(GAME_STATE_KEY, state);
    await createGameCommands(services(predictorTable())).play(harness.context);
    expect(sectionTexts(harness.reports.at(-1)!.report)).toContain("made with an older predictor (hose-0.2.0");
  });

  it("says a gnn-0.4.0 target differs when this browser fell back to the HOSE lookup", async () => {
    const predictor = predictorTable();
    predictor.modelUnavailable = true;
    const harness = makeHarness({ molecules: [molecule("CCO")] });
    await createGameCommands(services(predictor)).play(harness.context);
    const texts = sectionTexts(harness.reports.at(-1)!.report);
    expect(texts).toContain("made with a different predictor (gnn-0.4.0; now hose-0.4.0)");
    expect(texts).toContain(MODEL_UNAVAILABLE_NOTICE);
  });

  it("never says it for a measured peak list", async () => {
    const harness = makeHarness({ molecules: [molecule("CCO")] });
    harness.setInput("3.69, q, 2, 7.1\n1.22, t, 3, 7.1");
    await createGameCommands(services(predictorTable())).loadPuzzle(harness.context);
    expect(sectionTexts(harness.reports.at(-1)!.report)).not.toMatch(/predictor \(/);
  });
});

describe("how-to-play card", () => {
  const cardShown = (report: import("@chemdraft/plugin-api").PluginPanelReport) =>
    report.sections.some((section) => section.kind === "text" && section.title === "How to play");
  const buttons = (report: import("@chemdraft/plugin-api").PluginPanelReport) =>
    report.sections.flatMap((section) => (section.kind === "actions" ? section.buttons : []));

  it("shows on the first board, with a Got it button and no separate element hint", async () => {
    const harness = makeHarness({ molecules: [] });
    await createGameCommands(services(predictorTable())).play(harness.context);
    const report = harness.reports.at(-1)!.report;
    expect(cardShown(report)).toBe(true);
    expect(buttons(report).some((b) => b.label === "Got it" && b.commandId === "plugin.nmrGame.dismissIntro")).toBe(true);
    const card = report.sections.find((s) => s.kind === "text" && s.title === "How to play");
    expect(card && card.kind === "text" && card.body.split("\n").length).toBeLessThanOrEqual(8);
    const hints = report.sections.filter((s) => s.kind === "text" && s.body.startsWith("To change an atom's element"));
    expect(hints).toHaveLength(0);
  });

  it("Got it hides the card, persists across contexts, and How to play brings it back", async () => {
    const first = makeHarness({ molecules: [] });
    const commands = createGameCommands(services(predictorTable()));
    await commands.dismissIntro(first.context);
    const after = first.reports.at(-1)!.report;
    expect(cardShown(after)).toBe(false);
    expect(buttons(after).some((b) => b.label === "How to play" && b.commandId === "plugin.nmrGame.showIntro")).toBe(true);
    expect(sectionTexts(after)).toContain("hover over it and type its symbol");

    const second = makeHarness({ molecules: [] });
    for (const [key, value] of first.storage) second.storage.set(key, structuredClone(value));
    await createGameCommands(services(predictorTable())).play(second.context);
    expect(cardShown(second.reports.at(-1)!.report)).toBe(false);

    await commands.showIntro(second.context);
    expect(cardShown(second.reports.at(-1)!.report)).toBe(true);
    await createGameCommands(services(predictorTable())).play(second.context);
    expect(cardShown(second.reports.at(-1)!.report)).toBe(true);
  });

  it("shows the card every time, without throwing, when storage throws or is missing", async () => {
    const harness = makeHarness({ molecules: [] });
    const boom = async () => {
      throw new Error("storage down");
    };
    (harness.context as unknown as { storage: unknown }).storage = { get: boom, set: boom, delete: boom, listKeys: boom };
    const commands = createGameCommands(services(predictorTable()));
    expect((await commands.play(harness.context)).ok).toBe(true);
    expect(cardShown(harness.reports.at(-1)!.report)).toBe(true);
    expect((await commands.dismissIntro(harness.context)).ok).toBe(true);
    expect(cardShown(harness.reports.at(-1)!.report)).toBe(true);

    const sync = () => {
      throw new Error("sync storage down");
    };
    (harness.context as unknown as { storage: unknown }).storage = { get: sync, set: sync, delete: sync, listKeys: sync };
    expect((await commands.play(harness.context)).ok).toBe(true);
    expect(cardShown(harness.reports.at(-1)!.report)).toBe(true);
    expect((await commands.dismissIntro(harness.context)).ok).toBe(true);
    expect((await commands.showIntro(harness.context)).ok).toBe(true);
    expect(cardShown(harness.reports.at(-1)!.report)).toBe(true);

    (harness.context as unknown as { storage: unknown }).storage = undefined;
    expect((await commands.showIntro(harness.context)).ok).toBe(true);
    expect(cardShown(harness.reports.at(-1)!.report)).toBe(true);
  });

  it("help clicks never count a move or change solvedInMoves", async () => {
    const harness = makeHarness({ molecules: [molecule("COC")] });
    const commands = createGameCommands(services(predictorTable()));
    await commands.play(harness.context);
    const before = harness.storage.get(GAME_STATE_KEY) as GameState;
    await commands.dismissIntro(harness.context);
    await commands.showIntro(harness.context);
    const after = harness.storage.get(GAME_STATE_KEY) as GameState;
    expect(after.moves).toBe(before.moves);
    expect(after.solvedInMoves).toBe(before.solvedInMoves);
    await commands.play(harness.context);
    expect((harness.storage.get(GAME_STATE_KEY) as GameState).moves).toBe(before.moves + 1);
  });
});

describe("play resumes", () => {
  const starterOf = (h: ReturnType<typeof makeHarness>) => sectionTexts(h.reports.at(-1)!.report);

  it("fresh storage: play shows starter puzzle 1 of 2", async () => {
    const harness = makeHarness({ molecules: [] });
    harness.storage.set("game.intro.v1", { introSeen: true });
    await createGameCommands(services(predictorTable())).play(harness.context);
    expect((harness.storage.get(GAME_STATE_KEY) as GameState).starterIndex).toBe(0);
    expect(keyValue(harness.reports.at(-1)!.report, "Target type")).toBe("Puzzle code");
  });

  it("stored puzzle 2 stays on 2 across repeated play, keeping moves", async () => {
    const harness = makeHarness({ molecules: [molecule("COC")] });
    const commands = createGameCommands(services(predictorTable()));
    await commands.play(harness.context);
    await commands.nextPuzzle(harness.context);
    const stored = harness.storage.get(GAME_STATE_KEY) as GameState;
    expect(stored.starterIndex).toBe(1);
    const movesBefore = stored.moves;
    await commands.play(harness.context);
    await commands.play(harness.context);
    const after = harness.storage.get(GAME_STATE_KEY) as GameState;
    expect(after.starterIndex).toBe(1);
    expect(after.puzzle).toEqual(stored.puzzle);
    expect(after.moves).toBe(movesBefore + 2);
    expect(starterOf(harness)).not.toContain("Starter puzzle 1 of 2 loaded.");
  });

  it("storage that throws: play shows puzzle 1 without error", async () => {
    const harness = makeHarness({ molecules: [] });
    const boom = async () => {
      throw new Error("storage unavailable");
    };
    Object.assign(harness.context.storage!, { get: boom, set: boom, delete: boom, listKeys: boom });
    const result = await createGameCommands(services(predictorTable())).play(harness.context);
    expect(result.ok).toBe(true);
    expect(keyValue(harness.reports.at(-1)!.report, "Target type")).toBe("Puzzle code");
    expect(starterOf(harness)).toContain("Starter puzzle 1 of 2.");
  });
});
