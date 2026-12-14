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
import { StructureCard, structureCardLayout, type CardBadge, type StructureCardInput, type StructureCardLayout } from "./structureCard";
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

function inputOf(smiles: string, peaks: number[][], width: number, hovered: number | null = null): StructureCardInput {
  const multiplets = peaks.map((atoms, index) => peak(4 - index, atoms));
  return {
    width, height: 420, midY: 260, padLeft: 24, padRight: 24, name: smiles, depiction: depictTarget(smiles), multiplets,
    assignments: assignPeaks(multiplets, OCL.Molecule.fromSmiles(smiles).getAllAtoms()), hovered
  };
}

function layoutOf(smiles: string, peaks: number[][], width: number, hovered: number | null = null): StructureCardLayout {
  const layout = structureCardLayout(inputOf(smiles, peaks, width, hovered));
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

const METHYL_SALICYLATE = "COC(=O)c1ccccc1O";
const METHYL_SALICYLATE_PEAKS = [[5], [6], [7], [8], [10], [0]];
type Point = { x: number; y: number };

function insidePolygon(point: Point, polygon: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function segmentIntersectsBox(a: Point, b: Point, box: Box): boolean {
  let enter = 0;
  let leave = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [start, delta, min, max] of [
    [a.x, dx, box.x, box.x + box.w], [a.y, dy, box.y, box.y + box.h]
  ]) {
    if (Math.abs(delta) < 1e-9) {
      if (start < min || start > max) return false;
      continue;
    }
    const first = (min - start) / delta;
    const second = (max - start) / delta;
    enter = Math.max(enter, Math.min(first, second));
    leave = Math.min(leave, Math.max(first, second));
    if (enter > leave) return false;
  }
  return true;
}

describe("methyl salicylate's skeletal ring", () => {
  it("renders ring CH carbons as vertices while keeping CH3 and heteroatom labels", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const card = new StructureCard(host);
    const layout = card.show(inputOf(METHYL_SALICYLATE, METHYL_SALICYLATE_PEAKS, 900), 1);
    expect(layout?.molecule).not.toBeNull();
    const molecule = host.querySelector<HTMLElement>("[data-role='answer-molecule']")!;
    const labels = [...molecule.querySelectorAll("[data-atom-label]")].map(label => label.getAttribute("data-atom-label"));
    expect(labels).not.toContain("CH");
    expect(labels).toContain("CH3");
    expect(labels).toContain("OH");
    expect(molecule.dataset.smiles).toBe(METHYL_SALICYLATE);
    host.remove();
  });

  it("puts every aromatic H tag wholly outside the ring and clear of every bond", () => {
    const depiction = depictTarget(METHYL_SALICYLATE);
    if (depiction.status !== "ready") throw new Error(depiction.reason);
    const reference = OCL.Molecule.fromSmiles(METHYL_SALICYLATE);
    const aromatic = depiction.molecule.atoms.map((_, atom) => atom).filter(atom => reference.isAromaticAtom(atom));
    const aromaticProtons = aromatic.filter(atom => reference.getAllHydrogens(atom) > 0);
    expect(aromaticProtons).toHaveLength(4);
    const layout = layoutOf(METHYL_SALICYLATE, METHYL_SALICYLATE_PEAKS, 900);
    const { box: moleculeBox, zoom, origin } = layout.molecule!;
    const point = (atom: number): Point => ({
      x: moleculeBox.x + (depiction.molecule.atoms[atom].x - origin.x) * zoom,
      y: moleculeBox.y + (depiction.molecule.atoms[atom].y - origin.y) * zoom
    });
    const ring = aromatic.map(point);
    for (const atom of aromaticProtons) {
      const badge = layout.badges.find(candidate => candidate.atom === atom)!;
      expect(badge).toBeDefined();
      const bounds = box(badge);
      const corners = [
        { x: bounds.x, y: bounds.y }, { x: bounds.x + bounds.w, y: bounds.y },
        { x: bounds.x, y: bounds.y + bounds.h }, { x: bounds.x + bounds.w, y: bounds.y + bounds.h }
      ];
      expect(insidePolygon(badge, ring), `H tag at atom ${atom}`).toBe(false);
      for (const corner of corners) expect(insidePolygon(corner, ring), `H tag corner at atom ${atom}`).toBe(false);
    }
    const byId = new Map(depiction.molecule.atoms.map((atom, index) => [atom.id, index]));
    for (const badge of layout.badges) {
      for (const bond of depiction.molecule.bonds) {
        const a = point(byId.get(bond.fromAtomId)!);
        const b = point(byId.get(bond.toAtomId)!);
        expect(segmentIntersectsBox(a, b, box(badge)), `${badge.text} over bond ${bond.id}`).toBe(false);
      }
    }
  });

  it("keeps aromatic tags separate and preserves hover highlighting and hit targets", () => {
    const layout = layoutOf(METHYL_SALICYLATE, METHYL_SALICYLATE_PEAKS, 900, 0);
    const aromatic = layout.badges.filter(badge => badge.atom >= 5 && badge.atom <= 8);
    expect(aromatic).toHaveLength(4);
    for (const [index, badge] of aromatic.entries()) {
      for (const other of aromatic.slice(index + 1)) expect(overlap(box(badge), box(other))).toBe(false);
    }
    expect(layout.badges.filter(badge => badge.highlighted).map(badge => badge.atom)).toEqual([5]);
    expect(layout.hitTargets.find(target => target.multiplet === 0)?.box).toMatchObject({
      x: aromatic.find(badge => badge.atom === 5)!.x - aromatic.find(badge => badge.atom === 5)!.w / 2 - 3
    });

    const host = document.createElement("div");
    document.body.append(host);
    const card = new StructureCard(host);
    card.show(inputOf(METHYL_SALICYLATE, METHYL_SALICYLATE_PEAKS, 900, 0), 1);
    const group = host.querySelector("g[data-atom='5'][data-multiplets='0']")!;
    expect(group).not.toBeNull();
    expect(group.querySelector("circle")).not.toBeNull();
    expect(card.hitTargets).toEqual(layout.hitTargets);
    host.remove();
  });
});
