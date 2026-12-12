import { describe, expect, it } from "vitest";
import { CLUSTER_PAD, defaultLayoutArea, FragmentAssembly, type Box, type PortRef } from "./assembly";
import { generateFragments, templateFromSmiles } from "./fragments";
import { elementCounts, formulaFromCounts, graphToMolecule } from "./molecule";
import { isSolved } from "./solved";

const area = defaultLayoutArea(1200, 800, 325, 160);
const port = (fragmentId: number, index: number): PortRef => ({ fragmentId, portId: `port-${fragmentId}-${index}` });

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
const formula = (assembly: FragmentAssembly) => formulaFromCounts(elementCounts(graphToMolecule(assembly.primaryGraph())));

describe("fragment assembly", () => {
  it("lays out new fragments inside the free area without overlap, fragment 1 fixed", () => {
    for (const smiles of ["COC(=O)C(C)c1ccc(CC(C)C)cc1", "CC(C)(Oc1ccc(Cl)cc1)C(=O)O", "CCOC(=O)CC(=O)OCC"]) {
      const assembly = new FragmentAssembly();
      assembly.load(generateFragments(smiles), area);
      expect(assembly.fragments[0].isFixed).toBe(true);
      expect(assembly.fragments.slice(1).every(fragment => !fragment.isFixed)).toBe(true);
      const boxes = assembly.fragments.map(fragment => assembly.fragmentBox(fragment, CLUSTER_PAD));
      for (let i = 0; i < boxes.length; i++) {
        expect(boxes[i].minX).toBeGreaterThanOrEqual(area.left - 0.001);
        expect(boxes[i].maxX).toBeLessThanOrEqual(area.right + 0.001);
        expect(boxes[i].minY).toBeGreaterThanOrEqual(area.top - 0.001);
        for (let j = i + 1; j < boxes.length; j++) expect(overlaps(boxes[i], boxes[j]), `${smiles} ${i}/${j}`).toBe(false);
      }
    }
  });

  it("joins open valences, docks the loose fragment at the anchor and counts the rest as H", () => {
    const assembly = ethylAcetatePieces();
    expect(formula(assembly)).toBe("CH4");
    const fixedBefore = { x: assembly.fragments[0].x, y: assembly.fragments[0].y };
    expect(assembly.join(port(0, 0), port(1, 0))).toBe(true);
    expect(assembly.fragments[0]).toMatchObject(fixedBefore);
    const host0 = assembly.worldPos(assembly.fragments[0], 0);
    const host1 = assembly.worldPos(assembly.fragments[1], 0);
    expect(Math.hypot(host1.x - host0.x, host1.y - host0.y)).toBeCloseTo(50, 5);
    expect(formula(assembly)).toBe("C2H6");
    expect(assembly.openValencesOnPrimary()).toBe(1);
    expect(assembly.cluster(0)).toEqual(new Set([0, 1]));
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

  it("joins two loose fragments into a cluster that is not part of the structure until it joins fragment 1", () => {
    const assembly = ethylAcetatePieces();
    expect(assembly.join(port(3, 1), port(4, 0))).toBe(true);
    expect(assembly.clusters()).toHaveLength(4);
    expect(formula(assembly)).toBe("CH4");
    expect(assembly.join(port(0, 0), port(3, 0))).toBe(true);
    expect(formula(assembly)).toBe("C3H6O");
    expect(isSolved("CC(C)=O", graphToMolecule(assembly.primaryGraph()))).toBe(true);
  });

  it("closes a ring between fragments of one cluster", () => {
    const assembly = new FragmentAssembly();
    assembly.load(generateFragments("C1COCCO1"), area);
    const ports = assembly.fragments.flatMap(fragment => fragment.ports.map(p => ({ fragmentId: fragment.id, portId: p.id, source: fragment.bonds.find(b => b.a2 === p.starAtomIdx || b.a1 === p.starAtomIdx)!.source! })));
    for (const bond of new Set(ports.map(p => p.source))) {
      const [a, b] = ports.filter(p => p.source === bond);
      expect(assembly.join(a, b)).toBe(true);
    }
    expect(isSolved("C1COCCO1", graphToMolecule(assembly.primaryGraph()))).toBe(true);
    // Breaking a ring bond leaves one cluster.
    const joined = assembly.joinedBonds()[0];
    expect(assembly.breakBond(joined.fragment.id, joined.port.id, area)).toBe(true);
    expect(assembly.clusters()).toHaveLength(1);
  });

  it("breaks a joined bond, moves the loose part clear of the rest, and undoes joins and breaks", () => {
    const assembly = ethylAcetatePieces();
    assembly.join(port(0, 0), port(1, 0));
    assembly.join(port(1, 1), port(2, 0));
    expect(formula(assembly)).toBe("C2H6O");
    expect(assembly.hasJoinedBonds()).toBe(true);
    const hit = assembly.joinedBonds().find(j => j.fragment.id === 1 && j.other.id === 2) ?? assembly.joinedBonds().find(j => j.fragment.id === 2)!;
    expect(assembly.breakBond(hit.fragment.id, hit.port.id, area)).toBe(true);
    expect(formula(assembly)).toBe("C2H6");
    const loose = assembly.clusterBox(assembly.cluster(2), CLUSTER_PAD);
    for (const cluster of assembly.clusters().filter(c => !c.has(2))) {
      expect(overlaps(loose, assembly.clusterBox(cluster, CLUSTER_PAD))).toBe(false);
    }
    expect(assembly.undo()).toBe(true);
    expect(formula(assembly)).toBe("C2H6O");
    expect(assembly.undo()).toBe(true);
    expect(assembly.undo()).toBe(true);
    expect(formula(assembly)).toBe("CH4");
    expect(assembly.undo()).toBe(false);
  });

  it("hit-tests open valences, joined bonds and clusters, and moves a whole cluster", () => {
    const assembly = ethylAcetatePieces();
    assembly.join(port(0, 0), port(1, 0));
    const star = assembly.worldPos(assembly.fragments[1], assembly.fragments[1].ports[1].starAtomIdx);
    expect(assembly.hitTestOpenPort(star.x + 5, star.y)).toEqual(port(1, 1));
    expect(assembly.hitTestOpenPort(star.x + 40, star.y + 40)).toBeNull();
    const a = assembly.worldPos(assembly.fragments[0], 0);
    const b = assembly.worldPos(assembly.fragments[1], 0);
    expect(assembly.hitTestJoinedBond((a.x + b.x) / 2, (a.y + b.y) / 2)).toMatchObject({ fragAId: 0 });
    expect(assembly.hitTestCluster(a.x, a.y)).toBe(0);
    const before = assembly.fragments.map(f => ({ x: f.x, y: f.y }));
    assembly.moveCluster(1, 30, -20);
    expect(assembly.fragments[0].x).toBe(before[0].x + 30);
    expect(assembly.fragments[1].y).toBe(before[1].y - 20);
    expect(assembly.fragments[2].x).toBe(before[2].x);
  });

  it("builds the primary cluster's Molecule with H on open valences and keeps charges", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("Ar", "*c1ccc(*)cc1"), templateFromSmiles("NO2", "*[N+](=O)[O-]"), templateFromSmiles("OMe", "*OC")], area);
    expect(formula(assembly)).toBe("C6H6");
    assembly.join(port(0, 0), port(1, 0));
    expect(formula(assembly)).toBe("C6H5NO2");
    assembly.join(port(0, 1), port(2, 0));
    const molecule = graphToMolecule(assembly.primaryGraph());
    expect(isSolved("COc1ccc([N+](=O)[O-])cc1", molecule)).toBe(true);
    expect(assembly.summaries()[1]).toBe("NO2: *[N+](=O)[O-] (open * = 0)");
  });
});
