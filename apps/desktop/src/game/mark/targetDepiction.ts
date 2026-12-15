/**
 * The answer molecule as ChemDraft depicts it, for the structure card on the solved spectrum: ChemDraft's
 * own SMILES import (the OpenChemLib adapter's depictSmiles2D, wedges from the SMILES's configuration, then
 * createSmilesMolecule, as pasting a SMILES does), on a page of its own, drawn by export-engine like every
 * molecule of the game (moleculeLayer.ts).
 *
 * The card must never show a structure other than the target, and a peak's letter must sit on the atom the
 * predictor tied it to. So the depiction is only used when the game's own reading of it (readDrawing, the
 * reader every drawing goes through) is the target atom for atom, in the target's atom order: the same
 * atom count, and per atom the same element, charge, isotope, radical, hydrogen count and total bond order,
 * with the same bonds. Anything else is declined with a short note. A target with an isotope label or a
 * radical is declined outright: the card does not draw those labels (TargetDepictionDeclined.reason).
 *
 * Terminal carbons show their condensed labels (CH3, or H3C where the bond comes from the right), while
 * non-terminal carbons use ordinary skeletal vertices. ChemDraft still shows a non-terminal carbon's label
 * when its stated hydrogen count needs one; heteroatom labels keep their own placement (for example, HO).
 */
