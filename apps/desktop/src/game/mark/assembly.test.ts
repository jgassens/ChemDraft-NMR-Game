// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import * as OCL from "openchemlib";
import {
  ALREADY_BONDED_NOTICE, BOND_ORDER_NOTICE, DEFAULT_VIEW, FragmentAssembly, MIN_ATOM_SEPARATION, MIN_SCISSORS_RADIUS, SAME_ATOM_NOTICE, WORLD_MARGIN,
  type Box, type FragmentView, type PortRef
} from "./assembly";
import { renderFragmentOverlay } from "./fragmentCanvas";
import { fakeContext2d } from "./testContext2d";
import { fragmentsForProblem, generateFragments, templateFromSmiles } from "./fragments";
import { LEVELS } from "./levels";
import { elementCounts, formulaFromCounts } from "./molecule";
import { moleculeSvg } from "./moleculeLayer";
import { isSolved } from "./solved";
import { assembledRead, assembledStructure, closestAcrossClustersPx, closestAtoms, cutBondPairs, pageAt } from "./testMolecules";

/** The fragment viewport of a 1280 x 800 window. */
const area = pageAt(1280, 800).view;
/** The reviewers' small window, 680 x 550. */
const smallArea = pageAt(680, 550).view;
const port = (fragmentId: number, index: number): PortRef => ({ fragmentId, portId: `port-${fragmentId}-${index}` });
const problems = LEVELS.flatMap(level => level.problems);

/** CH3*, *CH2*, *O*, *C(=O)* and CH3*: ethyl acetate's pieces. */
function ethylAcetatePieces(): FragmentAssembly {
  const assembly = new FragmentAssembly();
  assembly.load([
    templateFromSmiles("CH3", "C*"),
    templateFromSmiles("CH2", "C(*)*"),
    templateFromSmiles("O", "O(*)*"),
    templateFromSmiles("CO", "C(*)(=O)*"),
    templateFromSmiles("CH3", "C*")
  ], area);
  return assembly;
}

const overlaps = (a: Box, b: Box) => a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
const formula = (assembly: FragmentAssembly) => formulaFromCounts(elementCounts(assembledRead(assembly).molecule));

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

