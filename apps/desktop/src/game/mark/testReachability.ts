/**
 * Test helper (imported by tests only): the checks Fragments mode's layout must pass at any window size,
 * for any state of the assembly. Every atom and open-valence badge is inside the world; no atom or badge of
 * one cluster overlaps one of another (nor two atoms of one cluster sit on one spot); and every badge is
 * reachable: some scroll position of the viewport shows the whole badge, and there it is covered by none
 * of the page's other UI (toolbar, mode switch, notices / Debug, congratulations card, spectrum panel).
 */
import { expect } from "vitest";
import { MIN_ATOM_SEPARATION, type Box, type FragmentAssembly, type FragmentView } from "./assembly";
import type { FragmentPageLayout } from "./fragmentLayout";
import { closestAcrossClustersPx, closestAtoms } from "./testMolecules";

export const SIZES = [[1280, 800], [1024, 700], [680, 550], [680, 400], [375, 667], [320, 568]] as const;

const EPSILON = 0.001;

/** The UI boxes of a layout other than the viewport (the congratulations card as far as its animation reaches). */
export function uiBoxes(layout: FragmentPageLayout): Box[] {
  return [layout.toolbar, layout.modeSwitch, layout.hud, layout.congratsExtent, layout.spectrum].filter((box): box is Box => box !== null);
}

export const overlap = (a: Box, b: Box) => a.minX < b.maxX - EPSILON && b.minX < a.maxX - EPSILON && a.minY < b.maxY - EPSILON && b.minY < a.maxY - EPSILON;

function circleHitsBox(x: number, y: number, r: number, box: Box): boolean {
  const dx = Math.max(box.minX - x, 0, x - box.maxX);
  const dy = Math.max(box.minY - y, 0, y - box.maxY);
  return Math.hypot(dx, dy) < r - EPSILON;
}

export function expectReachable(assembly: FragmentAssembly, page: { layout: FragmentPageLayout; view: FragmentView }, label: string): void {
  const { layout, view } = page;
  const world = assembly.worldSize(view);
  const badges = assembly.openValenceAtomIds();
  const ui = uiBoxes(layout);
  for (const molecule of assembly.molecules) {
    for (const atom of molecule.atoms) {
      const point = assembly.toCanvas(atom);
      const r = badges.has(atom.id) ? assembly.badgeRadius : 0;
      const what = `${label}: ${badges.has(atom.id) ? "port" : "atom"} ${atom.id}`;
      expect(point.x - r, what).toBeGreaterThanOrEqual(-EPSILON);
      expect(point.y - r, what).toBeGreaterThanOrEqual(-EPSILON);
      expect(point.x + r, what).toBeLessThanOrEqual(world.width + EPSILON);
      expect(point.y + r, what).toBeLessThanOrEqual(world.height + EPSILON);
      if (r === 0) continue;
      // Scroll so the badge is centred (as near as the world allows) and look at it on the page.
      const scrollX = Math.min(Math.max(0, point.x - view.width / 2), Math.max(0, world.width - view.width));
      const scrollY = Math.min(Math.max(0, point.y - view.height / 2), Math.max(0, world.height - view.height));
      const localX = point.x - scrollX;
      const localY = point.y - scrollY;
      expect(localX - r >= -EPSILON && localX + r <= view.width + EPSILON && localY - r >= -EPSILON && localY + r <= view.height + EPSILON, `${what} in view`).toBe(true);
      const pageX = layout.viewport.minX + localX;
      const pageY = layout.viewport.minY + localY;
      for (const box of ui) expect(circleHitsBox(pageX, pageY, r, box), `${what} covered`).toBe(false);
    }
  }
  expect(closestAtoms(assembly), `${label}: atoms apart`).toBeGreaterThanOrEqual(MIN_ATOM_SEPARATION);
  expect(closestAcrossClustersPx(assembly), `${label}: clusters apart`).toBeGreaterThan(0);
}
