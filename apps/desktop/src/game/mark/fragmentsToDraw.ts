/**
 * Fragments mode's structure as a drawing for Draw mode: the one-way carry Mark Elliott asked for ("I got
 * half way through a problem in 'fragment' mode and then switched to 'draw' ... one would assume that it
 * would 'take the partial structure with it'"). Draw -> Fragments is not offered.
 *
 * What is carried is exactly what Fragments mode predicts and checks (assembledStructure.ts): the primary
 * cluster's atoms and bonds, its open valences read as hydrogens. Each atom keeps its element, charge and
 * isotope; its hydrogens become the drawn atom's implicit hydrogens, with a stated count (hydrogenCount)
 * only where ChemDraft would derive another one (a radical, [NH2+]), as Fragments mode draws it. The 2D
 * layout is ChemDraft's own engine re-layout (Clean Up's, as assembly.ts lays out a join) at the document's
 * bond length, centred on the point given (the middle of the visible view).
 *
 * Chemistry is never changed on the way: the drawing is read back exactly as Draw mode reads it
 * (readDrawing: readGameDrawing on the page) and must give the same canonical SMILES (OpenChemLib's, with
 * its stereo perception), the same formula and the same game identity (solved.ts) as the Fragments
 * structure. Anything else is refused with the reason, and nothing is carried.
 */
import { applyPatch, atomicNumberForElementSymbol, type ChemDraftDocument, type MoleculeAtom, type MoleculeBond, type MoleculeObject } from "@chemdraft/chem-core";
import { atomImplicitHydrogenCount } from "@chemdraft/layout-engine";
import { relayoutMolfile2D } from "@chemdraft/ocl-adapter";
import { predictionInputIdCode, type StructureSource } from "@nmr-game/core";
import * as OCL from "openchemlib";
import { applyNativeMoleculeEngineRelayout } from "../../documentWorkflow";
import { activeMoleculePage } from "../../plugins/selectionSnapshot";
import { assembledSmiles, readAssembledGraph, type AssembledGraph } from "./assembledStructure";
import {
  documentBondLength, elementCounts, formulaFromCounts, nativeMolecule, pageMolecules, readDrawing, withGraph, type Point, type ReadMolecule
} from "./molecule";

export type FragmentsDrawing =
  /** No assembly, or an assembly with no atoms: nothing to carry. */
  | { status: "none" }
  /** The molecule to put on Draw's page (alone), and the structure it reads as. */
  | { status: "ready"; molecule: MoleculeObject; read: ReadMolecule }
  /** The structure cannot be drawn without changing it: the reason, for the player. */
  | { status: "refused"; reason: string };

/** The undo label of the carry in ChemDraft's history. */
export const CARRY_UNDO_LABEL = "Bring Fragments Structure";

/** The object id the carried molecule gets on Draw's page. */
export const CARRIED_MOLECULE_ID = "fragments-structure";

const ORDER_NAME = ["single", "single", "double", "triple"] as const;

/**
 * A key for "the Fragments structure has not changed": its atoms (drawn atom, element, charge, isotope,
 * hydrogens) and bonds. Two calls give the same key exactly when the structure is the same assembly state.
 */
export function assembledGraphKey(graph: AssembledGraph | null): string | null {
  if (!graph || graph.atoms.length === 0) return null;
  return JSON.stringify([
    graph.atoms.map(atom => [atom.id, atom.element, atom.charge, atom.mass ?? 0, atom.hydrogens]),
    graph.bonds.map(bond => [bond.a, bond.b, bond.order])
  ]);
}

/** OpenChemLib's canonical SMILES of a read structure (stereo as OpenChemLib perceives it), or undefined. */
export function canonicalSmiles(read: ReadMolecule): string | undefined {
  if (read.status !== "ready") return undefined;
  try {
    return read.molecule.toIsomericSmiles();
  } catch {
    return undefined;
  }
}

function identity(structure: StructureSource | undefined): string | undefined {
  if (!structure) return undefined;
  try {
    return predictionInputIdCode(structure);
  } catch {
    return undefined;
  }
}

