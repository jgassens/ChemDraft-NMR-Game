// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderDrawBackdrop } from "./drawBackdrop";
import { fakeContext2d } from "./testContext2d";

function prompt(width: number, height: number, coarsePointer = false) {
  const recorder = fakeContext2d();
  const canvas = document.createElement("canvas");
  vi.spyOn(canvas, "getContext").mockReturnValue(recorder.context as never);
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
    left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({})
  });
  renderDrawBackdrop(canvas, true, { chiralCenters: [], diastereotopic: [] }, 0, { coarsePointer });
  return recorder.calls.filter(call => call.name === "fillText").map(call => ({
    text: String(call.args[0]), x: Number(call.args[1]), y: Number(call.args[2]),
    width: String(call.args[0]).length * 14 * 0.6
  }));
}

describe("the empty Draw prompt", () => {
  afterEach(() => vi.restoreAllMocks());

  it("wraps inside a narrow phone drawing surface", () => {
    const lines = prompt(220, 180);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.map(line => line.text).join(" ")).toBe("Click or drag anywhere here to start sketching your structure");
    for (const line of lines) {
      expect(line.x - line.width / 2).toBeGreaterThanOrEqual(12);
      expect(line.x + line.width / 2).toBeLessThanOrEqual(220 - 12);
      expect(line.y).toBeGreaterThan(0);
      expect(line.y).toBeLessThan(180);
    }
  });

  it("uses tap wording for a coarse primary pointer", () => {
    expect(prompt(900, 500, true).map(line => line.text).join(" ")).toBe("Tap or drag anywhere here to start sketching your structure");
    expect(prompt(900, 500).map(line => line.text).join(" ")).toBe("Click or drag anywhere here to start sketching your structure");
  });

  it("stays on one line where it already fits, at the original desktop height", () => {
    const lines = prompt(900, 500);
    expect(lines).toHaveLength(1);
    expect(lines[0].y).toBeCloseTo(232.32);
    expect(prompt(900, 180)[0].y).toBe(120);
  });
});
