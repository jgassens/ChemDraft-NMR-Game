/**
 * Structure identity hashes. The puzzle code stores only salted SHA-256 digests, never a structure.
 */
import * as OCL from "openchemlib";

import { enantiomerNeutralStructure } from "../application/enantiomers";
import type { StructureHashes } from "../domain/puzzle";
import { sha256Hex } from "./encoding";
import { heavyIdCode, inStereoGroup, parseStructure, stereoElementCount, stereoSurvey } from "./stereo";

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
 * SHA-256(salt + "ocl-racemic:" + stereo-free OpenChemLib ID code): the SM4 `h.r` hash, written only by the
 * first split build (b6bb150) for an answer whose one stereo element was a single undrawn stereocentre. Its
 * meaning is kept for those codes; new codes never write it (see hashPredictionInput).
 */
export function hashRacemicIdCode(salt: string, stereoFreeIdCode: string): Promise<string> {
  return sha256Hex(`${salt}ocl-racemic:${stereoFreeIdCode}`);
}

/**
 * SHA-256(salt + "ocl-input:" + OpenChemLib ID code of the structure the predictor is given): the SM4 `h.p`
 * hash of a code made with the game's current rules (`g`). A drawing solves such a code exactly when its
 * own prediction input (enantiomerNeutralStructure) is the same structure, so an accepted drawing always
 * gets the answer's spectrum. That accepts the answer, its verified mirror image, and, for a molecule whose
 * only stereo element is one stereocentre, either enantiomer or no configuration at all.
 */
export function hashPredictionInput(salt: string, inputIdCode: string): Promise<string> {
  return sha256Hex(`${salt}ocl-input:${inputIdCode}`);
}

/** The ID code (explicit hydrogens folded in) of the structure the game's predictor is given for a drawing. */
export function predictionInputIdCode(source: StructureSource): string {
  return heavyIdCode(parseStructure(enantiomerNeutralStructure(source)));
}

/**
 * The stereo-free ID code of a drawing whose only stereo element, drawn or not, is one stereocentre (no
 * ring relative configuration, no stereo bond), or undefined. Only such a drawing can match an `h.r` hash.
 */
export function loneStereocentreStereoFreeIdCode(source: StructureSource): string | undefined {
  const molecule = parseStructure(source);
  const survey = stereoSurvey(molecule);
  if (stereoElementCount(survey) !== 1 || survey.specifiedBonds.length + survey.unknownBonds.length !== 0) return undefined;
  const [atom] = [...survey.specifiedAtoms, ...survey.unknownAtoms];
  if (molecule.isAtomParityPseudo(atom) || inStereoGroup(molecule, atom)) return undefined;
  return oclStereoFreeIdCode(source);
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
 * Whether a drawing's identities match the puzzle's answer hashes.
 * - A code made with the current rules (it carries `predictionInput`) matches on that alone.
 * - Any other code matches the exact drawn stereoisomer (`smiles` or `ocl`), and its `racemic` hash
 *   (b6bb150 codes) matches a drawing whose only stereo element is that one stereocentre. Such a code is
 *   scored with the drawing predicted as drawn, so no mirror image is accepted.
 */
export async function matchesHashes(
  salt: string,
  hashes: StructureHashes,
  identity: { canonicalIsomericSmiles?: string; oclIdCode?: string; loneStereocentreStereoFreeIdCode?: string; predictionInputIdCode?: string }
): Promise<boolean> {
  if (hashes.predictionInput !== undefined) {
    return identity.predictionInputIdCode !== undefined &&
      (await hashPredictionInput(salt, identity.predictionInputIdCode)) === hashes.predictionInput;
  }
  if (hashes.smiles && identity.canonicalIsomericSmiles !== undefined) {
    if ((await hashCanonicalSmiles(salt, identity.canonicalIsomericSmiles)) === hashes.smiles) return true;
  }
  if (hashes.ocl && identity.oclIdCode !== undefined) {
    if ((await hashOclIdCode(salt, identity.oclIdCode)) === hashes.ocl) return true;
  }
  if (hashes.racemic && identity.loneStereocentreStereoFreeIdCode !== undefined) {
    if ((await hashRacemicIdCode(salt, identity.loneStereocentreStereoFreeIdCode)) === hashes.racemic) return true;
  }
  return false;
}
