/**
 * Mark Elliott's ¹H peak assignments (v17.7: the Ha, Hb, ... labels and their colours, shown on the
 * spectrum and on the structure once a puzzle is solved), from the ChemDraft predictor: a peak is assigned
 * to exactly the atoms the predictor tied it to (its resonance's atom refs, multiplets.ts `atoms`). His
 * own assignment (topological equivalence labels of his rule-based predictor) is not used. A peak the
 * predictor tied to no atom of the structure gets no label: nothing is invented for it.
 */
import type { MarkMultiplet } from "./multiplets";

/** His ASSIGN_PALETTE: crimson, royal blue, emerald, amber, violet, magenta, cyan, indigo. */
export const ASSIGN_PALETTE = ["#dc2626", "#2563eb", "#059669", "#d97706", "#7c3aed", "#db2777", "#0891b2", "#4f46e5"] as const;

export interface PeakAssignment {
  /** Index of the multiplet in the list it was made from. */
  multiplet: number;
  /** His label: "Ha", "Hb", ... in downfield order. */
  label: string;
  color: string;
  /** Structure atom indices the predictor gave the peak. */
  atoms: number[];
}

/**
 * The assignment of each multiplet (downfield first, as multiplets.ts sorts them), or null for a peak the
 * predictor tied to no atom below `atomCount` (that carries a hydrogen, where `carriesHydrogen` is given:
 * an atom ref to an atom without one would be a numbering mismatch, never shown). Letters and colours go
 * to the assigned peaks in order, as his predictProtonNMR gives them to every peak.
 */
export function assignPeaks(
  multiplets: readonly MarkMultiplet[], atomCount: number, carriesHydrogen: (atom: number) => boolean = () => true,
  /** "H" (Ha, Hb, ...) for ¹H; "C" (Ca, Cb, ...) for ¹³C, whose peaks belong to carbon atoms. */
  prefix = "H"
): (PeakAssignment | null)[] {
  let next = 0;
  return multiplets.map((multiplet, index) => {
    const atoms = [...new Set(multiplet.atoms)]
      .filter(atom => Number.isInteger(atom) && atom >= 0 && atom < atomCount && carriesHydrogen(atom))
      .sort((a, b) => a - b);
    if (atoms.length === 0) return null;
    const n = next++;
    return { multiplet: index, label: `${prefix}${letters(n)}`, color: ASSIGN_PALETTE[n % ASSIGN_PALETTE.length], atoms };
  });
}

/** a, b, ..., z, then aa, ab, ... (his String.fromCharCode(97 + idx) runs out after z). */
function letters(n: number): string {
  let text = "";
  let value = n;
  do {
    text = String.fromCharCode(97 + (value % 26)) + text;
    value = Math.floor(value / 26) - 1;
  } while (value >= 0);
  return text;
}

/** The assignments of each structure atom, downfield first (his atomAssignments). */
export function atomAssignments(assignments: readonly (PeakAssignment | null)[]): Map<number, PeakAssignment[]> {
  const byAtom = new Map<number, PeakAssignment[]>();
  for (const assignment of assignments) {
    if (!assignment) continue;
    for (const atom of assignment.atoms) byAtom.set(atom, [...(byAtom.get(atom) ?? []), assignment]);
  }
  return byAtom;
}

/** His hover readout and legend line: "Ha: δ 4.12 ppm (2H, q)", with ≈ before a rule estimate's shift. */
export function assignmentReadout(assignment: PeakAssignment, multiplet: MarkMultiplet): string {
  // A ¹³C line is a decoupled singlet: its carbon count (never called an integration), no multiplicity.
  if (multiplet.nucleus === "13C") return `${assignment.label}: δ ${multiplet.isEstimate ? "≈" : ""}${multiplet.shift.toFixed(1)} ppm (${multiplet.integration}C)`;
  return `${assignment.label}: δ ${multiplet.isEstimate ? "≈" : ""}${multiplet.shift.toFixed(2)} ppm (${multiplet.integration}H, ${multiplet.multiplicity})`;
}

export function legendLine(assignment: PeakAssignment, multiplet: MarkMultiplet): string {
  if (multiplet.nucleus === "13C") return `${assignment.label}: ${multiplet.isEstimate ? "≈" : ""}${multiplet.shift.toFixed(1)} ppm (${multiplet.integration}C)`;
  return `${assignment.label}: ${multiplet.isEstimate ? "≈" : ""}${multiplet.shift.toFixed(2)} ppm (${multiplet.integration}H, ${multiplet.multiplicity})`;
}
