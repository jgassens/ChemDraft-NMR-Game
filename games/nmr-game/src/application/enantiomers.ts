/**
 * Enantiomers have identical NMR spectra in an achiral solvent, but the GNN reads each stereocentre's
 * drawn configuration as an input feature, so (R)-, (S)- and unspecified 2-butanol come back a few
 * hundredths of a ppm apart. A racemic puzzle answer (no wedges) would then score below 100 when the
 * player draws either enantiomer.
 *
 * For a molecule whose only stereo element is one stereocentre, the configuration cannot change the
 * spectrum, so the game predicts it with that configuration left unspecified: R, S and the plain drawing
 * all get the predictor's own prediction for the unspecified molecule. Nothing is invented; every shift is
 * still the predictor's. A molecule with more than one stereo element keeps its drawn configuration,
 * because there relative configuration (diastereomers) does change the spectrum.
 *
 * The configuration is removed from the text itself (SMILES `@` marks, molfile wedge and parity fields),
 * which keeps the atom order, and so every atom index, exactly as drawn. The edited structure is checked
 * with OpenChemLib; on any doubt the original structure is used.
 */
import * as OCL from "openchemlib";

import type { StructureSource } from "../puzzles/identity";

function parse(structure: StructureSource): OCL.Molecule {
  return structure.format === "smiles" ? OCL.Molecule.fromSmiles(structure.value) : OCL.Molecule.fromMolfile(structure.value);
}

function stereocentres(molecule: OCL.Molecule): number[] {
  molecule.ensureHelperArrays(OCL.Molecule.cHelperParities);
  const centres: number[] = [];
  for (let atom = 0; atom < molecule.getAtoms(); atom++) if (molecule.isAtomStereoCenter(atom)) centres.push(atom);
  return centres;
}

function hasStereoBond(molecule: OCL.Molecule): boolean {
  for (let bond = 0; bond < molecule.getBonds(); bond++) {
    if (molecule.getBondParity(bond) !== OCL.Molecule.cBondParityNone) return true;
  }
  return false;
}

/** V2000: blank the bond stereo (wedge) field and the atom parity field, column-exact. */
function stripV2000(text: string): string | undefined {
  const lines = text.split("\n");
  const counts = lines[3];
  if (counts === undefined) return undefined;
  const atoms = Number.parseInt(counts.slice(0, 3), 10);
  const bonds = Number.parseInt(counts.slice(3, 6), 10);
  if (!Number.isInteger(atoms) || !Number.isInteger(bonds) || lines.length < 4 + atoms + bonds) return undefined;
  const setField = (line: string, start: number) =>
    line.length >= start + 3 ? `${line.slice(0, start)}  0${line.slice(start + 3)}` : line;
  for (let index = 4; index < 4 + atoms; index++) lines[index] = setField(lines[index], 39);
  for (let index = 4 + atoms; index < 4 + atoms + bonds; index++) lines[index] = setField(lines[index], 9);
  return lines.join("\n");
}

/** V3000: drop CFG= from atom and bond lines. */
function stripV3000(text: string): string {
  return text
    .split("\n")
    .map(line => (line.startsWith("M  V30 ") ? line.replace(/ CFG=\d+/g, "") : line))
    .join("\n");
}

function stripConfiguration(structure: StructureSource): StructureSource | undefined {
  if (structure.format === "smiles") {
    return { ...structure, value: structure.value.replace(/@(?:@|TH[12]|AL[12]|SP[123]|TB\d{1,2}|OH\d{1,2})?/g, "") };
  }
  const value = structure.format === "molfile-v2000" ? stripV2000(structure.value) : stripV3000(structure.value);
  return value === undefined ? undefined : { ...structure, value };
}

/**
 * The structure to predict: the drawn one, or, when its only stereo element is one stereocentre with a
 * configuration drawn, the same structure with that configuration left unspecified (same atom order).
 */
export function enantiomerNeutralStructure(structure: StructureSource): StructureSource {
  try {
    const molecule = parse(structure);
    const centres = stereocentres(molecule);
    if (centres.length !== 1 || hasStereoBond(molecule)) return structure;
    const parity = molecule.getAtomParity(centres[0]);
    if (parity !== OCL.Molecule.cAtomParity1 && parity !== OCL.Molecule.cAtomParity2) return structure;

    const stripped = stripConfiguration(structure);
    if (!stripped) return structure;
    const check = parse(stripped);
    const checkCentres = stereocentres(check);
    if (check.getAllAtoms() !== molecule.getAllAtoms() || checkCentres.length !== 1 || checkCentres[0] !== centres[0] ||
        check.getAtomParity(centres[0]) !== OCL.Molecule.cAtomParityUnknown || hasStereoBond(check)) return structure;
    for (let atom = 0; atom < molecule.getAllAtoms(); atom++) {
      if (check.getAtomicNo(atom) !== molecule.getAtomicNo(atom) || check.getAtomMass(atom) !== molecule.getAtomMass(atom)) {
        return structure;
      }
    }
    const flat = (copy: OCL.Molecule) => {
      copy.stripStereoInformation();
      return copy.getIDCode();
    };
    return flat(check.getCompactCopy()) === flat(molecule.getCompactCopy()) ? stripped : structure;
  } catch {
    return structure;
  }
}
