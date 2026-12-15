// @vitest-environment jsdom
/**
 * The solved card's structure is the target or nothing: ChemDraft's depiction is used only when the game's
 * reading of it is the target atom for atom, a target with an isotope label or a radical is not drawn (a
 * note says so, and no pill is placed), and the drawing shown is never another target's.
 */
import { describe, expect, it } from "vitest";
import * as OCL from "openchemlib";
import { applyPatch } from "@chemdraft/chem-core";
import { assignPeaks } from "./assignments";
import { LEVELS } from "./levels";
import type { MarkMultiplet } from "./multiplets";
import { StructureCard, structureCardLayout } from "./structureCard";
import { depictsTarget, depictTarget, ISOTOPE_RADICAL_NOTE, type TargetDepiction } from "./targetDepiction";

const peak = (shift: number, atoms: number[]): MarkMultiplet => ({
  shift, integration: 3, multiplicity: "s", jCouplings: [], isExchangeable: false, isDiastereotopic: false,
  isEstimate: false, source: "hose", atoms, sticks: []
});

function protonPeak(smiles: string, shift = 1): MarkMultiplet {
  const reference = OCL.Molecule.fromSmiles(smiles);
  const atom = Array.from({ length: reference.getAllAtoms() }, (_, index) => index)
    .find(index => reference.getAllHydrogens(index) > 0);
  if (atom === undefined) throw new Error(`no proton-bearing atom in ${smiles}`);
  return peak(shift, [atom]);
}

const cardInput = (smiles: string, multiplets: MarkMultiplet[]) => ({
  width: 900, height: 420, midY: 260, padLeft: 24, padRight: 24, name: smiles, depiction: depictTarget(smiles),
  multiplets, assignments: assignPeaks(multiplets, OCL.Molecule.fromSmiles(smiles).getAllAtoms()), hovered: null
});

describe("the answer's depiction", () => {
  it("depicts every built-in target, atom k being the target's atom k", () => {
    for (const problem of LEVELS.flatMap(level => level.problems)) {
      const depiction = depictTarget(problem.smiles);
      expect(depiction.status, problem.name).toBe("ready");
    }
  });

  it("labels terminal carbons and leaves non-terminal carbon label visibility automatic", () => {
    for (const smiles of ["CC=CC", "CC(C)=O", "COC(=O)c1ccccc1O", "c1ccc2ccccc2c1"]) {
      const depiction = depictTarget(smiles);
      if (depiction.status !== "ready") throw new Error(depiction.reason);
      const degree = new Map<string, number>();
      for (const bond of depiction.molecule.bonds) {
        for (const id of [bond.fromAtomId, bond.toAtomId]) degree.set(id, (degree.get(id) ?? 0) + 1);
      }
      for (const atom of depiction.molecule.atoms) {
        if (atom.element === "C") expect(atom.labelVisible, `${smiles}: ${atom.id}`).toBe((degree.get(atom.id) ?? 0) <= 1 ? true : undefined);
      }
    }
  });

  it("declines a target with an isotope label or a radical: no structure and no pills, with a note", () => {
    for (const smiles of ["[13CH3]CO", "[2H]C(Cl)Cl", "[CH3]", "C[CH2]"]) {
      const depiction = depictTarget(smiles);
      expect(depiction, smiles).toEqual({ status: "declined", smiles, reason: ISOTOPE_RADICAL_NOTE });
      const layout = structureCardLayout(cardInput(smiles, [protonPeak(smiles)]))!;
      expect(layout.molecule, smiles).toBeNull();
      expect(layout.badges, smiles).toEqual([]);
      expect(layout.subtitle.join(" "), smiles).toBe(ISOTOPE_RADICAL_NOTE);
    }
  });

  it("refuses a drawing that is not the target atom for atom (a changed atom, a moved bond, a swapped order)", () => {
    const smiles = "CCO";
    const depicted = depictTarget(smiles);
    if (depicted.status !== "ready") throw new Error(depicted.reason);
    const depiction: TargetDepiction = depicted;
    const reference = OCL.Molecule.fromSmiles(smiles);
    expect(depictsTarget(depiction.document, depiction.molecule, reference)).toBe(true);
    const variant = (change: (atoms: typeof depiction.molecule.atoms) => typeof depiction.molecule.atoms) => {
      const molecule = { ...depiction.molecule, atoms: change(depiction.molecule.atoms) };
      const document = applyPatch(depiction.document, { op: "updateObject", objectId: molecule.id, changes: { atoms: molecule.atoms } });
      return depictsTarget(document, molecule, reference);
    };
    const oxygen = depiction.molecule.atoms.findIndex(atom => atom.element === "O");
    const carbons = depiction.molecule.atoms.map((atom, index) => ({ atom, index }))
      .filter(({ atom }) => atom.element === "C").map(({ index }) => index);
    expect(oxygen).toBeGreaterThanOrEqual(0);
    expect(carbons.length).toBeGreaterThanOrEqual(2);
    // The O drawn as N.
    expect(variant(atoms => atoms.map((atom, index) => (index === oxygen ? { ...atom, element: "N" } : atom)))).toBe(false);
    // Two carbons with different neighbours swapped in order: the element-only check would pass.
    expect(variant(atoms => {
      const swapped = [...atoms];
      swapped[carbons[0]] = atoms[carbons[1]];
      swapped[carbons[1]] = atoms[carbons[0]];
      return swapped;
    })).toBe(false);
    // A charge added.
    expect(variant(atoms => atoms.map((atom, index) => (index === oxygen ? { ...atom, formalCharge: -1 } : atom)))).toBe(false);
  });
});

describe("the card's drawing", () => {
  it("never shows another target's drawing, whatever ids and size the two depictions share (CCO, then CCN)", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const card = new StructureCard(host);
    card.show(cardInput("CCO", [protonPeak("CCO", 1.2)]), 1);
    const molecule = host.querySelector<HTMLElement>("[data-role='answer-molecule']")!;
    expect(molecule.dataset.smiles).toBe("CCO");
    const labels = () => [...molecule.innerHTML.matchAll(/data-atom-label="([^"]*)"/g)].map(match => match[1]);
    const ethanol = molecule.innerHTML;
    expect(labels().some(label => label.includes("O")), labels().join()).toBe(true);
    card.show(cardInput("CCN", [protonPeak("CCN", 1.2)]), 1);
    expect(molecule.dataset.smiles).toBe("CCN");
    expect(molecule.innerHTML).not.toBe(ethanol);
    expect(labels().some(label => label.includes("N")), labels().join()).toBe(true);
    expect(labels().some(label => label.includes("O")), labels().join()).toBe(false);
    // A declined target clears the drawing and shows its note.
    card.show(cardInput("[13CH3]CO", [protonPeak("[13CH3]CO", 1.2)]), 1);
    expect(molecule.innerHTML).toBe("");
    expect(host.textContent).toContain(ISOTOPE_RADICAL_NOTE);
    host.remove();
  });
});
