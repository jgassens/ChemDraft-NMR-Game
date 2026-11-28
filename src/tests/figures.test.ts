import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import type { Spectrum } from "../domain/spectrum";
import { decodePuzzleCode, encodePuzzleCode, roundSpectrum } from "../puzzles/code";
import { predictionToSpectra } from "../puzzles/fromPrediction";
import { parsePeakList } from "../puzzles/peakList";
import { predictedFigure, predictionShifts, sharedDomain, spectrumShifts, targetFigure } from "../report/figures";
import { scoreSpectra } from "../scoring";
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
      expect(figure.spectrum.peaks.some((peak) => peak.estimated)).toBe(false);
      expect(figure.spectrum.peaks.map((peak) => peak.label?.startsWith("≈"))).toEqual([true, false]);
      expect(figure.caption).toContain("≈ marks a rough estimate (no database match).");
      expect(figure.caption).not.toMatch(/[Gg]ray|dashed/);
    }
  });

  it("never marks a measured peak list as estimated", () => {
    const measured = parsePeakList("3.69, q, 2, 7.1\n1.22, t, 3, 7.1");
    const spectrum = measured.spectra[0];
    const figure = targetFigure(spectrum, "measured", sharedDomain("1H", spectrum.peaks.map((peak) => peak.ppm)));
    expect(figure.spectrum.peaks.some((peak) => peak.estimated)).toBe(false);
    expect(figure.caption).not.toMatch(/rough estimates/);
  });
});

describe("HOSE / increment comparison", () => {
  const WITH_ALT: Spectrum[] = [
    { nucleus: "1H", peaks: [{ ppm: 3.69, nH: 2, multiplicity: "q", jHz: [7.1], alternativePpm: 3.9 }, { ppm: 1.22, nH: 3, multiplicity: "t", jHz: [7.1] }] },
    { nucleus: "13C", peaks: [{ ppm: 58.3, nC: 1, alternativePpm: 80.2 }, { ppm: 18.4, nC: 1 }] }
  ];
  const LABELS = { primaryLabel: "HOSE", alternativeLabel: "increment", alternativeMarker: "ᵢ" };

  it("puts alternativePpm and the comparison labels on the predicted figure", () => {
    const result = fakeResult(WITH_ALT);
    const figure = predictedFigure(result, "13C", sharedDomain("13C", predictionShifts(result, "13C")));
    expect(figure.spectrum.peaks.map((peak) => peak.alternativePpm)).toEqual([80.2, undefined]);
    expect(figure.spectrum.comparison).toEqual(LABELS);
  });

  it("puts alternativePpm and the comparison labels on a code target", async () => {
    const puzzle = await decodePuzzleCode(await encodePuzzleCode({ spectra: WITH_ALT, salt: "x", hashes: {} }));
    const spectrum = puzzle.spectra[1];
    const figure = targetFigure(spectrum, "code", sharedDomain("13C", spectrumShifts(spectrum)));
    expect(figure.spectrum.peaks.map((peak) => peak.alternativePpm)).toEqual([80.2, undefined]);
    expect(figure.spectrum.comparison).toEqual(LABELS);
  });

  it("shows no dropdown without alternatives (measured lists, SM1/SM2 targets)", () => {
    const spectrum = parsePeakList("3.69, q, 2, 7.1\n1.22, t, 3, 7.1").spectra[0];
    const figure = targetFigure(spectrum, "measured", sharedDomain("1H", spectrumShifts(spectrum)));
    expect(figure.spectrum.comparison).toBeUndefined();
    expect(figure.spectrum.peaks.some((peak) => peak.alternativePpm !== undefined)).toBe(false);
  });

  it("includes alternatives in the shared domain", () => {
    const result = fakeResult(WITH_ALT);
    const shifts = [...spectrumShifts(WITH_ALT[1]), ...predictionShifts(result, "13C")];
    const domain = sharedDomain("13C", shifts);
    expect(domain.max).toBeGreaterThanOrEqual(80.2);
    const without = sharedDomain("13C", WITH_ALT[1].peaks.map((peak) => peak.ppm));
    expect(domain.max).toBeGreaterThan(without.max);
  });

  it("does not change the score", () => {
    const plain: Spectrum[] = WITH_ALT.map((spectrum) => ({
      ...spectrum,
      peaks: spectrum.peaks.map(({ alternativePpm: _alternative, ...peak }) => peak)
    }));
    const tolerances = { "1H": 0.1, "13C": 1 };
    const flat = scoreSpectra(plain, plain, tolerances);
    expect(scoreSpectra(WITH_ALT, WITH_ALT, tolerances)).toEqual(flat);
    expect(scoreSpectra(WITH_ALT, plain, tolerances)).toEqual(flat);
  });
});

