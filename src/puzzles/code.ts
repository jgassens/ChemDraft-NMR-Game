/**
 * Puzzle codes: "SM1." + base64url(JSON). The JSON is `{ d: payload, c: checksum }` where
 *
 *   payload = {
 *     n: ["1H", "13C"],                                    nuclei
 *     p: { "1H":  [[ppm(2dp), nH, multiplicity, [J...]], ...],
 *          "13C": [[ppm(1dp), nC], ...] },                 peaks
 *     f?: "C2H6O",                                         molecular formula hint (optional)
 *     s: "<salt>",                                         random salt
 *     h: { s?: sha256(salt + canonical isomeric SMILES), o?: sha256(salt + "ocl:" + OCL ID code) }
 *   }
 *   checksum = first 16 hex digits of SHA-256("SM1|" + JSON.stringify(payload)).
 *
 * A code NEVER contains a structure, SMILES, molfile or atom indices: only peaks, the optional formula,
 * and salted one-way hashes. The checksum makes a hand-edited code fail with a specific message.
 */
import type { Puzzle, StructureHashes } from "../domain/puzzle";
import type { Nucleus, Spectrum, SpectrumPeak } from "../domain/spectrum";
import { base64UrlDecode, base64UrlEncode, sha256Hex } from "./encoding";

export const PUZZLE_CODE_PREFIX = "SM1.";
const CODE_PATTERN = /^SM(\d+)\.(.*)$/s;

type ProtonPeakTuple = [number, number, string, number[]];
type CarbonPeakTuple = [number] | [number, number];

interface CodePayload {
  n: Nucleus[];
  p: Partial<Record<Nucleus, (ProtonPeakTuple | CarbonPeakTuple)[]>>;
  f?: string;
  s: string;
  h: { s?: string; o?: string };
}

export class PuzzleCodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PuzzleCodeError";
  }
}

export interface PuzzleCodeInput {
  spectra: readonly Spectrum[];
  formula?: string;
  salt: string;
  hashes: StructureHashes;
}

export function roundPpm(nucleus: Nucleus, ppm: number): number {
  return nucleus === "1H" ? Math.round(ppm * 100) / 100 : Math.round(ppm * 10) / 10;
}

function roundJ(j: number): number {
  return Math.round(j * 10) / 10;
}

/** Round a spectrum the way a puzzle code stores it. */
export function roundSpectrum(spectrum: Spectrum): Spectrum {
  return {
    nucleus: spectrum.nucleus,
    peaks: spectrum.peaks.map((peak) =>
      spectrum.nucleus === "1H"
        ? {
            ppm: roundPpm("1H", peak.ppm),
            nH: peak.nH ?? 1,
            multiplicity: peak.multiplicity ?? "m",
            jHz: (peak.jHz ?? []).map(roundJ)
          }
        : { ppm: roundPpm("13C", peak.ppm), ...(peak.nC !== undefined ? { nC: peak.nC } : {}) }
    )
  };
}

function checksumOf(payload: CodePayload): Promise<string> {
  return sha256Hex(`SM1|${JSON.stringify(payload)}`).then((hex) => hex.slice(0, 16));
}

export async function encodePuzzleCode(input: PuzzleCodeInput): Promise<string> {
  const payload: CodePayload = { n: [], p: {}, s: input.salt, h: {} };
  for (const spectrum of input.spectra.map(roundSpectrum)) {
    payload.n.push(spectrum.nucleus);
    payload.p[spectrum.nucleus] = spectrum.peaks.map((peak) =>
      spectrum.nucleus === "1H"
        ? ([peak.ppm, peak.nH ?? 1, peak.multiplicity ?? "m", peak.jHz ?? []] as ProtonPeakTuple)
        : peak.nC !== undefined
          ? ([peak.ppm, peak.nC] as CarbonPeakTuple)
          : ([peak.ppm] as CarbonPeakTuple)
    );
  }
  if (input.formula) payload.f = input.formula;
  if (input.hashes.smiles) payload.h.s = input.hashes.smiles;
  if (input.hashes.ocl) payload.h.o = input.hashes.ocl;
  const c = await checksumOf(payload);
  return PUZZLE_CODE_PREFIX + base64UrlEncode(JSON.stringify({ d: payload, c }));
}

/** Whether a pasted text looks like a puzzle code (of any version) rather than a peak list. */
export function looksLikePuzzleCode(text: string): boolean {
  return /^SM\d+\./.test(text.trim());
}

