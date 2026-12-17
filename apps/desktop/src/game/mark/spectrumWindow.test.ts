import { describe, expect, it } from "vitest";
import {
  clampSpectrumWindow, formatSpectrumGridPpm, fullSpectrumWindow, isFullSpectrumWindow, MIN_PINCH_DISTANCE_PX,
  panSpectrumWindow, pinchSpectrumWindow, revealSpectrumPoint, spectrumGridDecimals, spectrumGridStep,
  zoomSpectrumWindowAt, type SpectrumWindow
} from "./spectrumWindow";

const FULL = { ppmMin: 0, ppmMax: 12 };
const zoomed = { ppmMin: 2, ppmMax: 6 };
const span = (window: SpectrumWindow) => window.ppmMax - window.ppmMin;

describe("spectrum window arithmetic", () => {
  it("clamps the span and both ends to the full axis", () => {
    expect(clampSpectrumWindow({ ppmMin: -3, ppmMax: 20 }, FULL, 0.5)).toEqual(FULL);
    expect(clampSpectrumWindow({ ppmMin: -2, ppmMax: 1 }, FULL, 0.5)).toEqual({ ppmMin: 0, ppmMax: 3 });
    expect(clampSpectrumWindow({ ppmMin: 10, ppmMax: 14 }, FULL, 0.5)).toEqual({ ppmMin: 8, ppmMax: 12 });
    expect(span(clampSpectrumWindow({ ppmMin: 4, ppmMax: 4.1 }, FULL, 0.5))).toBe(0.5);
    expect(clampSpectrumWindow({ ppmMin: Number.NaN, ppmMax: 2 }, FULL, 0.5)).toEqual(FULL);
  });

  it("pans without changing the span and stops at either end", () => {
    expect(panSpectrumWindow(zoomed, 1.25, FULL, 0.5)).toEqual({ ppmMin: 3.25, ppmMax: 7.25 });
    expect(panSpectrumWindow(zoomed, -20, FULL, 0.5)).toEqual({ ppmMin: 0, ppmMax: 4 });
    expect(panSpectrumWindow(zoomed, 20, FULL, 0.5)).toEqual({ ppmMin: 8, ppmMax: 12 });
    expect(panSpectrumWindow(FULL, 2, FULL, 0.5)).toEqual(FULL);
  });

  it("zooms about the ppm under a point", () => {
    const result = zoomSpectrumWindowAt(zoomed, 4, 0.5, 0.5, FULL, 0.5);
    expect(result).toEqual({ ppmMin: 3, ppmMax: 5 });
    expect(result.ppmMax - (result.ppmMax - result.ppmMin) * 0.5).toBe(4);
    const closest = zoomSpectrumWindowAt({ ppmMin: 3.75, ppmMax: 4.25 }, 4, 0.25, 0.01, FULL, 0.5);
    expect(span(closest)).toBeCloseTo(0.5);
    expect(closest.ppmMax - span(closest) * 0.25).toBeCloseTo(4);
  });

  it("keeps both fingers over their ppm through a pinch and pans with their midpoint", () => {
    const plot = { left: 24, width: 800 };
    const before = { firstX: 224, secondX: 624 };
    const ppmAt = (window: SpectrumWindow, x: number) => window.ppmMax - (x - plot.left) / plot.width * span(window);
    const oldFirst = ppmAt(zoomed, before.firstX);
    const oldSecond = ppmAt(zoomed, before.secondX);
    const after = { firstX: 124, secondX: 724 };
    const result = pinchSpectrumWindow(zoomed, before, after, plot, FULL, 0.5);
    expect(span(result)).toBeCloseTo(8 / 3);
    expect(ppmAt(result, after.firstX)).toBeCloseTo(oldFirst);
    expect(ppmAt(result, after.secondX)).toBeCloseTo(oldSecond);

    const panned = pinchSpectrumWindow(zoomed, before, { firstX: 274, secondX: 674 }, plot, FULL, 0.5);
    expect(panned).toEqual({ ppmMin: 2.25, ppmMax: 6.25 });
  });

  it("ignores fingers that are too close and clamps a pinch at the closest zoom", () => {
    const plot = { left: 0, width: 800 };
    const before = { firstX: 300, secondX: 500 };
    expect(pinchSpectrumWindow(zoomed, before, { firstX: 399, secondX: 401 }, plot, FULL, 0.5)).toEqual(zoomed);
    const closePositions = { firstX: 400, secondX: 400 + MIN_PINCH_DISTANCE_PX - 0.1 };
    const closeMid = (closePositions.firstX + closePositions.secondX) / 2;
    expect(pinchSpectrumWindow(zoomed, closePositions, { firstX: closeMid - 200, secondX: closeMid + 200 }, plot, FULL, 0.5)).toEqual(zoomed);
    const close = pinchSpectrumWindow({ ppmMin: 3, ppmMax: 4 }, { firstX: 390, secondX: 410 }, { firstX: 100, secondX: 700 }, plot, FULL, 0.5);
    expect(span(close)).toBeCloseTo(0.5);
    expect(close.ppmMin).toBeGreaterThanOrEqual(0);
    expect(close.ppmMax).toBeLessThanOrEqual(12);
  });

  it("reveals a keyboard-selected peak just inside the window", () => {
    const low = revealSpectrumPoint({ ppmMin: 4, ppmMax: 6 }, 1, FULL, 0.5);
    expect(low.ppmMin).toBeCloseTo(0.84);
    expect(low.ppmMax).toBeCloseTo(2.84);
    const high = revealSpectrumPoint({ ppmMin: 4, ppmMax: 6 }, 9, FULL, 0.5);
    expect(high.ppmMin).toBeCloseTo(7.16);
    expect(high.ppmMax).toBeCloseTo(9.16);
    expect(revealSpectrumPoint(zoomed, 3, FULL, 0.5)).toEqual(zoomed);
    expect(isFullSpectrumWindow(fullSpectrumWindow(FULL), FULL)).toBe(true);
  });
});

describe("spectrum grid steps", () => {
  it("uses finer 1–2–5 steps as the window narrows", () => {
    const width = (step: number) => String(step).length * 6;
    const full = spectrumGridStep(FULL, 852, width);
    const fine = spectrumGridStep({ ppmMin: 3, ppmMax: 4 }, 852, width);
    const finest = spectrumGridStep({ ppmMin: 3, ppmMax: 3.5 }, 852, width);
    expect(full).toBe(1);
    expect(fine).toBe(0.1);
    expect(finest).toBe(0.05);
    expect(Math.log10(fine / finest)).toBeCloseTo(Math.log10(2));
  });

  it("coarsens the grid until its labels cannot overlap", () => {
    const step = spectrumGridStep({ ppmMin: 0, ppmMax: 12 }, 112, () => 24);
    expect(112 * step / 12).toBeGreaterThanOrEqual(28);
    expect([1, 2, 5].map(value => value * 10 ** Math.floor(Math.log10(step)))).toContain(step);
  });

  it("writes only the decimals the step needs", () => {
    expect(spectrumGridDecimals(1)).toBe(0);
    expect(spectrumGridDecimals(0.2)).toBe(1);
    expect(spectrumGridDecimals(0.05)).toBe(2);
    expect(formatSpectrumGridPpm(3.5, 0.05)).toBe("3.50");
    expect(formatSpectrumGridPpm(3.5, 0.2)).toBe("3.5");
    expect(formatSpectrumGridPpm(0, 0.1)).toBe("0.0");
  });
});
