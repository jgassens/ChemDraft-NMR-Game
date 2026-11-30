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
});
