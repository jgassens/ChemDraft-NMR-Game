/**
 * Stereo helpers shared by the answer identity (puzzles/identity.ts), the prediction input
 * (application/enantiomers.ts) and the diastereotopic split (application/diastereotopicSplit.ts).
 *
 * Enantiomers have identical NMR spectra in an achiral solvent, so the game predicts a molecule and its
 * mirror image identically. The mirror image here is a reflection of the whole drawing: every x coordinate
 * is negated, which should invert every configuration OpenChemLib reads from it and leave E/Z double bonds
 * unchanged. OpenChemLib re-reads the reflected drawing, and a degenerate drawing (wedges on collinear
 * bonds) can come back with only some centres inverted, so every mirror is checked element by element and
 * discarded on any doubt (see mirrorMolecule).
 */
import * as OCL from "openchemlib";

import type { StructureSource } from "./identity";

export function parseStructure(source: StructureSource): OCL.Molecule {
  return source.format === "smiles" ? OCL.Molecule.fromSmiles(source.value) : OCL.Molecule.fromMolfile(source.value);
}

/**
 * Every stereo element OpenChemLib perceives in a molecule (heavy atoms and bonds only), split into
 * those with a configuration and those left unknown. Atom elements include ring relative configuration
 * (OpenChemLib's pseudo parities, e.g. cis/trans 1,4-disubstituted cyclohexane), which
 * `isAtomStereoCenter` does not report. Bond elements are E/Z double bonds and stereo axes. An atom in a
 * V3000 enhanced stereo AND or OR group may have either configuration, so it counts as unknown.
 */
export interface StereoSurvey {
  specifiedAtoms: number[];
  unknownAtoms: number[];
  specifiedBonds: number[];
  unknownBonds: number[];
}

export function stereoSurvey(molecule: OCL.Molecule): StereoSurvey {
  molecule.ensureHelperArrays(OCL.Molecule.cHelperParities);
  const survey: StereoSurvey = { specifiedAtoms: [], unknownAtoms: [], specifiedBonds: [], unknownBonds: [] };
  for (let atom = 0; atom < molecule.getAtoms(); atom++) {
    const parity = molecule.getAtomParity(atom);
    if (parity === OCL.Molecule.cAtomParityNone) continue;
    const configured = (parity === OCL.Molecule.cAtomParity1 || parity === OCL.Molecule.cAtomParity2) && !inStereoGroup(molecule, atom);
    (configured ? survey.specifiedAtoms : survey.unknownAtoms).push(atom);
  }
  for (let bond = 0; bond < molecule.getBonds(); bond++) {
    const parity = molecule.getBondParity(bond);
    if (parity === OCL.Molecule.cBondParityEor1 || parity === OCL.Molecule.cBondParityZor2) survey.specifiedBonds.push(bond);
    else if (parity === OCL.Molecule.cBondParityUnknown) survey.unknownBonds.push(bond);
  }
  return survey;
}

/** The atom belongs to an enhanced stereo AND or OR group (its configuration may vary). */
export function inStereoGroup(molecule: OCL.Molecule, atom: number): boolean {
  return molecule.getAtomESRType(atom) !== OCL.Molecule.cESRTypeAbs;
}

export function stereoElementCount(survey: StereoSurvey): number {
  return survey.specifiedAtoms.length + survey.unknownAtoms.length + survey.specifiedBonds.length + survey.unknownBonds.length;
}

/**
 * A copy of the molecule reflected through the yz plane (every x coordinate negated), or undefined when
 * OpenChemLib does not read it as the exact mirror image: every configured stereo atom (stereocentre or
 * ring relative configuration) inverted, every configured double bond unchanged, the unknown elements the
 * same. A configured stereo axis (it would invert) or any enhanced stereo group also gives undefined.
 */
