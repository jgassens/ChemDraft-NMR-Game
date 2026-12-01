import { CODE_TOLERANCES, scoreSpectra, type Spectrum } from "@nmr-game/core";
import { LOOKUP_BACKEND_ID, nucleusSource } from "@nmr-game/core/predictor";
import { describe, expect, it } from "vitest";
import { withDiastereotopicSplit } from "../../../../games/nmr-game/src/application/diastereotopicSplit";
import { withExchangeableProtons } from "../../../../games/nmr-game/src/application/exchangeableProtons";
import { DIASTEREOTOPIC_SPLIT_NOTE } from "../../../../games/nmr-game/src/domain/spectrum";
import { fakeResult } from "../../../../games/nmr-game/src/tests/fakePrediction";
import type { GameDrawing } from "./gameDrawing";
import { predictionSnapshot, predictorNoteFor, type GamePrediction, type GamePuzzle } from "./gameSnapshot";

const drawing: GameDrawing = { objectId: "mol", structure: { format: "smiles", value: "CCO" }, atomIds: [], warnings: [] };

describe("prediction snapshots", () => {
  it("preserves estimate labels, comparison shifts, native links, warnings, and flags", () => {
    const spectra: Spectrum[] = [
      { nucleus: "1H", peaks: [{ ppm: 3.5, nH: 2, multiplicity: "q", jHz: [7.1] }] },
      { nucleus: "13C", peaks: [{ ppm: 58.3, nC: 1 }, { ppm: 18.4, nC: 1, alternativePpm: 18.9 }] }
    ];
    const result = fakeResult(spectra, [], { sources: { "1H": "model-unavailable" } });
    result.resonances[1].crossCheck = { incrementPpm: 70, disagrees: false };
    result.resonances[2].flags = ["model-lookup-disagreement"];
    const snapshot = predictionSnapshot({
      objectId: "mol", structure: { format: "smiles", value: "CCO" }, atomIds: [], warnings: []
    }, { result, atomIds: ["outside", null, "methyl"] }, ["1H", "13C"]);
    expect(snapshot).toMatchObject({
      predictorId: "h.hose-0.4.0.c.gnn-0.4.0",
      warnings: [{ code: "NMR_GNN_MODEL_UNAVAILABLE" }],
      spectra: [
        { provenance: "rule", source: "model-unavailable", peaks: [{ label: "≈3.50 (q, 2H, J 7.1 Hz)", provenance: "rule" }] },
        { provenance: "model", peaks: [
          { label: "≈58.3", estimated: true, atomIds: [], provenance: "rule" },
          { label: "18.4", alternativePpm: 18.9, atomIds: ["methyl"], flags: ["model-lookup-disagreement"], provenance: "model" }
        ] }
      ]
    });
    expect(snapshot.spectra[1].peaks[0].alternativePpm).toBeUndefined();
    expect(scoreSpectra(snapshot.spectra, spectra, CODE_TOLERANCES).score).toBe(100);
  });

  it("marks both halves of a diastereotopic CH2 split as estimates and adds the note to the warnings", () => {
    const fake = fakeResult([{ nucleus: "1H", peaks: [{ ppm: 9, nH: 1 }, { ppm: 1.42, nH: 2, multiplicity: "quint", jHz: [7] }] }]);
    const model = fake.resonances[1];
    const butanol: GameDrawing = { ...drawing, structure: { format: "smiles", value: "CCC(C)O" } };
    const result = withDiastereotopicSplit(
      { ...fake, resonances: [{ ...model, atomRefs: [{ sourceAtomIndex: 1, element: "H", equivalentCount: 2 }] }] },
      butanol.structure
    );
    const snapshot = predictionSnapshot(butanol, { result, atomIds: ["c1", "c2", "c3", "c4", "o"] }, ["1H"]);
    expect(snapshot.warnings).toContainEqual({ code: "NMR_GAME_DIASTEREOTOPIC_SPLIT", message: DIASTEREOTOPIC_SPLIT_NOTE });
    expect(snapshot.spectra[0].peaks).toMatchObject([
      // Couplings rebuilt from 2-butanol's own neighbours: geminal, then CH3 + CH (4 H at 7 Hz) → m.
      { ppm: 1.52, nH: 1, estimated: true, estimate: true, note: DIASTEREOTOPIC_SPLIT_NOTE, provenance: "rule", atomIds: ["c2"],
        splitMeanPpm: 1.42, label: "≈1.52 (m, 1H, J 14.0, 7.0 Hz)" },
      { ppm: 1.32, nH: 1, estimated: true, estimate: true, note: DIASTEREOTOPIC_SPLIT_NOTE, provenance: "rule", atomIds: ["c2"],
        splitMeanPpm: 1.42, label: "≈1.32 (m, 1H, J 14.0, 7.0 Hz)" }
    ]);
    expect(new Set(snapshot.spectra[0].peaks.map(peak => peak.id)).size).toBe(2);
    // Every GNN 1H shift here is a split half, yet the GNN supplied their means.
    expect(nucleusSource(result, "1H")).toBe("gnn");
  });

  it("labels the exchangeable-proton table estimate as a rule, never as a lookup value", () => {
    const fake = fakeResult([
      { nucleus: "1H", peaks: [{ ppm: 3.6, nH: 2, multiplicity: "q" }, { ppm: 1.2, nH: 3, multiplicity: "t" }] }
    ]);
    // GNN shifts for both carbons' protons (fakeResult makes its first peak a rule estimate, so rebuild
    // it from the model peak); the OH comes only from the game's exchangeable-proton table.
    const [, model] = fake.resonances;
    const result = { ...fake, resonances: [
      { ...model, id: "ch2", deltaPpm: 3.6, atomRefs: [{ sourceAtomIndex: 1, element: "C" }] },
      { ...model, atomRefs: [{ sourceAtomIndex: 0, element: "C" }] }
    ] };
    const enriched = withExchangeableProtons(result, drawing.structure);
    const snapshot = predictionSnapshot(drawing, { result: enriched, atomIds: ["c1", "c2", "o"] }, ["1H"]);
    const [spectrum] = snapshot.spectra;
    const oh = spectrum.peaks.find(peak => peak.exchangeable);
    expect(oh).toMatchObject({ ppm: 2, estimated: true, provenance: "rule", atomIds: ["o"], label: "≈2.00 (br s, 1H)" });
    expect(spectrum.peaks.filter(peak => !peak.exchangeable).map(peak => peak.provenance)).toEqual(["model", "model"]);
    expect(spectrum.peaks.some(peak => peak.provenance === "lookup")).toBe(false);
    expect(spectrum.provenance).toBe("model");

    // A HOSE value where the model declined is a lookup value.
    const declined = fakeResult([{ nucleus: "13C", peaks: [{ ppm: 60 }, { ppm: 18 }] }], [], { sources: { "13C": "model-declined" } });
    const lookup = predictionSnapshot(drawing, { result: declined, atomIds: [] }, ["13C"]).spectra[0];
    expect(lookup.peaks.map(peak => peak.provenance)).toEqual(["rule", "lookup"]);
    expect(lookup.provenance).toBe("lookup");

    // A lookup-engine spectrum keeps the engine's name even when its only shift is a rule estimate.
    const engine = fakeResult([{ nucleus: "1H", peaks: [{ ppm: 1.25, nH: 3 }] }]);
    engine.backend.id = LOOKUP_BACKEND_ID;
    const fromLookup = predictionSnapshot(drawing, { result: engine, atomIds: [] }, ["1H"]).spectra[0];
    expect(fromLookup).toMatchObject({ source: "lookup", provenance: "lookup", peaks: [{ provenance: "rule" }] });
  });

  it("notes a live predictor only when it differs from the target's on the target's nuclei", () => {
    const puzzle = (predictorId: string | undefined, nuclei: ("1H" | "13C")[]) => ({
      kind: "code", index: null, total: 0, label: "", predictorId,
      target: nuclei.map(nucleus => ({ nucleus, label: "", peaks: [] }))
    }) satisfies GamePuzzle;
    const prediction = (predictorId: string) => ({ objectId: "mol", predictorId, spectra: [], warnings: [] }) satisfies GamePrediction;
    expect(predictorNoteFor(puzzle("gnn-0.4.0", ["1H", "13C"]), prediction("gnn-0.4.0"))).toBeUndefined();
    expect(predictorNoteFor(puzzle("gnn-0.4.0", ["1H", "13C"]), prediction("h.hose-0.4.0.c.gnn-0.4.0")))
      .toEqual({ target: "gnn-0.4.0", live: "h.hose-0.4.0.c.gnn-0.4.0" });
    expect(predictorNoteFor(puzzle("h.hose-0.4.0.c.gnn-0.4.0", ["13C"]), prediction("gnn-0.4.0"))).toBeUndefined();
    expect(predictorNoteFor(puzzle("hose-0.2.0", ["1H"]), prediction("gnn-0.4.0")))
      .toEqual({ target: "hose-0.2.0", live: "gnn-0.4.0" });
    expect(predictorNoteFor(puzzle(undefined, ["1H"]), prediction("gnn-0.4.0"))).toBeUndefined();
    expect(predictorNoteFor(null, prediction("gnn-0.4.0"))).toBeUndefined();
    expect(predictorNoteFor(puzzle("gnn-0.4.0", ["1H"]), null)).toBeUndefined();
  });
});
