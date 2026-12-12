/**
 * Puzzle codes: "SM4." + base64url(JSON). The JSON is `{ d: payload, c: checksum }` where
 *
 *   payload = {
 *     n: ["1H", "13C"],                                    nuclei
 *     p: { "1H":  [[ppm(2dp), nH, multiplicity, [J...], [partners...]?], ...],
 *          "13C": [[ppm(1dp), nC], ...] },                 peaks
 *     e?: { "1H": [index, ...], "13C": [...] },          rule-estimated peaks (indices into p; SM2 and later)
 *     a?: { "1H": [[index, ppm], ...], "13C": [...] },   comparison (alternative) shifts, sparse (SM3, SM4)
 *     x?: [[index, kind?], ...],                           exchangeable ¹H peaks (optional SM4 extension)
 *     t?: [index, ...],                                    ¹H peaks of a rule-of-thumb diastereotopic CH2
 *                                                          split (optional SM4 extension; also listed in e)
 *     j?: [[index, [partners...]], ...],                   ¹H "m" peaks' partner counts (optional SM4 extension,
 *                                                          sparse like x and t, so a reader without it skips
 *                                                          it): the number of equivalent partners of each J of
 *                                                          that peak, in order, so the multiplet can be drawn.
 *                                                          A peak without it (every code made before it
 *                                                          existed) is drawn as before. Never scored.
 *     v: "gnn-0.4.0",                                      the predictor that made the peaks (SM4 only)
 *     g?: 1,                                               the game's rules version (optional SM4 extension;
 *                                                          GAME_RULES_VERSION): scored with the split and the
 *                                                          enantiomer-neutral input, answer in h.p
 *     f?: "C2H6O",                                         molecular formula hint (optional)
 *     s: "<salt>",                                         random salt
 *     h: { s?: sha256(salt + canonical isomeric SMILES), o?: sha256(salt + "ocl:" + OCL ID code),
 *          p?: sha256(salt + "ocl-input:" + OCL ID code of the prediction input) }   exactly the codes with g
 *   }
 *   checksum = first 16 hex digits of SHA-256("SM4|" + JSON.stringify(payload)).
 *
 * In SM4 the alternatives are the HOSE lookup values beside the GNN shifts; in SM3 they were the
 * additive-increment estimates beside the HOSE shifts. Version 3 ("SM3.") is SM4 without `v`, version 2
 * ("SM2.") also without `a`, version 1 ("SM1.") also without `e`. The optional `x`, `t`, `j`, `g` and `h.p`
 * are SM4 only; a code without them encodes exactly as before they existed. A code without `g` is scored
 * exactly as before the split existed (see scoredWithLegacyPipeline), whatever peaks it carries.
 * All are still read; SM1-SM3 codes
 * decode as made by the predictor "hose-0.2.0" (the only one that wrote them), and SM1/SM2 targets carry
 * no alternative shifts (so no comparison dropdown). Every decoded code is validated (peak and coupling
 * caps, shift windows, counts, multiplicities, J values, predictor id) before it is stored or scored.
 *
 * A code NEVER contains a structure, SMILES, molfile or atom indices: only peaks, the optional formula,
 * and salted one-way hashes. The checksum makes a hand-edited code fail with a specific message.
 */
import { GAME_RULES_VERSION, type Puzzle, type StructureHashes } from "../domain/puzzle";
import {
  BROAD_SINGLET,
  DIASTEREOTOPIC_SPLIT_NOTE,
  EXCHANGEABLE_PROTON_KINDS,
  EXCHANGEABLE_PROTON_NOTE,
  MAX_COUPLING_PARTNERS,
  MAX_TARGET_PEAKS,
  MULTIPLET_LABEL,
  multiplicityPartners,
  PLAUSIBLE_PPM_RANGE,
  type ExchangeableProtonKind,
  type Nucleus,
  type Spectrum,
  usableMultipletPartners,
  type SpectrumPeak
} from "../domain/spectrum";
import { base64UrlDecode, base64UrlEncode, sha256Hex } from "./encoding";
import { PEAK_LIST_MULTIPLICITIES } from "./peakList";

