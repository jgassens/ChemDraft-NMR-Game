// @vitest-environment jsdom
/**
 * The build area in the assembly: drops onto another card, the build piece through a change of scale, cards of one
 * SMILES with other fixed hydrogens, a switch off before the first action, a fill that fails, actions without a
 * view, and the drop hint in the last resort.
 */
import { describe, expect, it, vi } from "vitest";
import { boxesOverlap, boxInside, FragmentAssembly, type Box, type FragmentView, type PortRef } from "./assembly";
import { BUILD_AREA_DROP_HINT } from "./buildArea";
import { generateFragments, templateFromSmiles, type FragmentTemplate } from "./fragments";
import { pageAt } from "./testMolecules";

const area = pageAt(1280, 800).view;
const wide = pageAt(1920, 1080).view;
const port = (fragmentId: number, index: number): PortRef => ({ fragmentId, portId: `port-${fragmentId}-${index}` });
const cards = (...smiles: string[]) => smiles.map((entry, index) => templateFromSmiles(`card ${index}`, entry));
const centre = (box: Box) => ({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 });
const cardOf = (assembly: FragmentAssembly, fragmentId: number) => assembly.cardBox(assembly.cluster(fragmentId));

function built(templates: readonly FragmentTemplate[], anchor: number, view: FragmentView = area): FragmentAssembly {
  const assembly = new FragmentAssembly();
  assembly.load(templates, view, null, anchor);
  return assembly;
}

/** The build piece wholly in the build area and every other card wholly in the tray. */
function expectZones(assembly: FragmentAssembly, view: FragmentView): void {
  const zones = assembly.buildAreaZones(view)!;
  const piece = assembly.cluster(assembly.buildAnchor!);
  for (const cluster of assembly.clusters()) {
    const inBuild = [...cluster].some(id => piece.has(id));
    expect(boxInside(assembly.cardBox(cluster), inBuild ? zones.build : zones.tray), `${[...cluster]}`).toBe(true);
  }
}

describe("a card dropped onto another in build mode", () => {
  it("goes to the nearest free place in its zone, and the card it lay on does not move", () => {
    const view = { width: 900, height: 480 };
    const assembly = built(cards("O*", "C*", "C*"), 0, view);
    const under = cardOf(assembly, 2);
    const dropped = cardOf(assembly, 1);
    assembly.moveCluster(1, under.minX - dropped.minX, under.minY - dropped.minY);
    expect(assembly.endDrag(1, view)).toBe(true);
    expect(cardOf(assembly, 2)).toEqual(under);
    expect(boxesOverlap(cardOf(assembly, 1), cardOf(assembly, 2))).toBe(false);
    expectZones(assembly, view);
    // Both cards can be reached again.
    for (const card of [1, 2]) {
      const at = centre(cardOf(assembly, card));
      expect(assembly.hitTestCluster(at.x, at.y)).toBe(card);
    }
  });

  it("also leaves a card dropped wholly inside its zone onto part of another, and nothing else moves", () => {
    const view = { width: 900, height: 480 };
    const assembly = built(cards("O*", "C*", "C*", "C*"), 0, view);
    const others = [0, 3].map(card => cardOf(assembly, card));
    const under = cardOf(assembly, 2);
    const dropped = cardOf(assembly, 1);
    assembly.moveCluster(1, under.minX - dropped.minX + 10, under.minY - dropped.minY + 6);
    expect(assembly.endDrag(1, view)).toBe(true);
    expect(cardOf(assembly, 2)).toEqual(under);
    expect([0, 3].map(card => cardOf(assembly, card))).toEqual(others);
    expect(boxesOverlap(cardOf(assembly, 1), cardOf(assembly, 2))).toBe(false);
  });
});

