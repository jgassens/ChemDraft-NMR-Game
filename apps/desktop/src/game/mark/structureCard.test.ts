// @vitest-environment jsdom
/**
 * The solved card's layout: no proton badge covers an atom label or another badge, and no two atom labels
 * run into each other at the card's scale. Non-terminal carbons stay skeletal, including aromatic, alkene
 * and carbonyl carbons, and terminal methyl badges keep their ordinary placement beside their CH3 labels.
 */
import { describe, expect, it } from "vitest";
import * as OCL from "openchemlib";
import { assignPeaks } from "./assignments";
import type { MarkMultiplet } from "./multiplets";
import { guessWidth, NOTE_FONT, StructureCard, structureCardLayout, type CardBadge, type StructureCardInput, type StructureCardLayout } from "./structureCard";
import { depictTarget, type TargetDepiction } from "./targetDepiction";
import type { Box } from "./spectrumRenderer";

const peak = (shift: number, atoms: number[]): MarkMultiplet => ({
  shift, integration: atoms.length, multiplicity: "s", jCouplings: [], isExchangeable: false, isDiastereotopic: false,
  isEstimate: false, source: "hose", atoms, sticks: []
});

function readyDepiction(smiles: string): TargetDepiction {
  const depiction = depictTarget(smiles);
  if (depiction.status !== "ready") throw new Error(depiction.reason);
  return depiction;
}

/** One peak for every proton-bearing atom, selected from the molecule rather than fixed atom numbers. */
function hydrogenPeaks(smiles: string): number[][] {
  const reference = OCL.Molecule.fromSmiles(smiles);
  return Array.from({ length: reference.getAllAtoms() }, (_, atom) => atom)
    .filter(atom => reference.getAllHydrogens(atom) > 0)
    .map(atom => [atom]);
}

function aromaticAtoms(smiles: string): number[] {
  const reference = OCL.Molecule.fromSmiles(smiles);
  return Array.from({ length: reference.getAllAtoms() }, (_, atom) => atom)
    .filter(atom => reference.isAromaticAtom(atom));
}

function degrees(depiction: TargetDepiction): Map<string, number> {
  const result = new Map<string, number>();
  for (const bond of depiction.molecule.bonds) {
    for (const id of [bond.fromAtomId, bond.toAtomId]) result.set(id, (result.get(id) ?? 0) + 1);
  }
  return result;
}

function atomLabel(host: HTMLElement, depiction: TargetDepiction, atom: number): Element | null {
  const id = `label-${depiction.molecule.id}-${depiction.molecule.atoms[atom].id}`;
  return [...host.querySelectorAll("[data-atom-label]")].find(label => label.id === id) ?? null;
}

