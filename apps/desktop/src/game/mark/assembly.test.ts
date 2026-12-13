// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import * as OCL from "openchemlib";
import {
  ALREADY_BONDED_NOTICE, BOND_ORDER_NOTICE, defaultLayoutArea, FragmentAssembly, LOAD_OVERLAP_NOTICE, measuredLayoutArea, MIN_ATOM_SEPARATION,
  NO_ROOM_NOTICE, type Box, type LayoutArea, type PortRef
} from "./assembly";
import { fragmentsForProblem, generateFragments, templateFromSmiles } from "./fragments";
import { LEVELS } from "./levels";
import { elementCounts, formulaFromCounts } from "./molecule";
import { moleculeSvg } from "./moleculeLayer";
import { isSolved } from "./solved";
import { assembledRead, assembledStructure, closestAcrossClustersPx, closestAtoms, cutBondPairs } from "./testMolecules";

const area = defaultLayoutArea(1200, 800, 325, 160);
/** The reviewers' small window: a 680 x 550 canvas under a 325 px spectrum panel. */
const smallArea = defaultLayoutArea(680, 550, 325, 160);
const port = (fragmentId: number, index: number): PortRef => ({ fragmentId, portId: `port-${fragmentId}-${index}` });
const problems = LEVELS.flatMap(level => level.problems);