describe("the build piece when the world's scale changes", () => {
  it("keeps its centre as the world grows back, moved only as far as the build area needs", () => {
    const view = { width: 900, height: 200 };
    const assembly = built(cards("C*", "*C*", "*C*", "*C*", "C*", "*C*", "*C*", "*C*"), 0, view);
    const scale = assembly.scale;
    expect(scale).toBeLessThan(1);
    const anchorAtom = assembly.fragments[0].atomIds[0];
    const was = assembly.atomPosition(anchorAtom)!;
    expect(assembly.join(port(0, 0), port(1, 0), view)).toBe(true);
    expect(assembly.scale).toBeGreaterThan(scale);
    const now = assembly.atomPosition(anchorAtom)!;
    // The larger card fits where it was: the anchor's atom moves by the piece's growth about its centre, not by the
    // whole world's growth about its origin (some 130 px here).
    expect(Math.hypot(now.x - was.x, now.y - was.y)).toBeLessThan(40);
    expectZones(assembly, view);
  });

  it("keeps its centre as the world shrinks, and stays in the build area", () => {
    const view = { width: 900, height: 200 };
    const assembly = built(cards("C*", "*C*", "*C*", "*C*", "C*", "*C*", "*C*", "*C*"), 0, view);
    expect(assembly.join(port(0, 0), port(1, 0), view)).toBe(true);
    const before = centre(cardOf(assembly, 0));
    const scale = assembly.scale;
    const narrower = { width: 900, height: 150 };
    assembly.relocate(narrower);
    expect(assembly.scale).toBeLessThan(scale);
    const zones = assembly.buildAreaZones(narrower)!;
    const box = cardOf(assembly, 0);
    expect(boxInside(box, zones.build)).toBe(true);
    // Moved at most as far as the build area, now shorter, needs.
    const after = centre(box);
    expect(after.x).toBeCloseTo(before.x, 5);
    const needed = Math.max(0, before.y - ((zones.build.maxY - (box.maxY - box.minY) / 2)));
    expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(needed + 0.001);
    expectZones(assembly, narrower);
  });
});

describe("cards of one SMILES with other fixed hydrogens", () => {
  it("are usable on a switch only as the page says: a spare one in the current piece leaves the start card anchored", () => {
    // [CH2]C cut: C* with 2 hydrogens (card 0) and C* with 3 (card 1); then O*. For CO only card 1 is usable.
    const templates = [...generateFragments("[CH2]C"), templateFromSmiles("O", "O*")];
    expect(templates[0].smiles).toBe(templates[1].smiles);
    expect(templates[0].atoms[0].hCount).toBe(2);
    const assembly = new FragmentAssembly();
    assembly.load(templates, area);
    expect(assembly.join(port(0, 0), port(2, 0), area)).toBe(true);
    expect(assembly.setBuildArea(1, area, [1, 2])).toBe(true);
    expect(assembly.buildAnchor).toBe(2);
    const spare = new FragmentAssembly();
    spare.load(templates, area);
    expect(spare.join(port(0, 0), port(2, 0), area)).toBe(true);
    expect(spare.setBuildArea(1, area, [1])).toBe(true);
    expect(spare.buildAnchor).toBe(1);
    expect(spare.cluster(0)).toEqual(new Set([0, 2]));
    expectZones(spare, area);
  });
});

describe("switching the build area off before the first action", () => {
  it("puts back the piece that was current when it was switched on", () => {
    const assembly = new FragmentAssembly();
    assembly.load(cards("C*", "*C*", "*O*", "*C(=O)*", "C*"), area);
    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
    const current = assembly.current;
    expect(current).not.toBeNull();
    expect(assembly.setBuildArea(3, area)).toBe(true);
    expect(assembly.buildAnchor).toBe(0);
    expect(assembly.current).toBe(0);
    expect(assembly.awaitingFirstAction).toBe(true);
    expect(assembly.setBuildArea(null, area)).toBe(true);
    expect(assembly.current).toBe(current);
  });

  it("leaves nothing current after a deal in build mode, a finished piece included, and follows the design after an action", () => {
    const finished = built(cards("C", "C*"), 0);
    expect(finished.current).toBe(0);
    expect(finished.setBuildArea(null, area)).toBe(true);
    expect(finished.current).toBeNull();
    const pressed = built(cards("C", "C*"), 0);
    expect(pressed.makeCurrent(0)).toBe(true);
    expect(pressed.setBuildArea(null, area)).toBe(true);
    expect(pressed.current).toBe(0);
  });
});

