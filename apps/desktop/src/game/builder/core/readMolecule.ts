/**
 * One molecule object on the Problem Setter's canvas → a target the builder can offer, or the specific reason it
 * cannot. Each object is read on its own, in an isolated one-object document, by the game's own reader
 * (readDrawing → readGameDrawing): every refusal it makes (a lossy label expansion, an unsupported
 * superatom or R group, stale label text, a radical, an unknown bond order) is kept and shown on the tile,
 * never dropped.
 *
 * On top of the game's reader the builder refuses (plan decisions 1 and 2):
 * - a molecule that states a configuration (a wedge or hash, '@', or an E/Z double bond outside a small
 *   ring): fragments carry no stereo, so it could only be played in Draw mode. A drawn wedge or hash bond is
 *   refused from the drawing's own bond styles, not the canonical SMILES, even where OpenChemLib reads no stereocentre from it;
 * - a molecule of several parts (a salt, or separate pieces drawn as one object): counterions are never
 *   split off;
 * - xenon (the fragment generator's placeholder for an open valence);
 * - an atom the Problem Setter's valence table (valenceTable.ts) refuses: an element it does not list (only C, H,
 *   N, O, S, P, B, F, Cl, Br and I; D and T are H), a charge it does not list for that element (C+, C-, N+, N-,
 *   O+, O-, S+ only), or a valence it does not allow (a carbon with five bonds, a neutral nitrogen with four).
 *   OpenChemLib reads such a structure without complaint, and its own valence model (getFreeValence, abnormal
 *   valences, validate()) is not asked;
 * - a radical, and a charge an atom cannot carry with its bonds (a bonded chloride: chargedRadicalRefusal);
 * - more than 40 heavy atoms (MAX_BUILDER_HEAVY_ATOMS, the owner's cap);
 * - whatever the game's own structures.js reader would refuse as a target (targetSmilesRefusal: size,
 *   brackets, ChemDraft's SMILES import).
 * Reading is cheap: no cut or faithful check runs here (those run in the worker, checksClient.ts, and a target
 * that cannot be cut even uncut is refused there with NOT_CUTTABLE_REFUSAL).
 *
 * The canvas as a whole is read by readCanvas, the authoritative bracket gate: a canvas that holds a bracket, a
 * bracket group or a repeat count anywhere (findBracket, mark/brackets.ts) is refused whole with BRACKETS_REFUSAL,
 * so a bracket drawn by hand never reaches a tile or the file; so is a canvas of more than MAX_BUILDER_PROBLEMS
 * molecules, counted (countCanvasMolecules) before anything is read.
 *
 * The target's SMILES is OpenChemLib's isomeric canonical SMILES of what the game read, and it must read
 * back as the same structure (stereo-sensitive ID code and the game's identity check), or it is refused.
 */
