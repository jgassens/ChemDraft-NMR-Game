import type { ChemDraftDocument } from "@chemdraft/chem-core";
import type { StructureSource } from "@nmr-game/core";
import { activeMoleculePage, pluginFacingStructure } from "../plugins/selectionSnapshot";
import { inspectBoundedStructure } from "../plugins/depiction/structureInspection";

export interface GameDrawing {
  objectId: string;
  structure: StructureSource;
  /** CTAB order. Expanded atoms without a drawn counterpart have null IDs. */
  atomIds: (string | null)[];
  warnings: string[];
}

/**
 * `lossy`: the drawing could only be written for the predictor by changing its bonds, charges, atoms,
 * isotopes, stereo or hydrogens, so the written structure is not the drawn molecule. It cannot be
 * checked as an answer or turned into a puzzle code. It also reports `status: "unsupported"` (with the
 * reason as `message`), so a caller that only reads `status` declines it as well.
 */
export interface LossyDrawing {
  status: "unsupported";
  kind: "lossy";
  /** Short, student-readable. */
  reason: string;
  message: string;
}

export type DrawingResult =
  | { status: "ready"; drawing: GameDrawing; kind?: undefined }
  | { status: "empty" | "tooMany" | "unsupported"; message?: string; kind?: undefined }
  | LossyDrawing;

/** Writer warnings that change only how a bond is displayed, never the structure. */
const DISPLAY_ONLY_WARNINGS: readonly RegExp[] = [/^Dashed display on an? \w+ bond is not a coordination bond;/];

/**
 * Student-readable reasons for the V2000 writer's identity-changing warnings, first match wins. Any
 * other warning is treated as identity-changing too, with the generic reason.
 */
const LOSSY_REASONS: readonly (readonly [RegExp, string])[] = [
  [/dative \(dashed\) bond/, "a dashed (dative) bond would be read as an ordinary single bond"],
  [/unknown-order bond|bond type 8 \(any\)/, "a bond has no set bond order"],
  [/no resolved Kekulé order/, "an aromatic ring has no set pattern of single and double bonds"],
  [/radical/i, "a radical cannot be passed to the predictor"],
  [/R-group placeholder|dummy atom/, "a label is not an element or a group the predictor knows"],
  [/repeat unit|bracket/i, "a bracketed repeat unit cannot be passed to the predictor"],
  [/hydrogen|valence/i, "an atom's hydrogen count cannot be passed to the predictor exactly"],
  [/isotope|mass/i, "an isotope label cannot be passed to the predictor"],
  [/stereo|wedge|hash/i, "a stereo bond cannot be passed to the predictor"],
  [/charge/i, "a charge cannot be passed to the predictor"]
];

/** The reason a conversion with these warnings no longer represents the drawn molecule, if it does not. */
export function lossyConversionReason(warnings: readonly string[]): string | undefined {
  const lossy = warnings.filter(warning => !DISPLAY_ONLY_WARNINGS.some(pattern => pattern.test(warning)));
  if (lossy.length === 0) return undefined;
  const reason = LOSSY_REASONS.find(([pattern]) => lossy.some(warning => pattern.test(warning)))?.[1] ??
    "part of it could not be passed to the predictor unchanged";
  return `This drawing can't be checked: ${reason}.`;
}

export function readGameDrawing(document: ChemDraftDocument): DrawingResult {
  const molecules = activeMoleculePage(document)?.objects.filter(object => object.type === "molecule") ?? [];
  if (molecules.length === 0) return { status: "empty" };
  if (molecules.length > 1) return { status: "tooMany" };
  const [molecule] = molecules;
  const warnings: string[] = [];
  const drawnIds = new Set(molecule.atoms.map(atom => atom.id));
  let atomIds: GameDrawing["atomIds"] = [];
  const source = pluginFacingStructure(molecule, warnings, atoms => {
    atomIds = atoms.map(atom => drawnIds.has(atom.id) ? atom.id : null);
  });
  const { structureFormat: format, structure: value } = source;
  // A failed graph conversion can fall back to stale stored text for the plugin contract. Decline
  // that fallback for a live score, where it could award a score for a different molecule.
  if ((molecule.atoms.length > 0 && atomIds.length === 0) || !value.trim() ||
      (format !== "smiles" && format !== "molfile-v2000" && format !== "molfile-v3000")) {
    return { status: "unsupported", message: warnings.join(" ") || "This drawing has no structure the predictor can read." };
  }
  // A written structure that is not the drawn molecule must never be scored, solved or encoded.
  const reason = lossyConversionReason(warnings);
  if (reason) return { status: "unsupported", kind: "lossy", reason, message: reason };
  return { status: "ready", drawing: { objectId: molecule.id, structure: { format, value }, atomIds, warnings } };
}

export async function inspectDrawing(structure: StructureSource, signal: AbortSignal) {
  const result = await inspectBoundedStructure({ format: structure.format, structure: structure.value }, signal, "stereochemistry");
  return { canonicalIsomericSmiles: result.canonicalSmiles, formula: result.formula };
}