describe("a fill that fails in build mode", () => {
  it("puts back the wait for the first action and the untouched deal with the state", () => {
    const assembly = built(cards("C(*)*", "[H]*", "[H]*"), 0);
    expect(assembly.awaitingFirstAction).toBe(true);
    expect(assembly.untouched).toBe(true);
    const document = assembly.document;
    const join = assembly.join.bind(assembly);
    vi.spyOn(assembly, "join").mockImplementationOnce((a, b, view) => join(a, b, view)).mockImplementationOnce(() => false);
    expect(assembly.fillOpenValencesWithHydrogens(area)).toBe(false);
    expect(assembly.document).toBe(document);
    expect(assembly.awaitingFirstAction).toBe(true);
    expect(assembly.untouched).toBe(true);
    expect(assembly.undoStack).toHaveLength(0);
  });
});

describe("a change that fails in build mode", () => {
  it("puts back the viewport the state was placed for", () => {
    const assembly = built(cards("C(*)*", "[H]*", "[H]*"), 0, area);
    const zones = assembly.buildAreaZones();
    const join = assembly.join.bind(assembly);
    vi.spyOn(assembly, "join").mockImplementationOnce((a, b, view) => join(a, b, view)).mockImplementationOnce(() => false);
    expect(assembly.fillOpenValencesWithHydrogens(wide)).toBe(false);
    expect(assembly.buildAreaZones()).toEqual(zones);
    expectZones(assembly, area);
  });
});

describe("the build piece in the last resort", () => {
  it("goes to the top of its zone, not where it was dropped", () => {
    const view = { width: 400, height: 45 };
    const assembly = built(cards("O*", "C*"), 0, view);
    const height = assembly.worldSize(view).height;
    const top = assembly.buildAreaZones(view)!.build.minY;
    expect(cardOf(assembly, 0).minY).toBeCloseTo(top, 5);
    assembly.moveCluster(0, 0, 200);
    assembly.endDrag(0, view);
    expect(cardOf(assembly, 0).minY).toBeCloseTo(top, 5);
    expect(assembly.worldSize(view).height).toBe(height);
    expectZones(assembly, view);
  });
});

describe("actions without a view in build mode", () => {
  it("place for the last viewport given, not the default", () => {
    const assembly = built(cards("C*", "*C*", "*O*", "*C(=O)*", "C*", "[H]*", "[H]*"), 3, wide);
    expect(assembly.join(port(3, 0), port(2, 0))).toBe(true);
    expectZones(assembly, wide);
    expect(assembly.join(port(2, 1), port(1, 0))).toBe(true);
    expectZones(assembly, wide);
    expect(assembly.fillOpenValencesWithHydrogens()).toBe(true);
    expectZones(assembly, wide);
    expect(assembly.breakBond(2, "port-2-1")).toBe(true);
    expectZones(assembly, wide);
  });
});

describe("the drop hint in the last resort", () => {
  it("is given for a drop in the build area's panel as painted, which is taller than the viewport", () => {
    const view = { width: 400, height: 30 };
    const assembly = built(cards("C*", "C*"), 0, view);
    const panel = assembly.buildAreaZones(view)!.panel;
    expect(panel.maxY).toBeGreaterThan(view.height);
    const at = centre(cardOf(assembly, 1));
    assembly.moveCluster(1, 300 - at.x, 47 - at.y);
    expect(centre(cardOf(assembly, 1)).x).toBeCloseTo(300, 5);
    expect(centre(cardOf(assembly, 1)).y).toBeCloseTo(47, 5);
    assembly.endDrag(1, view);
    expect(assembly.notice).toBe(BUILD_AREA_DROP_HINT);
    expectZones(assembly, view);
  });
});
