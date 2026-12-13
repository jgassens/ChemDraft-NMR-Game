/**
 * The molecules of NMR Match are ChemDraft molecules: chem-core MoleculeObjects on the page of a
 * ChemDraftDocument, edited through ChemDraft's own operations (drawEditor.ts, assembly.ts). This module
 * builds such molecules, and reads a page the way the classic game does: every molecule on it is put into
 * one chem-core molecule and passed through readGameDrawing (the editor's V2000 writer with the lossy
 * decline), so both games give the predictor and the identity check the same structure. OpenChemLib then
 * reads that structure for the formula, the per-component SMILES and the stereocentres the page shows.
 */
import {
  applyPatch, createEmptyDocument, type ChemDraftDocument, type MoleculeAtom, type MoleculeBond, type MoleculeObject
} from "@chemdraft/chem-core";
import { nativeSingleBondGraphMetadata, normalizeNativeMoleculeGeometry } from "@chemdraft/document-workflow-core";
import type { StructureSource } from "@nmr-game/core";
import * as OCL from "openchemlib";
import { createNativeSingleBondMolecule } from "../../documentWorkflow";
import { readGameDrawing } from "../gameDrawing";

/**
 * Canvas pixels per ChemDraft page unit. ChemDraft's default bond is 22 units long; at this zoom it is
 * about 38 px on Mark's canvas (his own bonds were 46 px), and strokes and labels scale with it.
 */
export const DRAWING_ZOOM = 1.75;

export interface Point {
  x: number;
  y: number;
}

export const toPage = (point: Point): Point => ({ x: point.x / DRAWING_ZOOM, y: point.y / DRAWING_ZOOM });
export const toCanvas = (point: Point): Point => ({ x: point.x * DRAWING_ZOOM, y: point.y * DRAWING_ZOOM });

/** A fresh one-page ChemDraft document (ChemDraft's default page and drawing style). */
export function emptyGameDocument(id = "nmr-match"): ChemDraftDocument {
  return createEmptyDocument({ id, pageId: `${id}-page` });
}

export function pageMolecules(document: ChemDraftDocument): MoleculeObject[] {
  return (document.pages[0]?.objects ?? []).filter((object): object is MoleculeObject => object.type === "molecule");
}

/** ChemDraft's bond length (page units) for new molecules in this document. */
export function documentBondLength(document: ChemDraftDocument): number {
  const length: unknown = createNativeSingleBondMolecule(document, { x: 100, y: 100 }).style.bondLengthPx;
  return typeof length === "number" && length > 0 ? length : 22;
}

/**
 * A native ChemDraft molecule with these atoms and bonds: the object, style and metadata of the molecule
 * ChemDraft's bond tool creates, with the graph replaced (chemistry metadata and geometry recomputed).
 */
export function nativeMolecule(
  document: ChemDraftDocument, id: string, atoms: readonly MoleculeAtom[], bonds: readonly MoleculeBond[]
): MoleculeObject {
  const base = createNativeSingleBondMolecule(document, atoms[0] ?? { x: 100, y: 100 });
  return withGraph({ ...base, id }, atoms, bonds);
}

/** The molecule with its graph replaced, its chemistry metadata and geometry recomputed. */
export function withGraph(molecule: MoleculeObject, atoms: readonly MoleculeAtom[], bonds: readonly MoleculeBond[]): MoleculeObject {
  const style = { ...molecule.style };
  delete style.drawingPrimitive;
  return normalizeNativeMoleculeGeometry({
    ...molecule,
    style,
    atoms: [...atoms],
    bonds: [...bonds],
    chemistry: nativeSingleBondGraphMetadata([...atoms], [...bonds]),
    structureFormat: "smiles",
    structure: ""
  });
}

