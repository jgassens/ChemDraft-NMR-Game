/**
 * Enantiomers have identical NMR spectra in an achiral solvent, but the GNN reads each drawn configuration
 * as an input feature, so (R)-, (S)- and unspecified 2-butanol come back a few hundredths of a ppm apart.
 * The game therefore sends the predictor one deterministic representative of a molecule and its mirror
 * image, so both enantiomers always get the same spectrum. Nothing is invented: every shift is still the
 * predictor's, for a structure with exactly the drawn constitution and relative configuration.
 *
 * - The general case: of the drawing and its whole-molecule mirror image (every configuration inverted,
 *   ring cis/trans and other relative configuration kept, E/Z unchanged; see puzzles/stereo.ts), the one
 *   with the smaller OpenChemLib ID code is predicted. When OpenChemLib does not read the reflected drawing
 *   as the exact mirror image (a degenerate drawing), the drawing is predicted as it is.
 * - A molecule whose only stereo element of any kind is one stereocentre (no other stereocentre, no ring
 *   relative configuration, no stereo double bond or axis, drawn or not) is predicted with that
 *   configuration left unspecified. Its two enantiomers and the plain drawing are then one racemate with
 *   one spectrum, and there is no relative configuration to lose. This keeps a racemic answer drawn
 *   without wedges (the starter level 5) scoring exactly like either enantiomer.
 *
 * Both edits change the text only (SMILES `@` marks, molfile x coordinates, wedge and parity fields), which
 * keeps the atom order, and so every atom index, exactly as drawn. The edited structure is checked with
 * OpenChemLib, including that it keeps every double-bond geometry of the drawing (count and E/Z); on any
 * doubt the original structure is used. A molfile's line endings (CRLF or CR) are made LF once, on input.
 *
 * Only a plain drawing (isPlainDrawing: one flat molecule, no isotope label, no enhanced stereo group) is
 * edited at all. Anything else is predicted exactly as drawn.
 *
 * A puzzle code made with these rules stores a hash of the answer's prediction input, and a drawing solves
 * it only when its own prediction input is the same structure (see puzzles/identity.ts), so a drawing is
 * never accepted with a different input from the answer's.
 */
import * as OCL from "openchemlib";

import type { StructureSource } from "../puzzles/identity";
import {
  heavyIdCode, isPlainDrawing, mirrorMolecule, parseStructure, stereoBondDescriptors, stereoElementCount, stereoSurvey
} from "../puzzles/stereo";

/** A molfile with every line ending LF (the column-exact edits below split on "\n"). */
function withLfLineEndings(structure: StructureSource): StructureSource {
  if (structure.format === "smiles" || !structure.value.includes("\r")) return structure;
  return { ...structure, value: structure.value.replace(/\r\n?/g, "\n") };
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

/** SMILES: swap every tetrahedral / allene mark (`@` <-> `@@`, TH1 <-> TH2, AL1 <-> AL2). */
function mirrorSmiles(text: string): string | undefined {
  if (/@(?:SP|TB|OH)/.test(text)) return undefined;
  return text.replace(/@(?:@|TH[12]|AL[12])?/g, mark => ({ "@": "@@", "@@": "@", "@TH1": "@TH2", "@TH2": "@TH1", "@AL1": "@AL2", "@AL2": "@AL1" })[mark]!);
}

function negated(field: string): string | undefined {
  const value = Number(field);
  if (field.trim() === "" || !Number.isFinite(value)) return undefined;
  return value === 0 ? field : (-value).toFixed(4);
}

/** V2000: negate the x coordinate (columns 1-10) of every atom line. */
function mirrorV2000(text: string): string | undefined {
  const lines = text.split("\n");
  const counts = lines[3];
  if (counts === undefined) return undefined;
  const atoms = Number.parseInt(counts.slice(0, 3), 10);
  if (!Number.isInteger(atoms) || lines.length < 4 + atoms) return undefined;
  for (let index = 4; index < 4 + atoms; index++) {
    const x = negated(lines[index].slice(0, 10));
    if (x === undefined || x.length > 10) return undefined;
    lines[index] = x.padStart(10) + lines[index].slice(10);
  }
  return lines.join("\n");
}

/** V3000: negate the x coordinate of every line of the ATOM block. */
function mirrorV3000(text: string): string | undefined {
  const lines = text.split("\n");
  let inAtoms = false;
  let seen = false;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (/^M {2}V30 BEGIN ATOM\s*$/.test(line)) { inAtoms = true; seen = true; continue; }
    if (/^M {2}V30 END ATOM\s*$/.test(line)) { inAtoms = false; continue; }
    if (!inAtoms) continue;
    const match = /^(M {2}V30 \S+ \S+ )(\S+)( .*)$/.exec(line);
    if (!match || line.trimEnd().endsWith("-")) return undefined;
    const x = negated(match[2]);
    if (x === undefined) return undefined;
    lines[index] = match[1] + x + match[3];
  }
  return seen ? lines.join("\n") : undefined;
}

