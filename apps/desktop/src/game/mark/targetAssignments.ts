/**
 * The solved spectrum's letters (Ha, Hb, ... for ¹H; Ca, Cb, ... on carbon atoms for ¹³C) are only given
 * when every link in the chain from a peak to a drawn atom is verified, never assumed:
 *
 * 1. The predictor (its own OpenChemLib, inside the plugin) read the target SMILES as the game reads it:
 *    its structure readback (the result's `depiction`, one entry per atom in its own numbering, with its
 *    bonds) has the game's atom count and, atom for atom, the element, charge, isotope and radical, the
 *    total bond order (so the hydrogen count) and the same bonds. Its atom refs then number the game's atoms.
 * 2. ChemDraft's depiction of the target is the target atom for atom (targetDepiction.ts).
 *
 * If either fails, the card shows the structure (or its note) and no peak gets a letter.
 */
import type { NmrPredictionResult } from "@nmr-game/core/predictor";
import type * as OCL from "openchemlib";
import { assignPeaks, type PeakAssignment } from "./assignments";
import type { MarkMultiplet } from "./multiplets";
import { atomFacts, bondPairs, type TargetDepiction, type TargetDepictionDeclined } from "./targetDepiction";

export const READBACK_NOTE = "Peak letters not shown: the predictor's reading of this structure could not be matched to it atom for atom.";

type Readback = NonNullable<NmrPredictionResult["depiction"]>;

const RADICALS: Record<string, number> = { singlet: 16, doublet: 32, triplet: 48 };

/** Whether the predictor's readback of the structure is the game's reading of it, in the same atom order. */
export function readbackMatches(readback: Readback | undefined, reference: OCL.Molecule): boolean {
  if (!readback) return false;
  const count = reference.getAllAtoms();
  if (readback.atoms.length !== count) return false;
  const valence = new Array<number>(count).fill(0);
  const pairs: string[] = [];
  for (const bond of readback.bonds) {
    if (!Number.isInteger(bond.from) || !Number.isInteger(bond.to) || bond.from < 0 || bond.to < 0 || bond.from >= count || bond.to >= count) return false;
    valence[bond.from] += bond.order;
    valence[bond.to] += bond.order;
    pairs.push(bond.from < bond.to ? `${bond.from}-${bond.to}` : `${bond.to}-${bond.from}`);
  }
  if (pairs.sort().join() !== bondPairs(reference).join()) return false;
  for (let atom = 0; atom < count; atom++) {
    const read = readback.atoms[atom];
    const facts = atomFacts(reference, atom);
    // The readback writes deuterium as "D" with no mass; the game's reading has H of mass 2.
    const element = read.element === "D" ? "H" : read.element;
    const mass = read.element === "D" ? 2 : read.isotopeMass ?? 0;
    if (read.index !== atom || element !== facts.element || (read.charge ?? 0) !== facts.charge || mass !== facts.mass ||
        (read.radical ? RADICALS[read.radical] ?? -1 : 0) !== facts.radical || valence[atom] !== facts.valence) return false;
  }
  return true;
}

export interface TargetAssignments {
  assignments: (PeakAssignment | null)[];
  /** Why no peak has a letter, or null. */
  note: string | null;
}

/** The letters of the target's peaks, or none with the reason (see the module comment). */
export function targetAssignments(
  result: NmrPredictionResult, multiplets: readonly MarkMultiplet[], reference: OCL.Molecule,
  depiction: TargetDepiction | TargetDepictionDeclined, nucleus: "1H" | "13C" = "1H"
): TargetAssignments {
  const none = (note: string): TargetAssignments => ({ assignments: multiplets.map(() => null), note });
  if (depiction.status !== "ready") return none(depiction.reason);
  if (!readbackMatches(result.depiction, reference)) return none(READBACK_NOTE);
  const count = reference.getAllAtoms();
  // A ¹³C peak belongs to carbon atoms (Ca, Cb, ...); a ref to any other atom would be a numbering mismatch.
  if (nucleus === "13C") return { assignments: assignPeaks(multiplets, count, atom => reference.getAtomicNo(atom) === 6, "C"), note: null };
  return { assignments: assignPeaks(multiplets, count, atom => reference.getAllHydrogens(atom) > 0), note: null };
}
