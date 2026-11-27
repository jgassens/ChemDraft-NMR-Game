import { describe, expect, it } from "vitest";

import type { Spectrum } from "../domain/spectrum";
import { decodePuzzleCode, encodePuzzleCode, PuzzleCodeError, roundSpectrum } from "../puzzles/code";
import { base64UrlDecode, base64UrlEncode, sha256Hex } from "../puzzles/encoding";
import { hashCanonicalSmiles, hashOclIdCode, matchesHashes, oclIdCode } from "../puzzles/identity";
import { STARTER_PUZZLES } from "../puzzles/starter";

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
    expect(code.startsWith("SM1.")).toBe(true);
    const puzzle = await decodePuzzleCode(code);
    expect(puzzle.kind).toBe("code");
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
    await expectRejected(`SM2.${code.slice(4)}`, /version 2.*Update the Spectrum Match plugin/);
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
    expect(Object.keys(JSON.parse(json).d).sort()).toEqual(["f", "h", "n", "p", "s"]);
  });

  it("ships starter codes that decode and hold no structure", async () => {
    expect(STARTER_PUZZLES.codes.length).toBeGreaterThanOrEqual(8);
    for (const code of STARTER_PUZZLES.codes) {
      const puzzle = await decodePuzzleCode(code);
      expect(puzzle.hashes?.ocl).toMatch(/^[0-9a-f]{64}$/);
      expect(puzzle.formula).toMatch(/^C\d*H\d*/);
      const json = decodedJson(code);
      expect(json).not.toMatch(/V2000|M {2}END|smiles|molfile/i);
    }
  });
});
