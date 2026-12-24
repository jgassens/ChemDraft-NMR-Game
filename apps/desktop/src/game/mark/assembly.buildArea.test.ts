// @vitest-environment jsdom
/**
 * The build area (buildArea.ts) in the assembly: rules 1 to 10a of the design that live in assembly.ts, and a
 * seeded random walk over built-in problems checking the zones, `current` and the chemistry after every action.
 */
import { describe, expect, it } from "vitest";
import { boxInside, FragmentAssembly, type Box, type FragmentView, type PortRef } from "./assembly";
import { BUILD_AREA_DROP_HINT, BUILD_AREA_JOIN_NOTICE } from "./buildArea";
import { SCALE_FLOOR } from "./fragmentDeal";
import { fragmentsForProblem, templateFromSmiles, type FragmentTemplate } from "./fragments";
import { LEVELS } from "./levels";
import { buildAreaStart } from "./suggestedStart";
import { pageAt } from "./testMolecules";

const area = pageAt(1280, 800).view;
const wide = pageAt(1920, 1080).view;
const port = (fragmentId: number, index: number): PortRef => ({ fragmentId, portId: `port-${fragmentId}-${index}` });
const problems = LEVELS.flatMap(level => level.problems);
const problem = (name: string) => problems.find(entry => entry.name === name)!;

/** CH3*, *CH2*, *O*, *C(=O)* and CH3*: ethyl acetate's pieces. */
const ethylAcetate = () => [
  templateFromSmiles("CH3", "C*"),
  templateFromSmiles("CH2", "C(*)*"),
  templateFromSmiles("O", "O(*)*"),
  templateFromSmiles("CO", "C(*)(=O)*"),
  templateFromSmiles("CH3", "C*")
];

function built(templates: readonly FragmentTemplate[] = ethylAcetate(), anchor = 3, view: FragmentView = area): FragmentAssembly {
  const assembly = new FragmentAssembly();
  assembly.load(templates, view, null, anchor);
  return assembly;
}

/** Where every atom is drawn, by cluster (to a millionth of a page unit: a deal moves cards from where they were). */
const drawing = (assembly: FragmentAssembly) =>
  assembly.molecules.map(molecule => molecule.atoms.map(atom => [atom.id, Number(atom.x.toFixed(6)), Number(atom.y.toFixed(6))]));
const centre = (box: Box) => ({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 });
const cardOf = (assembly: FragmentAssembly, fragmentId: number) => assembly.cardBox(assembly.cluster(fragmentId));

/** The build piece wholly in the build area and every other card wholly in the tray (the zones as the world holds them). */
function expectZones(assembly: FragmentAssembly, view: FragmentView, label = ""): void {
  const zones = assembly.buildAreaZones(view)!;
  expect(zones, label).not.toBeNull();
  const piece = assembly.cluster(assembly.buildAnchor!);
  for (const cluster of assembly.clusters()) {
    const inBuild = [...cluster].some(id => piece.has(id));
    expect(boxInside(assembly.cardBox(cluster), inBuild ? zones.build : zones.tray), `${label} ${inBuild ? "build piece" : `tray card ${[...cluster]}`}`).toBe(true);
  }
}

/** Every atom of every fragment where its ports say it is, and every joined bond drawn once. */
function expectChemistryKept(assembly: FragmentAssembly, label = ""): void {
  const atoms = new Map<string, string>();
  for (const molecule of assembly.molecules) for (const atom of molecule.atoms) atoms.set(atom.id, molecule.id);
  let expected = 0;
  for (const fragment of assembly.fragments) {
    for (const id of fragment.atomIds) {
      const port = fragment.ports.find(entry => entry.starAtomId === id);
      const present = !port || !port.connectedTo;
      expect(atoms.has(id), `${label} atom ${id}`).toBe(present);
      if (present) expected++;
    }
  }
  expect(atoms.size, label).toBe(expected);
  const joined = assembly.joinedBonds();
  for (const { port, otherPort } of joined) {
    const molecule = assembly.objectOfAtom(port.hostAtomId)!;
    expect(molecule.bonds.some(bond => [bond.fromAtomId, bond.toAtomId].sort().join() === [port.hostAtomId, otherPort.hostAtomId].sort().join()),
      `${label} joined bond`).toBe(true);
  }
}