export const PUZZLE_CODE_VERSION = 4;
export const PUZZLE_CODE_PREFIX = `SM${PUZZLE_CODE_VERSION}.`;
const READABLE_VERSIONS = new Set(["1", "2", "3", "4"]);
/** The predictor every SM1-SM3 code was made with. */
export const LEGACY_CODE_PREDICTOR = "hose-0.2.0";
/** A predictor id: short, lowercase, e.g. "gnn-0.4.0". */
const PREDICTOR_ID_PATTERN = /^[a-z][a-z0-9.-]{0,31}$/;

/** Most peaks a code may carry per nucleus: the same cap as a measured peak list. */
export const MAX_CODE_PEAKS = MAX_TARGET_PEAKS;
/** The SM4 and legacy code formats allow up to 16 coupling constants per peak. */
export const MAX_CODE_COUPLINGS = 16;
/** Longest code (whitespace removed) that is decoded at all. */
export const MAX_CODE_LENGTH = 64 * 1024;
/** Largest nH / nC a code peak may state. */
export const MAX_CODE_NUCLEUS_COUNT = 1000;
/** Longest multiplicity label a code peak may carry. */
const MAX_MULTIPLICITY_LENGTH = 32;
const CODE_PATTERN = /^SM(\d+)\.(.*)$/s;

type ProtonPeakTuple = [number, number, string, number[]];
type CarbonPeakTuple = [number] | [number, number];
type ExchangeableEntry = [number] | [number, ExchangeableProtonKind];
type PartnerEntry = [number, number[]];

interface CodePayload {
  n: Nucleus[];
  p: Partial<Record<Nucleus, (ProtonPeakTuple | CarbonPeakTuple)[]>>;
  e?: Partial<Record<Nucleus, number[]>>;
  a?: Partial<Record<Nucleus, [number, number][]>>;
  x?: ExchangeableEntry[];
  t?: number[];
  j?: PartnerEntry[];
  v?: string;
  g?: number;
  f?: string;
  s: string;
  h: { s?: string; o?: string; p?: string };
}

export class PuzzleCodeError extends Error {
  /** The specific problem, without the advice around it. */
  readonly detail: string;
  constructor(message: string, detail = message) {
    super(message);
    this.name = "PuzzleCodeError";
    this.detail = detail;
  }
}

export interface PuzzleCodeInput {
  spectra: readonly Spectrum[];
  /** The predictor that made the spectra (e.g. "gnn-0.4.0"); stored in the code. */
  predictor: string;
  formula?: string;
  salt: string;
  hashes: StructureHashes;
  /** GAME_RULES_VERSION for a code made with the current rules; left out only to reproduce older codes. */
  rules?: typeof GAME_RULES_VERSION;
}

export function roundPpm(nucleus: Nucleus, ppm: number): number {
  return nucleus === "1H" ? Math.round(ppm * 100) / 100 : Math.round(ppm * 10) / 10;
}

function roundJ(j: number): number {
  return Math.round(j * 10) / 10;
}

/**
 * The stored shift of one peak of a diastereotopic split pair: the rounded pair mean plus or minus the
 * rounded half-gap, so the two stored peaks keep the rounded mean exactly (rounding each peak on its own
 * can move the mean by 0.005 ppm). A peak without its pair mean is rounded on its own.
 */
function roundSplitPpm(peak: SpectrumPeak): number {
  if (peak.splitMeanPpm === undefined || !Number.isFinite(peak.splitMeanPpm)) return roundPpm("1H", peak.ppm);
  const offset = peak.ppm - peak.splitMeanPpm;
  // Hundredths as integers, so no floating-point residue survives into the code. The half-gap is first
  // taken to 0.001 ppm (the split's own precision), so 0.075 always rounds up to 0.08.
  const mean = Math.round(peak.splitMeanPpm * 100);
  const half = Math.round(Math.round(Math.abs(offset) * 1000) / 10);
  return (mean + Math.sign(offset) * half) / 100;
}

