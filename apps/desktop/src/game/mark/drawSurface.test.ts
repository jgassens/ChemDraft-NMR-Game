/**
 * uncoveredBox (drawSurface.ts): the part of Draw's view nothing covers, where the Fragments structure is
 * centred (fragmentCarry.ts).
 */
import { describe, expect, it } from "vitest";
import { uncoveredBox } from "./drawSurface";

const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });

describe("uncoveredBox", () => {
  it("keeps the strip above a bottom-docked panel (Mark's spectrum at 1024 x 600)", () => {
    // The editor below the header (y 52-600), the spectrum panel 12 px in from the sides and the bottom.
    expect(uncoveredBox(box(0, 52, 1024, 600), [box(12, 273, 1012, 588)])).toEqual(box(0, 52, 1024, 273));
  });

  it("keeps the view when nothing overlaps it", () => {
    expect(uncoveredBox(box(0, 0, 400, 300), [])).toEqual(box(0, 0, 400, 300));
    expect(uncoveredBox(box(0, 0, 400, 300), [box(0, 300, 400, 500)])).toEqual(box(0, 0, 400, 300));
    expect(uncoveredBox(box(0, 0, 400, 300), [box(0, 0, 0, 0)])).toEqual(box(0, 0, 400, 300));
  });

  it("takes the largest uncovered strip beside a cover", () => {
    expect(uncoveredBox(box(0, 0, 400, 300), [box(300, 0, 400, 300)])).toEqual(box(0, 0, 300, 300));
    expect(uncoveredBox(box(0, 0, 400, 300), [box(0, 0, 400, 100)])).toEqual(box(0, 100, 400, 300));
  });

  it("returns the view as it is when the covers hide all of it", () => {
    expect(uncoveredBox(box(0, 0, 400, 300), [box(-10, -10, 500, 500)])).toEqual(box(0, 0, 400, 300));
  });
});