describe("fragment assembly on ChemDraft molecules", () => {
  it("makes every fragment a ChemDraft molecule in ChemDraft's layout, placed without overlap, none of them special", () => {
    for (const smiles of ["COC(=O)C(C)c1ccc(CC(C)C)cc1", "CC(C)(Oc1ccc(Cl)cc1)C(=O)O", "CCOC(=O)CC(=O)OCC"]) {
      const assembly = new FragmentAssembly();
      assembly.load(generateFragments(smiles), area);
      expect(assembly.molecules).toHaveLength(assembly.fragments.length);
      expect(assembly.molecules.every(molecule => molecule.type === "molecule" && molecule.style.source === "chemdraft-native-drawing")).toBe(true);
      expect(closestAtoms(assembly)).toBeGreaterThanOrEqual(MIN_ATOM_SEPARATION);
      // No starting structure: nothing is the current piece, so nothing is predicted or checked yet.
      expect(assembly.current).toBeNull();
      expect(assembly.structureGraph()).toBeNull();
      const boxes = assembly.clusters().map(cluster => assembly.cardBox(cluster));
      const world = assembly.worldSize(area);
      for (let i = 0; i < boxes.length; i++) {
        expect(boxes[i].minX).toBeGreaterThanOrEqual(WORLD_MARGIN - 0.001);
        expect(boxes[i].maxX).toBeLessThanOrEqual(world.width - WORLD_MARGIN + 0.001);
        expect(boxes[i].minY).toBeGreaterThanOrEqual(WORLD_MARGIN - 0.001);
        expect(boxes[i].maxY).toBeLessThanOrEqual(world.height - WORLD_MARGIN + 0.001);
        for (let j = i + 1; j < boxes.length; j++) expect(overlaps(boxes[i], boxes[j]), `${smiles} ${i}/${j}`).toBe(false);
      }
    }
  });

  it("draws open valences as unlabelled atoms on valence-counting bonds and leaves them out of the structure", () => {
    const assembly = ethylAcetatePieces();
    const [methyl] = assembly.molecules;
    expect(methyl.atoms).toHaveLength(2);
    // A real bond of the port's order (ChemDraft counts it in the host's valence), not a dashed dative one.
    expect(methyl.bonds[0]).toMatchObject({ order: "single" });
    expect(methyl.bonds[0].display).toBeUndefined();
    expect(methyl.atoms.find(atom => atom.id === "f0a1")).toMatchObject({ labelVisible: false });
    expect(assembly.openValenceBondIds()).toContain(methyl.bonds[0].id);
    // Nothing is read until the first join: a tap on a card before it changes nothing.
    expect(assembly.structureGraph()).toBeNull();
    expect(assembly.makeCurrent(0)).toBe(false);
    expect(assembly.structureGraph()).toBeNull();
    expect(assembly.openValenceAtomIds().size).toBe(8);
    // Once something is joined, the CH3 card tapped alone reads as methane.
    expect(assembly.join(port(2, 0), port(3, 0), area)).toBe(true);
    expect(assembly.makeCurrent(0)).toBe(true);
    expect(formula(assembly)).toBe("CH4");
  });

  it("joins open valences into one ChemDraft molecule and counts the rest as H", () => {
    const assembly = ethylAcetatePieces();
    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
    expect(assembly.molecules).toHaveLength(4);
    const joined = assembly.molecules.find(molecule => molecule.atoms.some(atom => atom.id === "f0a0"))!;
    expect(joined.bonds.find(bond => bond.id.startsWith("join_"))).toMatchObject({ fromAtomId: "f0a0", toAtomId: "f1a0", order: "single" });
    expect(formula(assembly)).toBe("C2H6");
    expect(assembly.openValencesOnCurrent()).toBe(1);
    expect(assembly.cluster(0)).toEqual(new Set([0, 1]));
    expect(closestAtoms(assembly)).toBeGreaterThanOrEqual(MIN_ATOM_SEPARATION);
  });

  it("refuses same-atom, already-joined and mismatched-order joins", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH2", "C(*)*"), templateFromSmiles("CH2=", "C(=*)*"), templateFromSmiles("CH3", "C*")], area);
    expect(assembly.join(port(0, 0), port(0, 1))).toBe(false);
    expect(assembly.join(port(0, 0), port(1, 0))).toBe(false); // single vs double
    expect(assembly.join(port(0, 0), port(1, 1))).toBe(true);
    expect(assembly.join(port(0, 0), port(2, 0))).toBe(false); // already joined
    expect(assembly.undoStack).toHaveLength(1);
  });

  it("refuses, visibly, to join two open valences whose atoms are already bonded, keeping both open", () => {
    // Two C(*)* joined twice used to use up both ports without a second bond and read as ethane.
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH2", "C(*)*"), templateFromSmiles("CH2", "C(*)*")], area);
    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
    const before = assembly.document;
    expect(assembly.join(port(0, 1), port(1, 1), area)).toBe(false);
    expect(assembly.notice).toBe(ALREADY_BONDED_NOTICE);
    expect(assembly.document).toBe(before);
    expect(assembly.undoStack).toHaveLength(1);
    expect(assembly.port(port(0, 1))!.connectedTo).toBeNull();
    expect(assembly.port(port(1, 1))!.connectedTo).toBeNull();
    expect(assembly.openValencesOnCurrent()).toBe(2);
    expect(assembly.molecules[0].bonds.filter(bond => bond.id.startsWith("join_"))).toHaveLength(1);
    // The next successful action clears the notice.
    expect(assembly.undo()).toBe(true);
    expect(assembly.notice).toBeNull();
  });

  it("keeps the hydrogen counts and radicals a fragment's SMILES states", () => {
    const read = (first: string, second: string) => {
      const assembly = new FragmentAssembly();
      assembly.load([templateFromSmiles("A", first), templateFromSmiles("B", second)], area);
      expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
      return assembledRead(assembly).molecule;
    };
    // OpenChemLib's canonical SMILES (its ID code also records how a hydrogen count was given).
    const same = (molecule: OCL.Molecule, smiles: string) => molecule.toIsomericSmiles() === OCL.Molecule.fromSmiles(smiles).toIsomericSmiles();
    const ethyl = read("[CH2]*", "C*");
    expect(same(ethyl, "[CH2]C")).toBe(true);
    expect(same(ethyl, "CC")).toBe(false);
    const ammonium = read("[NH2+]*", "C*");
    expect(same(ammonium, "C[NH2+]")).toBe(true);
    expect(same(ammonium, "C[NH3+]")).toBe(false);
    // An open valence left on an atom with a stated count still becomes H: [CH](*)* + C* is the ethyl radical.
    const radical = read("[CH](*)*", "C*");
    expect(same(radical, "[CH2]C")).toBe(true);
  });

  it("labels atoms as they are in the fragment: O with two open valences is O, lone atoms show CH3 and OH", () => {
    const assembly = new FragmentAssembly();
    assembly.load([
      templateFromSmiles("CH3", "C*"), templateFromSmiles("O", "O(*)*"), templateFromSmiles("OH", "O*"),
      templateFromSmiles("CO", "C(*)(=O)*"), templateFromSmiles("CH2", "C(*)*")
    ], area);
    const svg = moleculeSvg(assembly.document, 1200, 800, { zoom: assembly.zoom, openValenceBondIds: assembly.openValenceBondIds() });
    const labels = [...svg.matchAll(/data-atom-label="([^"]*)"/g)].map(match => match[1]).sort();
    // One label per one-heavy-atom piece and the carbonyl O; the carbonyl C and the open valences have none.
    expect(labels).toHaveLength(5);
    expect(labels.some(label => /OH2|H2O|CH4|H4C/.test(label))).toBe(false);
    expect(labels.filter(label => /^(O|OH|HO)$/.test(label))).toHaveLength(3);
    expect(labels.filter(label => /^(CH3|H3C)$/.test(label))).toHaveLength(1);
    expect(labels.filter(label => /^(CH2|H2C)$/.test(label))).toHaveLength(1);
    // The open-valence bonds are his dashed red stubs.
    expect(svg.match(/data-open-valence="true"/g)?.length).toBe(assembly.openValenceBondIds().size);
    // Once joined, the methyl is drawn as ChemDraft draws a chain end: no label.
    expect(assembly.join(port(0, 0), port(4, 0), area)).toBe(true);
    const joined = moleculeSvg(assembly.document, 1200, 800, { zoom: assembly.zoom, openValenceBondIds: assembly.openValenceBondIds() });
    expect([...joined.matchAll(/data-atom-label="([^"]*)"/g)].map(match => match[1]).filter(label => /C/.test(label))).toEqual([]);
  });

  it("joins two cards neither of which was dealt first into the current piece, then joins fragment 0 to it", () => {
    const assembly = ethylAcetatePieces();
    expect(assembly.join(port(3, 1), port(4, 0), area)).toBe(true);
    expect(assembly.clusters()).toHaveLength(4);
    // The CO and CH3 piece is the current one: acetaldehyde, its open valence counted as H.
    expect(assembly.currentCluster()).toEqual(new Set([3, 4]));
    expect(formula(assembly)).toBe("C2H4O");
    expect(assembly.join(port(0, 0), port(3, 0), area)).toBe(true);
    expect(assembly.currentCluster()).toEqual(new Set([0, 3, 4]));
    expect(formula(assembly)).toBe("C3H6O");
    expect(isSolved("CC(C)=O", assembledStructure(assembly))).toBe(true);
  });

  it("closes a ring between fragments of one cluster", () => {
    const assembly = new FragmentAssembly();
    assembly.load(generateFragments("C1COCCO1"), area);
    for (const [a, b] of cutBondPairs(assembly)) expect(assembly.join(a, b, area)).toBe(true);
    expect(assembly.molecules).toHaveLength(1);
    expect(isSolved("C1COCCO1", assembledStructure(assembly))).toBe(true);
    expect(closestAtoms(assembly)).toBeGreaterThanOrEqual(MIN_ATOM_SEPARATION);
    // Breaking a ring bond leaves one cluster, laid out again.
    const joined = assembly.joinedBonds()[0];
    expect(assembly.breakBond(joined.fragment.id, joined.port.id, area)).toBe(true);
    expect(assembly.clusters()).toHaveLength(1);
    expect(closestAtoms(assembly)).toBeGreaterThanOrEqual(MIN_ATOM_SEPARATION);
    // The opened ring: HOCH2CH2OCH2CH3 or CH3OCH2CH2OCH3, whichever bond was first.
    expect(formula(assembly)).toBe("C4H10O2");
    expect(isSolved("OCCOCC", assembledStructure(assembly)) || isSolved("COCCOC", assembledStructure(assembly))).toBe(true);
  });

  it("breaks a joined bond into two molecules, moves the loose part clear of the rest, and undoes joins and breaks", () => {
    const assembly = ethylAcetatePieces();
    assembly.join(port(0, 0), port(1, 0), area);
    assembly.join(port(1, 1), port(2, 0), area);
    expect(formula(assembly)).toBe("C2H6O");
    expect(assembly.hasJoinedBonds()).toBe(true);
    const hit = assembly.joinedBonds().find(j => (j.fragment.id === 1 && j.other.id === 2) || (j.fragment.id === 2 && j.other.id === 1))!;
    expect(assembly.breakBond(hit.fragment.id, hit.port.id, area)).toBe(true);
    expect(formula(assembly)).toBe("C2H6");
    expect(assembly.molecules).toHaveLength(4);
    expect(closestAtoms(assembly)).toBeGreaterThanOrEqual(MIN_ATOM_SEPARATION);
    const loose = assembly.cardBox(assembly.cluster(2));
    for (const cluster of assembly.clusters().filter(c => !c.has(2))) {
      expect(overlaps(loose, assembly.cardBox(cluster))).toBe(false);
    }
    expect(assembly.undo()).toBe(true);
    expect(formula(assembly)).toBe("C2H6O");
    expect(assembly.undo()).toBe(true);
    expect(assembly.undo()).toBe(true);
    // Back to the deal: no current piece, nothing read.
    expect(assembly.current).toBeNull();
    expect(assembledRead(assembly).status).toBe("empty");
    expect(assembly.molecules).toHaveLength(5);
    expect(assembly.undo()).toBe(false);
  });

  it("hit-tests open valences, joined bonds and clusters, and moves a whole cluster", () => {
    const assembly = ethylAcetatePieces();
    assembly.join(port(0, 0), port(1, 0), area);
    const star = assembly.portPosition(port(1, 1))!;
    expect(assembly.hitTestOpenPort(star.x + 5, star.y)).toEqual(port(1, 1));
    expect(assembly.hitTestOpenPort(star.x + 40, star.y + 40)).toBeNull();
    const a = assembly.atomPosition("f0a0")!;
    const b = assembly.atomPosition("f1a0")!;
    expect(assembly.hitTestJoinedBond((a.x + b.x) / 2, (a.y + b.y) / 2)).toMatchObject({ fragAId: 0 });
    expect(assembly.hitTestCluster(a.x, a.y)).toBe(0);
    const other = assembly.atomPosition("f2a0")!;
    assembly.moveCluster(1, 30, -20);
    expect(assembly.atomPosition("f0a0")!.x).toBeCloseTo(a.x + 30);
    expect(assembly.atomPosition("f1a0")!.y).toBeCloseTo(b.y - 20);
    expect(assembly.atomPosition("f2a0")).toEqual(other);
  });

  it("keeps charges, and an isotope label, through joins", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("Ar", "*c1ccc(*)cc1"), templateFromSmiles("NO2", "*[N+](=O)[O-]"), templateFromSmiles("OMe", "*O[13CH3]")], area);
    assembly.join(port(0, 0), port(1, 0), area);
    expect(formula(assembly)).toBe("C6H5NO2");
    assembly.join(port(0, 1), port(2, 0), area);
    expect(isSolved("[13CH3]Oc1ccc([N+](=O)[O-])cc1", assembledStructure(assembly))).toBe(true);
    expect(isSolved("COc1ccc([N+](=O)[O-])cc1", assembledStructure(assembly))).toBe(false);
    expect(assembly.summaries()[1]).toBe("NO2: *[N+](=O)[O-] (open * = 0)");
  });
});

