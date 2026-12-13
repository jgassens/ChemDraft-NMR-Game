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
