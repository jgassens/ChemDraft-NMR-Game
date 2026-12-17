// @vitest-environment jsdom
/**
 * The ¹³C spectrum (the ¹H | ¹³C toggle): a 220-0 ppm axis whose labels never touch, even at phone widths,
 * decoupled singlet lines labelled with their shift, and "Ca · 1C" pills once solved.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { carbonPeakToMultiplet } from "./carbonSpectrum";
import { multipletLabel, type MarkMultiplet } from "./multiplets";
import { renderDualSpectra, type SpectrumView } from "./spectrumRenderer";
import { fakeContext2d } from "./testContext2d";

const PEAKS: MarkMultiplet[] = [
  carbonPeakToMultiplet({ ppm: 171.1, nC: 1, estimated: true }, "rule", [3]),
  carbonPeakToMultiplet({ ppm: 128.5, nC: 2 }, "gnn", [1, 2]),
  carbonPeakToMultiplet({ ppm: 60.4, nC: 1 }, "gnn", [4]),
  carbonPeakToMultiplet({ ppm: 14.2, nC: 1 }, "hose", [0])
];

function draw(width: number, view: Partial<SpectrumView> = {}) {
  const recorder = fakeContext2d();
  const canvas = document.createElement("canvas");
  vi.spyOn(canvas, "getContext").mockReturnValue(recorder.context as never);
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width, height: 315, right: width, bottom: 315, x: 0, y: 0, toJSON: () => ({}) });
  renderDualSpectra(canvas, {
    nucleus: "13C", target: PEAKS, predicted: PEAKS, targetEmptyText: "", predictedEmptyText: "", overlayAnimProgress: 0, glowPulsePhase: 0, hoverPpm: null,
    ...view
  });
  return recorder.calls;
}

/** The axis labels (whole numbers at the bottom edge) with their x-extents. */
function axis(width: number) {
  return draw(width)
    .filter(call => call.name === "fillText" && /^\d+$/.test(String(call.args[0])) && call.args[2] === 315 - 8)
    .map(call => {
      const text = String(call.args[0]);
      const w = text.length * 10 * 0.6;
      return { text, x: Number(call.args[1]), left: Number(call.args[1]) - w / 2, right: Number(call.args[1]) + w / 2 };
    });
}