export function mirrorMolecule(molecule: OCL.Molecule): OCL.Molecule | undefined {
  const mirror = molecule.getCompactCopy();
  for (let atom = 0; atom < mirror.getAllAtoms(); atom++) mirror.setAtomX(atom, -mirror.getAtomX(atom));
  mirror.invalidateHelperArrays(OCL.Molecule.cHelperAll);
  const before = stereoSurvey(molecule);
  const after = stereoSurvey(mirror);
  const same = (first: readonly number[], second: readonly number[]) =>
    first.length === second.length && first.every((value, index) => value === second[index]);
  if (!same(before.specifiedAtoms, after.specifiedAtoms) || !same(before.unknownAtoms, after.unknownAtoms) ||
      !same(before.specifiedBonds, after.specifiedBonds) || !same(before.unknownBonds, after.unknownBonds)) return undefined;
  for (let atom = 0; atom < molecule.getAtoms(); atom++) if (inStereoGroup(molecule, atom) || inStereoGroup(mirror, atom)) return undefined;
  const inverted = before.specifiedAtoms.every(atom => {
    const parity = molecule.getAtomParity(atom);
    return mirror.getAtomParity(atom) === (parity === OCL.Molecule.cAtomParity1 ? OCL.Molecule.cAtomParity2 : OCL.Molecule.cAtomParity1);
  });
  const doubleBondsKept = before.specifiedBonds.every(bond =>
    molecule.getBondOrder(bond) === 2 && !molecule.isBINAPChiralityBond(bond) && mirror.getBondParity(bond) === molecule.getBondParity(bond));
  return inverted && doubleBondsKept ? mirror : undefined;
}

/** OpenChemLib's ID code with explicit hydrogens folded into their heavy atoms (the game's identity). */
export function heavyIdCode(molecule: OCL.Molecule): string {
  const copy = molecule.getCompactCopy();
  copy.removeExplicitHydrogens();
  return copy.getIDCode();
}

/**
 * The molecule with the given unknown stereo atoms set to the given parities (1 or 2), drawn as wedges so
 * every later OpenChemLib step reads them. Undefined when the result does not carry exactly those
 * configurations (nothing is assumed on any doubt).
 */
export function withAtomParities(molecule: OCL.Molecule, atoms: readonly number[], parities: readonly number[]): OCL.Molecule | undefined {
  const filled = molecule.getCompactCopy();
  filled.ensureHelperArrays(OCL.Molecule.cHelperParities);
  atoms.forEach((atom, index) => {
    filled.setAtomESR(atom, OCL.Molecule.cESRTypeAbs, -1);
    filled.setAtomParity(atom, parities[index], filled.isAtomParityPseudo(atom));
  });
  filled.setParitiesValid(0);
  filled.setStereoBondsFromParity();
  filled.invalidateHelperArrays(OCL.Molecule.cHelperAll);
  filled.ensureHelperArrays(OCL.Molecule.cHelperParities);
  for (const atom of atoms) {
    const parity = filled.getAtomParity(atom);
    if (parity !== OCL.Molecule.cAtomParity1 && parity !== OCL.Molecule.cAtomParity2) return undefined;
  }
  return filled;
}

/** Most unknown stereo atoms whose every configuration the game enumerates: 2^3 = 8 stereoisomers. */
export const MAX_ENUMERATED_STEREO_ATOMS = 3;

/**
 * Every stereoisomer an unknown-configuration drawing allows, as molecules with those atoms filled in, or
 * undefined when that cannot be enumerated: too many unknown atoms, an unknown E/Z or axial bond, or a fill
 * OpenChemLib does not carry through. A drawing with no unknown atom gives itself.
 */
export function stereoisomerFills(molecule: OCL.Molecule): OCL.Molecule[] | undefined {
  const survey = stereoSurvey(molecule);
  if (survey.unknownBonds.length > 0 || survey.unknownAtoms.length > MAX_ENUMERATED_STEREO_ATOMS) return undefined;
  const atoms = survey.unknownAtoms;
  if (atoms.length === 0) return [molecule];
  const fills: OCL.Molecule[] = [];
  for (let mask = 0; mask < 1 << atoms.length; mask++) {
    const parities = atoms.map((_, index) => ((mask >> index) & 1 ? OCL.Molecule.cAtomParity2 : OCL.Molecule.cAtomParity1));
    const filled = withAtomParities(molecule, atoms, parities);
    if (!filled) return undefined;
    fills.push(filled);
  }
  return fills;
}
