import { describe, expect, it } from "vitest";

import { GAME_RULES_VERSION } from "../domain/puzzle";
import { DIASTEREOTOPIC_SPLIT_NOTE, EXCHANGEABLE_PROTON_NOTE, type Spectrum } from "../domain/spectrum";
import { decodePuzzleCode, encodePuzzleCode, PuzzleCodeError, roundSpectrum, scoredWithLegacyPipeline } from "../puzzles/code";
import { base64UrlDecode, base64UrlEncode, sha256Hex } from "../puzzles/encoding";
import { hashCanonicalSmiles, hashOclIdCode, matchesHashes, oclIdCode } from "../puzzles/identity";
import { STARTER_PUZZLES } from "../puzzles/starter";

const GNN = "gnn-0.4.0";

const spectra: Spectrum[] = [
  {
    nucleus: "1H",
    peaks: [
      { ppm: 3.6912, nH: 2, multiplicity: "q", jHz: [7.04] },
      { ppm: 1.2249, nH: 3, multiplicity: "t", jHz: [7.04] }
    ]
  },
  { nucleus: "13C", peaks: [{ ppm: 58.27, nC: 1 }, { ppm: 18.44, nC: 1 }] }
];

const ETHANOL_MOLFILE = `
  ChemDraft

  3  2  0  0  0  0  0  0  0  0999 V2000
    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    1.2990    0.7500    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    2.5981    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0
  1  2  1  0
  2  3  1  0
M  END
`;

async function ethanolCode(): Promise<string> {
  const salt = "fixedsalt123";
  return encodePuzzleCode({
    predictor: GNN,
    spectra,
    formula: "C2H6O",
    salt,
    hashes: {
      smiles: await hashCanonicalSmiles(salt, "CCO"),
      ocl: await hashOclIdCode(salt, oclIdCode({ format: "smiles", value: "CCO" }))
    }
  });
}

function decodedJson(code: string): string {
  return base64UrlDecode(code.slice("SM1.".length))!;
}

async function expectRejected(code: string, pattern: RegExp): Promise<void> {
  await expect(decodePuzzleCode(code)).rejects.toThrow(PuzzleCodeError);
  await expect(decodePuzzleCode(code)).rejects.toThrow(pattern);
}