describe("joined clusters never draw two atoms on one spot", () => {
  it("draws both CH3 groups apart in the recorded Isopropyl Acetate join order", () => {
    const problem = problems.find(entry => entry.name === "Isopropyl Acetate")!;
    const assembly = new FragmentAssembly();
    assembly.load(generateFragments(problem.smiles), area);
    const byFormula = (formulaText: string, ports: number) => assembly.fragments.filter(fragment =>
      fragment.id !== 0 && fragment.template.formula === formulaText && fragment.ports.length === ports);
    const [methine] = byFormula("CH", 3);
    const [carbonyl] = byFormula("CO", 2);
    const [oxygen] = byFormula("O", 2);
    const [methylA, methylB] = byFormula("CH3", 1);
    const ref = (fragment: { id: number }, index: number) => port(fragment.id, index);
    // CH3 to the CH piece, then C(=O), then O, then the CH's last valence to the first CH3 (recorded
    // live); then the other CH3 on the O.
    const steps: [PortRef, PortRef][] = [
      [ref(methylA, 0), ref(methine, 0)],
      [ref(methine, 1), ref(carbonyl, 0)],
      [ref(carbonyl, 1), ref(oxygen, 0)],
      [ref(methine, 2), port(0, 0)],
      [ref(oxygen, 1), ref(methylB, 0)]
    ];
    for (const [a, b] of steps) {
      expect(assembly.join(a, b, area)).toBe(true);
      expect(closestAtoms(assembly)).toBeGreaterThanOrEqual(MIN_ATOM_SEPARATION);
    }
    expect(isSolved("COC(=O)C(C)C", assembledStructure(assembly))).toBe(true); // methyl isobutyrate
    expect(isSolved(problem.smiles, assembledStructure(assembly))).toBe(false);
  });

  it.each(problems.map(problem => [problem.name, problem.smiles]))("%s: seeded random join orders keep atoms apart and build exactly the target", (_name, smiles) => {
    for (const seed of [1, 2, 3]) {
      const random = seeded(seed * 7919 + smiles.length);
      const assembly = new FragmentAssembly();
      assembly.load(generateFragments(smiles), area);
      const pairs = cutBondPairs(assembly);
      for (let i = pairs.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
      }
      for (const pair of pairs) {
        const [a, b] = random() < 0.5 ? pair : [pair[1], pair[0]];
        expect(assembly.join(a, b, area), `${smiles} seed ${seed}`).toBe(true);
        expect(closestAtoms(assembly), `${smiles} seed ${seed}`).toBeGreaterThanOrEqual(MIN_ATOM_SEPARATION);
      }
      expect(assembly.molecules).toHaveLength(1);
      expect(assembly.unusedFragments()).toBe(0);
      expect(isSolved(smiles, assembledStructure(assembly)), `${smiles} seed ${seed}`).toBe(true);
    }
  });
});

