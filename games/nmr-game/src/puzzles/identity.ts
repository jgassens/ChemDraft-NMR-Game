/**
 * Structure identity hashes. The puzzle code stores only salted SHA-256 digests, never a structure.
 */
import * as OCL from "openchemlib";

import type { StructureHashes } from "../domain/puzzle";
import { sha256Hex } from "./encoding";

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
  const molecule =
    source.format === "smiles" ? OCL.Molecule.fromSmiles(source.value) : OCL.Molecule.fromMolfile(source.value);
  molecule.removeExplicitHydrogens();
  return molecule.getIDCode();
}

/** Whether any hash the puzzle carries matches the given identities. */
export async function matchesHashes(
  salt: string,
  hashes: StructureHashes,
  identity: { canonicalIsomericSmiles?: string; oclIdCode?: string }
): Promise<boolean> {
  if (hashes.smiles && identity.canonicalIsomericSmiles !== undefined) {
    if ((await hashCanonicalSmiles(salt, identity.canonicalIsomericSmiles)) === hashes.smiles) return true;
  }
  if (hashes.ocl && identity.oclIdCode !== undefined) {
    if ((await hashOclIdCode(salt, identity.oclIdCode)) === hashes.ocl) return true;
  }
  return false;
}