import { applyPatch, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import * as OCL from "openchemlib";
import { BRACKETS_REFUSAL, findBracket } from "../../mark/brackets";
import { fragmentsSupportTarget } from "../../mark/fragments";
import { emptyGameDocument, formulaFromCounts, elementCounts, pageMolecules, readDrawing } from "../../mark/molecule";
import { isSolved } from "../../mark/solved";
import { targetSmilesRefusal } from "../../mark/structuresFile";
import { heavyAtomCount, MAX_BUILDER_HEAVY_ATOMS, NOT_CUTTABLE_REFUSAL, TOO_LARGE_FOR_SET } from "./cuts";
import { MAX_BUILDER_PROBLEMS } from "./limits";
import { TABLE_CHARGED_NAMES, TABLE_ELEMENTS, tableFinding, valenceList, type TableFinding } from "./valenceTable";

export { BRACKETS_REFUSAL, NOT_CUTTABLE_REFUSAL };

export const STEREO_REFUSAL =
  "It states a configuration (a wedge, a hash or an E/Z double bond). Fragments carry no stereo, so the game could only play it in Draw mode. Remove the stereo, or delete the molecule.";
export const SEVERAL_PARTS_REFUSAL =
  "It is made of several separate parts (a salt, or pieces drawn as one molecule). The game plays those in Draw mode only. Draw one connected molecule.";
export const XENON_REFUSAL = "It contains xenon, which the game's fragments use as a placeholder. It cannot be offered.";
export const EMPTY_REFUSAL = "It has no atoms.";
/** A radical: the game's fragments cannot carry an unpaired electron (judged here, cheaply, before any check). */
export const RADICAL_REFUSAL = "It has a radical (an unpaired electron), which the game's fragments cannot carry. Draw it without the radical, or delete it.";
/** An atom whose bonds and hydrogens add up to a valence the table does not allow its element and charge. */
export const VALENCE_REFUSAL = (atom: string, occupied: number, allowed: readonly number[]) =>
  `Its ${atom} atom makes ${occupied} bond${occupied === 1 ? "" : "s"} (hydrogens counted); ${atom} makes ${valenceList(allowed)}. Fix the bonds or the charge there, or delete the molecule.`;
/** An element the table does not list. */
export const ELEMENT_REFUSAL = (symbol: string) =>
  `It contains ${symbol}; problem sets take only ${TABLE_ELEMENTS.slice(0, -1).join(", ")} and ${TABLE_ELEMENTS[TABLE_ELEMENTS.length - 1]}. Delete the molecule, or draw it without ${symbol}.`;
/** A charge the table does not list for its element. */
export const CHARGE_NOT_TAKEN_REFUSAL = (atom: string) =>
  `Its ${atom} atom has a charge problem sets do not take (only ${TABLE_CHARGED_NAMES}). Fix the charge there, or delete the molecule.`;

/** The refusal for what the valence table found, for a drawn molecule. */
export function tableRefusal(finding: TableFinding): string {
  if (finding.kind === "element") return ELEMENT_REFUSAL(finding.symbol);
  if (finding.kind === "charge") return CHARGE_NOT_TAKEN_REFUSAL(finding.name);
  return VALENCE_REFUSAL(finding.name, finding.occupied, finding.allowed);
}
/** A charged atom that OpenChemLib can only read with an unpaired electron (a chloride bonded to carbon). */
export const CHARGE_REFUSAL = (atom: string) =>
  `Its ${atom} atom cannot have that charge with these bonds (it would need an unpaired electron). Fix the charge there, or delete the molecule.`;
export const ROUND_TRIP_REFUSAL = "Its SMILES does not read back as the same structure, so it cannot be offered unchanged.";
/** A target above MAX_BUILDER_HEAVY_ATOMS (40, the owner's cap). */
export const SIZE_REFUSAL = `${TOO_LARGE_FOR_SET}.`;
/** A canvas of more molecules than a set may hold (MAX_BUILDER_PROBLEMS), refused before any is read. */
export const TOO_MANY_MOLECULES = (count: number) =>
  `There are ${count} molecules on the canvas; a problem set holds at most ${MAX_BUILDER_PROBLEMS}. Delete some and try again.`;

export interface BuilderTarget {
  status: "target";
  /** The canvas object this came from. */
  objectId: string;
  /** OpenChemLib's isomeric canonical SMILES: the structures.js target. */
  smiles: string;
  /** OpenChemLib ID code (stereo-sensitive): the problem's chemistry fingerprint. */
  idcode: string;
  /** Hill formula, hydrogens included. */
  formula: string;
}

export interface BuilderRefusal {
  status: "refused";
  objectId: string;
  /** Shown on the tile. */
  reason: string;
  /** The SMILES as read, when there is one (shown with the reason). */
  smiles?: string;
}

export type BuilderMolecule = BuilderTarget | BuilderRefusal;

/** An atom's element and charge as a tutor reads them: "C", "N+", "Cl-", "O2-". */
export function atomName(molecule: OCL.Molecule, atom: number): string {
  const charge = molecule.getAtomCharge(atom);
  const size = Math.abs(charge) > 1 ? String(Math.abs(charge)) : "";
  return `${molecule.getAtomLabel(atom)}${charge === 0 ? "" : `${size}${charge > 0 ? "+" : "-"}`}`;
}

/** The first atom carrying a radical, or undefined. */
export function radicalAtom(molecule: OCL.Molecule): number | undefined {
  for (let atom = 0; atom < molecule.getAllAtoms(); atom++) if (molecule.getAtomRadical(atom) !== 0) return atom;
  return undefined;
}

/** Whether an OpenChemLib molecule states a configuration (as fragmentsSupportTarget judges a SMILES). */
function statesStereo(smiles: string): boolean {
  return !fragmentsSupportTarget(smiles);
}

/**
 * Why a SMILES cannot be a builder target, or undefined (also used for a restored draft's SMILES): the
 * game's target rules, one connected part, no stated configuration, no xenon, no radical, every atom as the valence
 * table allows (tableFinding), at most 40 heavy atoms. Cheap:
 * whether it can be cut (NOT_CUTTABLE_REFUSAL) is the worker's to say, with the default cuts.
 */
export function builderTargetRefusal(smiles: string): string | undefined {
  const refusal = targetSmilesRefusal(smiles);
  if (refusal) return `The game would refuse it: ${refusal}.`;
  let molecule: OCL.Molecule;
  try {
    molecule = OCL.Molecule.fromSmiles(smiles);
  } catch (error) {
    return `The game would refuse it: ${(error as Error).message}.`;
  }
  if (molecule.getAllAtoms() === 0) return EMPTY_REFUSAL;
  for (let atom = 0; atom < molecule.getAllAtoms(); atom++) {
    if (molecule.getAtomicNo(atom) === 54) return XENON_REFUSAL;
  }
  const radical = radicalAtom(molecule);
  // A charged atom given an unpaired electron is a charge it cannot carry, not a radical drawn on purpose.
  if (radical !== undefined) return molecule.getAtomCharge(radical) === 0 ? RADICAL_REFUSAL : CHARGE_REFUSAL(atomName(molecule, radical));
  // Several parts first: a salt's counterion is refused as a salt, not for its charge.
  if (molecule.getFragments().length > 1) return SEVERAL_PARTS_REFUSAL;
  const finding = tableFinding(molecule);
  if (finding) return tableRefusal(finding);
  if (heavyAtomCount(molecule) > MAX_BUILDER_HEAVY_ATOMS) return SIZE_REFUSAL;
  if (statesStereo(smiles)) return STEREO_REFUSAL;
  return undefined;
}

/** The stereo-sensitive ID code of a SMILES, or undefined when it cannot be read. */
export function smilesIdcode(smiles: string): string | undefined {
  try {
    return OCL.Molecule.fromSmiles(smiles).getIDCode();
  } catch {
    return undefined;
  }
}

/** Read one molecule object (see the module comment). */
export function readBuilderMolecule(object: MoleculeObject): BuilderMolecule {
  const objectId = object.id;
  const document = emptyGameDocument("builder-read");
  const single = applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object });
  // A molecule carrying bracket or repeat data of its own (readCanvas refuses the whole canvas for it first).
  if (findBracket(single)) return { status: "refused", objectId, reason: BRACKETS_REFUSAL };
  const read = readDrawing(single);
  if (read.status === "empty") return { status: "refused", objectId, reason: EMPTY_REFUSAL };
  if (read.status !== "ready" || !read.structure) {
    return { status: "refused", objectId, reason: read.message ?? "This drawing cannot be read." };
  }
  const { molecule } = read;
  if (molecule.getAllAtoms() === 0) return { status: "refused", objectId, reason: EMPTY_REFUSAL };
  for (let atom = 0; atom < molecule.getAllAtoms(); atom++) {
    if (molecule.getAtomicNo(atom) === 54) return { status: "refused", objectId, reason: XENON_REFUSAL };
  }
  // Parts are judged on the drawing itself, before a SMILES is written.
  if (molecule.getFragments().length > 1) return { status: "refused", objectId, reason: SEVERAL_PARTS_REFUSAL };
  // The valence table on the drawing as the game read it, before any SMILES is written (a radical gets its own message).
  const finding = radicalAtom(molecule) === undefined ? tableFinding(molecule) : undefined;
  if (finding) return { status: "refused", objectId, reason: tableRefusal(finding) };
  let smiles: string;
  let idcode: string;
  try {
    smiles = molecule.toIsomericSmiles();
    idcode = molecule.getIDCode();
  } catch (error) {
    return { status: "refused", objectId, reason: `This drawing cannot be read (${(error as Error).message}).` };
  }
  // The round trip first: a drawing whose SMILES does not read back is refused for that, so no stereo override
  // ("Play without stereo", offered for STEREO_REFUSAL) can ever skip this check.
  if (smilesIdcode(smiles) !== idcode || !isSolved(smiles, read.structure)) return { status: "refused", objectId, reason: ROUND_TRIP_REFUSAL, smiles };
  // A wedge or hash states a configuration as drawn, whether or not OpenChemLib reads a stereocentre from it
  // (a wedged ethane bond canonicalizes to plain CC): judged on the drawing's own bond styles, not the SMILES.
  if (object.bonds.some(bond => bond.display?.bondStyle === "wedge" || bond.display?.bondStyle === "hashed")) {
    return { status: "refused", objectId, reason: STEREO_REFUSAL, smiles };
  }
  const refusal = builderTargetRefusal(smiles);
  if (refusal) return { status: "refused", objectId, reason: refusal, smiles };
  return { status: "target", objectId, smiles, idcode, formula: formulaFromCounts(elementCounts(molecule)) };
}

