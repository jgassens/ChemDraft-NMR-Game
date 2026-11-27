/**
 * Plain spectrum data shared by the scoring module, the puzzle codes and the peak-list parser.
 * Nothing here imports the plugin API or the predictor, so it can be used anywhere (including the
 * pure scoring functions).
 */
export type Nucleus = "1H" | "13C";

export const NUCLEI: readonly Nucleus[] = ["1H", "13C"];

/** One peak (resonance) of a spectrum. */
export interface SpectrumPeak {
  /** Chemical shift in ppm. */
  ppm: number;
  /** Number of protons (¹H only). */
  nH?: number;
  /** Number of equivalent carbons (¹³C only; display only, never scored). */
  nC?: number;
  /** First-order multiplicity label (s, d, t, q, quint, sext, sept, dd, dt, td, m, ...); ¹H only. */
  multiplicity?: string;
  /** Coupling constants in Hz, one per distinct J group, in the order of the multiplicity letters. */
  jHz?: number[];
}

export interface Spectrum {
  nucleus: Nucleus;
  peaks: SpectrumPeak[];
}

export function nucleusLabel(nucleus: Nucleus): string {
  return nucleus === "1H" ? "¹H" : "¹³C";
}

const MULTIPLET_TOKENS: readonly [string, number][] = [
  ["quint", 4],
  ["sext", 5],
  ["sept", 6],
  ["d", 1],
  ["t", 2],
  ["q", 3]
];

/**
 * Partner counts implied by a first-order multiplicity label, one per J group: "dt" → [1, 2],
 * "td" → [2, 1], "q" → [3], "s" → []. Labels that do not describe a first-order pattern ("m",
 * "br s", anything unknown) return undefined.
 */
export function multiplicityPartners(label: string | undefined): number[] | undefined {
  if (label === undefined) return undefined;
  const text = label.trim().toLowerCase();
  if (text === "s") return [];
  if (text.length === 0) return undefined;
  const partners: number[] = [];
  let rest = text;
  while (rest.length > 0) {
    const token = MULTIPLET_TOKENS.find(([name]) => rest.startsWith(name));
    if (!token) return undefined;
    partners.push(token[1]);
    rest = rest.slice(token[0].length);
  }
  return partners;
}