/** Round a spectrum the way a puzzle code stores it. */
export function roundSpectrum(spectrum: Spectrum): Spectrum {
  return {
    nucleus: spectrum.nucleus,
    peaks: spectrum.peaks.map((peak): SpectrumPeak => {
      const multiplicity = peak.multiplicity ?? MULTIPLET_LABEL;
      // Partner counts travel only with an "m" peak's own couplings; anything unusable is dropped.
      const partners = spectrum.nucleus === "1H" && multiplicity === MULTIPLET_LABEL && !peak.exchangeable && peak.jPartners
        ? usableMultipletPartners(peak.jHz, peak.jPartners)
        : undefined;
      const rounded: SpectrumPeak =
        spectrum.nucleus === "1H"
          ? {
              ppm: peak.diastereotopic ? roundSplitPpm(peak) : roundPpm("1H", peak.ppm),
              nH: peak.nH ?? 1,
              multiplicity,
              jHz: (peak.jHz ?? []).map(roundJ),
              ...(partners ? { jPartners: partners } : {})
            }
          : { ppm: roundPpm("13C", peak.ppm), ...(peak.nC !== undefined ? { nC: peak.nC } : {}) };
      if (peak.estimated) rounded.estimated = true;
      if (spectrum.nucleus === "1H" && peak.exchangeable) {
        rounded.exchangeable = true;
        if (peak.exchangeableKind) rounded.exchangeableKind = peak.exchangeableKind;
        if (peak.estimate || peak.estimated) {
          rounded.estimate = true;
          rounded.estimated = true;
        }
        rounded.note = EXCHANGEABLE_PROTON_NOTE;
      }
      if (spectrum.nucleus === "1H" && peak.diastereotopic) {
        rounded.diastereotopic = true;
        rounded.estimate = true;
        rounded.estimated = true;
        rounded.note = DIASTEREOTOPIC_SPLIT_NOTE;
      }
      if (peak.alternativePpm !== undefined) rounded.alternativePpm = roundPpm(spectrum.nucleus, peak.alternativePpm);
      return rounded;
    })
  };
}

function checksumOf(version: string, payload: unknown): Promise<string> {
  return sha256Hex(`SM${version}|${JSON.stringify(payload)}`).then((hex) => hex.slice(0, 16));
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
    const estimated = spectrum.peaks.flatMap((peak, index) => (peak.estimated ? [index] : []));
    if (estimated.length > 0) (payload.e ??= {})[spectrum.nucleus] = estimated;
    const alternatives = spectrum.peaks.flatMap((peak, index): [number, number][] =>
      peak.alternativePpm === undefined ? [] : [[index, peak.alternativePpm]]
    );
    if (alternatives.length > 0) (payload.a ??= {})[spectrum.nucleus] = alternatives;
    if (spectrum.nucleus === "1H") {
      const exchangeable = spectrum.peaks.flatMap((peak, index): ExchangeableEntry[] => {
        if (!peak.exchangeable) return [];
        return peak.exchangeableKind ? [[index, peak.exchangeableKind]] : [[index]];
      });
      if (exchangeable.length > 0) payload.x = exchangeable;
      const split = spectrum.peaks.flatMap((peak, index) => (peak.diastereotopic ? [index] : []));
      if (split.length > 0) payload.t = split;
      const partners = spectrum.peaks.flatMap((peak, index): PartnerEntry[] =>
        peak.jPartners ? [[index, peak.jPartners]] : []
      );
      if (partners.length > 0) payload.j = partners;
    }
  }
  payload.v = input.predictor;
  if (input.rules !== undefined) payload.g = input.rules;
  if (input.formula) payload.f = input.formula;
  if (input.hashes.smiles) payload.h.s = input.hashes.smiles;
  if (input.hashes.ocl) payload.h.o = input.hashes.ocl;
  if (input.hashes.predictionInput) payload.h.p = input.hashes.predictionInput;
  // Never emit a code this app would refuse to read.
  try {
    payloadToPuzzle(String(PUZZLE_CODE_VERSION), payload as unknown as Record<string, unknown>);
  } catch (error) {
    if (error instanceof PuzzleCodeError) {
      throw new PuzzleCodeError(`This molecule cannot become a puzzle code: ${error.detail}.`, error.detail);
    }
    throw error;
  }
  const c = await checksumOf(String(PUZZLE_CODE_VERSION), payload);
  const code = PUZZLE_CODE_PREFIX + base64UrlEncode(JSON.stringify({ d: payload, c }));
  if (code.length > MAX_CODE_LENGTH) {
    const detail = `it is ${code.length} characters long, more than the ${MAX_CODE_LENGTH} a puzzle code may have`;
    throw new PuzzleCodeError(`This molecule cannot become a puzzle code: ${detail}.`, detail);
  }
  return code;
}

