import { describe, expect, it, vi } from "vitest";
import * as OCL from "openchemlib";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import type { GamePredictorWorker, PredictionRequest } from "../predictionProtocol";
import { assignPeaks, assignmentReadout, legendLine } from "./assignments";
import { carbonPeakToMultiplet, predictionToCarbonMultiplets, predictionToNucleusMultiplets } from "./carbonSpectrum";
import { multipletCount, multipletLabel, predictionToMultiplets } from "./multiplets";
import { loadNucleus, NUCLEUS_STORAGE_KEY, saveNucleus, spectrumAxis, spectrumConditions } from "./nucleus";
import { createMarkPredictor, type WorkerFactory } from "./predictor";
import { targetAssignments } from "./targetAssignments";
import { depictTarget } from "./targetDepiction";
import { predictorReadback } from "./testMolecules";

/** Ethyl acetate's ¹³C peaks, tied to the carbons of CCOC(=O)C: C=O 3, OCH2 1, COCH3 5, CH3 0. */
function ethylAcetateCarbon() {
  const result = fakeResult([
    { nucleus: "1H", peaks: [{ ppm: 4.12, nH: 2, multiplicity: "q", jHz: [7.1] }] },
    { nucleus: "13C", peaks: [{ ppm: 171.1, nC: 1 }, { ppm: 14.2, nC: 1 }, { ppm: 60.4, nC: 1 }, { ppm: 21.04, nC: 1 }] }
  ]);
  const refs: Record<string, number[]> = { "13C-0": [3], "13C-1": [0], "13C-2": [1], "13C-3": [5], "1H-0": [1] };
  for (const resonance of result.resonances) resonance.atomRefs = refs[resonance.id].map(sourceAtomIndex => ({ sourceAtomIndex, element: "C" }));
  return { ...result, depiction: predictorReadback("CCOC(=O)C") };
}

const identityIds = (count: number) => Array.from({ length: count }, (_, atom) => String(atom));

describe("¹³C peaks as decoupled singlets", () => {
  it("draws each peak as one line whose height is its number of equivalent carbons", () => {
    const peak = carbonPeakToMultiplet({ ppm: 128.53, nC: 2 }, "gnn", [2, 6]);
    expect(peak).toMatchObject({ nucleus: "13C", shift: 128.53, integration: 2, multiplicity: "s", jCouplings: [], isEstimate: false, atoms: [2, 6] });
    expect(peak.sticks).toEqual([{ ppm: 128.53, intensity: 2 }]);
    expect(multipletCount(peak)).toBe("2C");
    // The shift to 0.1 ppm, with the carbon count only when there is more than one; never "integration" or "H".
    expect(multipletLabel(peak)).toBe("128.5 (2C)");
    expect(multipletLabel(carbonPeakToMultiplet({ ppm: 77.04, nC: 1 }, "hose"))).toBe("77.0");
  });

  it("keeps the predictor's provenance: a rule estimate is marked ≈, a HOSE value is labelled HOSE", () => {
    const estimate = carbonPeakToMultiplet({ ppm: 30, nC: 1, estimated: true }, "rule");
    expect(estimate.isEstimate).toBe(true);
    expect(multipletLabel(estimate)).toBe("≈30.0");
    expect(carbonPeakToMultiplet({ ppm: 30, nC: 1 }, "hose")).toMatchObject({ source: "hose", isEstimate: false });
  });

  it("takes only the ¹³C resonances, downfield first, with their atoms; ¹H is converted exactly as before", () => {
    const result = ethylAcetateCarbon();
    const carbons = predictionToCarbonMultiplets(result, identityIds(6));
    expect(carbons.map(peak => [peak.shift, peak.atoms[0], peak.source])).toEqual([
      [171.1, 3, "rule"], [60.4, 1, "gnn"], [21.04, 5, "gnn"], [14.2, 0, "gnn"]
    ]);
    expect(predictionToNucleusMultiplets(result, identityIds(6), "13C")).toEqual(carbons);
    expect(predictionToNucleusMultiplets(result, identityIds(6), "1H")).toEqual(predictionToMultiplets(result, identityIds(6)));
    expect(predictionToNucleusMultiplets(result, identityIds(6), "1H").every(peak => peak.nucleus === undefined)).toBe(true);
  });

  it("letters the peaks Ca, Cb, ... on carbon atoms through the same verified gate as ¹H", () => {
    const smiles = "CCOC(=O)C";
    const molecule = OCL.Molecule.fromSmiles(smiles);
    const result = ethylAcetateCarbon();
    const multiplets = predictionToCarbonMultiplets(result, identityIds(molecule.getAllAtoms()));
    const gated = targetAssignments(result, multiplets, molecule, depictTarget(smiles), "13C");
    expect(gated.note).toBeNull();
    expect(gated.assignments.map(assignment => assignment && [assignment.label, assignment.atoms])).toEqual([
      ["Ca", [3]], ["Cb", [1]], ["Cc", [5]], ["Cd", [0]]
    ]);
    expect(legendLine(gated.assignments[0]!, multiplets[0])).toBe("Ca: ≈171.1 ppm (1C)");
    expect(assignmentReadout(gated.assignments[1]!, multiplets[1])).toBe("Cb: δ 60.4 ppm (1C)");
    // An unverified readback withholds every letter, exactly as for ¹H.
    const unverified = targetAssignments({ ...result, depiction: undefined }, multiplets, molecule, depictTarget(smiles), "13C");
    expect(unverified.assignments.every(assignment => assignment === null)).toBe(true);
    expect(unverified.note).toMatch(/Peak letters not shown/);
  });

  it("never letters a ¹³C peak tied to an atom that is not a carbon (a numbering mismatch)", () => {
    const peak = carbonPeakToMultiplet({ ppm: 60, nC: 1 }, "gnn", [2]);
    const molecule = OCL.Molecule.fromSmiles("CCOC(=O)C");
    expect(assignPeaks([peak], 6, atom => molecule.getAtomicNo(atom) === 6, "C")).toEqual([null]);
  });
});