describe("the build area's zones (rules 1 and 10a)", () => {
  it("deals the build piece into the build area and every other card into the tray, at one scale, the world the viewport", () => {
    for (const view of [area, wide, pageAt(1200, 700).view]) {
      const assembly = built(ethylAcetate(), 3, view);
      expectZones(assembly, view);
      const zones = assembly.buildAreaZones(view)!;
      // The build piece is dealt to the build area's centre; nothing scrolls.
      const at = centre(cardOf(assembly, 3));
      expect(at.x).toBeCloseTo((zones.build.minX + zones.build.maxX) / 2, 5);
      expect(at.y).toBeCloseTo((zones.build.minY + zones.build.maxY) / 2, 5);
      expect(assembly.worldSize(view)).toEqual({ width: Math.ceil(view.width), height: Math.ceil(view.height) });
      expect(assembly.untouched).toBe(true);
    }
  });

  it("deals afresh in its mode when the viewport changes before anything was touched, and keeps the zones when it was", () => {
    const assembly = built();
    expect(assembly.refit(wide)).toBe(true);
    expectZones(assembly, wide);
    expect(assembly.join(port(3, 0), port(2, 0), wide)).toBe(true);
    expect(assembly.refit(area)).toBe(false);
    assembly.relocate(area);
    expectZones(assembly, area);
  });

  it("keeps both zones side by side in the last resort, the world growing downwards", () => {
    const view = { width: 260, height: 90 };
    const assembly = built(fragmentsForProblem(problem("Ibuprofen Methyl Ester")), 4, view);
    expect(assembly.scale).toBeLessThan(1);
    expectZones(assembly, view, "dealt");
    expect(assembly.join(port(4, 0), port(1, 0), view)).toBe(true);
    expectZones(assembly, view, "joined");
    expect(assembly.scale).toBeGreaterThanOrEqual(SCALE_FLOOR);
    const zones = assembly.buildAreaZones(view)!;
    expect(zones.tray.maxX).toBeLessThan(zones.panel.minX);
  });

  it("stacks each zone's cards from its top when a zone has no room even at the smallest scale", () => {
    // A view so short that the build area has no room under its title strip.
    const view = { width: 400, height: 30 };
    const assembly = built(ethylAcetate(), 3, view);
    expect(assembly.scale).toBe(SCALE_FLOOR);
    const world = assembly.worldSize(view);
    expect(world.height).toBeGreaterThan(view.height);
    expect(world.width).toBe(view.width);
    expectZones(assembly, view, "dealt");
    expect(assembly.join(port(3, 0), port(2, 0), view)).toBe(true);
    expectZones(assembly, view, "joined");
    expect(assembly.relocate(area)).toBe(true);
    expect(assembly.scale).toBeGreaterThan(SCALE_FLOOR);
    expectZones(assembly, area, "room again");
  });

  it("changes nothing on today's board: no zones, and the same deal as before", () => {
    const today = new FragmentAssembly();
    today.load(ethylAcetate(), area);
    const explicit = new FragmentAssembly();
    explicit.load(ethylAcetate(), area, null, null);
    expect(today.buildAnchor).toBeNull();
    expect(today.buildAreaZones(area)).toBeNull();
    expect(today.awaitingFirstAction).toBe(false);
    expect(drawing(explicit)).toEqual(drawing(today));
    expect(today.current).toBeNull();
    // An anchor out of range is no anchor.
    const outOfRange = new FragmentAssembly();
    outOfRange.load(ethylAcetate(), area, null, 9);
    expect(outOfRange.buildAnchor).toBeNull();
    expect(drawing(outOfRange)).toEqual(drawing(today));
  });
});