/**
 * Whether a target is scored with the pipeline every code without the rules marker (`g`) was made with:
 * the drawing predicted as drawn, no diastereotopic split, no enantiomer-neutral input. Only the explicit
 * marker selects the current rules; a measured spectrum is real, so it is compared with the current ones.
 */
export function scoredWithLegacyPipeline(puzzle: Pick<Puzzle, "kind" | "rules">): boolean {
  return puzzle.kind === "code" && puzzle.rules !== GAME_RULES_VERSION;
}

/** Whether a pasted text looks like a puzzle code (of any version) rather than a peak list. */
export function looksLikePuzzleCode(text: string): boolean {
  return /^SM\d+\./.test(text.trim());
}

const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isHex = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

function damaged(detail: string): PuzzleCodeError {
  return new PuzzleCodeError(`This puzzle code is damaged (${detail}). Copy the whole code again from your teacher.`, detail);
}

function invalid(detail: string): PuzzleCodeError {
  return new PuzzleCodeError(`This puzzle code cannot be used: ${detail}. Ask your teacher for a new code.`, detail);
}

const ALLOWED_MULTIPLICITIES = new Set<string>(PEAK_LIST_MULTIPLICITIES);

/**
 * A multiplicity a code may carry: any label a peak list accepts, or a first-order compound label the
 * predictor writes (ddd, qd, dq, ...).
 */
function isAllowedMultiplicity(label: string): boolean {
  if (label.length === 0 || label.length > MAX_MULTIPLICITY_LENGTH) return false;
  return ALLOWED_MULTIPLICITIES.has(label) || multiplicityPartners(label) !== undefined;
}

function formatPpm(ppm: number): string {
  return String(Math.round(ppm * 1000) / 1000);
}

/**
 * Decode and verify a puzzle code.
 * @throws PuzzleCodeError with a message naming the specific problem.
 */
export async function decodePuzzleCode(text: string): Promise<Puzzle> {
  if (text.length > MAX_CODE_LENGTH * 4) throw invalid(`it is far longer than any puzzle code (${text.length} characters)`);
  // Codes are often wrapped or indented when pasted: drop all whitespace.
  const compact = text.replace(/\s+/g, "");
  const match = CODE_PATTERN.exec(compact);
  if (!match) {
    throw new PuzzleCodeError('This is not a Spectrum Match puzzle code: a code starts with "SM4." (or "SM3." / "SM2." / "SM1.").');
  }
  const version = match[1];
  if (!READABLE_VERSIONS.has(version)) {
    // Codes are only ever made by Spectrum Match itself, so a higher version came from a newer release
    // of this web app; reloading the page fetches it. A lower or zero version was never issued.
    throw new PuzzleCodeError(Number(version) > 4
      ? `This code was made by a newer version of Spectrum Match (code version ${version}); reload the page to update.`
      : `This puzzle code is version ${version}, which Spectrum Match never made. Check that the code was copied in full.`);
  }
  if (match[2].length === 0) throw damaged(`nothing follows SM${version}.`);
  if (compact.length > MAX_CODE_LENGTH) {
    throw invalid(`it is ${compact.length} characters long, more than the ${MAX_CODE_LENGTH} a puzzle code may have`);
  }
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
  const expected = await checksumOf(version, d);
  if (expected !== c) {
    throw new PuzzleCodeError(
      "This puzzle code fails its checksum: it was edited or mistyped. Copy the whole code again from your teacher."
    );
  }
  return payloadToPuzzle(version, d as Record<string, unknown>);
}

