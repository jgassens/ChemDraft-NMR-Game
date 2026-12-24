import { describe, expect, it } from "vitest";
import { carbonPeakToMultiplet } from "./carbonSpectrum";
import {
  fieldScaledPpm, generateMultipletSticks, multipletsAtField, peakToMultiplet, SPECTROMETER_MHZ, STICK_MERGE_PPM
} from "./multiplets";

const area = (sticks: readonly { intensity: number }[]) => sticks.reduce((sum, stick) => sum + stick.intensity, 0);
const triplet = () => peakToMultiplet({ ppm: 1.2, nH: 3, multiplicity: "t", jHz: [7] }, "gnn");

describe("multiplets at a field strength", () => {
  it.each([[100, 0.14], [400, 0.035], [1000, 0.014]])("splits a 7 Hz triplet's outer sticks 2J / field apart at %i MHz", (field, span) => {
    const sticks = generateMultipletSticks(1.2, 3, [7, 7], field);
    expect(sticks.map(stick => stick.intensity)).toEqual([0.75, 1.5, 0.75]);
    expect(sticks[2].ppm - sticks[0].ppm).toBeCloseTo(span, 12);
    expect(sticks[1].ppm).toBeCloseTo(1.2, 12);
    const rebuilt = multipletsAtField([triplet()], field)[0].sticks;
    expect(rebuilt[2].ppm - rebuilt[0].ppm).toBeCloseTo(2 * 7 / field, 12);
    expect(area(rebuilt)).toBeCloseTo(3, 12);
  });

  it.each([[100, 0.0048], [400, 0.0012], [1000, 0.00048]])("merges sticks under 0.48 Hz apart at %i MHz (%f ppm)", (field, mergePpm) => {
    expect(fieldScaledPpm(STICK_MERGE_PPM, field)).toBeCloseTo(mergePpm, 15);
    // A dd of 7 and 6.6 Hz has its inner pair 0.4 Hz apart (merged); of 7 and 6.4 Hz, 0.6 Hz apart (kept), at every field.
    expect(generateMultipletSticks(2, 1, [7, 6.6], field)).toHaveLength(3);
    expect(generateMultipletSticks(2, 1, [7, 6.4], field)).toHaveLength(4);
  });

  it("is exactly the default at 400 MHz", () => {
    expect(SPECTROMETER_MHZ).toBe(400);
    expect(fieldScaledPpm(STICK_MERGE_PPM, 400)).toBe(0.0012);
    expect(fieldScaledPpm(0.0028, 400)).toBe(0.0028);
    const multiplets = [triplet(), peakToMultiplet({ ppm: 4.12, nH: 2, multiplicity: "q", jHz: [7.1] }, "hose")];
    expect(multipletsAtField(multiplets, 400)).toBe(multiplets);
    expect(generateMultipletSticks(1.2, 3, [7, 7], 400)).toEqual(generateMultipletSticks(1.2, 3, [7, 7]));
  });

  it("keeps everything but the sticks, and one rebuilt array per field", () => {
    const multiplets = [triplet()];
    const at1000 = multipletsAtField(multiplets, 1000);
    expect(multipletsAtField(multiplets, 1000)).toBe(at1000);
    expect(multipletsAtField(multiplets, 100)).not.toBe(at1000);
    const { sticks: _sticks, ...rest } = at1000[0];
    const { sticks: _original, ...originalRest } = multiplets[0];
    expect(rest).toEqual(originalRest);
    // The source is not touched.
    expect(multiplets[0].sticks[2].ppm - multiplets[0].sticks[0].ppm).toBeCloseTo(14 / 400, 12);
  });

  it("leaves singlets, broad exchangeable lines and ¹³C lines as they are", () => {
    const singlet = peakToMultiplet({ ppm: 2.05, nH: 3, multiplicity: "s" }, "gnn");
    const oh = peakToMultiplet({ ppm: 2.1, nH: 1, multiplicity: "br s", jHz: [], exchangeable: true }, "rule");
    const carbon = carbonPeakToMultiplet({ ppm: 170.1, nC: 1 }, "gnn");
    const rebuilt = multipletsAtField([singlet, oh, carbon], 1000);
    expect(rebuilt[0]).toBe(singlet);
    expect(rebuilt[1]).toBe(oh);
    expect(rebuilt[2]).toBe(carbon);
  });
});
