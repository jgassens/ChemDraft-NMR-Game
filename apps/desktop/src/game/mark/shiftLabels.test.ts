/**
 * The peaks' shift labels never overlap, however many crowd together (placeShiftLabels), and a structure with
 * no atoms of the nucleus on screen is said to have no peaks of it (noPeaksText).
 */
import { describe, expect, it } from "vitest";
import { noPeaksText } from "./nucleus";
import { placeShiftLabels, SHIFT_LABEL_GAP, type ShiftLabel } from "./spectrumRenderer";

const LEFT = 24;
const RIGHT = 351;

/** The labels drawn, as [left, right] extents in x order. */
function extents(labels: readonly ShiftLabel[], centres: readonly (number | null)[]) {
  return labels.flatMap((label, index) => {
    const centre = centres[index];
    return centre === null ? [] : [{ index, left: centre - label.width / 2, right: centre + label.width / 2 }];
  }).sort((a, b) => a.left - b.left);
}

function expectClear(labels: readonly ShiftLabel[], centres: readonly (number | null)[], left = LEFT, right = RIGHT) {
  const drawn = extents(labels, centres);
  for (let i = 1; i < drawn.length; i++) expect(drawn[i].left - drawn[i - 1].right).toBeGreaterThanOrEqual(SHIFT_LABEL_GAP - 1e-9);
  for (const label of drawn) {
    expect(label.left).toBeGreaterThanOrEqual(left - 1e-9);
    expect(label.right).toBeLessThanOrEqual(right + 1e-9);
  }
  return drawn;
}

describe("placeShiftLabels", () => {
  it("leaves labels with room to spare over their peaks", () => {
    const labels = [{ x: 60, width: 40, height: 10 }, { x: 200, width: 40, height: 10 }];
    expect(placeShiftLabels(labels, LEFT, RIGHT)).toEqual([60, 200]);
  });

  it("spreads three close labels (130, 129, 128 ppm at 375 px) symmetrically, none touching", () => {
    const x = (ppm: number) => LEFT + ((220 - ppm) / 220) * (RIGHT - LEFT);
    const labels = [130, 129, 128].map(ppm => ({ x: x(ppm), width: 36, height: 10 }));
    const centres = placeShiftLabels(labels, LEFT, RIGHT);
    expect(centres.every(centre => centre !== null)).toBe(true);
    expectClear(labels, centres);
    // The middle label stays on its peak; the outer ones move out by the same amount.
    expect(centres[1]).toBeCloseTo(x(129));
    expect(x(129) - centres[0]!).toBeCloseTo(centres[2]! - x(129));
  });

  it("keeps a crowd at the plot's edge inside the plot", () => {
    const labels = Array.from({ length: 5 }, (_, i) => ({ x: RIGHT - i, width: 30, height: 10 }));
    expectClear(labels, placeShiftLabels(labels, LEFT, RIGHT));
  });

  it("re-checks earlier labels: a chain of crowded clusters never ends up overlapping", () => {
    // Pairs that each fit alone, but whose spreading runs into the previous pair.
    const labels = [100, 101, 130, 131, 160, 161, 190, 191].map(x => ({ x, width: 30, height: 10 }));
    const centres = placeShiftLabels(labels, LEFT, RIGHT);
    expect(centres.every(centre => centre !== null)).toBe(true);
    expectClear(labels, centres);
  });

  it("leaves out the smaller peaks' labels, never overlaps, when they cannot all fit", () => {
    const labels = Array.from({ length: 20 }, (_, i) => ({ x: 150 + i, width: 40, height: i === 7 ? 50 : 5 + (i % 3) }));
    const centres = placeShiftLabels(labels, LEFT, RIGHT);
    const drawn = expectClear(labels, centres);
    expect(drawn.length).toBeLessThan(20);
    expect(drawn.length).toBe(Math.floor((RIGHT - LEFT + SHIFT_LABEL_GAP) / (40 + SHIFT_LABEL_GAP)));
    // The tallest peak keeps its label.
    expect(centres[7]).not.toBeNull();
  });

  it("holds for random spectra (seeded)", () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let trial = 0; trial < 300; trial++) {
      const count = 1 + Math.floor(random() * 25);
      const labels = Array.from({ length: count }, () => ({ x: LEFT + random() * (RIGHT - LEFT), width: 20 + random() * 50, height: random() * 100 }));
      const centres = placeShiftLabels(labels, LEFT, RIGHT);
      expectClear(labels, centres);
      const total = labels.reduce((sum, label) => sum + label.width, 0) + SHIFT_LABEL_GAP * (count - 1);
      if (total <= RIGHT - LEFT) expect(centres.every(centre => centre !== null)).toBe(true);
      else expect(centres.some(centre => centre !== null)).toBe(true);
    }
  });
});

describe("noPeaksText", () => {
  it("says a structure with no carbons has no ¹³C peaks, and one with no hydrogens no ¹H peaks", () => {
    expect(noPeaksText("13C", { O: 1, H: 2 }, "the target")).toBe("No carbons in the target, so no ¹³C peaks");
    expect(noPeaksText("1H", { C: 1, Cl: 4 }, "your drawing")).toBe("No hydrogens in your drawing, so no ¹H peaks");
  });

  it("otherwise says the prediction gave no peaks", () => {
    expect(noPeaksText("13C", { C: 2, H: 6 }, "the target")).toBe("No ¹³C peaks predicted for the target");
  });
});
