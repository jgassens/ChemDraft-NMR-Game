// @vitest-environment jsdom
/**
 * The solved spectrum's peak labels: his v17.7 hides the predicted trace's labels once the assignment pills
 * replace them, and keeps them when the letters are withheld (no pills are drawn).
 */
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { multipletLabel, peakToMultiplet, type MarkMultiplet } from "./multiplets";
import { PAD_LEFT, PAD_RIGHT, renderDualSpectra, sharedAxisGeometry, spectrumGeometry, xAtPpm, type SpectrumView } from "./spectrumRenderer";
import { UNZOOMED_CALLS_GZIP_BASE64 } from "./spectrumRenderer.unzoomedBaseline";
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

  it("keeps the target's own labels after a solve when no assignment pills replace them", () => {
    const texts = draw({ sharedAxis: true, predicted: [], assignments: PEAKS.map(() => null) });
    expect(texts.filter(text => LABELS.includes(text)).sort()).toEqual([...LABELS].sort());
  });

  it.each([[375, 180], [326, 244]])("puts the join hint above all target labels and peaks at %i x %i", (width, height) => {
    const recorder = fakeContext2d();
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "getContext").mockReturnValue(recorder.context as never);
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}) });
    renderDualSpectra(canvas, {
      target: PEAKS, predicted: [], targetEmptyText: "", predictedEmptyText: "Join fragments to see the predicted spectrum",
      overlayAnimProgress: 0, glowPulsePhase: 0, hoverPpm: null, sharedAxis: true
    });
    const hint = recorder.calls.find(call => call.name === "fillText" && call.args[0] === "Join fragments to see the predicted spectrum")!;
    expect(hint.args[2]).toBe(16);
    const geometry = sharedAxisGeometry(height, 0, 1);
    expect(geometry.topY).toBe(28);
    for (const call of recorder.calls) {
      if (call.name === "fillText" && LABELS.includes(String(call.args[0]))) {
        expect(Number(call.args[2]) - 10).toBeGreaterThanOrEqual(18);
      }
      if (call.name === "lineTo" && Number(call.args[1]) < height - 24) {
        expect(Number(call.args[1])).toBeGreaterThanOrEqual(geometry.topY);
      }
    }
  });

  it("scales the solved shared plot below the structure-card region", () => {
    const height = 244;
    const geometry = sharedAxisGeometry(height, 1, 0);
    const card = spectrumGeometry(326, height, 1);
    expect(geometry.topY).toBe(card.midY + 4);
    expect(geometry.traceHeight).toBeGreaterThan(0);
    expect(geometry.bottomBaseY - geometry.topY).toBeLessThanOrEqual(height - card.midY - 28);
  });

  it("keeps the traces at full height when the structure card is not drawn", () => {
    const height = 120;
    const recorder = fakeContext2d();
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "getContext").mockReturnValue(recorder.context as never);
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 326, height, right: 326, bottom: height, x: 0, y: 0, toJSON: () => ({}) });
    renderDualSpectra(canvas, {
      target: PEAKS, predicted: PEAKS, targetEmptyText: "", predictedEmptyText: "", overlayAnimProgress: 1,
      expandAnimProgress: 1, structureCardDrawn: false, glowPulsePhase: 0, hoverPpm: null, sharedAxis: true
    });
    const expected = fakeContext2d();
    const baseline = document.createElement("canvas");
    vi.spyOn(baseline, "getContext").mockReturnValue(expected.context as never);
    vi.spyOn(baseline, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 326, height, right: 326, bottom: height, x: 0, y: 0, toJSON: () => ({}) });
    renderDualSpectra(baseline, {
      target: PEAKS, predicted: PEAKS, targetEmptyText: "", predictedEmptyText: "", overlayAnimProgress: 1,
      expandAnimProgress: 0, glowPulsePhase: 0, hoverPpm: null, sharedAxis: true
    });
    expect(recorder.calls).toEqual(expected.calls);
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

