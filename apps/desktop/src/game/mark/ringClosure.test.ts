// @vitest-environment jsdom
/**
 * Fragments mode makes rings: two open valences of one cluster join as a ring closure (of two fragments,
 * or of one fragment closing on itself), ChemDraft lays the cluster out again as a ring, and Break a Bond
 * on a ring bond opens it. Two open valences of one atom, or of two atoms already bonded, stay refused.
 */
import { describe, expect, it } from "vitest";
import * as OCL from "openchemlib";
import { ALREADY_BONDED_NOTICE, FragmentAssembly, MIN_ATOM_SEPARATION, SAME_ATOM_NOTICE, type FragmentView, type PortRef } from "./assembly";
import { fragmentsForProblem, generateFragments, templateFromSmiles } from "./fragments";
import { LEVELS } from "./levels";
import { elementCounts, formulaFromCounts, pageMolecules } from "./molecule";
import { isSolved } from "./solved";
import { assembledRead, assembledStructure, closestAtoms, cutBondPairs } from "./testMolecules";

const area: FragmentView = { width: 1200, height: 700 };
const port = (fragmentId: number, index: number): PortRef => ({ fragmentId, portId: `port-${fragmentId}-${index}` });
const formula = (assembly: FragmentAssembly) => formulaFromCounts(elementCounts(assembledRead(assembly).molecule));
const pieces = (...smiles: string[]) => {
  const assembly = new FragmentAssembly();
  assembly.load(smiles.map((text, index) => templateFromSmiles(`f${index}`, text)), area);
  return assembly;
};

/** The ring of the assembled structure: OpenChemLib's ring sizes. */
function ringSizes(assembly: FragmentAssembly): number[] {
  const molecule = assembledRead(assembly).molecule;
  molecule.ensureHelperArrays(OCL.Molecule.cHelperRings);
  const rings = molecule.getRingSet();
  return Array.from({ length: rings.getSize() }, (_, index) => rings.getRingSize(index)).sort();
}

/** Whether ChemDraft drew the six carbons as a regular ring: every ring atom about one radius from their centre. */
function drawnAsHexagon(assembly: FragmentAssembly): boolean {
  const [molecule] = assembly.molecules;
  const ring = molecule.atoms.filter(atom => !assembly.openValenceAtomIds().has(atom.id));
  const cx = ring.reduce((sum, atom) => sum + atom.x, 0) / ring.length;
  const cy = ring.reduce((sum, atom) => sum + atom.y, 0) / ring.length;
  const radii = ring.map(atom => Math.hypot(atom.x - cx, atom.y - cy));
  return Math.max(...radii) - Math.min(...radii) < 0.1 * Math.max(...radii);
}