describe("joining onto the build piece (rule 3)", () => {
  it("refuses a join of two open valences in the tray and changes nothing", () => {
    const assembly = built();
    const before = { document: assembly.document, fragments: JSON.stringify(assembly.fragments), current: assembly.current, scale: assembly.scale };
    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(false);
    expect(assembly.notice).toBe(BUILD_AREA_JOIN_NOTICE);
    expect(assembly.document).toBe(before.document);
    expect(JSON.stringify(assembly.fragments)).toBe(before.fragments);
    expect(assembly.current).toBe(before.current);
    expect(assembly.undoStack).toHaveLength(0);
    expect(assembly.awaitingFirstAction).toBe(true);
  });

  it("brings the card to the build piece, which keeps its place and its molecule however small it is", () => {
    // The anchor is a lone CH3 and the card joined to it is larger: the build piece still stays.
    const assembly = built(ethylAcetate(), 0);
    const buildId = assembly.objectOfFragment(0);
    const host = assembly.fragment(0)!.ports[0].hostAtomId;
    const was = assembly.atomPosition(host)!;
    expect(assembly.join(port(3, 0), port(0, 0), area)).toBe(true);
    expect(assembly.objectOfFragment(0)).toBe(buildId);
    expect(assembly.objectOfFragment(3)).toBe(buildId);
    const now = assembly.atomPosition(host)!;
    expect(Math.hypot(now.x - was.x, now.y - was.y)).toBeLessThan(1);
    expect(assembly.current).toBe(0);
    expect(assembly.awaitingFirstAction).toBe(false);
    expectZones(assembly, area);
  });

  it("closes a ring with both open valences on the build piece", () => {
    const assembly = built([templateFromSmiles("C3", "C(*)CC*"), templateFromSmiles("C", "C*")], 0);
    expect(assembly.join(port(0, 0), port(0, 1), area)).toBe(true);
    expect(assembly.cluster(0)).toEqual(new Set([0]));
    expect(assembly.joinedBonds()).toHaveLength(1);
    expectZones(assembly, area);
  });

  it("counts only joins onto the build piece as possible (rule 9)", () => {
    const templates = [templateFromSmiles("CH4", "C"), templateFromSmiles("CH3", "C*"), templateFromSmiles("CH3", "C*")];
    const assembly = built(templates, 0);
    expect(assembly.canJoinAny()).toBe(false);
    const today = new FragmentAssembly();
    today.load(templates, area);
    expect(today.canJoinAny()).toBe(true);
    expect(built(ethylAcetate()).canJoinAny()).toBe(true);
  });

  it("fills open valences with hydrogen cards from the tray, the build piece staying in the build area", () => {
    const templates = [templateFromSmiles("CH2", "C(*)*"), templateFromSmiles("H", "[H]*"), templateFromSmiles("H", "[H]*")];
    const assembly = built(templates, 0);
    expect(assembly.fillOpenValencesWithHydrogens(area)).toBe(true);
    expect(assembly.cluster(0)).toEqual(new Set([0, 1, 2]));
    expect(assembly.current).toBe(0);
    expectZones(assembly, area);
  });
});

describe("breaking in build mode (rule 4)", () => {
  it("keeps the part that holds the anchor in the build area and sends the other to the tray as one card", () => {
    const assembly = built();
    expect(assembly.join(port(3, 0), port(2, 0), area)).toBe(true);
    expect(assembly.join(port(2, 1), port(1, 0), area)).toBe(true);
    const buildId = assembly.objectOfFragment(3);
    // The bond between C(=O) and O: the anchor's part is smaller than the other, and still stays.
    expect(assembly.breakBond(3, "port-3-0", area)).toBe(true);
    expect(assembly.objectOfFragment(3)).toBe(buildId);
    expect(assembly.cluster(3)).toEqual(new Set([3]));
    expect(assembly.cluster(2)).toEqual(new Set([1, 2]));
    expect(assembly.joinedBonds()).toHaveLength(1);
    expect(assembly.current).toBe(3);
    expectZones(assembly, area);

    // A bond inside a tray card breaks too: both parts stay in the tray.
    expect(assembly.breakBond(2, "port-2-1", area)).toBe(true);
    expect(assembly.cluster(2)).toEqual(new Set([2]));
    expect(assembly.cluster(1)).toEqual(new Set([1]));
    expect(assembly.current).toBe(3);
    expectZones(assembly, area);
    expectChemistryKept(assembly);
  });
});

describe("current is always the anchor in build mode (rule 5)", () => {
  it("reads the build piece from the deal on, and a tap on a tray card changes nothing", () => {
    const assembly = built();
    expect(assembly.current).toBe(3);
    expect(assembly.structureGraph()).not.toBeNull();
    expect(assembly.makeCurrent(0)).toBe(false);
    expect(assembly.current).toBe(3);
    expect(assembly.awaitingFirstAction).toBe(true);
    // A press on the build piece ends the wait for the player's first action, once.
    expect(assembly.makeCurrent(3)).toBe(true);
    expect(assembly.awaitingFirstAction).toBe(false);
    expect(assembly.makeCurrent(3)).toBe(false);
    expect(assembly.current).toBe(3);
  });

  it("waits for the first action after a deal and a switch, and a join, a break or an undo ends the wait", () => {
    const assembly = built();
    expect(assembly.join(port(3, 0), port(2, 0), area)).toBe(true);
    expect(assembly.awaitingFirstAction).toBe(false);
    expect(assembly.setBuildArea(null, area)).toBe(true);
    expect(assembly.setBuildArea(3, area)).toBe(true);
    expect(assembly.awaitingFirstAction).toBe(true);
    expect(assembly.undo(area)).toBe(true);
    expect(assembly.awaitingFirstAction).toBe(false);
  });
});

