import type { Spectrum } from "./spectrum";

/** Where the target came from: a puzzle code (a predicted spectrum) or a measured peak list. */
export type PuzzleKind = "code" | "measured";

/**
 * Salted SHA-256 hashes of the answer's identity. They allow a drawn molecule to be recognised as
 * the answer without the answer itself ever being stored.
 *  - `smiles`: SHA-256(salt + canonical isomeric SMILES from the host's chemistry.inspectStructure)
 *  - `ocl`:    SHA-256(salt + "ocl:" + OpenChemLib ID code), used when the host cannot canonicalise
 *              (and by the starter set, which is generated outside the host).
 *  - `racemic`: SHA-256(salt + "ocl-racemic:" + OpenChemLib ID code with all stereo removed), written only by
 *              the first split build (b6bb150) for an answer whose one stereo element was a single
 *              undrawn stereocentre. It matches a drawing whose only stereo element is that stereocentre.
 *  - `predictionInput`: SHA-256(salt + "ocl-input:" + OpenChemLib ID code of the structure the predictor
 *              is given), the only hash of a code made with the current rules (Puzzle.rules). A drawing
 *              matches it exactly when its own prediction input is the same structure (identity.ts).
 * A code without `predictionInput` matches only the exact drawn stereoisomer (or `racemic`), because it is
 * scored with the drawing predicted as drawn.
 */
export interface StructureHashes {
  smiles?: string;
  ocl?: string;
  racemic?: string;
  predictionInput?: string;
}

/**
 * The game's rules version written into a puzzle code (SM4 `g`). 1: the target was predicted with the
 * labelled diastereotopic CH2 split and the enantiomer-neutral prediction input, and the answer is the
 * `predictionInput` hash. A code without it is scored with the pipeline it was made with before either
 * existed: the drawing predicted as drawn, no split.
 */
export const GAME_RULES_VERSION = 1;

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
  /** Code targets: GAME_RULES_VERSION when the code was made with the current rules (see there). */
  rules?: typeof GAME_RULES_VERSION;
  /** Display label, e.g. "Starter puzzle 2 of 8". */
  label?: string;
  level?: number;
  levelName?: string;
  /** Bundled answer label. Reveal only after the structure hash matches. */
  name?: string;
}