function protonPeak(row: unknown[], position: string): SpectrumPeak {
  const [ppm, nH, multiplicity, j] = row;
  if (row.length !== 4 || !isFiniteNumber(nH) || typeof multiplicity !== "string" || !Array.isArray(j)) {
    throw damaged("a 1H peak is malformed");
  }
  if (!Number.isInteger(nH) || nH < 1 || nH > MAX_CODE_NUCLEUS_COUNT) {
    throw invalid(`${position} has ${String(nH)} protons; nH must be a whole number from 1 to ${MAX_CODE_NUCLEUS_COUNT}`);
  }
  if (!isAllowedMultiplicity(multiplicity)) {
    throw invalid(`${position} has the unknown multiplicity "${multiplicity.slice(0, MAX_MULTIPLICITY_LENGTH)}"`);
  }
  if (j.length > MAX_CODE_COUPLINGS) {
    throw invalid(`${position} has ${j.length} coupling constants; at most ${MAX_CODE_COUPLINGS} are allowed`);
  }
  if (multiplicity === BROAD_SINGLET && j.length > 0) throw invalid(`${position} is a broad singlet with couplings`);
  if (!j.every((value) => isFiniteNumber(value) && value > 0)) {
    throw invalid(`${position} has a coupling constant that is not a positive number of Hz`);
  }
  return { ppm: ppm as number, nH, multiplicity, jHz: j as number[] };
}

function carbonPeak(row: unknown[], position: string): SpectrumPeak {
  const [ppm, nC] = row;
  if (row.length > 2 || (nC !== undefined && !isFiniteNumber(nC))) throw damaged("a 13C peak is malformed");
  if (nC !== undefined && (!Number.isInteger(nC) || nC < 1 || nC > MAX_CODE_NUCLEUS_COUNT)) {
    throw invalid(`${position} has ${String(nC)} carbons; nC must be a whole number from 1 to ${MAX_CODE_NUCLEUS_COUNT}`);
  }
  return nC === undefined ? { ppm: ppm as number } : { ppm: ppm as number, nC: nC as number };
}

function estimatedIndices(raw: unknown, nucleus: Nucleus, peakCount: number): Set<number> {
  if (raw === undefined) return new Set();
  if (!Array.isArray(raw) || raw.length > peakCount) throw damaged(`malformed ${nucleus} estimate list`);
  const indices = new Set<number>();
  for (const index of raw) {
    if (!Number.isInteger(index) || (index as number) < 0 || (index as number) >= peakCount || indices.has(index as number)) {
      throw damaged(`malformed ${nucleus} estimate list`);
    }
    indices.add(index as number);
  }
  return indices;
}

/** Sparse per-peak alternative shifts: [index, ppm] pairs, each ppm inside the nucleus's plausible range. */
function alternativeShifts(raw: unknown, nucleus: Nucleus, peakCount: number): Map<number, number> {
  const result = new Map<number, number>();
  if (raw === undefined) return result;
  if (!Array.isArray(raw) || raw.length > peakCount) throw damaged(`malformed ${nucleus} alternative list`);
  const [low, high] = PLAUSIBLE_PPM_RANGE[nucleus];
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length !== 2) throw damaged(`malformed ${nucleus} alternative list`);
    const [index, ppm] = entry as unknown[];
    if (!Number.isInteger(index) || (index as number) < 0 || (index as number) >= peakCount || result.has(index as number)) {
      throw damaged(`malformed ${nucleus} alternative list`);
    }
    if (!isFiniteNumber(ppm)) throw damaged(`malformed ${nucleus} alternative list`);
    if (ppm < low || ppm > high) {
      throw invalid(
        `${nucleus} peak ${(index as number) + 1} has a comparison value at ${formatPpm(ppm)} ppm, outside the ${nucleus} range (${low} to ${high} ppm)`
      );
    }
    result.set(index as number, ppm);
  }
  return result;
}

/** Indices of the ¹H peaks a diastereotopic split produced. */
function splitIndices(raw: unknown, peakCount: number): Set<number> {
  const result = new Set<number>();
  if (raw === undefined) return result;
  if (!Array.isArray(raw) || raw.length > peakCount) throw damaged("malformed diastereotopic split list");
  for (const index of raw) {
    if (!Number.isInteger(index) || index < 0 || index >= peakCount || result.has(index)) {
      throw damaged("malformed diastereotopic split list");
    }
    result.add(index);
  }
  return result;
}