import { applyPatch, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import * as OCL from "openchemlib";
import { createSmilesMolecule } from "../../documentWorkflow";
import { combinedAtomId, emptyGameDocument, pageMolecules, readDrawing, withGraph } from "./molecule";

export const ISOTOPE_RADICAL_NOTE = "Structure not shown: isotope/radical labels are not drawn here.";
export const DIFFERS_NOTE = "Structure not shown: ChemDraft's drawing of it differs from the target.";
export const UNDRAWN_NOTE = "Structure not shown: ChemDraft could not draw it.";

export interface TargetDepiction {
  status: "ready";
  /** The target SMILES this depicts (the card's image is keyed by it). */
  smiles: string;
  document: ChemDraftDocument;
  /** Atom k is the target's atom k (OpenChemLib's reading of the SMILES). */
  molecule: MoleculeObject;
}

export interface TargetDepictionDeclined {
  status: "declined";
  smiles: string;
  /** Shown on the card in place of the structure. */
  reason: string;
}

const cache = new Map<string, TargetDepiction | TargetDepictionDeclined>();

/** ChemDraft's depiction of a target SMILES, or why it is not shown. Cached per SMILES. */
export function depictTarget(smiles: string): TargetDepiction | TargetDepictionDeclined {
  let entry = cache.get(smiles);
  if (!entry) {
    entry = build(smiles);
    cache.set(smiles, entry);
  }
  return entry;
}

/** What is compared per atom: everything that makes the atom chemically what it is. */
export interface AtomFacts {
  element: string;
  charge: number;
  mass: number;
  radical: number;
  hydrogens: number;
  /** Sum of the orders of its bonds (Kekulé forms of one ring give every atom the same sum). */
  valence: number;
}

export function atomFacts(molecule: OCL.Molecule, atom: number): AtomFacts {
  let valence = 0;
  for (let bond = 0; bond < molecule.getAllBonds(); bond++) {
    if (molecule.getBondAtom(0, bond) === atom || molecule.getBondAtom(1, bond) === atom) valence += molecule.getBondOrder(bond);
  }
  return {
    element: molecule.getAtomLabel(atom), charge: molecule.getAtomCharge(atom), mass: molecule.getAtomMass(atom),
    radical: molecule.getAtomRadical(atom), hydrogens: molecule.getAllHydrogens(atom), valence
  };
}

/** The bonds as sorted "a-b" pairs of atom indices, mapped through `map` (index → target index). */
export function bondPairs(molecule: OCL.Molecule, map: (atom: number) => number = atom => atom): string[] {
  const pairs: string[] = [];
  for (let bond = 0; bond < molecule.getAllBonds(); bond++) {
    const a = map(molecule.getBondAtom(0, bond));
    const b = map(molecule.getBondAtom(1, bond));
    pairs.push(a < b ? `${a}-${b}` : `${b}-${a}`);
  }
  return pairs.sort();
}

const sameFacts = (a: AtomFacts, b: AtomFacts) =>
  a.element === b.element && a.charge === b.charge && a.mass === b.mass && a.radical === b.radical &&
  a.hydrogens === b.hydrogens && a.valence === b.valence;

/** Whether the target has an isotope label or a radical anywhere (the card does not draw them). */
export function hasIsotopeOrRadical(molecule: OCL.Molecule): boolean {
  for (let atom = 0; atom < molecule.getAllAtoms(); atom++) {
    if (molecule.getAtomMass(atom) !== 0 || molecule.getAtomRadical(atom) !== 0) return true;
  }
  return false;
}

function build(smiles: string): TargetDepiction | TargetDepictionDeclined {
  const declined = (reason: string): TargetDepictionDeclined => ({ status: "declined", smiles, reason });
  let reference: OCL.Molecule;
  let object: MoleculeObject;
  const blank = emptyGameDocument("nmr-match-answer");
  try {
    reference = OCL.Molecule.fromSmiles(smiles);
  } catch {
    return declined(UNDRAWN_NOTE);
  }
  if (reference.getAllAtoms() === 0) return declined(UNDRAWN_NOTE);
  if (hasIsotopeOrRadical(reference)) return declined(ISOTOPE_RADICAL_NOTE);
  try {
    object = createSmilesMolecule(blank, { x: 0, y: 0 }, depictSmiles2D(smiles), smiles);
  } catch {
    return declined(UNDRAWN_NOTE);
  }
  if (object.atoms.length !== reference.getAllAtoms()) return declined(DIFFERS_NOTE);
  const degree = new Map<string, number>();
  for (const bond of object.bonds) {
    for (const end of [bond.fromAtomId, bond.toAtomId]) degree.set(end, (degree.get(end) ?? 0) + 1);
  }
  const atoms = object.atoms.map(atom => atom.element === "C"
    ? { ...atom, labelVisible: (degree.get(atom.id) ?? 0) <= 1 ? true : undefined }
    : atom);
  const labelled = withGraph(object, atoms, object.bonds);
  const document = applyPatch(blank, { op: "addObject", pageId: blank.pages[0].id, object: labelled });
  const molecule = pageMolecules(document)[0];
  if (!molecule || molecule.atoms.length !== atoms.length) return declined(DIFFERS_NOTE);
  return depictsTarget(document, molecule, reference) ? { status: "ready", smiles, document, molecule } : declined(DIFFERS_NOTE);
}

/**
 * Whether the game's reading of the drawn document is the target, atom k of the molecule being the
 * target's atom k: every read atom maps to a drawn atom, at the same index, with the same facts and bonds.
 */
export function depictsTarget(document: ChemDraftDocument, molecule: MoleculeObject, reference: OCL.Molecule): boolean {
  const read = readDrawing(document);
  if (read.status !== "ready") return false;
  const count = reference.getAllAtoms();
  if (read.molecule.getAllAtoms() !== count || read.atomIds.length !== count) return false;
  const indexOf = new Map(molecule.atoms.map((atom, index) => [combinedAtomId(molecule.id, atom.id), index]));
  const map: number[] = [];
  for (let atom = 0; atom < count; atom++) {
    const id = read.atomIds[atom];
    const index = id === null ? undefined : indexOf.get(id);
    if (index === undefined) return false;
    map.push(index);
  }
  if (new Set(map).size !== count) return false;
  for (let atom = 0; atom < count; atom++) {
    if (!sameFacts(atomFacts(read.molecule, atom), atomFacts(reference, map[atom]))) return false;
  }
  return bondPairs(read.molecule, atom => map[atom]).join() === bondPairs(reference).join();
}