const CASES: { name: string; smiles: string }[] = [
  { name: "diethyl ether", smiles: "CCOCC" },
  { name: "ethyl acetate", smiles: "CCOC(C)=O" },
  { name: "ethanol", smiles: "CCO" },
  { name: "2-butene", smiles: "CC=CC" },
  { name: "acetone", smiles: "CC(C)=O" },
  { name: "propyne", smiles: "CC#C" },
  { name: "naphthalene", smiles: "c1ccc2ccccc2c1" }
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
  for (const { name, smiles } of CASES) {
    for (const width of [900, 600]) {
      it(`${name} at ${width} px: badges cover no atom label and no other badge, and no two labels overlap`, () => {
        const peaks = hydrogenPeaks(smiles);
        const layout = layoutOf(smiles, peaks, width);
        const { labels } = layout.molecule!;
        expect(layout.badges.length).toBe(peaks.length);
        for (const [i, a] of labels.entries()) for (const b of labels.slice(i + 1)) expect(overlap(a, b), `${name}: labels ${JSON.stringify(a)} ${JSON.stringify(b)}`).toBe(false);
        for (const [i, badge] of layout.badges.entries()) {
          for (const label of labels) expect(overlap(box(badge), label), `${name}: badge ${badge.text} over a label`).toBe(false);
          for (const other of layout.badges.slice(i + 1)) expect(overlap(box(badge), box(other)), `${name}: ${badge.text} over ${other.text}`).toBe(false);
        }
      });
    }
  }

  it("fits every atom label inside a short phone card, including terminal H3C labels", () => {
    const input = inputOf("CCO", hydrogenPeaks("CCO"), 326);
    input.height = 244;
    input.midY = 156;
    const layout = structureCardLayout(input)!;
    const molecule = layout.molecule!;
    for (const label of molecule.labels) {
      expect(label.x).toBeGreaterThanOrEqual(molecule.box.x);
      expect(label.x + label.w).toBeLessThanOrEqual(molecule.box.x + molecule.box.w);
      expect(label.y).toBeGreaterThanOrEqual(molecule.box.y);
      expect(label.y + label.h).toBeLessThanOrEqual(molecule.box.y + molecule.box.h);
      expect(label.x).toBeGreaterThanOrEqual(layout.card.x);
      expect(label.x + label.w).toBeLessThanOrEqual(layout.card.x + layout.card.w);
    }
  });

  it("uses tap wording for a coarse primary pointer", () => {
    const proton = inputOf("CCO", hydrogenPeaks("CCO"), 390);
    proton.coarsePointer = true;
    expect(structureCardLayout(proton)!.subtitle).toEqual(["Tap a proton label or peak to highlight"]);
    proton.nucleus = "13C";
    expect(structureCardLayout(proton)!.subtitle).toEqual(["Tap a carbon label or peak to highlight"]);
    proton.coarsePointer = false;
    expect(structureCardLayout(proton)!.subtitle).toEqual(["Hover a carbon label or peak to highlight"]);
  });

  it("keeps proton badges clear of the hint line in an upright phone card", () => {
    const input = inputOf("CCO", hydrogenPeaks("CCO"), 390);
    input.height = 174;
    input.midY = 140;
    input.coarsePointer = true;
    const layout = structureCardLayout(input)!;
    const hints = layout.subtitle.map((line, index) => ({
      x: layout.card.x + 12, y: layout.card.y + 21 + index * 12, w: guessWidth(line, NOTE_FONT), h: 12
    }));
    expect(layout.badges.length).toBeGreaterThan(0);
    for (const badge of layout.badges) for (const hint of hints) expect(overlap(box(badge), hint), badge.text).toBe(false);
  });

  it("declines a card when the reserved region cannot hold one", () => {
    const input = inputOf("CCO", hydrogenPeaks("CCO"), 326);
    input.height = 120;
    input.midY = 60;
    expect(structureCardLayout(input)).toBeNull();
  });

  it("provides one hit target for every assigned peak", () => {
    const smiles = "CCOC(C)=O";
    const peaks = hydrogenPeaks(smiles);
    const layout = layoutOf(smiles, peaks, 900);
    expect(layout.hitTargets.map(target => target.multiplet).sort((a, b) => a - b))
      .toEqual(peaks.map((_, multiplet) => multiplet));
    for (const badge of layout.badges) {
      const targets = layout.hitTargets.filter(target => badge.multiplets.includes(target.multiplet));
      expect(targets).toHaveLength(badge.multiplets.length);
      for (const { box } of targets) {
        expect(badge.x).toBeGreaterThanOrEqual(box.x);
        expect(badge.x).toBeLessThanOrEqual(box.x + box.w);
        expect(badge.y).toBeGreaterThanOrEqual(box.y);
        expect(badge.y).toBeLessThanOrEqual(box.y + box.h);
      }
    }
  });

  it("never draws the labels larger than the depiction's own", () => {
    for (const { smiles } of CASES) expect(layoutOf(smiles, hydrogenPeaks(smiles), 900).molecule!.labelScale).toBeLessThanOrEqual(1);
  });

  it("draws alkene and carbonyl carbons as plain skeletal vertices", () => {
    for (const smiles of ["CC=CC", "CC(C)=O"]) {
      const depiction = readyDepiction(smiles);
      const degree = degrees(depiction);
      const nonTerminal = depiction.molecule.atoms.map((_, atom) => atom)
        .filter(atom => depiction.molecule.atoms[atom].element === "C" && (degree.get(depiction.molecule.atoms[atom].id) ?? 0) > 1);
      expect(nonTerminal.length).toBeGreaterThan(0);
      const host = document.createElement("div");
      document.body.append(host);
      new StructureCard(host).show(inputOf(smiles, hydrogenPeaks(smiles), 900), 1);
      for (const atom of nonTerminal) expect(atomLabel(host, depiction, atom), `${smiles}: atom ${atom}`).toBeNull();
      host.remove();
    }
  });

  it("keeps terminal CH3 badges in place in chain and carbonyl molecules", () => {
    const cases = [
      { name: "heptane", smiles: "CCCCCCC" },
      { name: "isobutane", smiles: "CC(C)C" },
      { name: "acetone", smiles: "CC(C)=O" },
      { name: "2-butene", smiles: "CC=CC" },
      { name: "propyne", smiles: "CC#C" },
      { name: "methyl acrylate", smiles: "C=CC(=O)OC" }
    ];
    for (const { name, smiles } of cases) {
      const depiction = readyDepiction(smiles);
      const reference = OCL.Molecule.fromSmiles(smiles);
      const degree = degrees(depiction);
      const methyls = depiction.molecule.atoms.map((_, atom) => atom).filter(atom =>
        depiction.molecule.atoms[atom].element === "C" &&
        (degree.get(depiction.molecule.atoms[atom].id) ?? 0) === 1 &&
        reference.getAllHydrogens(atom) === 3
      );
      expect(methyls.length, name).toBeGreaterThan(0);
      const layout = layoutOf(smiles, hydrogenPeaks(smiles), 900);
      for (const atom of methyls) {
        const badge = layout.badges.find(candidate => candidate.atom === atom);
        expect(badge, `${name}: terminal CH3 badge`).toBeDefined();
        if (!badge!.moved) expect(Math.hypot(badge!.x - badge!.anchor.x, badge!.y - badge!.anchor.y), `${name}: terminal CH3 badge distance at atom ${atom}`).toBeCloseTo(18, 0);
      }
    }
  });
});