describe("dragging in build mode (rule 6)", () => {
  it("sends a tray card dropped in the build area back to the tray, with the hint", () => {
    const assembly = built();
    const zones = assembly.buildAreaZones(area)!;
    const from = centre(cardOf(assembly, 0));
    assembly.moveCluster(0, centre(zones.build).x - from.x, centre(zones.build).y - from.y);
    expect(assembly.endDrag(0, area)).toBe(true);
    expect(assembly.notice).toBe(BUILD_AREA_DROP_HINT);
    expect(assembly.current).toBe(3);
    expectZones(assembly, area);
  });

  it("puts the build piece back into the build area by the least move, and leaves a card dropped wholly in the tray", () => {
    const assembly = built();
    const zones = assembly.buildAreaZones(area)!;
    const box = cardOf(assembly, 3);
    assembly.moveCluster(3, zones.build.minX - box.maxX + 10, 0);
    expect(assembly.endDrag(3, area)).toBe(true);
    expect(assembly.notice).toBeNull();
    expect(cardOf(assembly, 3).minX).toBeCloseTo(zones.build.minX, 5);
    expectZones(assembly, area);

    const before = assembly.document;
    assembly.moveCluster(0, 2, 2);
    const moved = assembly.document;
    expect(assembly.endDrag(0, area)).toBe(boxInside(cardOf(assembly, 0), zones.tray) ? false : true);
    if (boxInside(cardOf(assembly, 0), zones.tray)) expect(assembly.document).toBe(moved);
    expect(before).not.toBe(moved);
  });

  it("does nothing at the end of a drag on today's board", () => {
    const assembly = new FragmentAssembly();
    assembly.load(ethylAcetate(), area);
    assembly.moveCluster(0, 4000, 0);
    const moved = assembly.document;
    expect(assembly.endDrag(0, area)).toBe(false);
    expect(assembly.document).toBe(moved);
    expect(assembly.notice).toBeNull();
  });
});

