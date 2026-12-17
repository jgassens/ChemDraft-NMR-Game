export interface SpectrumWindow {
  ppmMin: number;
  ppmMax: number;
}

export interface SpectrumPlot {
  left: number;
  width: number;
}

export interface PinchPositions {
  firstX: number;
  secondX: number;
}

export const MIN_PINCH_DISTANCE_PX = 12;
const EPSILON = 1e-9;

export function fullSpectrumWindow(axis: SpectrumWindow): SpectrumWindow {
  return { ppmMin: axis.ppmMin, ppmMax: axis.ppmMax };
}

export function isFullSpectrumWindow(window: SpectrumWindow, full: SpectrumWindow): boolean {
  return Math.abs(window.ppmMin - full.ppmMin) < EPSILON && Math.abs(window.ppmMax - full.ppmMax) < EPSILON;
}

export function clampSpectrumWindow(window: SpectrumWindow, full: SpectrumWindow, minSpan: number): SpectrumWindow {
  const fullSpan = full.ppmMax - full.ppmMin;
  if (!(fullSpan > 0) || !Number.isFinite(window.ppmMin) || !Number.isFinite(window.ppmMax)) return fullSpectrumWindow(full);
  const span = Math.max(Math.min(minSpan, fullSpan), Math.min(fullSpan, window.ppmMax - window.ppmMin));
  if (span >= fullSpan - EPSILON) return fullSpectrumWindow(full);
  const centre = (window.ppmMin + window.ppmMax) / 2;
  const ppmMin = Math.max(full.ppmMin, Math.min(full.ppmMax - span, centre - span / 2));
  return { ppmMin, ppmMax: ppmMin + span };
}

/** Positive offsets move the visible window towards higher ppm (a rightward drag on the reversed axis). */
export function panSpectrumWindow(window: SpectrumWindow, offsetPpm: number, full: SpectrumWindow, minSpan: number): SpectrumWindow {
  const current = clampSpectrumWindow(window, full, minSpan);
  return clampSpectrumWindow({ ppmMin: current.ppmMin + offsetPpm, ppmMax: current.ppmMax + offsetPpm }, full, minSpan);
}

/**
 * Zoom by `scale` (below one zooms in), keeping `anchorPpm` at `anchorRatio` of the plot measured from its
 * high-ppm left edge. Clamping at an edge or the closest zoom moves the anchor only as much as the limit requires.
 */
export function zoomSpectrumWindowAt(
  window: SpectrumWindow, anchorPpm: number, anchorRatio: number, scale: number,
  full: SpectrumWindow, minSpan: number
): SpectrumWindow {
  const current = clampSpectrumWindow(window, full, minSpan);
  if (!(scale > 0) || !Number.isFinite(scale)) return current;
  const fullSpan = full.ppmMax - full.ppmMin;
  const requestedSpan = (current.ppmMax - current.ppmMin) * scale;
  const span = Math.max(Math.min(minSpan, fullSpan), Math.min(fullSpan, requestedSpan));
  const ratio = Math.max(0, Math.min(1, anchorRatio));
  const ppmMax = anchorPpm + ratio * span;
  return clampSpectrumWindow({ ppmMin: ppmMax - span, ppmMax }, full, minSpan);
}

/** A two-finger transform. Both fingers keep their ppm except where the full-axis or closest-zoom limits clamp it. */
export function pinchSpectrumWindow(
  window: SpectrumWindow, before: PinchPositions, after: PinchPositions, plot: SpectrumPlot,
  full: SpectrumWindow, minSpan: number
): SpectrumWindow {
  const current = clampSpectrumWindow(window, full, minSpan);
  const oldDistance = Math.abs(before.secondX - before.firstX);
  const newDistance = Math.abs(after.secondX - after.firstX);
  if (!(plot.width > 0)) return current;
  const oldMid = (before.firstX + before.secondX) / 2;
  const newMid = (after.firstX + after.secondX) / 2;
  const oldSpan = current.ppmMax - current.ppmMin;
  if (oldDistance < MIN_PINCH_DISTANCE_PX || newDistance < MIN_PINCH_DISTANCE_PX) {
    return panSpectrumWindow(current, (newMid - oldMid) * oldSpan / plot.width, full, minSpan);
  }
  const anchorRatio = (oldMid - plot.left) / plot.width;
  const anchorPpm = current.ppmMax - anchorRatio * oldSpan;
  return zoomSpectrumWindowAt(current, anchorPpm, (newMid - plot.left) / plot.width, oldDistance / newDistance, full, minSpan);
}

/** Shift the window just enough to put `ppm` inside, with a small margin where the limits allow one. */
export function revealSpectrumPoint(window: SpectrumWindow, ppm: number, full: SpectrumWindow, minSpan: number, marginRatio = 0.08): SpectrumWindow {
  const current = clampSpectrumWindow(window, full, minSpan);
  const span = current.ppmMax - current.ppmMin;
  const margin = span * Math.max(0, Math.min(0.4, marginRatio));
  if (ppm < current.ppmMin) return panSpectrumWindow(current, ppm - current.ppmMin - margin, full, minSpan);
  if (ppm > current.ppmMax) return panSpectrumWindow(current, ppm - current.ppmMax + margin, full, minSpan);
  return current;
}

function nextGridStep(value: number): number {
  const exponent = Math.floor(Math.log10(value));
  const base = 10 ** exponent;
  const fraction = value / base;
  return (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * base;
}

/** A 1–2–5 grid with roughly 48 px between lines, made coarser if the labels would overlap. */
export function spectrumGridStep(window: SpectrumWindow, plotWidth: number, labelWidth: (step: number) => number): number {
  const span = window.ppmMax - window.ppmMin;
  if (!(span > 0) || !(plotWidth > 0)) return 1;
  let step = nextGridStep(span * 48 / plotWidth);
  for (let count = 0; count < 32 && plotWidth * step / span < labelWidth(step) + 4; count++) {
    step = nextGridStep(step * 1.01);
  }
  return step;
}

export function spectrumGridDecimals(step: number): number {
  if (step >= 1) return 0;
  return Math.min(6, Math.max(0, Math.ceil(-Math.log10(step) - EPSILON)));
}

export function formatSpectrumGridPpm(ppm: number, step: number): string {
  const decimals = spectrumGridDecimals(step);
  const rounded = Math.abs(ppm) < step / 1e6 ? 0 : ppm;
  return rounded.toFixed(decimals);
}
