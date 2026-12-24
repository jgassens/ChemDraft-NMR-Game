// @vitest-environment jsdom
/**
 * The spectra at another magnet field (options.ts): drawn from sticks rebuilt at the field, ¹H lines of the
 * same width in Hz, every stick sampled exactly above 400 MHz, and at 400 MHz exactly the drawing of before.
 */
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { carbonPeakToMultiplet } from "./carbonSpectrum";
import { multipletLabel, peakToMultiplet, type MarkMultiplet } from "./multiplets";
import { renderDualSpectra, spectrumGeometry, xAtPpm, type SpectrumView } from "./spectrumRenderer";
import { UNZOOMED_CALLS_GZIP_BASE64 } from "./spectrumRenderer.unzoomedBaseline";
import type { SpectrumWindow } from "./spectrumWindow";
import { fakeContext2d, type RecordedCall } from "./testContext2d";

const WIDTH = 900;
const HEIGHT = 315;
const BASE_Y = HEIGHT - 24;
const peak = (ppm: number, nH: number, multiplicity: string, atoms: number[]): MarkMultiplet =>
  peakToMultiplet({ ppm, nH, multiplicity, jHz: multiplicity === "s" ? [] : [7.1] } as Parameters<typeof peakToMultiplet>[0], "hose", atoms);
const PEAKS = [peak(4.12, 2, "q", [1]), peak(2.05, 3, "s", [5]), peak(1.26, 3, "t", [0])];

function draw(view: Partial<SpectrumView>): RecordedCall[] {
  const recorder = fakeContext2d();
  const canvas = document.createElement("canvas");
  vi.spyOn(canvas, "getContext").mockReturnValue(recorder.context as never);
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: WIDTH, height: HEIGHT, right: WIDTH, bottom: HEIGHT, x: 0, y: 0, toJSON: () => ({}) });
  renderDualSpectra(canvas, {
    target: PEAKS, predicted: PEAKS, targetEmptyText: "", predictedEmptyText: "", overlayAnimProgress: 0, glowPulsePhase: 0, hoverPpm: null,
    ...view
  });
  return recorder.calls;
}

/** The lower (predicted) trace's points as ppm and drawn height, CSS px. */
function lowerTrace(calls: RecordedCall[], window: SpectrumWindow = { ppmMin: 0, ppmMax: 12 }) {
  const start = calls.findIndex(call => call.name === "moveTo" && call.args[0] === 24 && call.args[1] === BASE_Y);
  const end = calls.findIndex((call, index) => index > start && call.name === "fill");
  const points = calls.slice(start + 1, end - 1).filter(call => call.name === "lineTo");
  const plotW = WIDTH - 48;
  return points.map(call => ({
    ppm: window.ppmMax - (Number(call.args[0]) - 24) / plotW * (window.ppmMax - window.ppmMin),
    x: Number(call.args[0]),
    height: BASE_Y - Number(call.args[1])
  }));
}

/** The exact sum of Lorentzians of half-width `gamma` over `sticks`. */
const exact = (sticks: readonly { ppm: number; intensity: number }[], gamma: number) => (ppm: number) =>
  sticks.reduce((sum, stick) => sum + stick.intensity * (gamma / Math.PI) / ((ppm - stick.ppm) ** 2 + gamma * gamma), 0);