/**
 * Whether two read structures are one structure to the game: the same canonical SMILES, formula and game
 * identity (the code the answer check compares). Two unreadable or empty readings are never the same.
 */
export function sameStructure(a: ReadMolecule, b: ReadMolecule): boolean {
  if (a.status !== "ready" || b.status !== "ready") return false;
  const smilesA = canonicalSmiles(a);
  if (smilesA === undefined || smilesA !== canonicalSmiles(b)) return false;
  if (formulaFromCounts(elementCounts(a.molecule)) !== formulaFromCounts(elementCounts(b.molecule))) return false;
  const idA = identity(a.structure);
  return idA !== undefined && idA === identity(b.structure);
}

/** The document with only this molecule on its active page (a scratch page for layout and read-back). */
function aloneOnPage(document: ChemDraftDocument, molecule: MoleculeObject): ChemDraftDocument {
  const page = activeMoleculePage(document) ?? document.pages[0];
  return {
    ...document,
    pages: document.pages.map(entry => (entry.id === page.id ? { ...entry, objects: [molecule] } : entry))
  } as ChemDraftDocument;
}

/** The molecule with each stated hydrogen count put back (a re-layout may drop it), positions untouched. */
function withStatedHydrogens(molecule: MoleculeObject, stated: ReadonlyMap<string, number>): MoleculeObject {
  if (stated.size === 0) return molecule;
  const atoms = molecule.atoms.map(atom => {
    const count = stated.get(atom.id);
    return count === undefined || atom.hydrogenCount === count ? atom : { ...atom, hydrogenCount: count };
  });
  return atoms.every((atom, index) => atom === molecule.atoms[index]) ? molecule : withGraph(molecule, atoms, molecule.bonds);
}

/** The shortest bond and the closest pair of atoms, as fractions of the bond length (layout soundness). */
function layoutSound(molecule: MoleculeObject, bondLength: number): boolean {
  const { atoms } = molecule;
  for (let i = 0; i < atoms.length; i++) {
    if (!Number.isFinite(atoms[i].x) || !Number.isFinite(atoms[i].y)) return false;
    for (let j = i + 1; j < atoms.length; j++) {
      if (Math.hypot(atoms[i].x - atoms[j].x, atoms[i].y - atoms[j].y) < 0.3 * bondLength) return false;
    }
  }
  return true;
}

/** The molecule moved so the centre of its atoms' bounding box is at `centre`. */
function centredOn(molecule: MoleculeObject, centre: Point): MoleculeObject {
  const xs = molecule.atoms.map(atom => atom.x);
  const ys = molecule.atoms.map(atom => atom.y);
  const dx = centre.x - (Math.min(...xs) + Math.max(...xs)) / 2;
  const dy = centre.y - (Math.min(...ys) + Math.max(...ys)) / 2;
  if (dx === 0 && dy === 0) return molecule;
  return withGraph(molecule, molecule.atoms.map(atom => ({ ...atom, x: atom.x + dx, y: atom.y + dy })), molecule.bonds);
}

/**
 * OpenChemLib's 2D coordinates for the graph's atoms (its SMILES read with atom maps, coordinates invented),
 * scaled so its mean bond is `bondLength`, y downwards as on the page. Atoms on a line for a graph
 * OpenChemLib cannot lay out (the read-back check still decides whether it is carried).
 */
function oclLayout(graph: AssembledGraph, bondLength: number): Point[] {
  const line = graph.atoms.map((_, index) => ({ x: index * bondLength, y: 0 }));
  let molecule: OCL.Molecule;
  try {
    molecule = OCL.Molecule.fromSmiles(assembledSmiles(graph));
    molecule.inventCoordinates();
  } catch {
    return line;
  }
  const points: (Point | undefined)[] = graph.atoms.map(() => undefined);
  for (let atom = 0; atom < molecule.getAllAtoms(); atom++) {
    const map = molecule.getAtomMapNo(atom);
    if (map > 0 && map <= points.length) points[map - 1] = { x: molecule.getAtomX(atom), y: molecule.getAtomY(atom) };
  }
  if (points.some(point => point === undefined || !Number.isFinite(point.x) || !Number.isFinite(point.y))) return line;
  const lengths = graph.bonds.map(bond => Math.hypot(points[bond.a]!.x - points[bond.b]!.x, points[bond.a]!.y - points[bond.b]!.y));
  const mean = lengths.length > 0 ? lengths.reduce((sum, length) => sum + length, 0) / lengths.length : 0;
  const scale = mean > 0 ? bondLength / mean : 1;
  return points.map(point => ({ x: point!.x * scale, y: point!.y * scale }));
}