/** How many molecule objects the canvas (the document's active page) holds: cheap, for refusing more than MAX_BUILDER_PROBLEMS before reading. */
export function countCanvasMolecules(document: ChemDraftDocument): number {
  return pageMolecules(document).length;
}

/**
 * The canvas read into tiles, or refused whole:
 * - `{ status: "refused", reason: BRACKETS_REFUSAL, detail }` when findBracket finds a bracket anywhere in the
 *   document (`detail` says what and where, in plain words);
 * - `{ status: "refused", reason: TOO_MANY_MOLECULES(count) }` for more than MAX_BUILDER_PROBLEMS molecules;
 * - else `{ status: "read", molecules }`: one BuilderMolecule per molecule object on the active page, in page order.
 */
export type CanvasReading =
  | { status: "read"; molecules: BuilderMolecule[] }
  | { status: "refused"; reason: string; detail?: string };

export function readCanvas(document: ChemDraftDocument): CanvasReading {
  const bracket = findBracket(document);
  if (bracket) return { status: "refused", reason: BRACKETS_REFUSAL, detail: bracket };
  const count = countCanvasMolecules(document);
  if (count > MAX_BUILDER_PROBLEMS) return { status: "refused", reason: TOO_MANY_MOLECULES(count) };
  return { status: "read", molecules: pageMolecules(document).map(readBuilderMolecule) };
}