/**
 * Atoms and bonds with every neutral pentavalent nitro group N(=O)=O written in its charge-separated form
 * [N+](=O)[O-], as OpenChemLib reads the same group from a SMILES. Mark's draw tools have no charge, so a
 * drawn nitro group is N(=O)=O; it is the same structure as the target's [N+](=O)[O-]. Matched: a neutral
 * N with exactly three neighbours, one bonded singly to any atom and two terminal neutral O atoms each
 * bonded doubly to it. The second of those O atoms (in bond order) becomes the single-bonded O⁻.
 */
export function normalizedNitroGroups(
  atoms: readonly MoleculeAtom[], bonds: readonly MoleculeBond[]
): { atoms: MoleculeAtom[]; bonds: MoleculeBond[] } {
  const nextAtoms = atoms.map(atom => ({ ...atom }));
  const nextBonds = bonds.map(bond => ({ ...bond }));
  const byId = new Map(nextAtoms.map(atom => [atom.id, atom]));
  const incident = new Map<string, MoleculeBond[]>();
  for (const bond of nextBonds) {
    if (bond.fromAtomId === bond.toAtomId) continue;
    for (const end of [bond.fromAtomId, bond.toAtomId]) incident.set(end, [...(incident.get(end) ?? []), bond]);
  }
  for (const atom of nextAtoms) {
    const own = incident.get(atom.id) ?? [];
    if (atom.element !== "N" || (atom.formalCharge ?? 0) !== 0 || own.length !== 3) continue;
    const oxygenBonds: MoleculeBond[] = [];
    let singleBonds = 0;
    for (const bond of own) {
      const other = byId.get(bond.fromAtomId === atom.id ? bond.toAtomId : bond.fromAtomId);
      const terminalOxygen = other?.element === "O" && (other.formalCharge ?? 0) === 0 && (incident.get(other.id)?.length ?? 0) === 1;
      if (terminalOxygen && bond.order === "double") oxygenBonds.push(bond);
      else if (bond.order === "single") singleBonds++;
    }
    if (oxygenBonds.length !== 2 || singleBonds !== 1) continue;
    const bond = oxygenBonds[1];
    const oxygen = byId.get(bond.fromAtomId === atom.id ? bond.toAtomId : bond.fromAtomId)!;
    atom.formalCharge = 1;
    oxygen.formalCharge = -1;
    bond.order = "single";
  }
  return { atoms: nextAtoms, bonds: nextBonds };
}

/** The id an atom has in the combined molecule (atom ids are only unique within their molecule). */
export const combinedAtomId = (objectId: string, atomId: string) => `${objectId}#${atomId}`;

/**
 * One chem-core molecule holding every molecule on the page (atom and bond ids qualified by their
 * molecule's id, see combinedAtomId), without the excluded atoms (open valences, by their own id) and the
 * bonds to them, with drawn nitro groups normalized. Undefined when nothing is left.
 */
export function combinedMolecule(document: ChemDraftDocument, exclude: ReadonlySet<string> = new Set()): MoleculeObject | undefined {
  const molecules = pageMolecules(document);
  const atoms: MoleculeAtom[] = [];
  const bonds: MoleculeBond[] = [];
  for (const molecule of molecules) {
    const kept = new Set<string>();
    for (const atom of molecule.atoms) {
      if (exclude.has(atom.id)) continue;
      kept.add(atom.id);
      atoms.push({ ...atom, id: combinedAtomId(molecule.id, atom.id) });
    }
    for (const bond of molecule.bonds) {
      if (!kept.has(bond.fromAtomId) || !kept.has(bond.toAtomId)) continue;
      // Display styles never reach the structure (the game draws no wedges, and its open valences are left out).
      const plain: MoleculeBond = {
        ...bond, id: combinedAtomId(molecule.id, bond.id),
        fromAtomId: combinedAtomId(molecule.id, bond.fromAtomId), toAtomId: combinedAtomId(molecule.id, bond.toAtomId)
      };
      delete plain.display;
      bonds.push(plain);
    }
  }
  if (atoms.length === 0) return undefined;
  const normalized = normalizedNitroGroups(atoms, bonds);
  return withGraph(molecules[0], normalized.atoms, normalized.bonds);
}