const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isHex = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

function damaged(detail: string): PuzzleCodeError {
  return new PuzzleCodeError(`This puzzle code is damaged (${detail}). Copy the whole code again from your teacher.`);
}

/**
 * Decode and verify a puzzle code.
 * @throws PuzzleCodeError with a message naming the specific problem.
 */
export async function decodePuzzleCode(text: string): Promise<Puzzle> {
  // Codes are often wrapped or indented when pasted: drop all whitespace.
  const compact = text.replace(/\s+/g, "");
  const match = CODE_PATTERN.exec(compact);
  if (!match) throw new PuzzleCodeError('This is not a Spectrum Match puzzle code: a code starts with "SM1.".');
  if (match[1] !== "1") {
    throw new PuzzleCodeError(
      `This puzzle code is version ${match[1]}, but this plugin reads version 1 codes. Update the Spectrum Match plugin.`
    );
  }
  if (match[2].length === 0) throw damaged("nothing follows SM1.");
  const json = base64UrlDecode(match[2]);
  if (json === undefined) throw damaged("it contains characters that are not part of a code, or it is cut short");
  let wrapper: unknown;
  try {
    wrapper = JSON.parse(json);
  } catch {
    throw damaged("it is cut short or has been edited");
  }
  if (!wrapper || typeof wrapper !== "object" || !("d" in wrapper) || !("c" in wrapper)) {
    throw damaged("its contents are incomplete");
  }
  const { d, c } = wrapper as { d: unknown; c: unknown };
  if (typeof c !== "string" || !d || typeof d !== "object") throw damaged("its contents are incomplete");
  const expected = await sha256Hex(`SM1|${JSON.stringify(d)}`).then((hex) => hex.slice(0, 16));
  if (expected !== c) {
    throw new PuzzleCodeError(
      "This puzzle code fails its checksum: it was edited or mistyped. Copy the whole code again from your teacher."
    );
  }
  return payloadToPuzzle(d as Record<string, unknown>);
}

function payloadToPuzzle(payload: Record<string, unknown>): Puzzle {
  const nuclei = payload.n;
  if (!Array.isArray(nuclei) || nuclei.length === 0 || nuclei.some((n) => n !== "1H" && n !== "13C")) {
    throw damaged("unknown nucleus list");
  }
  if (new Set(nuclei).size !== nuclei.length) throw damaged("a nucleus is listed twice");
  const peakMap = payload.p as Record<string, unknown> | undefined;
  if (!peakMap || typeof peakMap !== "object") throw damaged("no peaks");
  const spectra: Spectrum[] = (nuclei as Nucleus[]).map((nucleus) => {
    const rows = peakMap[nucleus];
    if (!Array.isArray(rows) || rows.length === 0) throw damaged(`no ${nucleus} peaks`);
    const peaks: SpectrumPeak[] = rows.map((row) => {
      if (!Array.isArray(row) || !isFiniteNumber(row[0])) throw damaged(`a ${nucleus} peak is malformed`);
      if (nucleus === "1H") {
        const [ppm, nH, multiplicity, j] = row as unknown[];
        if (!isFiniteNumber(nH) || typeof multiplicity !== "string" || !Array.isArray(j) || !j.every(isFiniteNumber)) {
          throw damaged("a 1H peak is malformed");
        }
        return { ppm: ppm as number, nH, multiplicity, jHz: j as number[] };
      }
      const [ppm, nC] = row as unknown[];
      if (nC !== undefined && !isFiniteNumber(nC)) throw damaged("a 13C peak is malformed");
      return nC === undefined ? { ppm: ppm as number } : { ppm: ppm as number, nC: nC as number };
    });
    return { nucleus, peaks };
  });
  const salt = payload.s;
  if (typeof salt !== "string" || salt.length === 0) throw damaged("no salt");
  const rawHashes = (payload.h ?? {}) as Record<string, unknown>;
  const hashes: StructureHashes = {};
  if (rawHashes.s !== undefined) {
    if (!isHex(rawHashes.s)) throw damaged("malformed answer hash");
    hashes.smiles = rawHashes.s;
  }
  if (rawHashes.o !== undefined) {
    if (!isHex(rawHashes.o)) throw damaged("malformed answer hash");
    hashes.ocl = rawHashes.o;
  }
  const formula = typeof payload.f === "string" && payload.f.length > 0 ? payload.f : undefined;
  return { kind: "code", spectra, ...(formula ? { formula } : {}), salt, hashes };
}
