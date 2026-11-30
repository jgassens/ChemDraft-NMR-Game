import { describe, expect, it } from "vitest";
import { multipletLines } from "./spectrumLines";
import { ppmAxis } from "./spectrumPlot";

describe("ppm axis", () => {
  it("keeps the default range for peaks well inside it", () => {
    expect(ppmAxis("1H", [{ ppm: 1.25, nH: 3, multiplicity: "t", jHz: [7.2] }])).toMatchObject({ high: 12, low: 0 });
    expect(ppmAxis("13C", [{ ppm: 77 }])).toMatchObject({ high: 220, low: 0 });
  });

  it("extends past 0 ppm so a triplet at 0 ppm keeps its upfield line", () => {
    const peak = { ppm: 0, nH: 3, multiplicity: "t", jHz: [7.2] };
    const axis = ppmAxis("1H", [peak]);
    expect(axis.low).toBe(-1);
    const upfield = Math.min(...multipletLines(peak, "1H").map(line => line.ppm));
    expect(upfield).toBeLessThan(0);
    expect(upfield).toBeGreaterThan(axis.low);
  });

  it("extends past the top tick for a split line above it", () => {
    expect(ppmAxis("1H", [{ ppm: 12, nH: 1, multiplicity: "d", jHz: [8] }]).high).toBe(13);
    expect(ppmAxis("13C", [{ ppm: 220 }]).high).toBe(230);
  });
});