describe("puzzle codes", () => {
  it("round-trips the rounded peaks, formula, salt and hashes", async () => {
    const code = await ethanolCode();
    expect(code.startsWith("SM4.")).toBe(true);
    const puzzle = await decodePuzzleCode(code);
    expect(puzzle.kind).toBe("code");
    expect(puzzle.predictor).toBe(GNN);
    expect(puzzle.spectra).toEqual(spectra.map(roundSpectrum));
    expect(puzzle.spectra[0].peaks[0]).toEqual({ ppm: 3.69, nH: 2, multiplicity: "q", jHz: [7] });
    expect(puzzle.spectra[1].peaks[0]).toEqual({ ppm: 58.3, nC: 1 });
    expect(puzzle.formula).toBe("C2H6O");
    expect(puzzle.salt).toBe("fixedsalt123");
    expect(puzzle.hashes?.smiles).toBe(await hashCanonicalSmiles("fixedsalt123", "CCO"));
  });

  it("tolerates whitespace from wrapped pasting", async () => {
    const code = await ethanolCode();
    const wrapped = `  ${code.slice(0, 40)}\n${code.slice(40, 90)}\n  ${code.slice(90)}  `;
    await expect(decodePuzzleCode(wrapped)).resolves.toMatchObject({ kind: "code" });
  });

  it("recognises the answer only through the salted hashes", async () => {
    const puzzle = await decodePuzzleCode(await ethanolCode());
    const ocl = oclIdCode({ format: "molfile-v2000", value: ETHANOL_MOLFILE });
    expect(await matchesHashes(puzzle.salt!, puzzle.hashes!, { oclIdCode: ocl })).toBe(true);
    expect(await matchesHashes(puzzle.salt!, puzzle.hashes!, { canonicalIsomericSmiles: "CCO" })).toBe(true);
    expect(await matchesHashes(puzzle.salt!, puzzle.hashes!, { canonicalIsomericSmiles: "COC" })).toBe(false);
    expect(
      await matchesHashes(puzzle.salt!, puzzle.hashes!, { oclIdCode: oclIdCode({ format: "smiles", value: "COC" }) })
    ).toBe(false);
  });

  it("rejects an edited payload with a checksum message", async () => {
    const code = await ethanolCode();
    const wrapper = JSON.parse(decodedJson(code)) as { d: { p: { "1H": unknown[][] } }; c: string };
    wrapper.d.p["1H"][0][0] = 3.7; // a student "nudges" a peak
    const tampered = `SM1.${base64UrlEncode(JSON.stringify(wrapper))}`;
    await expectRejected(tampered, /fails its checksum: it was edited or mistyped/);
  });

  it("rejects a mistyped character", async () => {
    const code = await ethanolCode();
    const index = 30;
    const flipped = code.slice(0, index) + (code[index] === "A" ? "B" : "A") + code.slice(index + 1);
    await expect(decodePuzzleCode(flipped)).rejects.toThrow(/checksum|damaged/);
  });

  it("rejects truncated, foreign and future codes with specific messages", async () => {
    const code = await ethanolCode();
    await expectRejected(code.slice(0, 60), /damaged/);
    await expectRejected("SM1.", /nothing follows SM1/);
    await expectRejected("SM1.***", /characters that are not part of a code/);
    await expectRejected("hello", /not a Spectrum Match puzzle code/);
    await expectRejected(`SM5.${code.slice(4)}`, /newer version of Spectrum Match \(code version 5\); reload the page to update\./);
    await expectRejected(`SM0.${code.slice(4)}`, /version 0, which Spectrum Match never made/);
    for (const old of [`SM5.${code.slice(4)}`, `SM0.${code.slice(4)}`]) {
      await expect(decodePuzzleCode(old)).rejects.not.toThrow(/plugin/i);
    }
  });

  it("rejects a well-formed payload with invalid contents even when its checksum is right", async () => {
    const d = { n: ["19F"], p: {}, s: "x", h: {} };
    const c = (await sha256Hex(`SM1|${JSON.stringify(d)}`)).slice(0, 16);
    await expectRejected(`SM1.${base64UrlEncode(JSON.stringify({ d, c }))}`, /unknown nucleus/);
  });

  it("never contains a structure, SMILES, molfile or atom indices", async () => {
    const code = await ethanolCode();
    const json = decodedJson(code);
    for (const forbidden of ["CCO", "OCC", "V2000", "M  END", "molfile", "smiles", "atom", "\"idx\""]) {
      expect(json).not.toContain(forbidden);
      expect(code).not.toContain(forbidden);
    }
    const ocl = oclIdCode({ format: "smiles", value: "CCO" });
    expect(json).not.toContain(ocl);
    expect(Object.keys(JSON.parse(json).d).sort()).toEqual(["f", "h", "n", "p", "s", "v"]);
  });

  it("ships starter codes that decode and hold no structure", async () => {
    expect(STARTER_PUZZLES.codes.length).toBeGreaterThanOrEqual(8);
    for (const code of STARTER_PUZZLES.codes) {
      const puzzle = await decodePuzzleCode(code);
      // Legacy codes carry the exact OCL hash; codes with the rules marker carry only the prediction-input hash.
      expect(puzzle.rules === undefined ? puzzle.hashes?.ocl : puzzle.hashes?.predictionInput).toMatch(/^[0-9a-f]{64}$/);
      expect(puzzle.formula).toMatch(/^C\d*H\d*/);
      const json = decodedJson(code);
      expect(json).not.toMatch(/V2000|M {2}END|smiles|molfile/i);
    }
  });
});

/** A code with a correct checksum around an arbitrary payload (what a determined student could make). */
async function forgedCode(d: unknown, version = 2): Promise<string> {
  const c = (await sha256Hex(`SM${version}|${JSON.stringify(d)}`)).slice(0, 16);
  return `SM${version}.${base64UrlEncode(JSON.stringify({ d, c }))}`;
}