const METHYL_SALICYLATE = "COC(=O)c1ccccc1O";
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

describe("skeletal rings", () => {
  it("gives no ring carbon any label, including HC, in single and fused rings", () => {
    for (const smiles of [METHYL_SALICYLATE, "c1ccc2ccccc2c1"]) {
      const depiction = readyDepiction(smiles);
      const aromatic = aromaticAtoms(smiles);
      expect(aromatic.length).toBeGreaterThan(0);
      const host = document.createElement("div");
      document.body.append(host);
      new StructureCard(host).show(inputOf(smiles, hydrogenPeaks(smiles), 900), 1);
      for (const atom of aromatic) expect(atomLabel(host, depiction, atom), `${smiles}: ring atom ${atom}`).toBeNull();
      const labels = [...host.querySelectorAll("[data-atom-label]")].map(label => label.getAttribute("data-atom-label"));
      expect(labels).not.toContain("HC");
      if (smiles === METHYL_SALICYLATE) {
        expect(labels).toContain("CH3");
        expect(labels).toContain("OH");
      } else {
        expect(labels).toEqual([]);
      }
      host.remove();
    }
  });

  it("puts every aromatic H tag wholly outside the ring and clear of every bond", () => {
    const depiction = readyDepiction(METHYL_SALICYLATE);
    const reference = OCL.Molecule.fromSmiles(METHYL_SALICYLATE);
    const aromatic = aromaticAtoms(METHYL_SALICYLATE);
    const aromaticProtons = aromatic.filter(atom => reference.getAllHydrogens(atom) > 0);
    expect(aromaticProtons.length).toBeGreaterThan(0);
    const layout = layoutOf(METHYL_SALICYLATE, hydrogenPeaks(METHYL_SALICYLATE), 900);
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
    const reference = OCL.Molecule.fromSmiles(METHYL_SALICYLATE);
    const aromaticProtons = aromaticAtoms(METHYL_SALICYLATE).filter(atom => reference.getAllHydrogens(atom) > 0);
    const peaks = hydrogenPeaks(METHYL_SALICYLATE);
    const hoveredAtom = aromaticProtons[0];
    const hoveredMultiplet = peaks.findIndex(atoms => atoms.includes(hoveredAtom));
    const layout = layoutOf(METHYL_SALICYLATE, peaks, 900, hoveredMultiplet);
    const aromatic = layout.badges.filter(badge => aromaticProtons.includes(badge.atom));
    expect(aromatic).toHaveLength(aromaticProtons.length);
    for (const [index, badge] of aromatic.entries()) {
      for (const other of aromatic.slice(index + 1)) expect(overlap(box(badge), box(other))).toBe(false);
    }
    expect(layout.badges.filter(badge => badge.highlighted).map(badge => badge.atom)).toEqual([hoveredAtom]);
    expect(layout.hitTargets.filter(target => target.multiplet === hoveredMultiplet)).toHaveLength(1);

    const host = document.createElement("div");
    document.body.append(host);
    const card = new StructureCard(host);
    card.show(inputOf(METHYL_SALICYLATE, peaks, 900, hoveredMultiplet), 1);
    const group = host.querySelector(`g[data-atom='${hoveredAtom}'][data-multiplets='${hoveredMultiplet}']`)!;
    expect(group).not.toBeNull();
    expect(group.querySelector("circle")).not.toBeNull();
    expect(card.hitTargets).toEqual(layout.hitTargets);
    host.remove();
  });
});