describe("Fragments mode ring closure", () => {
  it("closes a six-carbon chain onto itself into cyclohexane, laid out as a ring, and Break a Bond opens it", () => {
    const assembly = pieces("*CCCCCC*");
    // The chain tapped: it has open valences and nothing is joined, so nothing is current or predicted, though
    // it is the only card dealt.
    expect(assembly.makeCurrent(0)).toBe(false);
    expect(assembly.current).toBeNull();
    expect(assembly.structureGraph()).toBeNull();
    expect(assembly.join(port(0, 0), port(0, 1), area)).toBe(true);
    expect(assembly.notice).toBeNull();
    expect(formula(assembly)).toBe("C6H12");
    expect(ringSizes(assembly)).toEqual([6]);
    expect(isSolved("C1CCCCC1", assembledStructure(assembly))).toBe(true);
    expect(assembly.openValenceAtomIds().size).toBe(0);
    expect(drawnAsHexagon(assembly)).toBe(true);
    expect(closestAtoms(assembly)).toBeGreaterThanOrEqual(MIN_ATOM_SEPARATION);

    const [joined] = assembly.joinedBonds();
    expect(joined.fragment.id).toBe(joined.other.id);
    expect(assembly.breakBond(joined.fragment.id, joined.port.id, area)).toBe(true);
    // No joined bond is left: the predicted trace is empty again, and a tap on the chain changes nothing.
    expect(assembly.openValenceAtomIds().size).toBe(2);
    expect(assembly.current).toBeNull();
    expect(assembly.structureGraph()).toBeNull();
    expect(assembly.makeCurrent(0)).toBe(false);
    expect(assembly.undo()).toBe(true);
    expect(isSolved("C1CCCCC1", assembledStructure(assembly))).toBe(true);
  });

  it("closes a chain of six CH2 fragments into cyclohexane", () => {
    const assembly = new FragmentAssembly();
    assembly.load(generateFragments("C1CCCCC1"), area);
    expect(assembly.fragments).toHaveLength(6);
    for (const [a, b] of cutBondPairs(assembly)) expect(assembly.join(a, b, area)).toBe(true);
    expect(assembly.molecules).toHaveLength(1);
    expect(isSolved("C1CCCCC1", assembledStructure(assembly))).toBe(true);
    expect(drawnAsHexagon(assembly)).toBe(true);
  });

  it("refuses two open valences of one atom, and of two atoms already bonded, keeping the drawing", () => {
    const methylene = pieces("C(*)*");
    const before = methylene.document;
    expect(methylene.join(port(0, 0), port(0, 1), area)).toBe(false);
    expect(methylene.notice).toBe(SAME_ATOM_NOTICE);
    expect(methylene.document).toBe(before);
    expect(methylene.hasJoinedBonds()).toBe(false);

    const ethylene = pieces("*CC*");
    expect(ethylene.join(port(0, 0), port(0, 1), area)).toBe(false);
    expect(ethylene.notice).toBe(ALREADY_BONDED_NOTICE);
    expect(ethylene.hasJoinedBonds()).toBe(false);
  });

  it("builds benzene from a ring fragment and by closing a Kekulé chain", () => {
    // Generated: the aromatic ring stays whole (toluene: the ring and a methyl).
    const toluene = new FragmentAssembly();
    toluene.load(fragmentsForProblem({ smiles: "Cc1ccccc1" }), area);
    expect(toluene.fragments.map(fragment => fragment.template.formula).sort()).toEqual(["C6H5", "CH3"]);
    for (const [a, b] of cutBondPairs(toluene)) expect(toluene.join(a, b, area)).toBe(true);
    expect(isSolved("Cc1ccccc1", assembledStructure(toluene))).toBe(true);
    // A chain closing on itself.
    const chain = pieces("*C=CC=CC=C*");
    expect(chain.join(port(0, 0), port(0, 1), area)).toBe(true);
    expect(isSolved("c1ccccc1", assembledStructure(chain))).toBe(true);
    expect(drawnAsHexagon(chain)).toBe(true);
  });

  it("builds naphthalene: a fused ring closed onto a benzene ring fragment, or dealt whole", () => {
    const fused = pieces("*c1ccccc1*", "*C=CC=C*");
    expect(fused.join(port(0, 0), port(1, 0), area)).toBe(true);
    expect(fused.join(port(0, 1), port(1, 1), area)).toBe(true);
    expect(formula(fused)).toBe("C10H8");
    expect(ringSizes(fused)).toEqual([6, 6]);
    expect(isSolved("c1ccc2ccccc2c1", assembledStructure(fused))).toBe(true);
    expect(closestAtoms(fused)).toBeGreaterThanOrEqual(MIN_ATOM_SEPARATION);
    // Break a Bond on the fused ring's closure opens that ring only.
    const closure = fused.joinedBonds().find(({ port: open }) => open.id === "port-0-1")!;
    expect(fused.breakBond(closure.fragment.id, closure.port.id, area)).toBe(true);
    expect(ringSizes(fused)).toEqual([6]);

    const dealt = new FragmentAssembly();
    dealt.load(fragmentsForProblem({ smiles: "c1ccc2ccccc2c1" }), area);
    expect(dealt.fragments).toHaveLength(1);
    // Dealt whole: solved once the player taps or drags it (the current piece), never untouched.
    expect(dealt.structureGraph()).toBeNull();
    dealt.makeCurrent(0);
    expect(isSolved("c1ccc2ccccc2c1", assembledStructure(dealt))).toBe(true);
  });

  it("solves the built-in 1,4-dioxane puzzle by ring closure of its chain fragments", () => {
    const problem = LEVELS.flatMap(level => level.problems).find(entry => entry.name === "1,4-Dioxane")!;
    const assembly = new FragmentAssembly();
    assembly.load(fragmentsForProblem(problem), area);
    const pairs = cutBondPairs(assembly);
    for (const [a, b] of pairs.slice(0, -1)) expect(assembly.join(a, b, area)).toBe(true);
    // Everything is one open chain now; the last join closes the ring.
    expect(assembly.molecules).toHaveLength(1);
    expect(isSolved(problem.smiles, assembledStructure(assembly))).toBe(false);
    const [a, b] = pairs[pairs.length - 1];
    expect(assembly.join(a, b, area)).toBe(true);
    expect(isSolved(problem.smiles, assembledStructure(assembly))).toBe(true);
    expect(pageMolecules(assembly.document)).toHaveLength(1);
  });
});