/** CH3* (primary), *CH2*, *O*, *C(=O)* and CH3*: ethyl acetate's pieces. */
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
  it("makes every fragment a ChemDraft molecule in ChemDraft's layout, placed without overlap, fragment 1 fixed", () => {
    for (const smiles of ["COC(=O)C(C)c1ccc(CC(C)C)cc1", "CC(C)(Oc1ccc(Cl)cc1)C(=O)O", "CCOC(=O)CC(=O)OCC"]) {
      const assembly = new FragmentAssembly();
      assembly.load(generateFragments(smiles), area);
      expect(assembly.molecules).toHaveLength(assembly.fragments.length);
      expect(assembly.molecules.every(molecule => molecule.type === "molecule" && molecule.style.source === "chemdraft-native-drawing")).toBe(true);
      expect(closestAtoms(assembly)).toBeGreaterThanOrEqual(MIN_ATOM_SEPARATION);
      expect(assembly.fragments[0].isFixed).toBe(true);
      expect(assembly.fragments.slice(1).every(fragment => !fragment.isFixed)).toBe(true);
      const boxes = assembly.clusters().map(cluster => assembly.clusterBox(cluster, assembly.clusterPad));
      for (let i = 0; i < boxes.length; i++) {
        expect(boxes[i].minX).toBeGreaterThanOrEqual(area.left - 0.001);
        expect(boxes[i].maxX).toBeLessThanOrEqual(area.right + 0.001);
        expect(boxes[i].minY).toBeGreaterThanOrEqual(area.top - 0.001);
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
    expect(formula(assembly)).toBe("CH4");
    expect(assembly.openValenceAtomIds().size).toBe(8);
  });

  it("joins open valences into one ChemDraft molecule and counts the rest as H", () => {
    const assembly = ethylAcetatePieces();
    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
    expect(assembly.molecules).toHaveLength(4);
    const joined = assembly.molecules.find(molecule => molecule.atoms.some(atom => atom.id === "f0a0"))!;
    expect(joined.bonds.find(bond => bond.id.startsWith("join_"))).toMatchObject({ fromAtomId: "f0a0", toAtomId: "f1a0", order: "single" });
    expect(formula(assembly)).toBe("C2H6");
    expect(assembly.openValencesOnPrimary()).toBe(1);
    expect(assembly.cluster(0)).toEqual(new Set([0, 1]));
    expect(closestAtoms(assembly)).toBeGreaterThanOrEqual(MIN_ATOM_SEPARATION);
  });

  it("refuses same-fragment, already-joined and mismatched-order joins", () => {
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
    expect(assembly.openValencesOnPrimary()).toBe(2);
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

  it("joins two loose fragments into a cluster that is not part of the structure until it joins fragment 1", () => {
    const assembly = ethylAcetatePieces();
    expect(assembly.join(port(3, 1), port(4, 0), area)).toBe(true);
    expect(assembly.clusters()).toHaveLength(4);
    expect(formula(assembly)).toBe("CH4");
    expect(assembly.join(port(0, 0), port(3, 0), area)).toBe(true);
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
    const loose = assembly.clusterBox(assembly.cluster(2), assembly.clusterPad);
    for (const cluster of assembly.clusters().filter(c => !c.has(2))) {
      expect(overlaps(loose, assembly.clusterBox(cluster, assembly.clusterPad))).toBe(false);
    }
    expect(assembly.undo()).toBe(true);
    expect(formula(assembly)).toBe("C2H6O");
    expect(assembly.undo()).toBe(true);
    expect(assembly.undo()).toBe(true);
    expect(formula(assembly)).toBe("CH4");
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
    expect(formula(assembly)).toBe("C6H6");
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
      !fragment.isFixed && fragment.template.formula === formulaText && fragment.ports.length === ports);
    const [methine] = byFormula("CH", 3);
    const [carbonyl] = byFormula("CO", 2);
    const [oxygen] = byFormula("O", 2);
    const [methylA, methylB] = byFormula("CH3", 1);
    const ref = (fragment: { id: number }, index: number) => port(fragment.id, index);
    // CH3 to the CH piece, then C(=O), then O, then the CH's last valence to the primary CH3 (recorded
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
    for (const where of [defaultLayoutArea(), area, smallArea]) {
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
    for (const where of [defaultLayoutArea(), smallArea]) {
      const assembly = new FragmentAssembly();
      assembly.load(named("Methyl 3-nitrobenzoate"), where);
      expect(assembly.fragments[2].smiles).toBe("*c1cc(*)ccc1");
      expect(assembly.fragments[3].smiles).toBe("*O*");
      expect(assembly.join(port(2, 0), port(3, 1), where)).toBe(true);
      expectSound(assembly, String(where.width));
    }
  });

  it.each(problems.map(problem => [problem.name]))("%s: dealt on a small window without overlap, or says so", name => {
    const assembly = new FragmentAssembly();
    assembly.load(named(name), smallArea);
    if (assembly.notice === null) expectSound(assembly, name);
    else expect(assembly.notice).toBe(LOAD_OVERLAP_NOTICE);
  });

  it("refuses a join it cannot place, keeping the previous drawing and saying why", () => {
    const assembly = ethylAcetatePieces();
    const before = assembly.document;
    const fragments = JSON.stringify(assembly.fragments);
    const tiny = { width: 100, left: 0, top: 0, right: 60, bottom: 60 };
    expect(assembly.join(port(0, 0), port(1, 0), tiny)).toBe(false);
    expect(assembly.notice).toBe(NO_ROOM_NOTICE);
    expect(assembly.document).toBe(before);
    expect(JSON.stringify(assembly.fragments)).toBe(fragments);
    expect(assembly.undoStack).toHaveLength(0);
    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
    expect(assembly.notice).toBeNull();
  });
});

describe("the free area is the canvas as measured", () => {
  const ethylAcetate = () => fragmentsForProblem(problems.find(problem => problem.name === "Ethyl Acetate")!);
  /** Every cluster box inside the area and clear of its obstacles, and every port badge above `spectrumTop`. */
  const expectInside = (assembly: FragmentAssembly, where: LayoutArea, label: string) => {
    for (const molecule of assembly.molecules) {
      const box = assembly.containerBox(molecule.id);
      expect(box.minX, label).toBeGreaterThanOrEqual(where.left - 0.001);
      expect(box.maxX, label).toBeLessThanOrEqual(where.right + 0.001);
      expect(box.minY, label).toBeGreaterThanOrEqual(where.top - 0.001);
      expect(box.maxY, label).toBeLessThanOrEqual(where.bottom + 0.001);
      for (const obstacle of where.obstacles ?? []) expect(overlaps(box, obstacle), label).toBe(false);
    }
    for (const id of assembly.openValenceAtomIds()) {
      expect(assembly.atomPosition(id)!.y + assembly.badgeRadius, label).toBeLessThanOrEqual(where.bottom + 0.001);
    }
  };

  it("ends above the spectrum panel's real top edge, never below it (680 x 550, 325 px panel at y = 213)", () => {
    const where = measuredLayoutArea({ width: 680, height: 550, spectrumTop: 213, toolbarRight: 160 });
    expect(where.bottom).toBeLessThan(213);
    expect(defaultLayoutArea(680, 550, 325, 160).bottom).toBe(where.bottom);
    const assembly = new FragmentAssembly();
    assembly.load(ethylAcetate(), where);
    if (assembly.notice === null) expectInside(assembly, where, "ethyl acetate");
    else expect(assembly.notice).toBe(LOAD_OVERLAP_NOTICE);
    // The carbonyl piece's open valences are above the panel either way.
    const carbonyl = assembly.fragments.find(fragment => fragment.smiles === "*C(*)=O" || fragment.template.formula === "CO")!;
    for (const open of carbonyl.ports) expect(assembly.portPosition({ fragmentId: carbonyl.id, portId: open.id })!.y).toBeLessThan(213);
  });

  it("stays inside a canvas narrower than 680 px", () => {
    for (const width of [520, 600]) {
      const where = measuredLayoutArea({ width, height: 900, spectrumTop: 560, toolbarRight: 160 });
      expect(where.right).toBe(width - 12);
      const assembly = new FragmentAssembly();
      assembly.load(ethylAcetate(), where);
      expect(assembly.notice).toBeNull();
      expectInside(assembly, where, `${width} wide`);
      expect(assembly.join(port(0, 0), port(1, 0), where)).toBe(true);
      expectInside(assembly, where, `${width} wide join`);
    }
  });

  it("keeps clusters clear of the page UI drawn over the canvas", () => {
    const formulaCard = { minX: 700, minY: 40, maxX: 1188, maxY: 300 };
    const where = measuredLayoutArea({ width: 1200, height: 800, spectrumTop: 463, toolbarRight: 160, obstacles: [formulaCard] });
    expect(where.obstacles).toHaveLength(1);
    const assembly = new FragmentAssembly();
    assembly.load(ethylAcetate(), where);
    expect(assembly.notice).toBeNull();
    expectInside(assembly, where, "obstacle");
    expect(assembly.join(port(0, 0), port(1, 0), where)).toBe(true);
    expectInside(assembly, where, "obstacle join");
  });

  it("refits to a smaller canvas on resize, and leaves a drawing that still fits alone", () => {
    const assembly = new FragmentAssembly();
    assembly.load(ethylAcetate(), area);
    expect(assembly.fit(area)).toBe(false);
    const small = measuredLayoutArea({ width: 640, height: 700, spectrumTop: 360, toolbarRight: 160 });
    expect(assembly.allPlacedSoundly(small)).toBe(false);
    expect(assembly.fit(small)).toBe(true);
    if (assembly.notice === null) expectInside(assembly, small, "refit");
    else expect(assembly.notice).toBe(LOAD_OVERLAP_NOTICE);
    expect(assembly.undoStack).toHaveLength(0);
    // Too small for anything: packed as well as can be, and said.
    assembly.fit({ width: 100, left: 0, top: 0, right: 60, bottom: 60 });
    expect(assembly.notice).toBe(LOAD_OVERLAP_NOTICE);
    // Back to the large canvas: everything fits again and the warning goes.
    expect(assembly.fit(area)).toBe(true);
    expect(assembly.notice).toBeNull();
    expectInside(assembly, area, "grown");
  });
});

describe("an overcrowded deal never commits overlaps", () => {
  const crowded: LayoutArea = { width: 206, left: 0, top: 0, right: 206, bottom: 114 };
  const overlappingPairs = (assembly: FragmentAssembly) => {
    const boxes = assembly.molecules.map(molecule => assembly.containerBox(molecule.id));
    let pairs = 0;
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (overlaps(boxes[i], boxes[j])) pairs++;
    return pairs;
  };
  const methyls = () => Array.from({ length: 12 }, () => templateFromSmiles("CH3", "C*"));

  it("refuses a join in twelve methyls on a 206 x 114 px area rather than report success over overlaps", () => {
    const assembly = new FragmentAssembly();
    assembly.load(methyls(), crowded);
    expect(assembly.notice).toBe(LOAD_OVERLAP_NOTICE);
    const before = assembly.document;
    const joined = assembly.join(port(0, 0), port(1, 0), crowded);
    if (joined) {
      expect(overlappingPairs(assembly)).toBe(0);
      expect(assembly.allPlacedSoundly(crowded)).toBe(true);
    } else {
      expect(assembly.notice).toBe(NO_ROOM_NOTICE);
      expect(assembly.document).toBe(before);
      expect(assembly.undoStack).toHaveLength(0);
    }
    // A break in the crowded area is refused the same way.
    const roomy = new FragmentAssembly();
    roomy.load(methyls(), area);
    expect(roomy.notice).toBeNull();
    expect(roomy.join(port(0, 0), port(1, 0), area)).toBe(true);
    const joinedDocument = roomy.document;
    const broken = roomy.breakBond(0, "port-0-0", crowded);
    if (broken) expect(overlappingPairs(roomy)).toBe(0);
    else {
      expect(roomy.notice).toBe(NO_ROOM_NOTICE);
      expect(roomy.document).toBe(joinedDocument);
    }
  });

  it("clears the overcrowded warning once a join makes everything fit", () => {
    const assembly = new FragmentAssembly();
    // Four methyls in an area that holds three clusters but not four.
    const tight: LayoutArea = { width: 400, left: 0, top: 0, right: 400, bottom: 200 };
    assembly.load(Array.from({ length: 4 }, () => templateFromSmiles("CH3", "C*")), tight);
    const joined = assembly.join(port(0, 0), port(1, 0), tight);
    if (joined) {
      expect(overlappingPairs(assembly)).toBe(0);
      expect(assembly.notice).toBeNull();
    } else {
      expect(assembly.notice).toBe(NO_ROOM_NOTICE);
    }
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

  it("caps every open valence of the primary cluster with one H whatever the element's default valence", () => {
    const read = (smiles: string) => {
      const assembly = new FragmentAssembly();
      assembly.load([templateFromSmiles("X", smiles)], area);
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
    expect(assembly.join(port(2, 0), port(2, 1), area)).toBe(false);
    expect(assembly.notice).toBeNull();
  });
});