describe("clusters never overlap silently", () => {
  /** Atoms of one cluster apart, and every atom and badge of one cluster clear of every other cluster. */
  const expectSound = (assembly: FragmentAssembly, label: string) => {
    expect(closestAtoms(assembly), label).toBeGreaterThanOrEqual(MIN_ATOM_SEPARATION);
    expect(closestAcrossClustersPx(assembly), label).toBeGreaterThan(0);
  };
  const named = (name: string) => fragmentsForProblem(problems.find(problem => problem.name === name)!);

  it("reopens both open valences of a broken bond clear of each other (2-(4-Chlorophenoxy)-2-methylpropanoic Acid)", () => {
    for (const where of [DEFAULT_VIEW, area, smallArea]) {
      const assembly = new FragmentAssembly();
      assembly.load(named("2-(4-Chlorophenoxy)-2-methylpropanoic Acid"), where);
      expect(assembly.notice).toBeNull();
      const steps: [PortRef, PortRef][] = [
        [port(2, 0), port(6, 1)], [port(0, 0), port(3, 1)], [port(3, 3), port(6, 0)], [port(2, 1), port(3, 2)], [port(3, 0), port(5, 0)]
      ];
      for (const [a, b] of steps) {
        expect(assembly.join(a, b, where)).toBe(true);
        expectSound(assembly, `${where.width} join`);
      }
      expect(assembly.breakBond(2, "port-2-0", where)).toBe(true);
      expect(assembly.notice).toBeNull();
      expectSound(assembly, `${where.width} break`);
      const starA = assembly.portPosition(port(2, 0))!;
      const starB = assembly.portPosition(port(6, 1))!;
      for (const [star, host] of [[starA, assembly.port(port(6, 1))!.hostAtomId], [starB, assembly.port(port(2, 0))!.hostAtomId]] as const) {
        const hostPosition = assembly.atomPosition(host)!;
        expect(Math.hypot(star.x - hostPosition.x, star.y - hostPosition.y)).toBeGreaterThan(2 * assembly.badgeRadius);
      }
    }
  });

  it("deals Ibuprofen Methyl Ester on a small window with every badge and atom apart", () => {
    const assembly = new FragmentAssembly();
    assembly.load(named("Ibuprofen Methyl Ester"), smallArea);
    expect(assembly.notice).toBeNull();
    expectSound(assembly, "reset");
  });

  it("joins the ring of Methyl 3-nitrobenzoate to its oxygen without touching another cluster", () => {
    for (const where of [DEFAULT_VIEW, smallArea]) {
      const assembly = new FragmentAssembly();
      assembly.load(named("Methyl 3-nitrobenzoate"), where);
      expect(assembly.fragments[2].smiles).toBe("*c1cc(*)ccc1");
      expect(assembly.fragments[3].smiles).toBe("*O*");
      expect(assembly.join(port(2, 0), port(3, 1), where)).toBe(true);
      expectSound(assembly, String(where.width));
    }
  });

  it.each(problems.map(problem => [problem.name]))("%s: dealt on a small window without overlap or a notice", name => {
    const assembly = new FragmentAssembly();
    assembly.load(named(name), smallArea);
    expect(assembly.notice).toBeNull();
    expectSound(assembly, name);
  });

  it("never refuses a join for lack of room: in a tiny view the world's scale goes down instead", () => {
    const assembly = ethylAcetatePieces();
    const tiny: FragmentView = { width: 100, height: 60 };
    const scale = assembly.scale;
    expect(assembly.join(port(0, 0), port(1, 0), tiny)).toBe(true);
    expect(assembly.notice).toBeNull();
    expect(assembly.undoStack).toHaveLength(1);
    expectSound(assembly, "tiny");
    expect(assembly.allPlacedSoundly()).toBe(true);
    expect(assembly.scale).toBeLessThan(scale);
    // Every card in view, so the world is no larger than the view.
    expect(assembly.worldSize(tiny)).toEqual({ width: 100, height: 60 });
  });
});

