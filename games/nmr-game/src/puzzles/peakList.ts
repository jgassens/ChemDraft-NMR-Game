/**
 * Parser for experimental peak lists pasted by a teacher.
 *
 *   # comments and blank lines are ignored
 *   1.25, t, 3, 7.1        ¹H: ppm, multiplicity, nH, then optional J values in Hz
 *   3.69, q, 2, 7.1
 *
 *   13C                    optional first line: switch to a ¹³C list
 *   58.3                   ¹³C: ppm, or ppm, nC
 *   18.4, 1
 *
 * Every error names its line number and the problem.
 */
import type { Puzzle } from "../domain/puzzle";
import {
  BROAD_SINGLET, EXCHANGEABLE_PROTON_NOTE, MAX_TARGET_PEAKS, PLAUSIBLE_PPM_RANGE, type Nucleus, type SpectrumPeak
} from "../domain/spectrum";

export const PEAK_LIST_MULTIPLICITIES = ["s", "d", "t", "q", "quint", "sext", "sept", "m", "dd", "dt", "td", BROAD_SINGLET] as const;

/** Number of J values each multiplicity can carry. */
const MAX_J: Record<(typeof PEAK_LIST_MULTIPLICITIES)[number], number> = {
  s: 0,
  d: 1,
  t: 1,
  q: 1,
  quint: 1,
  sext: 1,
  sept: 1,
  m: 0,
  dd: 2,
  dt: 2,
  td: 2,
  [BROAD_SINGLET]: 0
};

export const MAX_PEAK_LIST_PEAKS = MAX_TARGET_PEAKS;
const PPM_RANGE = PLAUSIBLE_PPM_RANGE;

export class PeakListError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(problems.join("\n"));
    this.name = "PeakListError";
    this.problems = problems;
  }
}

function parseNumber(field: string): number | undefined {
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(field)) return undefined;
  const value = Number(field);
  return Number.isFinite(value) ? value : undefined;
}

/**
 * Parse a pasted peak list into a measured-target puzzle.
 * @throws PeakListError listing every problem, each prefixed with "Line N:".
 */
export function parsePeakList(text: string): Puzzle {
  const lines = text.split(/\r\n|\r|\n/);
  const problems: string[] = [];
  const peaks: SpectrumPeak[] = [];
  let nucleus: Nucleus = "1H";
  let sawContent = false;

  lines.forEach((rawLine, index) => {
    const lineNumber = index + 1;
    const line = rawLine.replace(/#.*$/, "").trim();
    if (line.length === 0) return;
    const at = (message: string) => problems.push(`Line ${lineNumber}: ${message}`);

    const header = line.replace(/\s+/g, "").toUpperCase();
    if (header === "13C" || header === "1H") {
      if (sawContent) {
        at(`"${line}" switches the nucleus, but only the first line of the list may say 13C or 1H.`);
      } else {
        nucleus = header === "13C" ? "13C" : "1H";
        sawContent = true;
      }
      return;
    }
    sawContent = true;

    const fields = line.split(",").map((field) => field.trim());
    if (fields.some((field) => field.length === 0)) {
      at("has an empty field (two commas in a row, or a trailing comma).");
      return;
    }
    const ppm = parseNumber(fields[0]);
    if (ppm === undefined) {
      at(`"${fields[0]}" is not a number; each line starts with the shift in ppm.`);
      return;
    }
    const [low, high] = PPM_RANGE[nucleus];
    if (ppm < low || ppm > high) {
      at(`${ppm} ppm is outside the ${nucleus} range (${low} to ${high} ppm).`);
      return;
    }

    if (nucleus === "13C") {
      if (fields.length > 2) {
        at('has too many fields; a 13C line is "ppm" or "ppm, nC".');
        return;
      }
      if (fields.length === 2) {
        const nC = parseNumber(fields[1]);
        if (nC === undefined || !Number.isInteger(nC) || nC < 1 || nC > 50) {
          at(`"${fields[1]}" is not a carbon count; nC must be a whole number from 1 to 50.`);
          return;
        }
        peaks.push({ ppm, nC });
      } else {
        peaks.push({ ppm });
      }
      return;
    }

    if (fields.length < 3) {
      at('needs at least three fields: "ppm, multiplicity, nH" (for example "1.25, t, 3").');
      return;
    }
    const multiplicity = fields[1].toLowerCase();
    if (!(PEAK_LIST_MULTIPLICITIES as readonly string[]).includes(multiplicity)) {
      at(`"${fields[1]}" is not a multiplicity; use one of ${PEAK_LIST_MULTIPLICITIES.join(" ")}.`);
      return;
    }
    const nH = parseNumber(fields[2]);
    if (nH === undefined || !Number.isInteger(nH) || nH < 1 || nH > 50) {
      at(`"${fields[2]}" is not a proton count; nH must be a whole number from 1 to 50.`);
      return;
    }
    const jFields = fields.slice(3);
    const maxJ = MAX_J[multiplicity as keyof typeof MAX_J];
    if (jFields.length > maxJ) {
      at(
        maxJ === 0
          ? `a "${multiplicity}" peak takes no coupling constant, but ${jFields.length} ${jFields.length === 1 ? "was" : "were"} given.`
          : `a "${multiplicity}" peak takes at most ${maxJ} coupling constant${maxJ === 1 ? "" : "s"}, but ${jFields.length} were given.`
      );
      return;
    }
    const jHz: number[] = [];
    for (const field of jFields) {
      const j = parseNumber(field);
      if (j === undefined || j <= 0 || j > 30) {
        at(`"${field}" is not a coupling constant; J must be a number of Hz above 0 and at most 30.`);
        return;
      }
      jHz.push(j);
    }
    const exchangeable = multiplicity === BROAD_SINGLET ? { exchangeable: true, note: EXCHANGEABLE_PROTON_NOTE } : {};
    peaks.push({ ppm, nH, multiplicity, ...(jHz.length > 0 ? { jHz } : {}), ...exchangeable });
  });

  if (problems.length === 0 && peaks.length === 0) {
    problems.push("The list has no peaks: write one peak per line, for example \"1.25, t, 3, 7.1\".");
  }
  if (peaks.length > MAX_PEAK_LIST_PEAKS) {
    problems.push(`The list has ${peaks.length} peaks; at most ${MAX_PEAK_LIST_PEAKS} are allowed.`);
  }
  if (problems.length > 0) throw new PeakListError(problems);
  return { kind: "measured", spectra: [{ nucleus, peaks }] };
}