/** Why the drawing's reading is not the Fragments structure, for the player. */
function differenceReason(read: ReadMolecule, expected: ReadMolecule): string {
  const drawn = formulaFromCounts(elementCounts(read.molecule));
  const assembled = formulaFromCounts(elementCounts(expected.molecule));
  const why = drawn !== assembled
    ? `Draw mode would count it as ${drawn}, not ${assembled}`
    : canonicalSmiles(read) !== canonicalSmiles(expected)
      ? `Draw mode would read it as ${canonicalSmiles(read)}, not ${canonicalSmiles(expected)}`
      : "Draw mode cannot draw it exactly (an unpaired electron or an unusual valence)";
  return `The Fragments structure was not brought along: ${why}.`;
}

/** Ids of the molecule's double bonds the reading perceives as E or Z (by the drawing's geometry). */
function configuredDoubleBonds(read: ReadMolecule, molecule: MoleculeObject): string[] {
  const { molecule: parsed, atomIds } = read;
  parsed.ensureHelperArrays(OCL.Molecule.cHelperParities);
  const local = (index: number) => {
    const id = atomIds[index];
    return id?.startsWith(`${molecule.id}#`) ? id.slice(molecule.id.length + 1) : undefined;
  };
  const ids: string[] = [];
  for (let bond = 0; bond < parsed.getBonds(); bond++) {
    const parity = parsed.getBondParity(bond);
    if (parity !== OCL.Molecule.cBondParityEor1 && parity !== OCL.Molecule.cBondParityZor2) continue;
    const a = local(parsed.getBondAtom(0, bond));
    const b = local(parsed.getBondAtom(1, bond));
    const drawn = molecule.bonds.find(entry => entry.order === "double" &&
      ((entry.fromAtomId === a && entry.toAtomId === b) || (entry.fromAtomId === b && entry.toAtomId === a)));
    if (drawn) ids.push(drawn.id);
  }
  return ids;
}

/** The middle of the document's active page: where the structure goes when the view is not known. */
export function pageCentre(document: ChemDraftDocument): Point {
  const page = activeMoleculePage(document) ?? document.pages[0];
  return { x: page.width / 2, y: page.height / 2 };
}

/**
 * The Fragments structure (assembly.structureGraph()) as a ChemDraft molecule for Draw's page: laid out at
 * the document's bond length and centred on `centre` (the page's middle when left out). `ready` only when
 * the drawing reads back, as Draw mode reads it, as the same structure as Fragments mode's.
 */