describe("undo and switching (rules 7 and 8)", () => {
  it("keeps undo steps through a switch and makes current and the zones right for the mode the board is in", () => {
    const assembly = built();
    expect(assembly.join(port(3, 0), port(2, 0), area)).toBe(true);
    expect(assembly.join(port(2, 1), port(1, 0), area)).toBe(true);
    expect(assembly.setBuildArea(null, area)).toBe(true);
    expect(assembly.buildAnchor).toBeNull();
    // Off: the piece has a join, so it stays current.
    expect(assembly.current).toBe(3);
    expect(assembly.undoStack).toHaveLength(2);
    expect(assembly.undo(area)).toBe(true);
    expect(assembly.current).toBe(3);
    // Undo to the deal, built in build mode: the lone C(=O) has open valences and no join, so nothing is current.
    expect(assembly.undo(area)).toBe(true);
    expect(assembly.current).toBeNull();
    expect(assembly.hasJoinedBonds()).toBe(false);

    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
    expect(assembly.current).toBe(0);
    // The current piece has a join: its largest usable card (CH3 and CH2 are of one size: the first) is the anchor.
    expect(assembly.setBuildArea(3, area)).toBe(true);
    expect(assembly.buildAnchor).toBe(0);
    expect(assembly.current).toBe(0);
    expectZones(assembly, area);
    expect(assembly.undo()).toBe(true);
    expect(assembly.current).toBe(0);
    expectZones(assembly, area, "undo with no view given");
    expectChemistryKept(assembly);
  });

  it("switching on anchors the largest usable card of a current piece with a join, and loses nothing joined", () => {
    const assembly = new FragmentAssembly();
    assembly.load(ethylAcetate(), area);
    expect(assembly.join(port(3, 0), port(2, 0), area)).toBe(true);
    expect(assembly.current).toBe(3);
    // Card 0 is the start card; the piece the player was building, O and C(=O), stays in the build area.
    expect(assembly.setBuildArea(0, area)).toBe(true);
    expect(assembly.buildAnchor).toBe(3);
    expect(assembly.current).toBe(3);
    expect(assembly.cluster(3)).toEqual(new Set([2, 3]));
    expect(assembly.joinedBonds()).toHaveLength(1);
    expectZones(assembly, area);
    // Switching again while on changes nothing.
    expect(assembly.setBuildArea(0, area)).toBe(false);
    expect(assembly.buildAnchor).toBe(3);
    // Only usable cards count: without C(=O) the O is the largest.
    const other = new FragmentAssembly();
    other.load(ethylAcetate(), area);
    expect(other.join(port(3, 0), port(2, 0), area)).toBe(true);
    expect(other.setBuildArea(0, area, [0, 1, 2, 4])).toBe(true);
    expect(other.buildAnchor).toBe(2);
  });

  it("anchors the start card when the current piece has no join, and sends a structure with no usable card to the tray whole, from where it can be joined whole", () => {
    const fresh = new FragmentAssembly();
    fresh.load([templateFromSmiles("CH4", "C"), ...ethylAcetate()], area);
    expect(fresh.makeCurrent(0)).toBe(true);
    expect(fresh.setBuildArea(4, area)).toBe(true);
    expect(fresh.buildAnchor).toBe(4);

    const assembly = new FragmentAssembly();
    assembly.load(ethylAcetate(), area);
    expect(assembly.join(port(2, 0), port(1, 0), area)).toBe(true);
    expect(assembly.setBuildArea(3, area, [0, 3, 4])).toBe(true);
    expect(assembly.buildAnchor).toBe(3);
    expect(assembly.cluster(2)).toEqual(new Set([1, 2]));
    expectZones(assembly, area);
    expect(assembly.join(port(3, 0), port(2, 1), area)).toBe(true);
    expect(assembly.cluster(3)).toEqual(new Set([1, 2, 3]));
    expectZones(assembly, area);
  });

  it("switching off clears current when the piece has no join and an open valence, and keeps a finished one", () => {
    const assembly = built();
    expect(assembly.setBuildArea(null, area)).toBe(true);
    expect(assembly.current).toBeNull();
    expect(assembly.setBuildArea(null, area)).toBe(false);
    const finished = built([templateFromSmiles("CH4", "C"), templateFromSmiles("CH3", "C*")], 0);
    // A press on the build piece is an action: after it, the finished piece stays current.
    expect(finished.makeCurrent(0)).toBe(true);
    expect(finished.setBuildArea(null, area)).toBe(true);
    expect(finished.current).toBe(0);
  });

  it("deals an untouched board afresh in the new mode", () => {
    const assembly = new FragmentAssembly();
    assembly.load(ethylAcetate(), area);
    expect(assembly.setBuildArea(3, area)).toBe(true);
    expect(assembly.untouched).toBe(true);
    expectZones(assembly, area);
    const fresh = built();
    expect(drawing(assembly)).toEqual(drawing(fresh));
    expect(assembly.setBuildArea(null, area)).toBe(true);
    const today = new FragmentAssembly();
    today.load(ethylAcetate(), area);
    expect(drawing(assembly)).toEqual(drawing(today));
  });
});