/** Partner counts of the ¹H "m" peaks: [index, counts] pairs, one whole number per coupling of that peak. */
function partnerCounts(raw: unknown, peaks: readonly SpectrumPeak[]): Map<number, number[]> {
  const result = new Map<number, number[]>();
  if (raw === undefined) return result;
  if (!Array.isArray(raw) || raw.length > peaks.length) throw damaged("malformed partner count list");
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length !== 2) throw damaged("malformed partner count list");
    const [index, counts] = entry as unknown[];
    if (!Number.isInteger(index) || (index as number) < 0 || (index as number) >= peaks.length || result.has(index as number) ||
        !Array.isArray(counts)) {
      throw damaged("malformed partner count list");
    }
    const peak = peaks[index as number];
    const position = `1H peak ${(index as number) + 1}`;
    // Only an "m" peak's own couplings have partner counts; an exchangeable peak never has couplings.
    if (peak.multiplicity !== MULTIPLET_LABEL || peak.exchangeable || (peak.jHz ?? []).length === 0 ||
        counts.length !== (peak.jHz ?? []).length) {
      throw invalid(`${position} has partner counts that do not match its couplings`);
    }
    if (!counts.every((n) => Number.isInteger(n) && n >= 1 && n <= MAX_COUPLING_PARTNERS)) {
      throw invalid(`${position} has a partner count that is not a whole number from 1 to ${MAX_COUPLING_PARTNERS}`);
    }
    result.set(index as number, counts as number[]);
  }
  return result;
}

function exchangeableKinds(raw: unknown, peakCount: number): Map<number, ExchangeableProtonKind | undefined> {
  const result = new Map<number, ExchangeableProtonKind | undefined>();
  if (raw === undefined) return result;
  if (!Array.isArray(raw) || raw.length > peakCount) throw damaged("malformed exchangeable proton list");
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length < 1 || entry.length > 2) throw damaged("malformed exchangeable proton list");
    const [index, kind] = entry;
    if (!Number.isInteger(index) || index < 0 || index >= peakCount || result.has(index) ||
        (entry.length === 2 && !EXCHANGEABLE_PROTON_KINDS.includes(kind))) {
      throw damaged("malformed exchangeable proton list");
    }
    result.set(index, kind);
  }
  return result;
}

