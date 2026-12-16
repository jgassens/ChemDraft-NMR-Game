// @vitest-environment jsdom
/**
 * The solved spectrum's peak labels: his v17.7 hides the predicted trace's labels once the assignment pills
 * replace them, and keeps them when the letters are withheld (no pills are drawn).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { multipletLabel, peakToMultiplet, type MarkMultiplet } from "./multiplets";
import { renderDualSpectra, type SpectrumView } from "./spectrumRenderer";
import { fakeContext2d } from "./testContext2d";

const peak = (ppm: number, nH: number, multiplicity: string, atoms: number[]): MarkMultiplet =>
  peakToMultiplet({ ppm, nH, multiplicity, jHz: multiplicity === "s" ? [] : [7.1] } as Parameters<typeof peakToMultiplet>[0], "hose", atoms);

const PEAKS = [peak(4.12, 2, "q", [1]), peak(2.05, 3, "s", [5]), peak(1.26, 3, "t", [0])];
const LABELS = PEAKS.map(multipletLabel);

function draw(view: Partial<SpectrumView>) {
  const recorder = fakeContext2d();
  const canvas = document.createElement("canvas");
  vi.spyOn(canvas, "getContext").mockReturnValue(recorder.context as never);
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 900, height: 315, right: 900, bottom: 315, x: 0, y: 0, toJSON: () => ({}) });
  renderDualSpectra(canvas, {
    target: PEAKS, predicted: PEAKS, targetEmptyText: "", predictedEmptyText: "", overlayAnimProgress: 1, glowPulsePhase: 0, hoverPpm: null,
    ...view
  });
  return recorder.calls.filter(call => call.name === "fillText").map(call => String(call.args[0]));
}

describe("the solved spectrum's peak labels", () => {
  afterEach(() => vi.restoreAllMocks());

  it("hides the predicted labels once the pills replace them", () => {
    const assignments = PEAKS.map((_, multiplet) => ({ multiplet, label: `H${"abc"[multiplet]}`, color: "#2563eb", atoms: PEAKS[multiplet].atoms }));
    const texts = draw({ assignments });
    expect(texts.filter(text => LABELS.includes(text))).toEqual([]);
    expect(texts.some(text => text.startsWith("Ha · "))).toBe(true);
  });

  it("keeps them when the letters are withheld and no pill is drawn", () => {
    for (const assignments of [undefined, PEAKS.map(() => null)]) {
      const texts = draw({ assignments });
      expect(texts.filter(text => LABELS.includes(text)).sort()).toEqual([...LABELS].sort());
      expect(texts.some(text => / · \d+H \(/.test(text))).toBe(false);
    }
  });

  it("shows them before the merge as before", () => {
    const texts = draw({ overlayAnimProgress: 0 });
    // Both traces are labelled before the merge.
    expect(texts.filter(text => LABELS.includes(text))).toHaveLength(2 * LABELS.length);
  });
});

describe("the phone shared-axis spectrum", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps the target labels and omits predicted labels at the same shifts", () => {
    const texts = draw({ sharedAxis: true, overlayAnimProgress: 0 });
    expect(texts.filter(text => LABELS.includes(text)).sort()).toEqual([...LABELS].sort());
  });

  it("keeps a predicted label that does not meet a target label", () => {
    const predicted = [peak(8.5, 1, "s", [8])];
    const predictedLabel = multipletLabel(predicted[0]);
    const texts = draw({ sharedAxis: true, overlayAnimProgress: 0, predicted });
    expect(texts.filter(text => LABELS.includes(text))).toHaveLength(LABELS.length);
    expect(texts).toContain(predictedLabel);
  });

  it("uses one baseline and no stacked-track divider", () => {
    const recorder = fakeContext2d();
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "getContext").mockReturnValue(recorder.context as never);
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 375, height: 180, right: 375, bottom: 180, x: 0, y: 0, toJSON: () => ({}) });
    renderDualSpectra(canvas, {
      target: PEAKS, predicted: PEAKS, targetEmptyText: "", predictedEmptyText: "", overlayAnimProgress: 0,
      glowPulsePhase: 0, hoverPpm: null, sharedAxis: true
    });
    expect(recorder.calls.filter(call => call.name === "moveTo" && call.args[0] === 24 && call.args[1] === 156)).toHaveLength(2);
    expect(recorder.calls.some(call => call.name === "moveTo" && call.args[0] === 24 && call.args[1] === 180 * 0.48)).toBe(false);
  });
});

describe("the ppm axis labels", () => {
  afterEach(() => vi.restoreAllMocks());

  /** The axis labels (a whole number at the bottom edge) with their x-extents, at a canvas `width` CSS px wide. */
  function axis(width: number) {
    const recorder = fakeContext2d();
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "getContext").mockReturnValue(recorder.context as never);
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width, height: 315, right: width, bottom: 315, x: 0, y: 0, toJSON: () => ({}) });
    renderDualSpectra(canvas, {
      target: PEAKS, predicted: PEAKS, targetEmptyText: "", predictedEmptyText: "", overlayAnimProgress: 0, glowPulsePhase: 0, hoverPpm: null
    });
    return recorder.calls
      .filter(call => call.name === "fillText" && /^\d+$/.test(String(call.args[0])) && call.args[2] === 315 - 8)
      .map(call => {
        const text = String(call.args[0]);
        const w = text.length * 10 * 0.6;
        return { text, left: Number(call.args[1]) - w / 2, right: Number(call.args[1]) + w / 2 };
      });
  }

  it("labels every ppm, as whole numbers, on a wide canvas", () => {
    expect(axis(900).map(label => label.text)).toEqual(Array.from({ length: 13 }, (_, ppm) => String(ppm)));
  });

  it("never lets two labels touch on a phone-width canvas", () => {
    // Whole numbers still fit one per ppm at 375 px; the narrower canvases thin them out.
    for (const width of [375, 240, 200, 160]) {
      const labels = axis(width).sort((a, b) => a.left - b.left);
      expect(labels.length, `${width}`).toBeGreaterThan(2);
      if (width <= 200) expect(labels.length, `${width}`).toBeLessThan(13);
      for (let i = 1; i < labels.length; i++) expect(labels[i].left, `${width}: ${labels[i - 1].text} ${labels[i].text}`).toBeGreaterThan(labels[i - 1].right);
    }
  });
});
