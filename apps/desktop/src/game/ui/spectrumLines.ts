import { MULTIPLET_LABEL, multiplicityPartners, usableMultipletPartners, type Nucleus, type SpectrumPeak } from "@nmr-game/core";

export interface SpectrumLine {
  ppm: number;
  area: number;
  /** Half-width at half-maximum in ppm. */
  halfWidth: number;
}

const PROTON_FREQUENCY_MHZ = 400;
const MAX_LINES_PER_PEAK = 2048;

/** Convolve first-order J groups, normalising each binomial so the multiplet keeps its area. */
export function multipletLines(
  peak: SpectrumPeak & { exchangeable?: boolean; flags?: readonly string[] }, nucleus: Nucleus
): SpectrumLine[] {
  const broad = peak.exchangeable || /^br\b/i.test(peak.multiplicity ?? "") ||
    peak.flags?.some(flag => flag === "labile" || flag === "exchangeable");
  const halfWidth = nucleus === "13C" ? 0.15 : broad ? 0.045 : 0.005;
  const area = nucleus === "1H" ? peak.nH ?? 1 : 1;
  let lines = [{ ppm: peak.ppm, area, halfWidth }];
  if (nucleus === "13C") return lines;

  // A labelled peak draws from its label. An "m" draws from the predictor's couplings with their partner
  // counts; without counts (older codes, measured lists) it stays a single line.
  const partners = multiplicityPartners(peak.multiplicity) ?? multipletPartners(peak, broad);
  if (!partners || !peak.jHz) return lines;
  // Unresolved patterns are shown at the reported shift. Never infer missing couplings.
  if (partners.reduce((count, n) => count * (n + 1), 1) > MAX_LINES_PER_PEAK) return lines;
  for (const [index, n] of partners.entries()) {
    const coupling = peak.jHz[index];
    if (!(coupling > 0)) continue;
    const spacing = coupling / PROTON_FREQUENCY_MHZ;
    let weight = 2 ** -n;
    const components = Array.from({ length: n + 1 }, (_, k) => {
      const component = { offset: (k - n / 2) * spacing, weight };
      weight *= (n - k) / (k + 1);
      return component;
    });
    lines = lines.flatMap(line => components.map(component => ({
      ppm: line.ppm + component.offset,
      area: line.area * component.weight,
      halfWidth
    })));
  }
  return lines;
}

function multipletPartners(peak: SpectrumPeak, broad: boolean | undefined): number[] | undefined {
  if (broad || peak.multiplicity !== MULTIPLET_LABEL || !peak.jPartners) return undefined;
  return usableMultipletPartners(peak.jHz, peak.jPartners);
}

export function lorentzianAt(line: SpectrumLine, ppm: number): number {
  const distance = (ppm - line.ppm) / line.halfWidth;
  return line.area / (Math.PI * line.halfWidth * (1 + distance * distance));
}