describe("the fragment world grows instead of refusing or overlapping", () => {
  const ethylAcetate = () => fragmentsForProblem(problems.find(problem => problem.name === "Ethyl Acetate")!);
  /** Every cluster box inside the world and, where the viewport is as wide as the world, inside it across. */
  const expectInWorld = (assembly: FragmentAssembly, where: FragmentView, label: string, dealtHere = true) => {
    const world = assembly.worldSize(where);
    for (const molecule of assembly.molecules) {
      const box = assembly.containerBox(molecule.id);
      expect(box.minX, label).toBeGreaterThanOrEqual(WORLD_MARGIN - 0.001);
      expect(box.minY, label).toBeGreaterThanOrEqual(WORLD_MARGIN - 0.001);
      expect(box.maxX, label).toBeLessThanOrEqual(world.width + 0.001);
      expect(box.maxY, label).toBeLessThanOrEqual(world.height + 0.001);
      // A cluster narrower than the viewport is dealt within its width: only scrolling down reaches more.
      if (dealtHere && box.maxX - box.minX <= where.width - 2 * WORLD_MARGIN) expect(box.maxX, label).toBeLessThanOrEqual(where.width - WORLD_MARGIN + 0.001);
    }
    expect(assembly.allPlacedSoundly(), label).toBe(true);
  };

  it("deals in a desktop window with every card together at the viewport's centre, all inside it at full size", () => {
    const assembly = new FragmentAssembly();
    assembly.load(ethylAcetate(), area);
    expectInWorld(assembly, area, "1280");
    const world = assembly.worldSize(area);
    expect(world).toEqual({ width: Math.ceil(area.width), height: Math.ceil(area.height) });
    expect(assembly.scale).toBe(1);
    expect(assembly.untouched).toBe(true);
    const boxes = assembly.molecules.map(molecule => assembly.containerBox(molecule.id));
    const minX = Math.min(...boxes.map(box => box.minX));
    const maxX = Math.max(...boxes.map(box => box.maxX));
    const minY = Math.min(...boxes.map(box => box.minY));
    const maxY = Math.max(...boxes.map(box => box.maxY));
    expect((minX + maxX) / 2).toBeCloseTo(area.width / 2, 5);
    expect((minY + maxY) / 2).toBeCloseTo(area.height / 2, 5);
  });

  it("scales a deal down to fit a small viewport rather than putting any card outside it", () => {
    for (const where of [pageAt(680, 400).view, pageAt(375, 667).view, { width: 206, height: 114 }]) {
      const label = `${where.width} x ${where.height}`;
      const assembly = new FragmentAssembly();
      assembly.load(Array.from({ length: 12 }, () => templateFromSmiles("CH3", "C*")), where);
      expect(assembly.notice, label).toBeNull();
      expectInWorld(assembly, where, label);
      expect(assembly.scale, label).toBeLessThan(1);
      expect(assembly.worldSize(where), label).toEqual({ width: Math.ceil(where.width), height: Math.ceil(where.height) });
      expect(assembly.join(port(0, 0), port(1, 0), where), label).toBe(true);
      expect(assembly.breakBond(0, "port-0-0", where), label).toBe(true);
      expect(assembly.notice, label).toBeNull();
      expectInWorld(assembly, where, `${label} after join and break`);
    }
  });

  it("never moves a fragment when the window changes: the world only grows or shrinks around them", () => {
    const assembly = new FragmentAssembly();
    assembly.load(ethylAcetate(), area);
    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
    const document = assembly.document;
    const narrow = pageAt(680, 550).view;
    // A narrower viewport: the same drawing, a world wider than the viewport to scroll across.
    expect(assembly.worldSize(narrow).width).toBeGreaterThan(narrow.width);
    expect(assembly.document).toBe(document);
    // Undo after the resize restores the drawing exactly as it was.
    expect(assembly.undo()).toBe(true);
    expectInWorld(assembly, narrow, "undo after resize", false);
    expect(assembly.notice).toBeNull();
  });

  it("draws the Break a Bond scissors the size a click on them reaches, at every scale, and a click inside one hits its bond", () => {
    const assembly = ethylAcetatePieces();
    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
    expect(assembly.join(port(1, 1), port(2, 0), area)).toBe(true);
    expect(assembly.join(port(2, 1), port(3, 0), area)).toBe(true);
    for (const scale of [1, 0.75, 0.6, 0.4, 0.25, 0.1, 0.02]) {
      assembly.scale = scale;
      const radius = assembly.scissorsRadius;
      expect(radius, `scale ${scale}`).toBeCloseTo(Math.max(MIN_SCISSORS_RADIUS, 10 * scale), 9);
      const bonds = assembly.joinedBonds().map(({ fragment, port: p, other, otherPort }) => {
        const a = assembly.atomPosition(p.hostAtomId)!;
        const b = assembly.atomPosition(otherPort.hostAtomId)!;
        return { ref: { fragAId: fragment.id, portAId: p.id, fragBId: other.id, portBId: otherPort.id }, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      });
      expect(bonds).toHaveLength(3);

      // The scissors as drawn: one circle of scissorsRadius on each joined bond's midpoint.
      const recorder = fakeContext2d();
      const canvas = document.createElement("canvas");
      vi.spyOn(canvas, "getContext").mockReturnValue(recorder.context as never);
      vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) });
      renderFragmentOverlay(canvas, assembly, { selectedPort: null, hoverPort: null, breakBondMode: true, hoverJoinedBond: null }, { x: 0, y: 0 });
      const arcs = recorder.calls.filter(call => call.name === "arc").map(call => call.args as number[]);
      for (const { mid } of bonds) {
        const drawn = arcs.filter(([x, y]) => Math.abs(x - mid.x) < 1e-9 && Math.abs(y - mid.y) < 1e-9);
        expect(drawn.map(arc => arc[2]), `scale ${scale}`).toEqual([radius]);
      }

      // A click anywhere inside a visible pair of scissors (not under one drawn later) breaks that bond.
      bonds.forEach(({ ref, mid }, i) => {
        for (const r of [0, 0.5 * radius, 0.98 * radius]) {
          for (let k = 0; k < 12; k++) {
            const point = { x: mid.x + r * Math.cos((k * Math.PI) / 6), y: mid.y + r * Math.sin((k * Math.PI) / 6) };
            if (bonds.slice(i + 1).some(later => Math.hypot(point.x - later.mid.x, point.y - later.mid.y) <= radius)) continue;
            expect(assembly.hitTestJoinedBond(point.x, point.y), `scale ${scale}, bond ${i}, r ${r}, k ${k}`).toEqual(ref);
          }
        }
      });
    }
  });

  it("never grows the world by a pixel for floating-point error at an exact fit", () => {
    const view: FragmentView = { width: 169, height: 300, pageLeft: 0, pageTop: 0, pageWidth: 169 };
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH3", "C*")], view);
    const id = assembly.objectOfFragment(0)!;
    const box = assembly.containerBox(id);
    // Right up to the margin, a hair past it as floating point lands it (165.00000000000003 in his report).
    assembly.moveCluster(0, view.width - WORLD_MARGIN - box.maxX + 1e-9, 0);
    const moved = assembly.containerBox(id);
    expect(moved.maxX + WORLD_MARGIN).toBeGreaterThan(view.width);
    expect(moved.maxX + WORLD_MARGIN).toBeLessThan(view.width + 1e-6);
    expect(assembly.worldSize(view)).toEqual({ width: 169, height: 300 });
    // A real overflow still grows it, to whole pixels.
    assembly.moveCluster(0, 1.5, 0);
    expect(assembly.worldSize(view).width).toBe(171);
  });

  it("keeps a dragged cluster inside the world's top and left edges", () => {
    const assembly = new FragmentAssembly();
    assembly.load(ethylAcetate(), area);
    assembly.moveCluster(2, -5000, -5000);
    const box = assembly.cardBox(assembly.cluster(2));
    expect(box.minX).toBeCloseTo(WORLD_MARGIN);
    expect(box.minY).toBeCloseTo(WORLD_MARGIN);
  });
});

