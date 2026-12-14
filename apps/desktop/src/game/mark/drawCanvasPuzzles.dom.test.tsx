// @vitest-environment jsdom
/**
 * Every built-in puzzle's answer, drawn on ChemDraft's canvas through real DOM events as a player would
 * draw it, solves the puzzle on Mark's page: a first bond clicked on empty canvas, every further atom
 * sprouted by clicking the atom it hangs off, ring bonds dragged from atom to atom (ChemDraft snaps onto
 * the atom), heteroatoms set with Mark's element buttons, charges with ChemDraft's + and - hover keys, and
 * bond orders with Mark's double and triple bond buttons clicked on the bond.
 */
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TUTORIAL_SEEN_KEY } from "./tutorial";
import * as OCL from "openchemlib";
import type { MoleculeAtom, MoleculeObject } from "@chemdraft/chem-core";
import { closestAtomPair, MIN_ATOM_SEPARATION } from "./assembly";
import { markEditorBridge } from "./editorBridge";
import { LEVELS } from "./levels";
import { documentBondLength, readDrawing } from "./molecule";
import { isSolved } from "./solved";
import { click, drag, hover, key, molecules, mountCanvasGame, text, toolbar, useCanvasTestEnvironment, type CanvasHarness } from "./testCanvas";

vi.hoisted(() => vi.stubEnv("CHEMDRAFT_TOOLBAR_PROFILE", "molecule-drawing"));
vi.mock("@scena/react-ruler", () => ({ default: () => null }));

useCanvasTestEnvironment();
beforeEach(() => window.localStorage.setItem(TUTORIAL_SEEN_KEY, "1"));

/** The molecule holding an atom, and the atom (atom ids are kept through edits; molecules merge). */
function find(atomId: string): { molecule: MoleculeObject; atom: MoleculeAtom } {
  for (const molecule of molecules()) {
    const atom = molecule.atoms.find(candidate => candidate.id === atomId);
    if (atom) return { molecule, atom };
  }
  throw new Error(`atom ${atomId} is not on the canvas`);
}
const allAtomIds = () => new Set(molecules().flatMap(molecule => molecule.atoms.map(atom => atom.id)));

async function clickAtom(atomId: string) {
  const { molecule, atom } = find(atomId);
  await click(atom, molecule.id);
}

async function drawOnCanvas(smiles: string): Promise<void> {
  const target = OCL.Molecule.fromSmiles(smiles);
  target.ensureHelperArrays(OCL.Molecule.cHelperRings);
  const placed = new Map<number, string>();
  const drawnBonds = new Set<number>();

  await toolbar("bond-1");
  await click({ x: 300, y: 300 });
  const first = [...allAtomIds()];
  expect(first, smiles).toHaveLength(2);
  const firstBond = Array.from({ length: target.getBonds() }, (_, bond) => bond)
    .find(bond => target.getBondAtom(0, bond) === 0 || target.getBondAtom(1, bond) === 0)!;
  placed.set(0, first[0]);
  placed.set(target.getBondAtom(0, firstBond) === 0 ? target.getBondAtom(1, firstBond) : target.getBondAtom(0, firstBond), first[1]);
  drawnBonds.add(firstBond);

  // The skeleton: every atom a carbon, every bond single.
  const queue = [...placed.keys()];
  while (queue.length > 0) {
    const u = queue.shift()!;
    for (let i = 0; i < target.getConnAtoms(u); i++) {
      const v = target.getConnAtom(u, i);
      const bond = target.getConnBond(u, i);
      if (drawnBonds.has(bond)) continue;
      drawnBonds.add(bond);
      if (!placed.has(v)) {
        const before = allAtomIds();
        await clickAtom(placed.get(u)!);
        const added = [...allAtomIds()].filter(id => !before.has(id));
        if (added.length !== 1) throw new Error(`${smiles}: sprouting from atom ${u} added ${added.length} atoms`);
        placed.set(v, added[0]);
        queue.push(v);
      } else {
        const from = find(placed.get(u)!);
        const to = find(placed.get(v)!);
        await drag(from.atom, to.atom, { from: from.molecule.id, to: to.molecule.id });
      }
    }
  }
  // Heteroatoms with Mark's element buttons, then charges with ChemDraft's hover keys.
  for (let atom = 0; atom < target.getAtoms(); atom++) {
    const element = target.getAtomLabel(atom);
    if (element === "C") continue;
    await toolbar(`atom-${element}`);
    await clickAtom(placed.get(atom)!);
  }
  await toolbar("bond-1");
  for (let atom = 0; atom < target.getAtoms(); atom++) {
    const charge = target.getAtomCharge(atom);
    for (let step = 0; step < Math.abs(charge); step++) {
      const { molecule, atom: drawn } = find(placed.get(atom)!);
      await hover(drawn, molecule.id);
      await key(charge > 0 ? "+" : "-");
    }
  }
  // Bond orders: Mark's double and triple bond buttons clicked on the bond.
  for (let bond = 0; bond < target.getBonds(); bond++) {
    const order = target.getBondOrder(bond);
    if (order === 1) continue;
    const a = find(placed.get(target.getBondAtom(0, bond))!);
    const b = find(placed.get(target.getBondAtom(1, bond))!);
    await toolbar(`bond-${order}`);
    await click({ x: (a.atom.x + b.atom.x) / 2, y: (a.atom.y + b.atom.y) / 2 }, a.molecule.id);
  }
}

describe.each(LEVELS.map((level, index) => [index + 1, index, level] as const))("level %i's answers drawn on ChemDraft's canvas", (_, levelIndex, level) => {
  it("solves every puzzle of the level on Mark's page", async () => {
    const harness: CanvasHarness = await mountCanvasGame();
    for (let problemIndex = 0; problemIndex < level.problems.length; problemIndex++) {
      const problem = level.problems[problemIndex];
      await act(async () => harness.game.loadProblem(problemIndex, levelIndex));
      expect(molecules(), problem.name).toHaveLength(0);
      await drawOnCanvas(problem.smiles);
      expect(molecules(), problem.name).toHaveLength(1);
      const [molecule] = molecules();
      expect(closestAtomPair(molecule, documentBondLength(markEditorBridge.editor!.document)), problem.name).toBeGreaterThanOrEqual(MIN_ATOM_SEPARATION);
      expect(isSolved(problem.smiles, readDrawing(markEditorBridge.editor!.document).structure), problem.name).toBe(true);
      expect(text("match-text"), problem.name).toBe("Matched!");
    }
  }, 240_000);
});
