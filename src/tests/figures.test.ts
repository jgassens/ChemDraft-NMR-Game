import { describe, expect, it } from "vitest";

import type { Spectrum } from "../domain/spectrum";
import { decodePuzzleCode, encodePuzzleCode, roundSpectrum } from "../puzzles/code";
import { predictionToSpectra } from "../puzzles/fromPrediction";
import { parsePeakList } from "../puzzles/peakList";
import { sharedDomain, targetFigure } from "../report/figures";
import { fakeResult } from "./harness";

const ETHANOL: Spectrum[] = [
  { nucleus: "1H", peaks: [{ ppm: 3.69, nH: 2, multiplicity: "q", jHz: [7.1] }, { ppm: 1.22, nH: 3, multiplicity: "t", jHz: [7.1] }] },
  { nucleus: "13C", peaks: [{ ppm: 58.3, nC: 1 }, { ppm: 18.4, nC: 1 }] }
];

describe("estimated peaks in target figures", () => {
  it("keeps the predictor's rule-estimate flag from prediction through code to the target figure", async () => {
    // fakeResult marks the first resonance of each nucleus as rule-estimated.
    const spectra = predictionToSpectra(fakeResult(ETHANOL), ["1H", "13C"]);
    expect(spectra[0].peaks.map((peak) => peak.estimated === true)).toEqual([true, false]);
    expect(roundSpectrum(spectra[0]).peaks[0].estimated).toBe(true);

    const puzzle = await decodePuzzleCode(await encodePuzzleCode({ spectra, salt: "x", hashes: {} }));
    for (const spectrum of puzzle.spectra) {
      const figure = targetFigure(spectrum, "code", sharedDomain(spectrum.nucleus, spectrum.peaks.map((peak) => peak.ppm)));
      expect(figure.spectrum.peaks.map((peak) => peak.estimated === true)).toEqual([true, false]);
      expect(figure.caption).toMatch(/rule estimates/);
    }
  });

  it("never marks a measured peak list as estimated", () => {
    const measured = parsePeakList("3.69, q, 2, 7.1\n1.22, t, 3, 7.1");
    const spectrum = measured.spectra[0];
    const figure = targetFigure(spectrum, "measured", sharedDomain("1H", spectrum.peaks.map((peak) => peak.ppm)));
    expect(figure.spectrum.peaks.some((peak) => peak.estimated)).toBe(false);
    expect(figure.caption).not.toMatch(/rule estimates/);
  });
});