const HASH = "a".repeat(64);

describe("puzzle code limits", () => {
  it("rejects a checksum-valid code with 1,000 peaks before scoring, quickly", async () => {
    const rows = Array.from({ length: 1000 }, (_, index) => [index % 200, 1]);
    const code = await forgedCode({ n: ["13C"], p: { "13C": rows }, s: "x", h: { o: HASH } });
    expect(code.length).toBeLessThan(20_000);
    const started = Date.now();
    await expectRejected(code, /1000 13C peaks; at most 200 are allowed/);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("accepts exactly 200 peaks per nucleus", async () => {
    const rows = Array.from({ length: 200 }, (_, index) => [100 + index / 10, 1]);
    const code = await forgedCode({ n: ["13C"], p: { "13C": rows }, s: "x", h: {} });
    await expect(decodePuzzleCode(code)).resolves.toMatchObject({ kind: "code" });
  });

  it("rejects more coupling constants per peak than the SDK allows", async () => {
    const j = Array.from({ length: 17 }, () => 7);
    const code = await forgedCode({ n: ["1H"], p: { "1H": [[1, 1, "m", j]] }, s: "x", h: {} });
    await expectRejected(code, /17 coupling constants; at most 16 are allowed/);
  });

  it("rejects an oversized code before decoding it", async () => {
    await expectRejected(`SM2.${"A".repeat(70_000)}`, /more than the 65536 a puzzle code may have/);
  });

  it("refuses to encode a spectrum over the cap", async () => {
    const peaks = Array.from({ length: 201 }, (_, index) => ({ ppm: 10 + index / 10, nC: 1 }));
    await expect(encodePuzzleCode({ predictor: GNN, spectra: [{ nucleus: "13C", peaks }], salt: "x", hashes: {} })).rejects.toThrow(
      /This molecule cannot become a puzzle code: it has 201 13C peaks/
    );
  });
});

describe("puzzle code size on encode", () => {
  it("refuses to encode a code longer than decode accepts", async () => {
    await expect(
      encodePuzzleCode({
        predictor: GNN,
        spectra: [{ nucleus: "13C", peaks: [{ ppm: 50, nC: 1 }] }],
        formula: "C".repeat(50_000),
        salt: "x",
        hashes: {}
      })
    ).rejects.toThrow(/This molecule cannot become a puzzle code: it is \d+ characters long, more than the 65536/);
  });
});

describe("puzzle code peak validation", () => {
  it("rejects the negative proton count {n:['1H'], p:{'1H':[[1,-1,'s',[]]]}} even with a recomputed checksum", async () => {
    const code = await forgedCode({ n: ["1H"], p: { "1H": [[1, -1, "s", []]] } }, 1);
    await expectRejected(code, /1H peak 1 has -1 protons; nH must be a whole number/);
  });

  it.each([
    [{ "1H": [[1, 1.5, "s", []]] }, /has 1.5 protons/],
    [{ "1H": [[25, 1, "s", []]] }, /1H peak 1 is at 25 ppm, outside the 1H range \(-5 to 20 ppm\)/],
    [{ "1H": [[1, 1, "w", []]] }, /unknown multiplicity "w"/],
    [{ "1H": [[1, 1, "d", [0]]] }, /coupling constant that is not a positive number/],
    [{ "1H": [[1, 1, "d", [-7]]] }, /coupling constant that is not a positive number/],
    [{ "13C": [[400, 1]] }, /outside the 13C range/],
    [{ "13C": [[40, 0]] }, /has 0 carbons/]
  ])("rejects %j", async (p, pattern) => {
    const code = await forgedCode({ n: Object.keys(p), p, s: "x", h: {} });
    await expectRejected(code, pattern);
  });

  it("accepts the predictor's compound first-order labels", async () => {
    const code = await forgedCode({ n: ["1H"], p: { "1H": [[7.3, 1, "tt", [7.8, 1.6]], [2, 1, "ddd", [9, 5, 2]]] }, s: "x", h: {} });
    await expect(decodePuzzleCode(code)).resolves.toMatchObject({ kind: "code" });
  });
});

describe("estimated peaks in codes", () => {
  const withEstimate: Spectrum[] = [
    { nucleus: "1H", peaks: [{ ppm: 2.61, nH: 1, multiplicity: "s", jHz: [], estimated: true }, { ppm: 1.22, nH: 3, multiplicity: "t", jHz: [7] }] },
    { nucleus: "13C", peaks: [{ ppm: 58.3, nC: 1 }, { ppm: 18.4, nC: 1, estimated: true }] }
  ];

  it("carries the estimated flag through an SM4 code", async () => {
    const code = await encodePuzzleCode({ predictor: GNN, spectra: withEstimate, salt: "x", hashes: {} });
    expect(code.startsWith("SM4.")).toBe(true);
    expect(JSON.parse(decodedJson(code)).d.e).toEqual({ "1H": [0], "13C": [1] });
    const puzzle = await decodePuzzleCode(code);
    expect(puzzle.spectra[0].peaks.map((peak) => peak.estimated === true)).toEqual([true, false]);
    expect(puzzle.spectra[1].peaks.map((peak) => peak.estimated === true)).toEqual([false, true]);
  });

  it("still reads SM1 codes, whose peaks carry no flag", async () => {
    const d = { n: ["1H"], p: { "1H": [[1.22, 3, "t", [7]]] }, s: "x", h: {} };
    const puzzle = await decodePuzzleCode(await forgedCode(d, 1));
    expect(puzzle.spectra[0].peaks).toEqual([{ ppm: 1.22, nH: 3, multiplicity: "t", jHz: [7] }]);
  });

  it("rejects a malformed estimate list", async () => {
    const code = await forgedCode({ n: ["1H"], p: { "1H": [[1.22, 3, "t", [7]]] }, e: { "1H": [3] }, s: "x", h: {} });
    await expectRejected(code, /malformed 1H estimate list/);
  });

  it("marks only the added exchangeable shifts and diastereotopic splits as estimates in the GNN starter set", async () => {
    const flagged = await Promise.all(
      STARTER_PUZZLES.codes.map(async (code) =>
        (await decodePuzzleCode(code)).spectra.flatMap(spectrum => spectrum.peaks.filter(peak => peak.estimated))
      )
    );
    expect(flagged.flat().length).toBeGreaterThan(0);
    const split = flagged.flat().filter(peak => peak.diastereotopic);
    expect(split.length).toBeGreaterThan(0);
    for (const peak of split) {
      expect(peak).toMatchObject({ estimate: true, nH: 1, note: DIASTEREOTOPIC_SPLIT_NOTE });
      expect(peak.exchangeable).toBeUndefined();
    }
    for (const peak of flagged.flat().filter(peak => !peak.diastereotopic)) {
      expect(peak).toMatchObject({ exchangeable: true, estimate: true, multiplicity: "br s" });
    }
    // Only the stereocentre level has split peaks.
    for (const [index, peaks] of flagged.entries()) {
      if (index < 32) expect(peaks.some(peak => peak.diastereotopic)).toBe(false);
    }
  });

  it("rejects a malformed diastereotopic split list", async () => {
    const d = { n: ["1H"], p: { "1H": [[1.22, 3, "t", [7]]] }, t: [1], v: "gnn-0.4.0", s: "x", h: {} };
    await expectRejected(await forgedCode(d, 4), /malformed diastereotopic split list/);
  });
});

describe("SM4 exchangeable protons", () => {
  it("round-trips estimated and predicted broad singlets with their provenance", async () => {
    const peaks = [
      { ppm: 10.987, nH: 1, multiplicity: "br s", exchangeable: true, exchangeableKind: "carboxylic-acid", estimate: true },
      { ppm: 7.1, nH: 2, multiplicity: "br s", exchangeable: true }
    ] as const;
    const code = await encodePuzzleCode({ predictor: GNN, spectra: [{ nucleus: "1H", peaks: [...peaks] }], salt: "x", hashes: {} });
    expect((await decodePuzzleCode(code)).spectra[0].peaks).toEqual([
      { ...peaks[0], ppm: 10.99, jHz: [], estimated: true, note: EXCHANGEABLE_PROTON_NOTE },
      { ...peaks[1], jHz: [], note: EXCHANGEABLE_PROTON_NOTE }
    ]);
  });

  it("decodes an older SM4 payload without exchangeable proton metadata", async () => {
    const d = { n: ["1H"], p: { "1H": [[1.22, 3, "t", [7]]] }, s: "x", h: {}, v: GNN };
    const puzzle = await decodePuzzleCode(await forgedCode(d, 4));
    expect(puzzle.spectra[0].peaks).toEqual([{ ppm: 1.22, nH: 3, multiplicity: "t", jHz: [7] }]);
  });

  it.each([[[2]], [[0], [0]], [[0, "unrecognized"]], [[0, null]], { "1H": [0] }].map(x => ({ x })))(
    "rejects malformed exchangeable indices or kinds %j",
    async ({ x }) => {
      const d = { n: ["1H"], p: { "1H": [[2, 1, "br s", []], [1.2, 3, "t", [7]]] }, x, s: "x", h: {}, v: GNN };
      await expectRejected(await forgedCode(d, 4), /malformed exchangeable proton list/);
    }
  );

  it("requires a broad singlet at each tagged index", async () => {
    const d = { n: ["1H"], p: { "1H": [[1.2, 3, "t", [7]]] }, x: [[0]], s: "x", h: {}, v: GNN };
    await expectRejected(await forgedCode(d, 4), /must be a broad singlet/);
  });
});

describe("SM4 alternatives (HOSE lookup beside the GNN)", () => {
  const withAlternatives: Spectrum[] = [
    { nucleus: "1H", peaks: [{ ppm: 3.69, nH: 2, multiplicity: "q", jHz: [7], alternativePpm: 3.714 }, { ppm: 1.22, nH: 3, multiplicity: "t", jHz: [7] }] },
    { nucleus: "13C", peaks: [{ ppm: 58.3, nC: 1, alternativePpm: 57.84 }, { ppm: 18.4, nC: 1 }] }
  ];

  it("round-trips sparse alternatives, rounded like the primary shifts", async () => {
    const code = await encodePuzzleCode({ predictor: GNN, spectra: withAlternatives, salt: "x", hashes: {} });
    expect(code.startsWith("SM4.")).toBe(true);
    expect(JSON.parse(decodedJson(code)).d.a).toEqual({ "1H": [[0, 3.71]], "13C": [[0, 57.8]] });
    const puzzle = await decodePuzzleCode(code);
    expect(puzzle.spectra[0].peaks.map((peak) => peak.alternativePpm)).toEqual([3.71, undefined]);
    expect(puzzle.spectra[1].peaks.map((peak) => peak.alternativePpm)).toEqual([57.8, undefined]);
  });

  it("emits no `a` field when no peak has an alternative", async () => {
    const code = await encodePuzzleCode({ predictor: GNN, spectra, salt: "x", hashes: {} });
    expect(JSON.parse(decodedJson(code)).d.a).toBeUndefined();
  });

  it("still decodes SM3 codes with their increment alternatives, as made by hose-0.2.0", async () => {
    const d = { n: ["1H"], p: { "1H": [[1.22, 3, "t", [7]]] }, a: { "1H": [[0, 1.4]] }, s: "x", h: {} };
    const puzzle = await decodePuzzleCode(await forgedCode(d, 3));
    expect(puzzle.predictor).toBe("hose-0.2.0");
    expect(puzzle.spectra[0].peaks[0].alternativePpm).toBe(1.4);
    // A `v` field in an SM3 code is not read.
    const sneaky = await decodePuzzleCode(await forgedCode({ ...d, v: GNN }, 3));
    expect(sneaky.predictor).toBe("hose-0.2.0");
  });

  it("still decodes SM1 and SM2 codes, without alternatives", async () => {
    const d = { n: ["1H"], p: { "1H": [[1.22, 3, "t", [7]]] }, s: "x", h: {} };
    for (const version of [1, 2]) {
      const puzzle = await decodePuzzleCode(await forgedCode(d, version));
      expect(puzzle.spectra[0].peaks).toEqual([{ ppm: 1.22, nH: 3, multiplicity: "t", jHz: [7] }]);
      expect(puzzle.predictor).toBe("hose-0.2.0");
    }
    // An `a` field in an older version is not read.
    const sneaky = { ...d, a: { "1H": [[0, 2.5]] } };
    const old = await decodePuzzleCode(await forgedCode(sneaky, 2));
    expect(old.spectra[0].peaks[0].alternativePpm).toBeUndefined();
  });

  it("rejects a tampered SM4 code", async () => {
    const code = await encodePuzzleCode({ predictor: GNN, spectra: withAlternatives, salt: "x", hashes: {} });
    const wrapper = JSON.parse(decodedJson(code));
    wrapper.d.a["1H"][0][1] = 4.5;
    await expectRejected(`SM4.${base64UrlEncode(JSON.stringify(wrapper))}`, /fails its checksum/);
  });

  it("rejects an out-of-range alternative", async () => {
    const d = { n: ["1H"], p: { "1H": [[1.22, 3, "t", [7]]] }, a: { "1H": [[0, 25]] }, s: "x", h: {} };
    await expectRejected(await forgedCode(d, 3), /comparison value at 25 ppm, outside the 1H range/);
    await expectRejected(await forgedCode({ ...d, v: GNN }, 4), /comparison value at 25 ppm, outside the 1H range/);
  });

  it("rejects malformed alternative lists", async () => {
    const base = { n: ["1H"], p: { "1H": [[1.22, 3, "t", [7]]] }, s: "x", h: {} };
    for (const a of [{ "1H": [[1, 2]] }, { "1H": [[0, "x"]] }, { "1H": [[0, 2], [0, 3]] }, { "13C": [[0, 2]] }, { "1H": [[0]] }, [1]]) {
      await expectRejected(await forgedCode({ ...base, a }, 3), /malformed .*alternative list/);
      await expectRejected(await forgedCode({ ...base, a, v: GNN }, 4), /malformed .*alternative list/);
    }
  });

  it("keeps the code-size limit on encode, counting the alternatives", async () => {
    const make = (alternatives: boolean): Spectrum[] => [
      {
        nucleus: "13C",
        peaks: Array.from({ length: 200 }, (_, index) => ({
          ppm: 100 + index / 10,
          nC: 1,
          ...(alternatives ? { alternativePpm: 101 + index / 10 } : {})
        }))
      }
    ];
    const LIMIT = 64 * 1024;
    const base = (await encodePuzzleCode({ predictor: GNN, spectra: make(false), salt: "x", hashes: {} })).length;
    // Base64 turns 3 bytes into 4 characters; leave 100 characters of headroom without alternatives.
    const formula = "C".repeat(Math.floor(((LIMIT - base - 100) * 3) / 4));
    const without = await encodePuzzleCode({ predictor: GNN, spectra: make(false), formula, salt: "x", hashes: {} });
    expect(without.length).toBeLessThanOrEqual(LIMIT);
    expect(without.length).toBeGreaterThan(LIMIT - 200);
    const attempt = encodePuzzleCode({ predictor: GNN, spectra: make(true), formula, salt: "x", hashes: {} });
    await expect(attempt).rejects.toThrow(PuzzleCodeError);
    await expect(attempt).rejects.toThrow(/more than the 65536 a puzzle code may have/);
  });

  it("rejects over-limit SM3 and SM4 codes on decode", async () => {
    for (const version of [3, 4]) {
      const code = `SM${version}.${base64UrlEncode("x".repeat(64 * 1024))}`;
      expect(code.length).toBeGreaterThan(64 * 1024);
      await expectRejected(code, /more than the 65536 a puzzle code may have/);
    }
  });

  it("carries alternatives in the regenerated starter set", async () => {
    const withAlt = await Promise.all(
      STARTER_PUZZLES.codes.map(async (code) =>
        (await decodePuzzleCode(code)).spectra.some((spectrum) => spectrum.peaks.some((peak) => peak.alternativePpm !== undefined))
      )
    );
    expect(withAlt.some(Boolean)).toBe(true);
  });
});

describe("SM4 predictor id", () => {
  const d = { n: ["1H"], p: { "1H": [[1.22, 3, "t", [7]]] }, s: "x", h: {} };

  it("round-trips the predictor id", async () => {
    for (const predictor of ["gnn-0.4.0", "hose-0.4.0"]) {
      const code = await encodePuzzleCode({ predictor, spectra, salt: "x", hashes: {} });
      expect(JSON.parse(decodedJson(code)).d.v).toBe(predictor);
      expect((await decodePuzzleCode(code)).predictor).toBe(predictor);
    }
  });

  it("rejects an SM4 code without a well-formed predictor id, checksum and all", async () => {
    await expectRejected(await forgedCode(d, 4), /malformed predictor id/);
    for (const v of ["", 4, "GNN", "x".repeat(40), "gnn 0.4", "<script>"]) {
      await expectRejected(await forgedCode({ ...d, v }, 4), /malformed predictor id/);
    }
  });

  it("refuses to encode a malformed predictor id", async () => {
    await expect(encodePuzzleCode({ predictor: "Bad Id", spectra, salt: "x", hashes: {} })).rejects.toThrow(/malformed predictor id/);
  });

  it("keeps every cap for SM4 codes", async () => {
    const rows = Array.from({ length: 201 }, (_, index) => [index % 200, 1]);
    await expectRejected(await forgedCode({ n: ["13C"], p: { "13C": rows }, s: "x", h: {}, v: GNN }, 4), /201 13C peaks; at most 200/);
    await expectRejected(await forgedCode({ ...d, p: { "1H": [[1, -1, "s", []]] }, v: GNN }, 4), /has -1 protons/);
  });

  it("stamps every starter with the GNN predictor", async () => {
    for (const code of STARTER_PUZZLES.codes) {
      expect(code.startsWith("SM4.")).toBe(true);
      expect((await decodePuzzleCode(code)).predictor).toBe("gnn-0.4.0");
    }
  });
});

describe("SM4 rules marker", () => {
  const hex = "a".repeat(64);
  const d = { n: ["1H"], p: { "1H": [[1.22, 3, "t", [7]]] }, s: "x", v: GNN };

  it("round-trips the marker with the prediction-input hash, and reads its absence as the legacy pipeline", async () => {
    const code = await encodePuzzleCode({ predictor: GNN, spectra, salt: "x", hashes: { predictionInput: hex }, rules: GAME_RULES_VERSION });
    expect(JSON.parse(decodedJson(code)).d).toMatchObject({ g: 1, h: { p: hex } });
    const puzzle = await decodePuzzleCode(code);
    expect(puzzle).toMatchObject({ rules: GAME_RULES_VERSION, hashes: { predictionInput: hex } });
    expect(scoredWithLegacyPipeline(puzzle)).toBe(false);
    const old = await decodePuzzleCode(await ethanolCode());
    expect(old.rules).toBeUndefined();
    expect(scoredWithLegacyPipeline(old)).toBe(true);
    expect(scoredWithLegacyPipeline({ kind: "measured" })).toBe(false);
  });

  it("is never inferred from split peaks", async () => {
    const split = await decodePuzzleCode(await forgedCode({ ...d, p: { "1H": [[1.32, 1, "m", [14]], [1.52, 1, "m", [14]]] }, t: [0, 1], h: { o: hex } }, 4));
    expect(split.spectra[0].peaks.every(peak => peak.diastereotopic)).toBe(true);
    expect(scoredWithLegacyPipeline(split)).toBe(true);
  });

  it("requires the marker and the prediction-input hash together, and nothing else beside them", async () => {
    await expectRejected(await forgedCode({ ...d, g: 1, h: {} }, 4), /malformed answer hash/);
    await expectRejected(await forgedCode({ ...d, h: { p: hex } }, 4), /malformed answer hash/);
    await expectRejected(await forgedCode({ ...d, g: 1, h: { p: hex, o: hex } }, 4), /malformed answer hash/);
    await expectRejected(await forgedCode({ ...d, g: 2, h: { p: hex } }, 4), /game rules version 2/);
  });
});