describe("the ¹³C spectrum", () => {
  afterEach(() => vi.restoreAllMocks());

  it("labels every 10 ppm from 0 to 220 on a wide canvas, 220 on the left", () => {
    const labels = axis(900);
    expect(labels.map(label => label.text)).toEqual(Array.from({ length: 23 }, (_, line) => String(line * 10)));
    expect(labels.find(label => label.text === "220")!.x).toBeCloseTo(24);
    expect(labels.find(label => label.text === "0")!.x).toBeCloseTo(900 - 24);
  });

  it("never lets two labels touch on a phone-width canvas", () => {
    for (const width of [375, 320, 240]) {
      const labels = axis(width).sort((a, b) => a.left - b.left);
      expect(labels.length, `${width}`).toBeGreaterThan(3);
      expect(labels.length, `${width}`).toBeLessThan(23);
      for (let i = 1; i < labels.length; i++) expect(labels[i].left, `${width}: ${labels[i - 1].text} ${labels[i].text}`).toBeGreaterThan(labels[i - 1].right);
    }
  });

  it("does not coarsen a phone's 10 ppm grid when the window first narrows", () => {
    const drawn = draw(360, { axisWindow: { ppmMin: 0, ppmMax: 219.9 } });
    const xs = drawn.flatMap((call, index) => call.name === "moveTo" && call.args[1] === 10 &&
      drawn[index + 1]?.name === "lineTo" && drawn[index + 1].args[1] === 293 ? [Number(call.args[0])] : []).sort((a, b) => a - b);
    const gaps = xs.slice(1).map((x, index) => x - xs[index]);
    expect(Math.min(...gaps)).toBeCloseTo((360 - 48) * 10 / 219.9, 8);
  });

  it("keeps zoomed phone labels on their own grid lines while the window slides", () => {
    const labels = (axisWindow: { ppmMin: number; ppmMax: number }) => draw(360, { axisWindow })
      .filter(call => call.name === "fillText" && call.args[2] === 315 - 8 && /^\d+$/.test(String(call.args[0])))
      .map(call => String(call.args[0]));
    const initial = labels({ ppmMin: 0, ppmMax: 219.9 });
    const slid = labels({ ppmMin: 10, ppmMax: 220 });
    expect(initial.length).toBeGreaterThan(3);
    expect(slid).toEqual(initial);
    for (const label of slid) expect(Number(label) % 20).toBe(0);
  });

  it("labels each line with its shift (≈ on a rule estimate) on both traces", () => {
    const texts = draw(375).filter(call => call.name === "fillText").map(call => String(call.args[0]));
    expect(PEAKS.map(multipletLabel)).toEqual(["≈171.1", "128.5 (2C)", "60.4", "14.2"]);
    for (const label of PEAKS.map(multipletLabel)) expect(texts.filter(text => text === label)).toHaveLength(2);
  });

  it("shares the phone axis without duplicating colliding predicted labels", () => {
    const texts = draw(375, { sharedAxis: true }).filter(call => call.name === "fillText").map(call => String(call.args[0]));
    for (const label of PEAKS.map(multipletLabel)) expect(texts.filter(text => text === label)).toHaveLength(1);
  });

  it("draws the 2C line twice as tall as a 1C line", () => {
    const calls = draw(900);
    // The first trace drawn is the prediction (lower track): its lineTo points from the baseline.
    const start = calls.findIndex(call => call.name === "moveTo" && call.args[1] === 315 - 24);
    const points = calls.slice(start + 1, start + 1 + 4800).map(call => call.args as number[]);
    const heightAt = (ppm: number) => {
      const x = 24 + ((220 - ppm) / 220) * (900 - 48);
      return Math.max(...points.filter(([px]) => Math.abs(px - x) < 2).map(([, py]) => 315 - 24 - py));
    };
    expect(heightAt(128.5) / heightAt(60.4)).toBeGreaterThan(1.9);
    expect(heightAt(128.5) / heightAt(60.4)).toBeLessThan(2.1);
  });

  it("puts 'Ca · 1C' pills, with no multiplicity or H count, over the solved peaks", () => {
    const assignments = PEAKS.map((peak, multiplet) => ({ multiplet, label: `C${"abcd"[multiplet]}`, color: "#2563eb", atoms: peak.atoms }));
    const texts = draw(900, { overlayAnimProgress: 1, assignments }).filter(call => call.name === "fillText").map(call => String(call.args[0]));
    expect(texts.filter(text => /^≈?C[a-d] · /.test(text)).sort()).toEqual(["Cb · 2C", "Cc · 1C", "Cd · 1C", "≈Ca · 1C"]);
  });

  it("keeps the rule estimate marked on its pill at phone width, where the shift labels give way to the pills", () => {
    const assignments = PEAKS.map((peak, multiplet) => ({ multiplet, label: `C${"abcd"[multiplet]}`, color: "#2563eb", atoms: peak.atoms }));
    const texts = draw(375, { overlayAnimProgress: 1, assignments }).filter(call => call.name === "fillText").map(call => String(call.args[0]));
    // Solved: the merged trace's shift labels (≈171.1 among them) are hidden, so the pill is the one marking left.
    expect(texts).not.toContain("≈171.1");
    expect(texts).toContain("≈Ca · 1C");
    expect(texts.filter(text => text.includes("≈"))).toEqual(["≈Ca · 1C"]);
  });

  /** The shift labels drawn (centre x, width at the 0.6 em stand-in), for the peaks given. */
  const shiftLabels = (width: number, peaks: MarkMultiplet[]) => {
    const texts = new Set(peaks.map(multipletLabel));
    return draw(width, { target: peaks, predicted: [] })
      .filter(call => call.name === "fillText" && texts.has(String(call.args[0])))
      .map(call => {
        const w = String(call.args[0]).length * 10 * 0.6;
        return { text: String(call.args[0]), left: Number(call.args[1]) - w / 2, right: Number(call.args[1]) + w / 2 };
      })
      .sort((a, b) => a.left - b.left);
  };

  it("never lets three close shift labels (130, 129, 128 ppm) overlap at phone width", () => {
    const close = [130, 129, 128].map(ppm => carbonPeakToMultiplet({ ppm, nC: 1 }, "gnn"));
    for (const width of [375, 320]) {
      const labels = shiftLabels(width, close);
      expect(labels.map(label => label.text).sort(), `${width}`).toEqual(["128.0", "129.0", "130.0"]);
      for (let i = 1; i < labels.length; i++) expect(labels[i].left, `${width}: ${labels[i - 1].text} ${labels[i].text}`).toBeGreaterThanOrEqual(labels[i - 1].right);
      for (const label of labels) {
        expect(label.left).toBeGreaterThanOrEqual(24);
        expect(label.right).toBeLessThanOrEqual(width - 24);
      }
    }
  });

  it("leaves out labels rather than overlapping them when a crowded spectrum cannot fit them all", () => {
    const crowded = Array.from({ length: 14 }, (_, i) => carbonPeakToMultiplet({ ppm: 140 - i * 0.7, nC: 1 + (i % 2) }, "gnn"));
    const labels = shiftLabels(375, crowded);
    expect(labels.length).toBeGreaterThan(1);
    expect(labels.length).toBeLessThan(14);
    for (let i = 1; i < labels.length; i++) expect(labels[i].left).toBeGreaterThanOrEqual(labels[i - 1].right);
  });

  it("keeps both loading messages readable when they meet once solved (a ¹H | ¹³C switch with slow predictions)", () => {
    const loading = (view: Partial<SpectrumView>) => draw(375, { target: [], predicted: [], overlayAnimProgress: 1, ...view })
      .filter(call => call.name === "fillText" && /\.\.\.$/.test(String(call.args[0])))
      .map(call => ({ text: String(call.args[0]), y: Number(call.args[2]) }));
    const both = loading({ targetEmptyText: "Loading target spectrum...", predictedEmptyText: "Predicting ¹³C NMR..." });
    expect(both.map(entry => entry.text).sort()).toEqual(["Loading target spectrum...", "Predicting ¹³C NMR..."]);
    expect(Math.abs(both[0].y - both[1].y)).toBeGreaterThanOrEqual(13);
    // The target's message sits above the prediction's, still below the divider.
    const target = both.find(entry => entry.text.startsWith("Loading"))!;
    const predicted = both.find(entry => entry.text.startsWith("Predicting"))!;
    expect(target.y).toBeLessThan(predicted.y);
    // The same message is written once.
    expect(loading({ targetEmptyText: "Same...", predictedEmptyText: "Same..." })).toHaveLength(1);
    // Before the merge, each track keeps its own message where it was.
    const apart = loading({ overlayAnimProgress: 0, targetEmptyText: "Loading target spectrum...", predictedEmptyText: "Predicting ¹³C NMR..." });
    expect(Math.abs(apart[0].y - apart[1].y)).toBeGreaterThan(50);
  });
});
