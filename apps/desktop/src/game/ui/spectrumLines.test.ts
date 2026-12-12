import { describe, expect, it } from "vitest";
import { lorentzianAt, multipletLines } from "./spectrumLines";

describe("spectrum lines", () => {
  it("splits a 400 MHz triplet at J/400 ppm with 1:2:1 intensity and preserves its proton area", () => {
    const peak = { ppm: 1.25, multiplicity: "t", nH: 3, jHz: [7.2] };
    const lines = multipletLines(peak, "1H");
    expect(lines).toHaveLength(3);
    expect(lines[1].ppm).toBe(peak.ppm);
    expect(lines[1].ppm - lines[0].ppm).toBeCloseTo(7.2 / 400);
    expect(lines[2].ppm - lines[1].ppm).toBeCloseTo(7.2 / 400);
    expect(lines.map(line => line.area)).toEqual([0.75, 1.5, 0.75]);
    expect(lines.map(line => lorentzianAt(line, line.ppm) / lorentzianAt(lines[0], lines[0].ppm))).toEqual([1, 2, 1]);
    expect(multipletLines({ ...peak, nH: 6 }, "1H").map(line => line.area)).toEqual([1.5, 3, 1.5]);
  });

  it("combines known couplings, leaves missing couplings unresolved and broadens exchangeable signals", () => {
    const peak = { ppm: 4.12, nH: 2, multiplicity: "dt" };
    expect(multipletLines({ ...peak, jHz: [12, 2] }, "1H")).toHaveLength(6);
    expect(multipletLines({ ...peak, jHz: [12] }, "1H")).toHaveLength(2);
    const [narrow] = multipletLines(peak, "1H");
    const [broad] = multipletLines({ ...peak, multiplicity: "br s" }, "1H");
    expect(broad).toMatchObject({ area: narrow.area, ppm: narrow.ppm });
    expect(broad.halfWidth).toBeGreaterThan(narrow.halfWidth);
    expect(lorentzianAt(narrow, narrow.ppm + narrow.halfWidth))
      .toBeCloseTo(lorentzianAt(narrow, narrow.ppm) / 2);
  });

  it("draws an m peak as the convolution of its couplings, keeping the proton area", () => {
    const peak = { ppm: 1.8, multiplicity: "m", nH: 2, jHz: [7, 6], jPartners: [2, 1] };
    const lines = multipletLines(peak, "1H");
    expect(lines).toHaveLength(6);
    const sorted = [...lines].sort((a, b) => a.ppm - b.ppm);
    // A 1:2:1 triplet (7 Hz) of doublets (6 Hz) at 400 MHz.
    expect(sorted.map(line => line.area / 2)).toEqual([0.125, 0.125, 0.25, 0.25, 0.125, 0.125]);
    expect(sorted[0].ppm).toBeCloseTo(1.8 - 7 / 400 - 3 / 400);
    expect(sorted[5].ppm).toBeCloseTo(1.8 + 7 / 400 + 3 / 400);
    expect(lines.reduce((sum, line) => sum + line.area, 0)).toBeCloseTo(2);
    // The same lines as the labelled "td" draws.
    const labelled = multipletLines({ ...peak, multiplicity: "td" }, "1H");
    expect(lines.map(line => [line.ppm, line.area])).toEqual(labelled.map(line => [line.ppm, line.area]));
  });

  it("draws an m peak as one line without partner counts, couplings or usable counts", () => {
    const base = { ppm: 1.8, multiplicity: "m", nH: 2 };
    expect(multipletLines({ ...base, jHz: [7, 6] }, "1H")).toHaveLength(1);
    expect(multipletLines({ ...base, jHz: [] , jPartners: []}, "1H")).toHaveLength(1);
    expect(multipletLines({ ...base, jHz: [7], jPartners: [2, 1] }, "1H")).toHaveLength(1);
    expect(multipletLines({ ...base, jHz: [7], jPartners: [0] }, "1H")).toHaveLength(1);
    expect(multipletLines({ ...base, jHz: [7], jPartners: [2] }, "13C")).toHaveLength(1);
  });

  it("falls back to one line above the line cap and keeps broad peaks broad singlets", () => {
    const many = { ppm: 1.8, multiplicity: "m", nH: 2, jHz: [7, 7, 7, 7], jPartners: [7, 7, 7, 7] };
    expect(multipletLines(many, "1H")).toHaveLength(1);
    expect(multipletLines({ ...many, jHz: [7, 7, 7], jPartners: [7, 7, 7] }, "1H")).toHaveLength(512);
    const broad = multipletLines({ ppm: 5, multiplicity: "m", nH: 1, exchangeable: true, jHz: [7], jPartners: [2] }, "1H");
    expect(broad).toHaveLength(1);
    expect(broad[0].halfWidth).toBeGreaterThan(0.005);
  });

  it("leaves labelled peaks untouched by partner counts", () => {
    const peak = { ppm: 1.25, multiplicity: "t", nH: 3, jHz: [7.2] };
    expect(multipletLines({ ...peak, jPartners: [5] }, "1H")).toEqual(multipletLines(peak, "1H"));
  });
});