describe("the solved card's title", () => {
  /** Ethyl acetate's ¹³C peaks, highest shift first as the game lists them: C=O (Ca), OCH2, C(=O)CH3, CH3. */
  const ETHYL_ACETATE = "CCOC(=O)C";
  const carbonInput = (width: number, height: number): StructureCardInput => {
    const multiplets = [[3], [1], [5], [0]].map((atoms, index) => ({ ...peak(171 - index * 40, atoms), integration: 1 }));
    const reference = OCL.Molecule.fromSmiles(ETHYL_ACETATE);
    return {
      width, height, midY: Math.min(height * 0.64, Math.max(height * 0.48, height - 86)), padLeft: 24, padRight: 24,
      name: "Ethyl Acetate", nucleus: "13C", depiction: depictTarget(ETHYL_ACETATE), multiplets, coarsePointer: true,
      assignments: assignPeaks(multiplets, reference.getAllAtoms(), atom => reference.getAtomicNo(atom) === 6, "C"), hovered: null
    };
  };

  // The upright phones' spectrum canvas (210px panel less its 36px header and border) at 360, 390 and 430 px,
  // a sideways phone's, and desktop sizes.
  it.each([[342, 172], [372, 172], [412, 172], [330, 230], [600, 300], [900, 420]])("keeps every 13C pill off the title and the hint at %i x %i", (width, height) => {
    const layout = structureCardLayout(carbonInput(width, height))!;
    expect(layout.title).toBe("✓ Ethyl Acetate — ¹³C Peak Assignments");
    expect(layout.badges.map(badge => badge.text).sort()).toEqual(["Ca", "Cb", "Cc", "Cd"]);
    // Where render draws them: the title (10px bold) at the card's top + 8, the hint lines from + 21, 12px each.
    const title: Box = { x: layout.card.x + 12, y: layout.card.y + 8, w: guessWidth(layout.title, "700 10px 'Inter', sans-serif"), h: 12 };
    const hints: Box[] = layout.subtitle.map((line, index) => ({ x: layout.card.x + 12, y: layout.card.y + 21 + index * 12, w: guessWidth(line, NOTE_FONT), h: 12 }));
    for (const badge of layout.badges) {
      expect(overlap(box(badge), title), `${badge.text} over the title`).toBe(false);
      for (const hint of hints) expect(overlap(box(badge), hint), `${badge.text} over the hint`).toBe(false);
    }
  });
});