/** mulberry32 */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("a seeded random walk through build mode", () => {
  const VIEWS: FragmentView[] = [area, wide, pageAt(1200, 700).view, pageAt(1440, 900).view, { width: 420, height: 150 }];
  const WALK = [
    ["Ethyl Acetate", 240],
    ["Methyl 3-nitrobenzoate", 200],
    ["Ibuprofen Methyl Ester", 200],
    ["Ethyl Lactate", 200]
  ] as const;

  it.each(WALK)("%s: the zones, current and every fragment and bond hold after every action", (name, steps) => {
    const entry = problem(name);
    const templates = fragmentsForProblem(entry);
    const start = buildAreaStart(entry, templates)!;
    const random = seeded(7 * (problems.indexOf(entry) + 1));
    const pick = <T>(values: readonly T[]) => values[Math.floor(random() * values.length)];
    let view = area;
    const assembly = new FragmentAssembly();
    assembly.load(templates, view, null, start);
    // `current` when build mode was last switched on (null after the deal): a switch off before any action puts it back.
    let currentWhenOn: number | null = null;
    const counts: Record<string, number> = {};
    for (let step = 0; step < steps; step++) {
      const roll = random();
      const open = assembly.fragments.flatMap(fragment => fragment.ports.filter(entry => !entry.connectedTo)
        .map(entry => ({ ref: { fragmentId: fragment.id, portId: entry.id }, order: entry.bondOrder })));
      let action: string;
      if (roll < 0.3 && open.length > 1) {
        action = "join";
        const a = pick(open);
        const same = open.filter(entry => entry !== a && entry.order === a.order);
        if (same.length === 0) continue;
        const b = pick(same);
        const piece = assembly.buildAnchor === null ? null : assembly.cluster(assembly.buildAnchor);
        const refused = !!piece && !piece.has(a.ref.fragmentId) && !piece.has(b.ref.fragmentId);
        const before = { document: assembly.document, fragments: JSON.stringify(assembly.fragments), current: assembly.current, undo: assembly.undoStack.length };
        const joined = assembly.join(a.ref, b.ref, view);
        if (refused) {
          action = "refused join";
          expect(joined).toBe(false);
          expect(assembly.notice).toBe(BUILD_AREA_JOIN_NOTICE);
          expect(assembly.document).toBe(before.document);
          expect(JSON.stringify(assembly.fragments)).toBe(before.fragments);
          expect(assembly.current).toBe(before.current);
          expect(assembly.undoStack).toHaveLength(before.undo);
        }
      } else if (roll < 0.42) {
        const joined = assembly.joinedBonds();
        if (joined.length === 0) continue;
        action = "break";
        const { fragment, port: cut } = pick(joined);
        const anchor = assembly.buildAnchor;
        const buildId = anchor === null ? undefined : assembly.objectOfFragment(anchor);
        const inBuild = anchor !== null && assembly.cluster(anchor).has(fragment.id);
        if (assembly.breakBond(fragment.id, cut.id, view) && inBuild) {
          // A break never moves the anchor out of the build area, nor out of its molecule.
          expect(assembly.objectOfFragment(anchor)).toBe(buildId);
        }
      } else if (roll < 0.52) {
        action = "undo";
        assembly.undo(random() < 0.5 ? view : undefined);
      } else if (roll < 0.74) {
        action = "drag";
        const fragment = pick(assembly.fragments);
        const before = assembly.current;
        assembly.makeCurrent(fragment.id);
        if (assembly.buildAnchor !== null) expect(assembly.current).toBe(before);
        for (let move = 0; move < 3; move++) assembly.moveCluster(fragment.id, (random() - 0.5) * view.width, (random() - 0.5) * view.height);
        assembly.endDrag(fragment.id, view);
      } else if (roll < 0.86) {
        action = "resize";
        view = pick(VIEWS);
        if (!assembly.refit(view)) assembly.relocate(view);
      } else {
        action = "switch";
        if (assembly.buildAnchor === null) {
          currentWhenOn = assembly.current;
          assembly.setBuildArea(start, view);
        } else {
          const piece = assembly.cluster(assembly.buildAnchor);
          const keeps = [...piece].some(id => assembly.fragment(id)!.ports.some(entry => entry.connectedTo)) ||
            [...piece].every(id => assembly.fragment(id)!.ports.every(entry => entry.connectedTo));
          const waiting = assembly.awaitingFirstAction;
          expect(assembly.setBuildArea(null, view)).toBe(true);
          if (waiting) expect(assembly.current).toBe(currentWhenOn);
          else expect(assembly.current !== null).toBe(keeps);
        }
      }
      counts[action] = (counts[action] ?? 0) + 1;
      const label = `${name} step ${step} (${action})`;
      expectChemistryKept(assembly, label);
      expect(assembly.fragments).toHaveLength(templates.length);
      if (assembly.buildAnchor !== null) {
        expect(assembly.current, label).toBe(assembly.buildAnchor);
        expectZones(assembly, view, label);
        if (assembly.scale > SCALE_FLOOR) {
          expect(assembly.worldSize(view), label).toEqual({ width: Math.ceil(view.width), height: Math.ceil(view.height) });
        }
      } else {
        expect(assembly.current === null || !!assembly.fragment(assembly.current), label).toBe(true);
      }
    }
    for (const action of ["join", "refused join", "break", "undo", "drag", "resize", "switch"]) expect(counts[action] ?? 0, action).toBeGreaterThan(0);
  });
});
