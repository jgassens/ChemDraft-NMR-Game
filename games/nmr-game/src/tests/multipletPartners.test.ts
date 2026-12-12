import { describe, expect, it } from "vitest";

import type { NmrPredictionResult, NmrResonance } from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";

import type { Spectrum } from "../domain/spectrum";
import { decodePuzzleCode, encodePuzzleCode, PuzzleCodeError, roundSpectrum } from "../puzzles/code";
import { base64UrlEncode, sha256Hex } from "../puzzles/encoding";
import { predictionToSpectra, resonanceToPeak } from "../puzzles/fromPrediction";
import { STARTER_PUZZLES } from "../puzzles/starter";

const HASH = "a".repeat(64);

function resonance(label: string, couplings: [number, number][], extra: Partial<NmrResonance> = {}): NmrResonance {
  return {
    id: "h", nucleus: "1H", source: "model", method: "GNN prediction", evidence: { method: "gnn" }, deltaPpm: 1.8,
    atomRefs: [{ sourceAtomIndex: 1, element: "H", equivalentCount: 2 }], equivalentNuclei: 2,
    multiplet: { label, couplings: couplings.map(([jHz, partnerCount]) => ({ jHz, partnerCount, kind: "vicinal" as const })) },
    flags: [], ...extra
  } as NmrResonance;
}

async function forgedCode(d: unknown): Promise<string> {
  const c = (await sha256Hex(`SM4|${JSON.stringify(d)}`)).slice(0, 16);
  return `SM4.${base64UrlEncode(JSON.stringify({ d, c }))}`;
}

const payload = (row: unknown[]) => ({ n: ["1H"], p: { "1H": [row] }, v: "gnn-0.4.0", s: "x", h: { o: HASH } });

describe("multiplet partner counts from the prediction", () => {
  it("keeps the partner count of each coupling on an m peak", () => {
    expect(resonanceToPeak(resonance("m", [[7, 2], [6.5, 3]]))).toMatchObject({ multiplicity: "m", jHz: [7, 6.5], jPartners: [2, 3] });
  });

  it("does not add partner counts to a labelled peak, to an m peak without couplings, or to unusable counts", () => {
    expect(resonanceToPeak(resonance("t", [[7, 2]]))).not.toHaveProperty("jPartners");
    expect(resonanceToPeak(resonance("m", []))).not.toHaveProperty("jPartners");
    expect(resonanceToPeak(resonance("m", [[7, 0]]))).not.toHaveProperty("jPartners");
    expect(resonanceToPeak(resonance("m", [[7, 1.5]]))).not.toHaveProperty("jPartners");
    expect(resonanceToPeak(resonance("m", [[7, 99]]))).not.toHaveProperty("jPartners");
  });
});