describe("spectrum zoom rendering", () => {
  afterEach(() => vi.restoreAllMocks());

  function draw(view: Partial<SpectrumView>, width = 900) {
    const recorder = fakeContext2d();
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "getContext").mockReturnValue(recorder.context as never);
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width, height: 315, right: width, bottom: 315, x: 0, y: 0, toJSON: () => ({}) });
    const hits = renderDualSpectra(canvas, {
      target: PEAKS, predicted: PEAKS, targetEmptyText: "", predictedEmptyText: "", overlayAnimProgress: 0,
      glowPulsePhase: 0, hoverPpm: null, ...view
    });
    return { calls: recorder.calls, hits };
  }

  const calls = (view: Partial<SpectrumView>, width = 900) => draw(view, width).calls;

  it("keeps every unzoomed drawing call identical to the recording from commit 0df8747", () => {
    const baseline = JSON.parse(gunzipSync(Buffer.from(UNZOOMED_CALLS_GZIP_BASE64, "base64")).toString("utf8"));
    expect(calls({})).toEqual(baseline);
    expect(calls({ axisWindow: { ppmMin: 0, ppmMax: 12 } })).toEqual(baseline);
  });

  it("keeps a multiplet's height constant at several zooms, normalized by the whole spectrum", () => {
    const multiplet = peak(2.05, 3, "q", [1]);
    const tallerOutside = peak(8, 6, "s", [2]);
    const heights = [
      { ppmMin: 1, ppmMax: 5 },
      { ppmMin: 1.8, ppmMax: 2.3 },
      { ppmMin: 1.9, ppmMax: 2.2 }
    ].map(axisWindow => {
      const drawn = calls({ target: [multiplet, tallerOutside], predicted: [multiplet, tallerOutside], axisWindow });
      const start = drawn.findIndex(call => call.name === "moveTo" && call.args[0] === 24 && call.args[1] === 291);
      const end = drawn.findIndex((call, index) => index > start && call.name === "fill");
      return Math.max(...drawn.slice(start, end).filter(call => call.name === "lineTo").map(call => 291 - Number(call.args[1])));
    });
    expect(heights[0]).toBeGreaterThan(0);
    expect(heights[1]).toBeCloseTo(heights[0], 8);
    expect(heights[2]).toBeCloseTo(heights[0], 8);
  });

  it("normalizes by the true whole-trace maximum between overlapping sticks at every zoom", () => {
    const overlapping = [peak(7.999, 3, "s", [1]), peak(8.001, 3, "s", [2])];
    const gamma = 0.0028;
    const intensityAt = (ppm: number) => overlapping.reduce((sum, multiplet) => {
      const diff = ppm - multiplet.sticks[0].ppm;
      return sum + 3 * (gamma / Math.PI) / (diff * diff + gamma * gamma);
    }, 0);
    const trueMaximum = intensityAt(8);
    const expectedHeight = intensityAt(7.999) / trueMaximum * spectrumGeometry(900, 315).botTrackH * 0.82;
    for (const axisWindow of [{ ppmMin: 1, ppmMax: 10 }, { ppmMin: 7.9, ppmMax: 8.11 }]) {
      const drawn = calls({ target: [], predicted: overlapping, axisWindow });
      const x = xAtPpm(7.999, 900, axisWindow);
      const point = drawn.find(call => call.name === "lineTo" && Math.abs(Number(call.args[0]) - x) < 1e-8)!;
      expect(291 - Number(point.args[1])).toBeCloseTo(expectedHeight, 8);
    }
  });

  it("does not visibly change peak heights between full and slightly zoomed windows", () => {
    const height = (axisWindow?: SpectrumView["axisWindow"]) => {
      const drawn = calls({ axisWindow });
      const start = drawn.findIndex(call => call.name === "moveTo" && call.args[0] === 24 && call.args[1] === 291);
      const end = drawn.findIndex((call, index) => index > start && call.name === "fill");
      return Math.max(...drawn.slice(start, end).filter(call => call.name === "lineTo").map(call => 291 - Number(call.args[1])));
    };
    expect(Math.abs(height({ ppmMin: 0, ppmMax: 11.99 }) - height())).toBeLessThan(0.5);
  });

  it("omits off-window shift labels and returns only their visible pills' actual hit boxes", () => {
    const assignments = PEAKS.map((_, multiplet) => ({ multiplet, label: `H${"abc"[multiplet]}`, color: "#2563eb", atoms: PEAKS[multiplet].atoms }));
    const { calls: drawn, hits } = draw({ assignments, overlayAnimProgress: 1, axisWindow: { ppmMin: 1.5, ppmMax: 3 } });
    const texts = drawn.filter(call => call.name === "fillText").map(call => String(call.args[0]));
    expect(texts).toContain("Hb · 3H (s)");
    expect(texts).not.toContain("Ha · 2H (q)");
    expect(texts).not.toContain("Hc · 3H (t)");
    expect(hits.peaks.map(hit => hit.multiplet)).toEqual([1]);
    const box = hits.peaks[0].box;
    expect(box.x).toBeGreaterThanOrEqual(PAD_LEFT);
    expect(box.x + box.w).toBeLessThanOrEqual(900 - PAD_RIGHT);
    expect(drawn.some(call => call.name === "roundRect" &&
      call.args[0] === box.x && call.args[1] === box.y && call.args[2] === box.w && call.args[3] === box.h)).toBe(true);
  });

  it("does not coarsen a phone's 1 ppm grid when the window first narrows", () => {
    const drawn = calls({ axisWindow: { ppmMin: 0, ppmMax: 11.99 } }, 360);
    const xs = drawn.flatMap((call, index) => call.name === "moveTo" && call.args[1] === 10 &&
      drawn[index + 1]?.name === "lineTo" && drawn[index + 1].args[1] === 293 ? [Number(call.args[0])] : []).sort((a, b) => a - b);
    const gaps = xs.slice(1).map((x, index) => x - xs[index]);
    expect(Math.min(...gaps)).toBeCloseTo((360 - 48) / 11.99, 8);
  });

  it("keeps zoomed axis labels inside the plot and non-overlapping", () => {
    const labels = calls({ axisWindow: { ppmMin: 1.005, ppmMax: 2.005 } })
      .filter(call => call.name === "fillText" && call.args[2] === 307 && /^\d+(?:\.\d+)?$/.test(String(call.args[0])))
      .map(call => {
        const width = String(call.args[0]).length * 6;
        return { left: Number(call.args[1]) - width / 2, right: Number(call.args[1]) + width / 2 };
      })
      .sort((a, b) => a.left - b.left);
    expect(labels.length).toBeGreaterThan(2);
    for (const [index, label] of labels.entries()) {
      expect(label.left).toBeGreaterThanOrEqual(24);
      expect(label.right).toBeLessThanOrEqual(876);
      if (index > 0) expect(label.left).toBeGreaterThanOrEqual(labels[index - 1].right + 4);
    }
  });
});
