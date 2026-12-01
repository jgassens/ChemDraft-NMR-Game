/**
 * Structure identity hashes. The puzzle code stores only salted SHA-256 digests, never a structure.
 */
import * as OCL from "openchemlib";

import { enantiomerNeutralStructure } from "../application/enantiomers";
import type { StructureHashes } from "../domain/puzzle";
import { sha256Hex } from "./encoding";
import { heavyIdCode, parseStructure, stereoBondDescriptors } from "./stereo";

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
  const molecule = parseStructure(source);
  molecule.removeExplicitHydrogens();
  return molecule.getIDCode();
}

/**
 * Whether an OpenChemLib ID code records every stereo bond the drawing fixes: the same number of them and
 * the same E or Z for each. An ID code that does not (a hydrogen drawn E or Z on C=N–H: OpenChemLib keeps
 * neither, so both geometries share one code) must never accept the drawing.
 */
export function recordsDrawnStereoBonds(source: StructureSource, idCode: string): boolean {
  return stereoBondDescriptors(OCL.Molecule.fromIDCode(idCode)) === stereoBondDescriptors(parseStructure(source));
}

/**
 * SHA-256(salt + "ocl-input:" + OpenChemLib ID code of the structure the predictor is given): the SM4 `h.p`
 * hash of a code made with the game's current rules (`g`). A drawing solves such a code exactly when its
 * own prediction input (enantiomerNeutralStructure) is the same structure, so an accepted drawing always
 * gets the answer's spectrum. For a plain drawing that accepts the answer, its verified mirror image, and,
 * for a molecule whose only stereo element is one stereocentre, either enantiomer or no configuration at
 * all. Any other drawing (isPlainDrawing) is its own prediction input, so it matches exactly or not at all.
 */
export function hashPredictionInput(salt: string, inputIdCode: string): Promise<string> {
  return sha256Hex(`${salt}ocl-input:${inputIdCode}`);
}

/**
 * The ID code (explicit hydrogens folded in) of the structure the game's predictor is given for a drawing,
 * or undefined when that code loses a double-bond geometry the drawing fixes (recordsDrawnStereoBonds):
 * such a drawing has no identity, so it solves no code and cannot be made into one.
 */
export function predictionInputIdCode(source: StructureSource): string | undefined {
  const idCode = heavyIdCode(parseStructure(enantiomerNeutralStructure(source)));
  return recordsDrawnStereoBonds(source, idCode) ? idCode : undefined;
}

/**
 * Whether a drawing's identities match the puzzle's answer hashes.
 * - A code made with the current rules (it carries `predictionInput`) matches on that alone.
 * - Any other code matches the exact drawn stereoisomer (`smiles` or `ocl`). Such a code is scored with the
 *   drawing predicted as drawn, so no mirror image is accepted.
 */
export async function matchesHashes(
  salt: string,
  hashes: StructureHashes,
  identity: { canonicalIsomericSmiles?: string; oclIdCode?: string; predictionInputIdCode?: string }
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
  return false;
}