describe("multiplet partner counts in puzzle codes", () => {
  const spectra: Spectrum[] = [{
    nucleus: "1H",
    peaks: [
      { ppm: 1.8, nH: 2, multiplicity: "m", jHz: [7.04, 6.46], jPartners: [2, 3] },
      { ppm: 1.0, nH: 3, multiplicity: "t", jHz: [7.04] }
    ]
  }];

  it("round-trips the counts on an m peak and nowhere else", async () => {
    const code = await encodePuzzleCode({ predictor: "gnn-0.4.0", spectra, salt: "s", hashes: { ocl: HASH } });
    const puzzle = await decodePuzzleCode(code);
    expect(puzzle.spectra).toEqual(spectra.map(roundSpectrum));
    expect(puzzle.spectra[0].peaks[0]).toEqual({ ppm: 1.8, nH: 2, multiplicity: "m", jHz: [7, 6.5], jPartners: [2, 3] });
    expect(puzzle.spectra[0].peaks[1]).not.toHaveProperty("jPartners");
  });

  it("drops counts that do not belong to an m peak when making a code", async () => {
    const odd: Spectrum[] = [{ nucleus: "1H", peaks: [
      { ppm: 1, nH: 1, multiplicity: "t", jHz: [7], jPartners: [2] },
      { ppm: 2, nH: 1, multiplicity: "m", jHz: [7], jPartners: [2, 3] }
    ] }];
    const puzzle = await decodePuzzleCode(await encodePuzzleCode({ predictor: "gnn-0.4.0", spectra: odd, salt: "s", hashes: { ocl: HASH } }));
    expect(puzzle.spectra[0].peaks.every(peak => peak.jPartners === undefined)).toBe(true);
  });

  it("keeps every peak row at four items and stores the counts in a sparse top-level key", async () => {
    const code = await encodePuzzleCode({ predictor: "gnn-0.4.0", spectra, salt: "s", hashes: { ocl: HASH } });
    const { d } = JSON.parse(Buffer.from(code.slice(4), "base64url").toString("utf8"));
    expect(d.p["1H"]).toEqual([[1.8, 2, "m", [7, 6.5]], [1, 3, "t", [7]]]);
    expect(d.j).toEqual([[0, [2, 3]]]);
  });

  it("is read by an older reader that skips the key: without it the same peaks decode as before", async () => {
    const code = await encodePuzzleCode({ predictor: "gnn-0.4.0", spectra, salt: "s", hashes: { ocl: HASH } });
    const { d } = JSON.parse(Buffer.from(code.slice(4), "base64url").toString("utf8"));
    const { j: _counts, ...oldPayload } = d;
    const modern = await decodePuzzleCode(code);
    const old = await decodePuzzleCode(await forgedCode(oldPayload));
    // The old rows are exactly the four-item rows an older build validates (length 4, nothing else).
    expect(oldPayload.p["1H"].every((row: unknown[]) => row.length === 4)).toBe(true);
    expect(d.p["1H"]).toEqual(oldPayload.p["1H"]);
    expect(old.spectra[0].peaks.every(peak => peak.jPartners === undefined)).toBe(true);
    expect(modern.spectra[0].peaks.map(({ jPartners: _p, ...peak }) => peak)).toEqual(old.spectra[0].peaks);
  });

  it("encodes a peak without counts exactly as before (four items per row, no counts key)", async () => {
    const plain: Spectrum[] = [{ nucleus: "1H", peaks: [{ ppm: 1.8, nH: 2, multiplicity: "m", jHz: [7] }] }];
    const code = await encodePuzzleCode({ predictor: "gnn-0.4.0", spectra: plain, salt: "s", hashes: { ocl: HASH } });
    const wrapper = JSON.parse(Buffer.from(code.slice(4), "base64url").toString("utf8"));
    expect(wrapper.d.p["1H"][0]).toEqual([1.8, 2, "m", [7]]);
    expect(wrapper.d).not.toHaveProperty("j");
  });

  it("still decodes, and re-encodes identically, every starter code (the older ones carry none)", async () => {
    for (const code of STARTER_PUZZLES.codes) {
      const puzzle = await decodePuzzleCode(code);
      const again = await encodePuzzleCode({
        predictor: puzzle.predictor!, spectra: puzzle.spectra, ...(puzzle.formula ? { formula: puzzle.formula } : {}),
        salt: puzzle.salt!, hashes: puzzle.hashes!, ...(puzzle.rules ? { rules: puzzle.rules } : {})
      });
      expect(again).toBe(code);
    }
  });

  it("reads an older code whose m peak has couplings but no counts as before", async () => {
    const puzzle = await decodePuzzleCode(await forgedCode(payload([1.8, 2, "m", [7, 6.5]])));
    expect(puzzle.spectra[0].peaks[0]).toEqual({ ppm: 1.8, nH: 2, multiplicity: "m", jHz: [7, 6.5] });
  });

  it("rejects tampered or invalid counts", async () => {
    const withCounts = (row: unknown[], j: unknown, extra: Record<string, unknown> = {}) => ({ ...payload(row), j, ...extra });
    const m = [1.8, 2, "m", [7]];
    const bad: [string, unknown][] = [
      ["wrong length", withCounts(m, [[0, [2, 3]]])],
      ["counts without couplings", withCounts([1.8, 2, "m", []], [[0, []]])],
      ["below one", withCounts(m, [[0, [0]]])],
      ["not whole", withCounts(m, [[0, [1.5]]])],
      ["too many partners", withCounts(m, [[0, [17]]])],
      ["not a number", withCounts(m, [[0, ["2"]]])],
      ["not a list", withCounts(m, [[0, "2"]])],
      ["only an m peak may carry them", withCounts([1.8, 2, "t", [7]], [[0, [2]]])],
      ["not on an exchangeable peak", withCounts([1.8, 1, "br s", []], [[0, []]], { x: [[0]] })],
      ["peak does not exist", withCounts(m, [[1, [2]]])],
      ["negative index", withCounts(m, [[-1, [2]]])],
      ["repeated peak", withCounts(m, [[0, [2]], [0, [2]]])],
      ["not a list of entries", withCounts(m, { 0: [2] })],
      ["entry with an extra item", withCounts(m, [[0, [2], 1]])],
      ["more entries than peaks", withCounts(m, [[0, [2]], [0, [2]]])],
      ["no 1H spectrum", { n: ["13C"], p: { "13C": [[10, 1]] }, j: [[0, [2]]], v: "gnn-0.4.0", s: "x", h: { o: HASH } }]
    ];
    for (const [name, d] of bad) {
      await expect(decodePuzzleCode(await forgedCode(d)), name).rejects.toThrow(PuzzleCodeError);
    }
    await expect(decodePuzzleCode(await forgedCode(withCounts(m, [[0, [0]]])))).rejects.toThrow(/partner count/);
    // A five-item row is no longer valid: the counts do not belong in the row.
    await expect(decodePuzzleCode(await forgedCode(payload([1.8, 2, "m", [7], [2]])))).rejects.toThrow(PuzzleCodeError);
    // And the key is accepted when it is well formed.
    const ok = await decodePuzzleCode(await forgedCode(withCounts(m, [[0, [2]]])));
    expect(ok.spectra[0].peaks[0].jPartners).toEqual([2]);
  });

  it("carries the counts from a live prediction into the code and back", async () => {
    const prediction = { resonances: [resonance("m", [[7, 2], [6, 1]])] } as unknown as NmrPredictionResult;
    const live = predictionToSpectra(prediction, ["1H"]);
    const puzzle = await decodePuzzleCode(await encodePuzzleCode({ predictor: "gnn-0.4.0", spectra: live, salt: "s", hashes: { ocl: HASH } }));
    expect(puzzle.spectra[0].peaks[0].jPartners).toEqual([2, 1]);
    expect(puzzle.spectra).toEqual(live.map(roundSpectrum));
  });
});
