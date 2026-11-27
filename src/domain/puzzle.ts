import type { Spectrum } from "./spectrum";

/** Where the target came from: a puzzle code (a predicted spectrum) or a measured peak list. */
export type PuzzleKind = "code" | "measured";

/**
 * Salted SHA-256 hashes of the answer's identity. They allow a drawn molecule to be recognised as
 * the answer without the answer itself ever being stored.
 *  - `smiles`: SHA-256(salt + canonical isomeric SMILES from the host's chemistry.inspectStructure)
 *  - `ocl`:    SHA-256(salt + "ocl:" + OpenChemLib ID code), used when the host cannot canonicalise
 *              (and by the starter set, which is generated outside the host).
 */
export interface StructureHashes {
  smiles?: string;
  ocl?: string;
}

export interface Puzzle {
  kind: PuzzleKind;
  spectra: Spectrum[];
  /** Molecular formula hint (code targets only, when the maker's host could compute it). */
  formula?: string;
  salt?: string;
  hashes?: StructureHashes;
  /** Display label, e.g. "Starter puzzle 2 of 8". */
  label?: string;
}
