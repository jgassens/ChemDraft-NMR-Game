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
 *
 * All of that applies to plain drawings only (isPlainDrawing). Anything else is declined, not handled.
 */
import * as OCL from "openchemlib";

import type { StructureSource } from "./identity";

export function parseStructure(source: StructureSource): OCL.Molecule {
  return source.format === "smiles" ? OCL.Molecule.fromSmiles(source.value) : OCL.Molecule.fromMolfile(source.value);
}

/**
 * Whether a structure is a plain drawing: one connected molecule, flat (every z coordinate 0), no isotope
 * label on any atom ([1H] and [2H] included), and every configuration absolute (no enhanced stereo AND or
 * OR group; OpenChemLib also reads a V2000 molfile with wedges but without the chiral flag as one AND
 * group). The game's own editor writes exactly that for one molecule without isotope labels, wedged or not.
 * Any other structure is declined rather than handled: it gets no diastereotopic split, no enantiomer-neutral
 * prediction input, and only its exact drawn identity.
 */
export function isPlainDrawing(molecule: OCL.Molecule): boolean {
  molecule.ensureHelperArrays(OCL.Molecule.cHelperParities);
  const atoms = molecule.getAllAtoms();
  if (molecule.getFragmentNumbers(Array<number>(atoms).fill(0), false, true) !== 1) return false;
  for (let atom = 0; atom < atoms; atom++) {
    if (molecule.getAtomZ(atom) !== 0 || molecule.getAtomMass(atom) !== 0 || molecule.getAtomESRType(atom) !== OCL.Molecule.cESRTypeAbs) return false;
  }
  for (let bond = 0; bond < molecule.getAllBonds(); bond++) {
    if (molecule.getBondESRType(bond) !== OCL.Molecule.cESRTypeAbs) return false;
  }
  return true;
}

/**
 * Every stereo element OpenChemLib perceives in a molecule (heavy atoms and bonds only), split into
 * those with a configuration and those left unknown. Atom elements include ring relative configuration
 * (OpenChemLib's pseudo parities, e.g. cis/trans 1,4-disubstituted cyclohexane), which
 * `isAtomStereoCenter` does not report. Bond elements are E/Z double bonds and stereo axes. Meaningful for
 * a plain drawing only (isPlainDrawing): enhanced stereo groups are not looked at.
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
    const configured = parity === OCL.Molecule.cAtomParity1 || parity === OCL.Molecule.cAtomParity2;
    (configured ? survey.specifiedAtoms : survey.unknownAtoms).push(atom);
  }
  for (let bond = 0; bond < molecule.getBonds(); bond++) {
    const parity = molecule.getBondParity(bond);
    if (parity === OCL.Molecule.cBondParityEor1 || parity === OCL.Molecule.cBondParityZor2) survey.specifiedBonds.push(bond);
    else if (parity === OCL.Molecule.cBondParityUnknown) survey.unknownBonds.push(bond);
  }
  return survey;
}

export function stereoElementCount(survey: StereoSurvey): number {
  return survey.specifiedAtoms.length + survey.unknownAtoms.length + survey.specifiedBonds.length + survey.unknownBonds.length;
}

/**
 * A copy of a plain drawing reflected through the yz plane (every x coordinate negated), or undefined when
 * OpenChemLib does not read it as the exact mirror image: every configured stereo atom (stereocentre or
 * ring relative configuration) inverted, every configured double bond unchanged, the unknown elements the
 * same. A configured stereo axis (it would invert) also gives undefined.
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
 * The sorted CIP descriptors of every stereo bond of a molecule (E or Z double bonds, axes; "?" where the
 * configuration is unknown): what a drawing and an identity that accepts it must agree on. A hydrogen drawn
 * as the only substituent of a double-bonded atom counts as a substituent here, so the geometry it fixes
 * shows up: E and Z C=N–H are one structure to OpenChemLib, and no ID code records which was drawn.
 */
export function stereoBondDescriptors(molecule: OCL.Molecule): string {
  molecule.ensureHelperArrays(OCL.Molecule.cHelperNeighbours);
  const fixing: number[] = [];
  for (let hydrogen = molecule.getAtoms(); hydrogen < molecule.getAllAtoms(); hydrogen++) {
    if (molecule.getAllConnAtoms(hydrogen) !== 1) continue;
    const host = molecule.getConnAtom(hydrogen, 0);
    if (molecule.getAllConnAtoms(host) === 2 && molecule.getAtomPi(host) > 0 && molecule.getImplicitHydrogens(host) === 0) fixing.push(hydrogen);
  }
  // A mass label makes OpenChemLib treat the hydrogen as an atom of its own when it perceives stereo.
  const probe = molecule.getCompactCopy();
  for (const hydrogen of fixing) probe.setAtomMass(hydrogen, 1);
  probe.ensureHelperArrays(OCL.Molecule.cHelperCIP);
  const descriptors: string[] = [];
  for (let bond = 0; bond < probe.getBonds(); bond++) {
    const parity = probe.getBondParity(bond);
    if (parity !== OCL.Molecule.cBondParityNone) descriptors.push(parity === OCL.Molecule.cBondParityUnknown ? "?" : String(probe.getBondCIPParity(bond)));
  }
  return descriptors.sort().join(",");
}

/**
 * The plain drawing with the given unknown stereo atoms set to the given parities (1 or 2), drawn as wedges
 * so every later OpenChemLib step reads them. Undefined when the result does not carry exactly those
 * configurations (nothing is assumed on any doubt).
 */
export function withAtomParities(molecule: OCL.Molecule, atoms: readonly number[], parities: readonly number[]): OCL.Molecule | undefined {
  const filled = molecule.getCompactCopy();
  filled.ensureHelperArrays(OCL.Molecule.cHelperParities);
  atoms.forEach((atom, index) => filled.setAtomParity(atom, parities[index], filled.isAtomParityPseudo(atom)));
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
 * Every stereoisomer a plain drawing with unknown configuration allows, as molecules with those atoms filled in, or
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
