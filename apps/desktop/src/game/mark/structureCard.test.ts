// @vitest-environment jsdom
/**
 * The solved card's layout: no proton badge covers an atom label or another badge, and no two atom labels
 * run into each other (diethyl ether's CH2 and O, ethyl acetate's), at the card's scale; the hit targets
 * follow the badges where they finally sit.
 */
import { describe, expect, it } from "vitest";
import * as OCL from "openchemlib";
import { assignPeaks } from "./assignments";
import type { MarkMultiplet } from "./multiplets";
import { structureCardLayout, type CardBadge, type StructureCardLayout } from "./structureCard";
import { depictTarget } from "./targetDepiction";
import type { Box } from "./spectrumRenderer";

const peak = (shift: number, atoms: number[]): MarkMultiplet => ({
  shift, integration: atoms.length, multiplicity: "s", jCouplings: [], isExchangeable: false, isDiastereotopic: false,
  isEstimate: false, source: "hose", atoms, sticks: []
});

/** Every proton-bearing carbon gets a peak, so every one gets a badge. */
const CASES: { name: string; smiles: string; peaks: number[][] }[] = [
  { name: "diethyl ether", smiles: "CCOCC", peaks: [[1, 3], [0, 4]] },
  { name: "ethyl acetate", smiles: "CCOC(C)=O", peaks: [[1], [4], [0]] },
  { name: "ethanol", smiles: "CCO", peaks: [[1], [0]] }
];

function layoutOf(smiles: string, peaks: number[][], width: number): StructureCardLayout {
  const multiplets = peaks.map((atoms, index) => peak(4 - index, atoms));
  const layout = structureCardLayout({
    width, height: 420, midY: 260, padLeft: 24, padRight: 24, name: smiles, depiction: depictTarget(smiles), multiplets,
    assignments: assignPeaks(multiplets, OCL.Molecule.fromSmiles(smiles).getAllAtoms()), hovered: null
  });
  if (!layout?.molecule) throw new Error(`no card for ${smiles}`);
  return layout;
}

const box = (badge: CardBadge): Box => ({ x: badge.x - badge.w / 2, y: badge.y - badge.h / 2, w: badge.w, h: badge.h });
const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe("the solved card's molecule and badges", () => {
  for (const { name, smiles, peaks } of CASES) {
    for (const width of [900, 600]) {
      it(`${name} at ${width} px: badges cover no atom label and no other badge, and no two labels overlap`, () => {
        const layout = layoutOf(smiles, peaks, width);
        const { labels } = layout.molecule!;
        expect(labels.length).toBeGreaterThan(0);
        expect(layout.badges.length).toBe(peaks.reduce((total, atoms) => total + atoms.length, 0));
        for (const [i, a] of labels.entries()) for (const b of labels.slice(i + 1)) expect(overlap(a, b), `${name}: labels ${JSON.stringify(a)} ${JSON.stringify(b)}`).toBe(false);
        for (const [i, badge] of layout.badges.entries()) {
          for (const label of labels) expect(overlap(box(badge), label), `${name}: badge ${badge.text} over a label`).toBe(false);
          for (const other of layout.badges.slice(i + 1)) expect(overlap(box(badge), box(other)), `${name}: ${badge.text} over ${other.text}`).toBe(false);
        }
      });
    }
  }

  it("hit targets follow the badges' final positions", () => {
    const layout = layoutOf("CCOC(C)=O", CASES[1].peaks, 900);
    for (const badge of layout.badges) {
      const regions = layout.hitTargets.filter(target => badge.multiplets.includes(target.multiplet));
      expect(regions.length).toBe(badge.multiplets.length);
      expect(Math.min(...regions.map(region => region.box.x))).toBeCloseTo(badge.x - badge.w / 2 - 3);
      expect(Math.max(...regions.map(region => region.box.x + region.box.w))).toBeCloseTo(badge.x + badge.w / 2 + 3);
      for (const region of regions) expect(region.box.y).toBeCloseTo(badge.y - badge.h / 2 - 3);
    }
  });

  it("never draws the labels larger than the depiction's own", () => {
    for (const { smiles, peaks } of CASES) expect(layoutOf(smiles, peaks, 900).molecule!.labelScale).toBeLessThanOrEqual(1);
  });
});