export function drawingFromAssembledGraph(
  graph: AssembledGraph | null, document: ChemDraftDocument, centre: Point = pageCentre(document)
): FragmentsDrawing {
  if (!graph || graph.atoms.length === 0) return { status: "none" };
  const expected = readAssembledGraph(graph);
  if (expected.status !== "ready") {
    return { status: "refused", reason: `The Fragments structure cannot be read${expected.message ? ` (${expected.message})` : ""}, so it was not brought into Draw mode.` };
  }
  const bondLength = documentBondLength(document);
  const atomId = (index: number) => `a${index}`;
  for (const atom of graph.atoms) {
    if (atomicNumberForElementSymbol(atom.element) === undefined) {
      return { status: "refused", reason: `The Fragments structure has an atom (${atom.element}) Draw mode cannot draw, so it was not brought into Draw mode.` };
    }
  }
  // OpenChemLib's 2D coordinates at the bond length: the layout when ChemDraft's engine declines, else its start.
  const start = oclLayout(graph, bondLength);
  const atoms: MoleculeAtom[] = graph.atoms.map((atom, index) => {
    return {
      id: atomId(index),
      element: atom.element,
      x: centre.x + start[index].x,
      y: centre.y + start[index].y,
      formalCharge: atom.charge,
      ...(atom.mass ? { isotope: atom.mass } : {})
    };
  });
  const bonds: MoleculeBond[] = graph.bonds.map((bond, index) => ({
    id: `b${index}`, fromAtomId: atomId(bond.a), toAtomId: atomId(bond.b), order: ORDER_NAME[Math.min(3, Math.max(1, bond.order))]
  }));
  // Every atom's hydrogens as its implicit hydrogens: stated only where ChemDraft would derive another count.
  // A hydrogen atom of the structure (one not folded into its neighbour) stays a drawn atom.
  const stated = new Map<string, number>();
  graph.atoms.forEach((atom, index) => {
    const explicit = graph.bonds.filter(bond => bond.a === index || bond.b === index)
      .map(bond => graph.atoms[bond.a === index ? bond.b : bond.a])
      .filter(other => other.element === "H" && !other.mass).length;
    const implicit = atom.hydrogens - explicit;
    if (implicit < 0) return;
    if (atomImplicitHydrogenCount(atoms[index], bonds, atoms) !== implicit) stated.set(atomId(index), implicit);
  });
  let molecule = withStatedHydrogens(nativeMolecule(document, CARRIED_MOLECULE_ID, atoms, bonds), stated);

  // ChemDraft's engine re-layout at the document's bond length (Clean Up's), as Fragments mode lays out a join.
  let laid: MoleculeObject | undefined;
  try {
    const relaid = applyNativeMoleculeEngineRelayout(aloneOnPage(document, molecule), CARRIED_MOLECULE_ID, relayoutMolfile2D, { targetBondLengthPx: bondLength });
    laid = pageMolecules(relaid).find(entry => entry.id === CARRIED_MOLECULE_ID);
  } catch {
    laid = undefined;
  }
  if (laid && laid.atoms.length === molecule.atoms.length) molecule = withStatedHydrogens(laid, stated);
  if (graph.atoms.length > 1 && !layoutSound(molecule, bondLength)) {
    return { status: "refused", reason: "The drawing editor could not lay the Fragments structure out, so it was not brought into Draw mode." };
  }
  molecule = centredOn(molecule, centre);

  let read = readDrawing(aloneOnPage(document, molecule));
  // Fragments mode builds no E/Z, but a drawn double bond states one by its geometry: each double bond
  // the drawing would read as E or Z is drawn as ChemDraft's "either" double bond, unspecified as it was.
  const either = read.status === "ready" ? configuredDoubleBonds(read, molecule) : [];
  if (either.length > 0) {
    molecule = withGraph(molecule, molecule.atoms, molecule.bonds.map(bond => (either.includes(bond.id) ? { ...bond, stereo: "either" as const } : bond)));
    molecule = withStatedHydrogens(molecule, stated);
    read = readDrawing(aloneOnPage(document, molecule));
  }
  if (read.status !== "ready") {
    return { status: "refused", reason: `Draw mode cannot represent the Fragments structure${read.message ? ` (${read.message})` : ""}, so it was not brought along.` };
  }
  if (!sameStructure(read, expected)) return { status: "refused", reason: differenceReason(read, expected) };
  return { status: "ready", molecule, read };
}

/**
 * The document with its active page's molecules replaced by the molecule; text, arrows and every other
 * object stay (tests and stand-ins; the editor makes the same change as one undoable edit of its own).
 */
export function documentWithDrawing(document: ChemDraftDocument, molecule: MoleculeObject): ChemDraftDocument {
  const page = activeMoleculePage(document) ?? document.pages[0];
  let next = document;
  for (const object of page.objects) {
    if (object.type === "molecule") next = applyPatch(next, { op: "removeObject", objectId: object.id });
  }
  return applyPatch(next, { op: "addObject", pageId: page.id, object: molecule });
}
