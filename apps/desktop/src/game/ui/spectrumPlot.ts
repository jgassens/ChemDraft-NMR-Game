import { type Nucleus, type SpectrumPeak } from "@nmr-game/core";
import { lorentzianAt, multipletLines } from "./spectrumLines";

export type PlotPeak = SpectrumPeak & {
  exchangeable?: boolean;
  /** A lookup-table value inside a model spectrum. */
  fallback?: boolean;
  /** `model`, `lookup` or `rule`; a `rule` value is a fixed estimate and is labelled like one. */
  provenance?: string;
  flags?: readonly string[];
};

/** Horizontal inset of the trace area on both sides. */
export const PLOT_PADDING = 14;
/** Plot height used before the figure has been measured (the wide layout's height). */
export const PLOT_HEIGHT = 224;
/** Room under the lower baseline for the ticks, their numbers and the axis title. */
export const AXIS_BAND = 22;
/** Line height of one peak label; stacked labels step up by this much. */
export const LABEL_HEIGHT = 12;

/** Two lanes of equal height above the axis band: the target on top, the prediction underneath. */
export function laneLayout(height: number) {
  const lane = Math.max(40, (height - AXIS_BAND) / 2);
  const baseline = (bottom: number) => Math.round(bottom - 5) + 0.5;
  return {
    tops: [0, lane] as const,
    baselines: [baseline(lane), baseline(2 * lane)] as const,
    /** Tallest trace in a lane, leaving one row for its labels. */
    traceHeight: lane - LABEL_HEIGHT - 12
  };
}

/** Half-widths kept on the axis beyond a peak's outermost line, where a Lorentzian is down to 10%. */
const AXIS_LINE_PADDING = 3;

export function ppmAxis(nucleus: Nucleus, peaks: readonly PlotPeak[]) {
  const step = nucleus === "1H" ? 1 : 10;
  const defaultHigh = nucleus === "1H" ? 12 : 220;
  // The limits hold every drawn line, so a multiplet near an edge is never cut off by the axis.
  const lines = peaks.flatMap(peak => multipletLines(peak, nucleus));
  const high = Math.ceil(Math.max(defaultHigh, ...lines.map(line => line.ppm + AXIS_LINE_PADDING * line.halfWidth)) / step) * step;
  const low = Math.floor(Math.min(0, ...lines.map(line => line.ppm - AXIS_LINE_PADDING * line.halfWidth)) / step) * step;
  const ticks = Array.from({ length: (high - low) / step + 1 }, (_, i) => high - i * step);
  /** Five divisions per labelled tick. */
  const minor = Array.from({ length: (high - low) / step * 5 + 1 }, (_, i) => ({
    ppm: high - i * step / 5, major: i % 5 === 0
  }));
  return { high, low, step, ticks, minor };
}

export function plotScale(width: number, { high, low }: { high: number; low: number }) {
  const innerWidth = Math.max(1, width - 2 * PLOT_PADDING);
  return {
    innerWidth,
    xAt: (ppm: number) => PLOT_PADDING + (high - ppm) / (high - low) * innerWidth,
    ppmAt: (x: number) => high - (x - PLOT_PADDING) / innerWidth * (high - low)
  };
}

export function sampleLane(peaks: PlotPeak[], nucleus: Nucleus, scale: ReturnType<typeof plotScale>) {
  const samples = new Float64Array(Math.ceil(scale.innerWidth * 3) + 1);
  const step = scale.innerWidth / (samples.length - 1);
  const sampleAt = (x: number) => (x - PLOT_PADDING) / step;
  const groups = peaks.map(peak => {
    const lines = multipletLines(peak, nucleus);
    for (const line of lines) {
      // Truncate the tail beyond 24 half-widths, where it is less than 0.2% of peak height.
      const max = Math.min(samples.length - 1, Math.ceil(sampleAt(scale.xAt(line.ppm - 24 * line.halfWidth))));
      const min = Math.max(0, Math.floor(sampleAt(scale.xAt(line.ppm + 24 * line.halfWidth))));
      for (let i = min; i <= max; i++) samples[i] += lorentzianAt(line, scale.ppmAt(PLOT_PADDING + i * step));
    }
    return {
      peak,
      first: Math.max(0, Math.floor(sampleAt(scale.xAt(lines.at(-1)!.ppm)))),
      last: Math.min(samples.length - 1, Math.ceil(sampleAt(scale.xAt(lines[0].ppm))))
    };
  });
  const maximum = samples.reduce((max, value) => Math.max(max, value), 0);
  return { samples, step, groups, maximum };
}

/** A rule value is an estimate whether or not its peak carries the `estimated` flag. */
export function isEstimate(peak: PlotPeak): boolean {
  return Boolean(peak.estimated) || peak.provenance === "rule";
}

export function plotPeakLabel(peak: PlotPeak, nucleus: Nucleus): string {
  const shift = `${isEstimate(peak) ? "≈" : ""}${peak.ppm.toFixed(nucleus === "1H" ? 2 : 1)}`;
  const parts = [peak.multiplicity, peak.nH ? `${peak.nH}H` : undefined, peak.nC && peak.nC > 1 ? `${peak.nC}C` : undefined].filter(Boolean);
  const lookup = peak.fallback && peak.provenance !== "rule";
  return `${shift}${parts.length ? ` (${parts.join(", ")})` : ""}${lookup ? " †" : ""}`;
}

export interface LaneLabel {
  text: string;
  left: number;
  top: number;
  width: number;
  fits: boolean;
  /** Peak centre and the top of its trace, for the leader tick between the label and the peak. */
  x: number;
  peakTop: number;
}

export function makeLanePlot(
  lane: ReturnType<typeof sampleLane>, nucleus: Nucleus, scale: ReturnType<typeof plotScale>,
  baseline: number, max: number, labelWidth: (text: string) => number,
  { traceHeight, laneTop }: { traceHeight: number; laneTop: number }
) {
  const yAt = (height: number) => baseline - height / max * traceHeight;
  const width = scale.innerWidth + 2 * PLOT_PADDING;
  const labels: LaneLabel[] = [];
  const ordered = [...lane.groups].sort((a, b) => scale.xAt(a.peak.ppm) - scale.xAt(b.peak.ppm));
  for (const { peak, first, last } of ordered) {
    const text = plotPeakLabel(peak, nucleus);
    const boxWidth = labelWidth(text) + 6;
    const x = scale.xAt(peak.ppm);
    const left = Math.max(2, Math.min(width - boxWidth - 2, x - boxWidth / 2));
    let height = 0;
    for (let i = first; i <= last; i++) height = Math.max(height, lane.samples[i]);
    const peakTop = yAt(height);
    let top = Math.floor(peakTop) - 4 - LABEL_HEIGHT;
    const overlaps = () => labels.some(label => label.fits && left < label.left + label.width &&
      left + boxWidth > label.left && Math.abs(top - label.top) < LABEL_HEIGHT);
    while (overlaps()) top -= LABEL_HEIGHT;
    labels.push({ text, left, top, width: boxWidth, fits: top >= laneTop + 1, x, peakTop });
  }
  return { ...lane, yAt, labels };
}