function mirrorText(structure: StructureSource): StructureSource | undefined {
  const value = structure.format === "smiles" ? mirrorSmiles(structure.value)
    : structure.format === "molfile-v2000" ? mirrorV2000(structure.value) : mirrorV3000(structure.value);
  return value === undefined ? undefined : { ...structure, value };
}

/** The same atoms, element and isotope, in the same order. */
function sameAtoms(first: OCL.Molecule, second: OCL.Molecule): boolean {
  if (first.getAllAtoms() !== second.getAllAtoms()) return false;
  for (let atom = 0; atom < first.getAllAtoms(); atom++) {
    if (first.getAtomicNo(atom) !== second.getAtomicNo(atom) || first.getAtomMass(atom) !== second.getAtomMass(atom)) return false;
  }
  return true;
}

/** The lone stereocentre's drawn configuration removed, or undefined when that is not exactly what happens. */
function racemate(structure: StructureSource, molecule: OCL.Molecule, centre: number): StructureSource | undefined {
  const stripped = stripConfiguration(structure);
  if (!stripped) return undefined;
  const check = parseStructure(stripped);
  const survey = stereoSurvey(check);
  if (!sameAtoms(molecule, check) || stereoElementCount(survey) !== 1 || survey.unknownAtoms[0] !== centre) return undefined;
  const flat = (copy: OCL.Molecule) => {
    copy.stripStereoInformation();
    return copy.getIDCode();
  };
  return flat(check.getCompactCopy()) === flat(molecule.getCompactCopy()) ? stripped : undefined;
}

/** The drawing's mirror image as text, when its ID code is the smaller of the pair. */
function smallerOfMirrorPair(structure: StructureSource, molecule: OCL.Molecule): StructureSource | undefined {
  const reflected = mirrorMolecule(molecule);
  if (!reflected) return undefined;
  const own = heavyIdCode(molecule);
  const mirror = heavyIdCode(reflected);
  if (mirror >= own) return undefined;
  const mirrored = mirrorText(structure);
  if (!mirrored) return undefined;
  const check = parseStructure(mirrored);
  return sameAtoms(molecule, check) && heavyIdCode(check) === mirror ? mirrored : undefined;
}

/**
 * The structure to predict: the drawn one, its mirror image (when that has the smaller ID code), or, when
 * its only stereo element is one stereocentre with a configuration drawn, the same structure with that
 * configuration left unspecified. The atom order is always the drawn one. A drawing that is not plain
 * (isPlainDrawing) is predicted as drawn.
 */
export function enantiomerNeutralStructure(drawn: StructureSource): StructureSource {
  const structure = withLfLineEndings(drawn);
  try {
    const molecule = parseStructure(structure);
    if (!isPlainDrawing(molecule)) return structure;
    const survey = stereoSurvey(molecule);
    if (survey.specifiedAtoms.length === 0 && survey.specifiedBonds.length === 0) return structure;
    const lone = stereoElementCount(survey) === 1 && survey.specifiedAtoms.length === 1 && !molecule.isAtomParityPseudo(survey.specifiedAtoms[0]);
    const neutral = lone ? racemate(structure, molecule, survey.specifiedAtoms[0]) : smallerOfMirrorPair(structure, molecule);
    // Used only when every stereo bond of the drawing, E or Z, is still there; otherwise as drawn.
    return neutral && stereoBondDescriptors(parseStructure(neutral)) === stereoBondDescriptors(molecule) ? neutral : structure;
  } catch {
    return structure;
  }
}