describe("open valences and stated hydrogens count as exactly the hydrogens they are", () => {
  it("counts a [2H] label once: [2H]CC built from its generated fragments solves [2H]CC", () => {
    const assembly = new FragmentAssembly();
    assembly.load(fragmentsForProblem({ smiles: "[2H]CC" }), area);
    for (const [a, b] of cutBondPairs(assembly)) expect(assembly.join(a, b, area)).toBe(true);
    expect(assembly.unusedFragments()).toBe(0);
    expect(formula(assembly)).toBe("C2H6");
    expect(isSolved("[2H]CC", assembledStructure(assembly))).toBe(true);
    expect(isSolved("CC", assembledStructure(assembly))).toBe(false);
  });

  it("solves a [2H]-labelled custom target from its own fragment list", () => {
    const problem = { smiles: "[2H]C([2H])C(=O)OC", fragments: [{ name: "CD2", smiles: "[2H]C([2H])*" }, { name: "CO", smiles: "*C(=O)*" }, { name: "OMe", smiles: "*OC" }] };
    const templates = fragmentsForProblem(problem);
    expect(templates[0].atoms.find(atom => atom.element === "C")!.hCount).toBe(1);
    const assembly = new FragmentAssembly();
    assembly.load(templates, area);
    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
    expect(assembly.join(port(1, 1), port(2, 0), area)).toBe(true);
    expect(isSolved(problem.smiles, assembledStructure(assembly))).toBe(true);
  });

  it("caps every open valence of the current piece with one H whatever the element's default valence", () => {
    const read = (smiles: string) => {
      const assembly = new FragmentAssembly();
      assembly.load([templateFromSmiles("X", smiles)], area);
      // The card alone as the current piece (a tap cannot make a card with open valences current before a join).
      assembly.current = 0;
      return assembly;
    };
    const phosphine = read("P(C)(C)(C)(*)*");
    expect(formula(phosphine)).toBe("C3H11P");
    expect(isSolved("CP(C)C", assembledStructure(phosphine))).toBe(false);
    const sulfane = read("CS(C)(*)*");
    expect(formula(sulfane)).toBe("C2H8S");
    expect(isSolved("CSC", assembledStructure(sulfane))).toBe(false);
    const ammonium = read("C[N+](C)(C)*");
    expect(formula(ammonium)).toBe("C3H10N");
    expect(isSolved("C[NH+](C)C", assembledStructure(ammonium))).toBe(true);
    // Ordinary hosts are unchanged: C* is methane, *O* is water.
    expect(formula(read("C*"))).toBe("CH4");
    expect(formula(read("*O*"))).toBe("H2O");
  });

  it("replaces the notice on every join attempt", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH2", "C(*)*"), templateFromSmiles("CH2", "C(*)*"), templateFromSmiles("CH=", "C(=*)*")], area);
    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
    expect(assembly.join(port(0, 1), port(1, 1), area)).toBe(false);
    expect(assembly.notice).toBe(ALREADY_BONDED_NOTICE);
    expect(assembly.join(port(0, 1), port(2, 0), area)).toBe(false);
    expect(assembly.notice).toBe(BOND_ORDER_NOTICE);
    // Two open valences of one atom: refused, and the notice says so.
    expect(assembly.join(port(2, 0), port(2, 1), area)).toBe(false);
    expect(assembly.notice).toBe(SAME_ATOM_NOTICE);
  });
});