describe("the spectra at a field strength", () => {
  afterEach(() => vi.restoreAllMocks());

  it("draws exactly the default drawing at 400 MHz, pinned to the recording", () => {
    const baseline = JSON.parse(gunzipSync(Buffer.from(UNZOOMED_CALLS_GZIP_BASE64, "base64")).toString("utf8"));
    expect(draw({ fieldMhz: 400 })).toEqual(baseline);
    for (const view of [
      { overlayAnimProgress: 1, assignments: PEAKS.map((_, multiplet) => ({ multiplet, label: `H${"abc"[multiplet]}`, color: "#2563eb", atoms: PEAKS[multiplet].atoms })) },
      { axisWindow: { ppmMin: 1, ppmMax: 1.5 } },
      { sharedAxis: true, hoverPpm: 2.05 },
      { nucleus: "13C" as const, target: [carbonPeakToMultiplet({ ppm: 170.2, nC: 1 }, "gnn")], predicted: [] }
    ]) {
      expect(draw({ ...view, fieldMhz: 400 })).toEqual(draw(view));
    }
  });

  it.each([100, 1000])("puts a triplet's outer lines 2J / field apart in both spectra at %i MHz", field => {
    const tripletPpm = 1.2;
    const triplet = [peak(tripletPpm, 3, "t", [0])];
    const window = { ppmMin: 1.05, ppmMax: 1.35 };
    for (const which of ["target", "predicted"] as const) {
      const calls = draw({ target: which === "target" ? triplet : [], predicted: which === "predicted" ? triplet : [], fieldMhz: field, axisWindow: window, overlayAnimProgress: which === "target" ? 1 : 0 });
      const trace = lowerTrace(calls, window);
      // The three tallest local maxima are the triplet's lines.
      const maxima = trace.filter((point, i) => i > 0 && i < trace.length - 1 && point.height > trace[i - 1].height && point.height >= trace[i + 1].height)
        .sort((a, b) => b.height - a.height).slice(0, 3).map(point => point.ppm).sort((a, b) => a - b);
      expect(maxima, which).toHaveLength(3);
      // At 100 MHz the wide lines overlap and pull the drawn maxima in by about 0.1%.
      expect(Math.abs((maxima[2] - maxima[0]) / (2 * 7.1 / field) - 1), which).toBeLessThan(0.005);
    }
  });

  it.each([[100], [400], [1000]])("draws a singlet %i MHz wide by its width in Hz (full width at half height 5.6 Hz / field)", field => {
    const singlet = [peak(2.0, 3, "s", [0])];
    const window = { ppmMin: 1.9, ppmMax: 2.1 };
    const trace = lowerTrace(draw({ target: [], predicted: singlet, fieldMhz: field, axisWindow: window }), window);
    const top = Math.max(...trace.map(point => point.height));
    const above = trace.filter(point => point.height >= top / 2);
    const fwhm = Math.max(...above.map(point => point.ppm)) - Math.min(...above.map(point => point.ppm));
    expect(fwhm / (2 * 0.0028 * 400 / field)).toBeGreaterThan(0.97);
    expect(fwhm / (2 * 0.0028 * 400 / field)).toBeLessThan(1.03);
  });

  it("draws a singlet's and a triplet's outer lines at their exact height in the full view at 1000 MHz, wherever they fall", () => {
    const geometry = spectrumGeometry(WIDTH, HEIGHT);
    const gamma = 0.0028 * 400 / 1000;
    // Shifts a quarter, a half and three quarters of the 0.0025 ppm grid apart.
    for (const offset of [0, 0.000625, 0.00125, 0.001875]) {
      const singlet = peak(2.0 + offset, 3, "s", [1]);
      const triplet = peakToMultiplet({ ppm: 1.2 + offset, nH: 3, multiplicity: "t", jHz: [7] }, "hose", [0]);
      // 7 Hz at 1000 MHz: the outer lines 0.007 ppm either side of the centre.
      const tripletSticks = [-0.007, 0, 0.007].map((delta, i) => ({ ppm: 1.2 + offset + delta, intensity: [0.75, 1.5, 0.75][i] }));
      const intensity = exact([{ ppm: singlet.shift, intensity: 3 }, ...tripletSticks], gamma);
      // The trace's true maximum is the singlet's centre: nothing else is within 100 widths of it.
      const scale = geometry.botTrackH * 0.82 / intensity(singlet.shift);
      const trace = lowerTrace(draw({ target: [], predicted: [singlet, triplet], fieldMhz: 1000 }));
      const heightAt = (ppm: number) => {
        const x = xAtPpm(ppm, WIDTH);
        return trace.reduce((best, point) => (Math.abs(point.x - x) < Math.abs(best.x - x) ? point : best)).height;
      };
      for (const ppm of [singlet.shift, tripletSticks[0].ppm, tripletSticks[2].ppm]) {
        const expected = intensity(ppm) * scale;
        expect(Math.abs(heightAt(ppm) - expected) / expected, `${offset} ${ppm}`).toBeLessThan(0.03);
      }
    }
  });

  it.each([
    ["the full view", undefined],
    ["a zoomed view", { ppmMin: 0, ppmMax: 6 }]
  ])("puts a 14 Hz doublet's label over its lines at 100 MHz, 0.070 ppm either side of the shift, in %s", (_, axisWindow) => {
    const doublet = peakToMultiplet({ ppm: 2.0, nH: 2, multiplicity: "d", jHz: [14] }, "hose", [0]);
    const window = axisWindow ?? { ppmMin: 0, ppmMax: 12 };
    const calls = draw({ target: [], predicted: [doublet], fieldMhz: 100, ...(axisWindow ? { axisWindow } : {}) });
    const top = Math.max(...lowerTrace(calls, window).filter(point => Math.abs(point.ppm - 2.0) < 0.1).map(point => point.height));
    const label = calls.find(call => call.name === "fillText" && call.args[0] === multipletLabel(doublet))!;
    expect(Number(label.args[2])).toBeCloseTo(BASE_Y - top - 5, 0);
  });

  it.each([[100], [400], [1000]])("puts a quartet's label above its highest line when zoomed to 1.6 ppm at %i MHz", field => {
    const quartet = peak(4.12, 2, "q", [1]);
    const window = { ppmMin: 3.3, ppmMax: 4.9 };
    const calls = draw({ target: [], predicted: [quartet], fieldMhz: field, axisWindow: window });
    const outer = 1.5 * 7.1 / field;
    const top = Math.max(...lowerTrace(calls, window).filter(point => Math.abs(point.ppm - 4.12) <= outer + 0.01).map(point => point.height));
    const label = calls.find(call => call.name === "fillText" && call.args[0] === multipletLabel(quartet))!;
    expect(Number(label.args[2])).toBeCloseTo(BASE_Y - top - 5, 0);
  });

  it("labels the peaks at every field on both nuclei, ¹³C drawn as at 400 MHz", () => {
    const labels = PEAKS.map(multipletLabel);
    for (const field of [100, 1000]) {
      const texts = draw({ fieldMhz: field }).filter(call => call.name === "fillText").map(call => String(call.args[0]));
      expect(labels.every(label => texts.filter(text => text === label).length === 2), `${field}`).toBe(true);
    }
    const carbons = [carbonPeakToMultiplet({ ppm: 170.2, nC: 1 }, "gnn"), carbonPeakToMultiplet({ ppm: 14.1, nC: 2 }, "gnn")];
    const carbonView = { nucleus: "13C" as const, target: carbons, predicted: carbons };
    const atDefault = draw(carbonView);
    expect(atDefault.filter(call => call.name === "fillText").map(call => String(call.args[0]))).toEqual(expect.arrayContaining(carbons.map(multipletLabel)));
    for (const field of [100, 1000]) expect(draw({ ...carbonView, fieldMhz: field })).toEqual(atDefault);
  });
});