/** Validate a checksum-verified payload (and, from encodePuzzleCode, a payload about to be emitted). */
function payloadToPuzzle(version: string, payload: Record<string, unknown>): Puzzle {
  const nuclei = payload.n;
  if (!Array.isArray(nuclei) || nuclei.length === 0 || nuclei.some((n) => n !== "1H" && n !== "13C")) {
    throw damaged("unknown nucleus list");
  }
  if (new Set(nuclei).size !== nuclei.length) throw damaged("a nucleus is listed twice");
  const peakMap = payload.p as Record<string, unknown> | undefined;
  if (!peakMap || typeof peakMap !== "object") throw damaged("no peaks");
  let estimateMap: Record<string, unknown> = {};
  if (version !== "1" && payload.e !== undefined) {
    if (!payload.e || typeof payload.e !== "object" || Array.isArray(payload.e)) throw damaged("malformed estimate list");
    estimateMap = payload.e as Record<string, unknown>;
    if (Object.keys(estimateMap).some((key) => !nuclei.includes(key))) throw damaged("malformed estimate list");
  }
  let alternativeMap: Record<string, unknown> = {};
  if ((version === "3" || version === "4") && payload.a !== undefined) {
    if (!payload.a || typeof payload.a !== "object" || Array.isArray(payload.a)) throw damaged("malformed alternative list");
    alternativeMap = payload.a as Record<string, unknown>;
    if (Object.keys(alternativeMap).some((key) => !nuclei.includes(key))) throw damaged("malformed alternative list");
  }
  if (version === "4" && payload.x !== undefined && !nuclei.includes("1H")) {
    throw damaged("exchangeable protons require a 1H spectrum");
  }
  if (version === "4" && payload.t !== undefined && !nuclei.includes("1H")) {
    throw damaged("diastereotopic splits require a 1H spectrum");
  }
  if (version === "4" && payload.j !== undefined && !nuclei.includes("1H")) {
    throw damaged("partner counts require a 1H spectrum");
  }
  const spectra: Spectrum[] = (nuclei as Nucleus[]).map((nucleus) => {
    const rows = peakMap[nucleus];
    if (!Array.isArray(rows) || rows.length === 0) throw damaged(`no ${nucleus} peaks`);
    if (rows.length > MAX_CODE_PEAKS) {
      throw invalid(`it has ${rows.length} ${nucleus} peaks; at most ${MAX_CODE_PEAKS} are allowed`);
    }
    const [low, high] = PLAUSIBLE_PPM_RANGE[nucleus];
    const estimated = estimatedIndices(estimateMap[nucleus], nucleus, rows.length);
    const alternatives = alternativeShifts(alternativeMap[nucleus], nucleus, rows.length);
    const exchangeable = exchangeableKinds(nucleus === "1H" && version === "4" ? payload.x : undefined, rows.length);
    const split = splitIndices(nucleus === "1H" && version === "4" ? payload.t : undefined, rows.length);
    const peaks = rows.map((row, index): SpectrumPeak => {
      if (!Array.isArray(row) || !isFiniteNumber(row[0])) throw damaged(`a ${nucleus} peak is malformed`);
      const position = `${nucleus} peak ${index + 1}`;
      const ppm = row[0];
      if (ppm < low || ppm > high) {
        throw invalid(`${position} is at ${formatPpm(ppm)} ppm, outside the ${nucleus} range (${low} to ${high} ppm)`);
      }
      const peak = nucleus === "1H" ? protonPeak(row, position) : carbonPeak(row, position);
      if (estimated.has(index)) peak.estimated = true;
      if (exchangeable.has(index)) {
        if (peak.multiplicity !== BROAD_SINGLET) throw invalid(`${position} is exchangeable and must be a broad singlet`);
        peak.exchangeable = true;
        const kind = exchangeable.get(index);
        if (kind) peak.exchangeableKind = kind;
        if (peak.estimated) peak.estimate = true;
        peak.note = EXCHANGEABLE_PROTON_NOTE;
      }
      if (split.has(index)) {
        if (peak.exchangeable) throw damaged("a peak is both exchangeable and a diastereotopic split");
        peak.diastereotopic = true;
        peak.estimate = true;
        peak.estimated = true;
        peak.note = DIASTEREOTOPIC_SPLIT_NOTE;
      }
      const alternative = alternatives.get(index);
      if (alternative !== undefined) peak.alternativePpm = alternative;
      return peak;
    });
    if (nucleus === "1H" && version === "4") {
      for (const [index, counts] of partnerCounts(payload.j, peaks)) peaks[index].jPartners = counts;
    }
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
  let rules: typeof GAME_RULES_VERSION | undefined;
  if (version === "4" && payload.g !== undefined) {
    if (payload.g !== GAME_RULES_VERSION) {
      throw invalid(`it uses game rules version ${String(payload.g).slice(0, 8)}, which this version of Spectrum Match does not know; reload the page to update`);
    }
    rules = GAME_RULES_VERSION;
  }
  // The rules marker and the prediction-input hash come together: one never decides the other's meaning.
  if (version === "4" && (rawHashes.p !== undefined || rules !== undefined)) {
    if (rules === undefined || !isHex(rawHashes.p)) throw damaged("malformed answer hash");
    if (hashes.smiles || hashes.ocl) throw damaged("malformed answer hash");
    hashes.predictionInput = rawHashes.p;
  }
  let predictor = LEGACY_CODE_PREDICTOR;
  if (version === "4") {
    if (typeof payload.v !== "string" || !PREDICTOR_ID_PATTERN.test(payload.v)) throw damaged("malformed predictor id");
    predictor = payload.v;
  }
  const formula = typeof payload.f === "string" && payload.f.length > 0 ? payload.f : undefined;
  return { kind: "code", spectra, ...(formula ? { formula } : {}), salt, hashes, predictor, ...(rules ? { rules } : {}) };
}
