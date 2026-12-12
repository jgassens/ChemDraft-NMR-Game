import { describe, expect, it } from "vitest";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { multipletLabel, partnerCouplings, peakToMultiplet, predictionToMultiplets } from "./multiplets";

const area = (sticks: { intensity: number }[]) => sticks.reduce((sum, stick) => sum + stick.intensity, 0);

describe("ChemDraft peaks to Mark's multiplets", () => {
  it("expands a labelled multiplet into one coupling per partner, binomial sticks, area = nH", () => {
    const triplet = peakToMultiplet({ ppm: 1.2, nH: 3, multiplicity: "t", jHz: [7] }, "gnn");
    expect(triplet.jCouplings).toEqual([7, 7]);
    expect(triplet.sticks).toHaveLength(3);
    expect(triplet.sticks.map(stick => stick.intensity)).toEqual([0.75, 1.5, 0.75]);
    expect(triplet.sticks[2].ppm - triplet.sticks[0].ppm).toBeCloseTo(14 / 400, 6);
    expect(area(triplet.sticks)).toBeCloseTo(3);
    expect(peakToMultiplet({ ppm: 2.5, nH: 2, multiplicity: "dq", jHz: [10, 7] }, "gnn").jCouplings).toEqual([10, 7, 7, 7]);
  });

  it("draws an 'm' from the predictor's couplings with their partner counts", () => {
    const peak = { ppm: 1.6, nH: 2, multiplicity: "m", jHz: [7.2, 6.1], jPartners: [2, 1] };
    expect(partnerCouplings(peak)).toEqual([7.2, 7.2, 6.1]);
    const multiplet = peakToMultiplet(peak, "gnn");
    expect(multiplet.sticks.length).toBe(6);
    expect(area(multiplet.sticks)).toBeCloseTo(2);
  });

  it("never invents couplings: an 'm' without counts and a broad singlet are single lines", () => {
    expect(peakToMultiplet({ ppm: 7.3, nH: 5, multiplicity: "m", jHz: [7.8] }, "gnn").sticks).toHaveLength(1);
    const oh = peakToMultiplet({ ppm: 2.1, nH: 1, multiplicity: "br s", jHz: [], exchangeable: true, estimated: true, estimate: true }, "rule");
    expect(oh.isExchangeable).toBe(true);
    expect(oh.sticks).toEqual([{ ppm: 2.1, intensity: 1 }]);
    expect(oh.isEstimate).toBe(true);
  });

  it("keeps rule estimates flagged and labels them with ≈", () => {
    const split = peakToMultiplet({ ppm: 1.55, nH: 1, multiplicity: "dq", jHz: [14, 7], diastereotopic: true, estimated: true, estimate: true }, "rule");
    expect(split.isDiastereotopic).toBe(true);
    expect(split.isEstimate).toBe(true);
    expect(multipletLabel(split)).toBe("≈1.55 (dq, 1H)");
    expect(multipletLabel(peakToMultiplet({ ppm: 4.12, nH: 2, multiplicity: "q", jHz: [7.1] }, "gnn"))).toBe("4.12 (q, 2H)");
  });

  it("reads per-peak source and drawing atoms from a prediction", () => {
    const result = fakeResult([{ nucleus: "1H", peaks: [
      { ppm: 2.05, nH: 3, multiplicity: "s" },
      { ppm: 4.12, nH: 2, multiplicity: "q", jHz: [7.1] },
      { ppm: 1.26, nH: 3, multiplicity: "t", jHz: [7.1] }
    ] }], [], { sources: { "1H": "gnn" } });
    const multiplets = predictionToMultiplets(result, ["0", "1", "2"]);
    expect(multiplets.map(m => m.shift)).toEqual([4.12, 2.05, 1.26]);
    expect(multiplets.map(m => m.source)).toEqual(["gnn", "rule", "gnn"]);
    expect(multiplets[1].isEstimate).toBe(true);
    expect(multiplets.map(m => m.atoms)).toEqual([[1], [0], [2]]);
    expect(multiplets[0].jCouplings).toEqual([7.1, 7.1, 7.1]);

    const hose = predictionToMultiplets(fakeResult([{ nucleus: "1H", peaks: [{ ppm: 3, nH: 1 }, { ppm: 1, nH: 1 }] }], [], { sources: { "1H": "model-unavailable" } }));
    expect(hose.map(m => m.source)).toEqual(["rule", "hose"]);
  });
});