describe("the nucleus setting", () => {
  const storage = (backing: Map<string, string>, failing = false) => ({
    localStorage: {
      getItem: (key: string) => {
        if (failing) throw new Error("denied");
        return backing.get(key) ?? null;
      },
      setItem: (key: string, value: string) => {
        if (failing) throw new Error("denied");
        backing.set(key, value);
      }
    }
  }) as unknown as Window;

  it("remembers the choice and falls back to ¹H for junk or a throwing storage", () => {
    const backing = new Map<string, string>();
    const win = storage(backing);
    expect(loadNucleus(win)).toBe("1H");
    saveNucleus(win, "13C");
    expect(backing.get(NUCLEUS_STORAGE_KEY)).toBe("13C");
    expect(loadNucleus(win)).toBe("13C");
    backing.set(NUCLEUS_STORAGE_KEY, "19F");
    expect(loadNucleus(win)).toBe("1H");
    const failing = storage(new Map(), true);
    expect(loadNucleus(failing)).toBe("1H");
    expect(() => saveNucleus(failing, "13C")).not.toThrow();
  });

  it("keeps the ¹H axis exactly as before and gives ¹³C 220 to 0 ppm", () => {
    expect(spectrumAxis(undefined)).toMatchObject({ ppmMax: 12, ppmMin: 0, gridStep: 1, gamma: 0.0028, broadGamma: 0.018, window: 0.35, hoverTolerance: 0.22 });
    expect(spectrumAxis("13C")).toMatchObject({ ppmMax: 220, ppmMin: 0, gridStep: 10 });
    expect(spectrumConditions("1H")).toBe("400 MHz • CDCl₃ • 12.0 → 0.0 ppm");
    expect(spectrumConditions("13C")).toContain("¹H-decoupled");
  });

  it("asks the worker for the nucleus shown, ¹H by default", async () => {
    const requests: PredictionRequest[] = [];
    const factory: WorkerFactory = () => ({
      loadModel: vi.fn(),
      predict: async request => {
        requests.push(request);
        return { result: fakeResult([]), atomIds: [] };
      },
      close: vi.fn()
    }) as GamePredictorWorker;
    const predictor = createMarkPredictor(() => undefined, factory);
    const signal = new AbortController().signal;
    await predictor.predict({ format: "smiles", value: "CC" }, [], signal);
    await predictor.predict({ format: "smiles", value: "CC" }, [], signal, "13C");
    expect(requests.map(request => request.nuclei)).toEqual([["1H"], ["13C"]]);
  });
});
