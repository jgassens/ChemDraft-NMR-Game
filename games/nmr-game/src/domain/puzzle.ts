import type { Spectrum } from "./spectrum";

/** Where the target came from: a puzzle code (a predicted spectrum) or a measured peak list. */
export type PuzzleKind = "code" | "measured";

/**
 * Salted SHA-256 hashes of the answer's identity. They allow a drawn molecule to be recognised as
 * the answer without the answer itself ever being stored.
 *  - `smiles`: SHA-256(salt + canonical isomeric SMILES from the host's chemistry.inspectStructure)
 *  - `ocl`:    SHA-256(salt + "ocl:" + OpenChemLib ID code), used when the host cannot canonicalise
 *              (and by the starter set, which is generated outside the host).
 *  - `racemic`: SHA-256(salt + "ocl-racemate:" + OpenChemLib ID code of one enantiomer), for an answer
 *              drawn as a racemate: undrawn configuration whose every filling gives the same enantiomer
 *              pair (see racemicAnswerIdCode). A drawing of either enantiomer then matches it; a drawing
 *              with no configuration matches `ocl`.
 * Every OpenChemLib hash is checked against the drawing and its mirror image, because enantiomers have
 * identical NMR spectra; a different diastereomer never matches.
 */
export interface StructureHashes {
  smiles?: string;
  ocl?: string;
  racemic?: string;
}

export interface Puzzle {
  kind: PuzzleKind;
  spectra: Spectrum[];
  /** Molecular formula hint (code targets only, when the maker's host could compute it). */
  formula?: string;
  salt?: string;
  hashes?: StructureHashes;
  /**
   * Code targets: which predictor made the target spectrum ("gnn-0.4.0", "hose-0.4.0", or "hose-0.2.0"
   * for every SM1-SM3 code). A stored code puzzle without it predates SM4 and was made by "hose-0.2.0".
   */
  predictor?: string;
  /** Display label, e.g. "Starter puzzle 2 of 8". */
  label?: string;
  level?: number;
  levelName?: string;
  /** Bundled answer label. Reveal only after the structure hash matches. */
  name?: string;
}