export interface ReadMolecule {
  /** `empty`: no atoms; `unreadable`: the drawing cannot be passed to the predictor unchanged. */
  status: "empty" | "ready" | "unreadable";
  /** The structure the predictor and the identity check are given (readGameDrawing's). */
  structure?: StructureSource;
  /** combinedAtomId of each structure atom, in connection-table order (null for an added atom). */
  atomIds: (string | null)[];
  /** OpenChemLib's reading of the structure (an empty Molecule unless ready). */
  molecule: OCL.Molecule;
  message?: string;
}

const EMPTY = (): OCL.Molecule => new OCL.Molecule(1, 1);

/** Read the page as the classic game reads a drawing (see the module comment). */
export function readMolecule(document: ChemDraftDocument, exclude: ReadonlySet<string> = new Set()): ReadMolecule {
  const combined = combinedMolecule(document, exclude);
  if (!combined) return { status: "empty", atomIds: [], molecule: EMPTY() };
  const single = applyPatch(emptyGameDocument("nmr-match-read"), { op: "addObject", pageId: "nmr-match-read-page", object: combined });
  const result = readGameDrawing(single);
  if (result.status !== "ready") {
    return { status: "unreadable", atomIds: [], molecule: EMPTY(), message: result.message ?? "This drawing cannot be read." };
  }
  const { structure, atomIds } = result.drawing;
  let molecule: OCL.Molecule;
  try {
    molecule = structure.format === "smiles" ? OCL.Molecule.fromSmiles(structure.value) : OCL.Molecule.fromMolfile(structure.value);
  } catch (error) {
    return { status: "unreadable", atomIds: [], molecule: EMPTY(), message: (error as Error).message };
  }
  return { status: "ready", structure, atomIds, molecule };
}

/** Element counts (hydrogens included) of a Molecule. */
export function elementCounts(molecule: OCL.Molecule): Record<string, number> {
  const counts: Record<string, number> = {};
  for (let atom = 0; atom < molecule.getAllAtoms(); atom++) {
    const label = molecule.getAtomLabel(atom);
    counts[label] = (counts[label] ?? 0) + 1;
    const hydrogens = molecule.getImplicitHydrogens(atom);
    if (hydrogens > 0) counts.H = (counts.H ?? 0) + hydrogens;
  }
  return counts;
}

/** Hill order (C, H, then alphabetical), as Mark's formula and remaining-atoms readouts use it. */
export function hillOrder(elements: Iterable<string>): string[] {
  const set = new Set(elements);
  return ["C", "H", ...[...set].filter(element => element !== "C" && element !== "H").sort()].filter(element => set.has(element));
}

export function formulaFromCounts(counts: Readonly<Record<string, number>>): string {
  const text = hillOrder(Object.keys(counts))
    .filter(element => counts[element] > 0)
    .map(element => `${element}${counts[element] > 1 ? counts[element] : ""}`)
    .join("");
  return text || "—";
}

/** OpenChemLib's SMILES of a drawing, one per connected fragment, joined with " . " as Mark's debug panel does. */
export function fragmentSmiles(molecule: OCL.Molecule): string[] {
  if (molecule.getAllAtoms() === 0) return [];
  return molecule.getFragments().map(fragment => fragment.toIsomericSmiles());
}

/** Atoms OpenChemLib perceives as stereocentres (Mark's amber chirality ring), as structure atom indices. */
export function stereoCenters(molecule: OCL.Molecule): Set<number> {
  const centres = new Set<number>();
  if (molecule.getAllAtoms() === 0) return centres;
  molecule.ensureHelperArrays(OCL.Molecule.cHelperParities);
  for (let atom = 0; atom < molecule.getAtoms(); atom++) {
    if (molecule.isAtomStereoCenter(atom)) centres.add(atom);
  }
  return centres;
}
