/**
 * Structure identity hashes. The puzzle code stores only salted SHA-256 digests, never a structure.
 */
import * as OCL from "openchemlib";

import type { StructureHashes } from "../domain/puzzle";
import { sha256Hex } from "./encoding";
import { enantiomerClassIdCode, heavyIdCode, mirrorMolecule, parseStructure, stereoisomerFills, stereoSurvey } from "./stereo";

export interface StructureSource {
  format: "smiles" | "molfile-v2000" | "molfile-v3000";
  value: string;
}

/** Translate connection-table order to OpenChemLib order after it moves plain hydrogens. */
export function mapMolfileAtomIds(source: StructureSource, ids: readonly (string | null)[]): (string | null)[] {
  if (source.format === "smiles" || ids.length === 0) return [];
  const { map } = OCL.Molecule.fromMolfileWithAtomMap(source.value);
  const mapped: (string | null)[] = Array(ids.length).fill(null);
  map.forEach((parsedIndex, fileIndex) => {
    if (parsedIndex >= 0 && parsedIndex < mapped.length) mapped[parsedIndex] = ids[fileIndex] ?? null;
  });
  return mapped;
}

/** SHA-256(salt + canonical isomeric SMILES). */
export function hashCanonicalSmiles(salt: string, canonicalIsomericSmiles: string): Promise<string> {
  return sha256Hex(salt + canonicalIsomericSmiles);
}

/** SHA-256(salt + "ocl:" + OpenChemLib ID code). */
export function hashOclIdCode(salt: string, idCode: string): Promise<string> {
  return sha256Hex(`${salt}ocl:${idCode}`);
}

/**
 * OpenChemLib's canonical ID code (stereo-aware) for a structure, with explicit hydrogens folded
 * into their heavy atoms so a drawing with or without explicit H gives the same code.
 */
export function oclIdCode(source: StructureSource): string {
  return parseHeavy(source).getIDCode();
}

/**
 * SHA-256(salt + "ocl-racemate:" + OpenChemLib ID code of one enantiomer of a racemic answer). The ID code
 * is the smaller of the pair's two (see racemicAnswerIdCode); a drawing of either enantiomer matches it.
 */
export function hashRacemicIdCode(salt: string, enantiomerIdCode: string): Promise<string> {
  return sha256Hex(`${salt}ocl-racemate:${enantiomerIdCode}`);
}

/**
 * The ID code of the structure's mirror image (every configuration inverted, E/Z unchanged; see
 * stereo.ts). Equal to oclIdCode for a structure that is achiral or has no configuration drawn.
 */
export function oclMirrorIdCode(source: StructureSource): string {
  return heavyIdCode(mirrorMolecule(parseStructure(source)));
}

function parseHeavy(source: StructureSource): OCL.Molecule {
  const molecule =
    source.format === "smiles" ? OCL.Molecule.fromSmiles(source.value) : OCL.Molecule.fromMolfile(source.value);
  molecule.removeExplicitHydrogens();
  return molecule;
}

/** OpenChemLib's canonical ID code with every stereo feature removed (constitution only). */
export function oclStereoFreeIdCode(source: StructureSource): string {
  const molecule = parseHeavy(source);
  molecule.stripStereoInformation();
  return molecule.getIDCode();
}

/**
 * For an answer drawn as a racemate, the ID code that names it, or undefined when it is not one. The answer
 * qualifies when it leaves at least one stereocentre's configuration undrawn and every stereoisomer that
 * filling those in gives is the same molecule or its mirror image: then the drawing means one enantiomer
 * pair, whose members have identical spectra. Relative configuration that is drawn (ring cis/trans, a second
 * stereocentre, E/Z) is kept in every fill, so a different diastereomer never matches. Two undrawn elements
 * that give diastereomers (2,3-butanediol: meso and dl), an undrawn E/Z bond, or more than
 * MAX_ENUMERATED_STEREO_ATOMS undrawn atoms do not qualify.
 *
 * The returned code is the smaller ID code of the pair. A drawing matches it through its own ID code or its
 * mirror image's (see matchesHashes).
 */
export function racemicAnswerIdCode(source: StructureSource): string | undefined {
  const molecule = parseStructure(source);
  if (stereoSurvey(molecule).unknownAtoms.length === 0) return undefined;
  const fills = stereoisomerFills(molecule);
  if (!fills) return undefined;
  const classes = new Set(fills.map(enantiomerClassIdCode));
  return classes.size === 1 ? [...classes][0] : undefined;
}

/** Whether any hash the puzzle carries matches the given identities. */
export async function matchesHashes(
  salt: string,
  hashes: StructureHashes,
  identity: { canonicalIsomericSmiles?: string; oclIdCode?: string; oclMirrorIdCode?: string }
): Promise<boolean> {
  // Enantiomers have identical spectra, so a drawing also matches as its mirror image.
  const idCodes = [...new Set([identity.oclIdCode, identity.oclMirrorIdCode].filter((code): code is string => code !== undefined))];
  if (hashes.smiles && identity.canonicalIsomericSmiles !== undefined) {
    if ((await hashCanonicalSmiles(salt, identity.canonicalIsomericSmiles)) === hashes.smiles) return true;
  }
  for (const idCode of idCodes) {
    if (hashes.ocl && (await hashOclIdCode(salt, idCode)) === hashes.ocl) return true;
    if (hashes.racemic && (await hashRacemicIdCode(salt, idCode)) === hashes.racemic) return true;
  }
  return false;
}