describe("≈ prefix on every rule-estimated peak", () => {
  const SPECTRA: Spectrum[] = [
    {
      nucleus: "1H",
      peaks: [
        { ppm: 3.69, nH: 2, multiplicity: "q", jHz: [7.1], alternativePpm: 3.9 },
        { ppm: 2.1, nH: 1, multiplicity: "s", jHz: [] },
        { ppm: 1.22, nH: 3, multiplicity: "t", jHz: [7.1], alternativePpm: 1.4 }
      ]
    },
    {
      nucleus: "13C",
      peaks: [{ ppm: 58.3, nC: 1, alternativePpm: 80.2 }, { ppm: 30.1, nC: 1 }, { ppm: 18.4, nC: 1 }]
    }
  ];

  // Peaks 0 and 2 (of 3) are rule-estimated; peak 1 is a lookup.
  function severalEstimated() {
    const result = fakeResult(SPECTRA);
    for (const resonance of result.resonances) {
      const index = Number(resonance.id.split("-")[1]);
      resonance.evidence = index === 1 ? { method: "hose-fragment", matchedSphere: 3, sampleCount: 20 } : { method: "rule-estimated" };
    }
    return result;
  }

  function sm1Code(): Promise<string> {
    const payload = {
      n: ["13C"],
      p: { "13C": [[58.3, 1], [30.1, 1], [18.4, 1]] },
      s: "x",
      h: {}
    };
    const checksum = createHash("sha256").update(`SM1|${JSON.stringify(payload)}`).digest("hex").slice(0, 16);
    const body = Buffer.from(JSON.stringify({ d: payload, c: checksum })).toString("base64url");
    return Promise.resolve(`SM1.${body}`);
  }

  it("prefixes ≈ on every estimated predicted peak and on no lookup peak", () => {
    const result = severalEstimated();
    for (const nucleus of ["1H", "13C"] as const) {
      const figure = predictedFigure(result, nucleus, sharedDomain(nucleus, predictionShifts(result, nucleus)));
      expect(figure.spectrum.peaks.map((peak) => peak.label?.startsWith("≈"))).toEqual([true, false, true]);
    }
  });

  it("keeps ≈ together with alternatives and comparison labels on estimated peaks", () => {
    const result = severalEstimated();
    const figure = predictedFigure(result, "13C", sharedDomain("13C", predictionShifts(result, "13C")));
    expect(figure.spectrum.peaks.map((peak) => peak.alternativePpm)).toEqual([80.2, undefined, undefined]);
    expect(figure.spectrum.peaks[0].label?.startsWith("≈")).toBe(true);
    expect(figure.spectrum.comparison).toEqual({ primaryLabel: "HOSE", alternativeLabel: "increment", alternativeMarker: "ᵢ" });
  });

  it("keeps ≈ together with alternatives on an SM3 code target and never marks lookup peaks", async () => {
    const estimated = SPECTRA.map((spectrum) => ({
      ...spectrum,
      peaks: spectrum.peaks.map((peak, index) => (index === 1 ? peak : { ...peak, estimated: true }))
    }));
    const puzzle = await decodePuzzleCode(await encodePuzzleCode({ spectra: estimated, salt: "x", hashes: {} }));
    for (const spectrum of puzzle.spectra) {
      const figure = targetFigure(spectrum, "code", sharedDomain(spectrum.nucleus, spectrumShifts(spectrum)));
      expect(figure.spectrum.peaks.map((peak) => peak.label?.startsWith("≈"))).toEqual([true, false, true]);
      expect(figure.spectrum.peaks.map((peak) => peak.alternativePpm !== undefined)).toEqual(
        spectrum.nucleus === "1H" ? [true, false, true] : [true, false, false]
      );
      expect(figure.spectrum.comparison).toBeDefined();
      expect(figure.spectrum.peaks.some((peak) => peak.estimated)).toBe(false);
    }
  });

  it("an SM1 code target never gets ≈; an SM3 target with estimated flags does", async () => {
    const sm1 = await decodePuzzleCode(await sm1Code());
    const sm1Figure = targetFigure(sm1.spectra[0], "code", sharedDomain("13C", spectrumShifts(sm1.spectra[0])));
    expect(sm1Figure.spectrum.peaks.some((peak) => peak.label?.includes("≈"))).toBe(false);
    expect(sm1Figure.caption).not.toContain("≈");

    const flagged = SPECTRA[1].peaks.map((peak) => ({ ...peak, estimated: true }));
    const sm3 = await decodePuzzleCode(await encodePuzzleCode({ spectra: [{ nucleus: "13C", peaks: flagged }], salt: "x", hashes: {} }));
    const sm3Figure = targetFigure(sm3.spectra[0], "code", sharedDomain("13C", spectrumShifts(sm3.spectra[0])));
    expect(sm3Figure.spectrum.peaks.every((peak) => peak.label?.startsWith("≈"))).toBe(true);
  });

  it("no figure peak anywhere has estimated:true", async () => {
    const result = severalEstimated();
    const puzzle = await decodePuzzleCode(
      await encodePuzzleCode({
        spectra: predictionToSpectra(result, ["1H", "13C"]),
        salt: "x",
        hashes: {}
      })
    );
    const figures = [
      ...puzzle.spectra.map((spectrum) => targetFigure(spectrum, "code", sharedDomain(spectrum.nucleus, spectrumShifts(spectrum)))),
      ...(["1H", "13C"] as const).map((nucleus) => predictedFigure(result, nucleus, sharedDomain(nucleus, predictionShifts(result, nucleus))))
    ];
    expect(figures.length).toBe(4);
    for (const figure of figures) {
      expect(figure.spectrum.peaks.some((peak) => (peak as { estimated?: boolean }).estimated)).toBe(false);
    }
  });
});
