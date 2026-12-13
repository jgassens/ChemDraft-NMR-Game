/**
 * Answer checking for Mark's front end, by the game's identity code: a drawing solves a problem when the
 * structure the ChemDraft predictor is given for it (readGameDrawing's structure, see molecule.ts; then
 * predictionInputIdCode: OpenChemLib ID code of the enantiomer-neutral structure, explicit hydrogens
 * folded in) is the target's.
 */
import * as OCL from "openchemlib";
import { predictionInputIdCode, type StructureSource } from "@nmr-game/core";
import { readAssembledGraph, withNormalizedNitroGroups, type AssembledGraph } from "./assembledStructure";
import { elementCounts, formulaFromCounts } from "./molecule";

const targetIdentities = new Map<string, string | undefined>();

export function moleculeSource(molecule: OCL.Molecule): StructureSource {
  return { format: "molfile-v2000", value: molecule.toMolfile() };
}

function identityOf(source: StructureSource): string | undefined {
  try {
    return predictionInputIdCode(source);
  } catch {
    return undefined;
  }
}

/** The identity of a problem's answer, cached per SMILES. */
export function targetIdentity(smiles: string): string | undefined {
  if (!targetIdentities.has(smiles)) targetIdentities.set(smiles, identityOf({ format: "smiles", value: smiles }));
  return targetIdentities.get(smiles);
}

/** Whether a drawn structure has the target's identity. No structure (empty or unreadable) never does. */
export function isSolved(targetSmiles: string, drawn: StructureSource | undefined): boolean {
  if (!drawn || !drawn.value.trim()) return false;
  const target = targetIdentity(targetSmiles);
  if (target === undefined) return false;
  return identityOf(drawn) === target;
}

/**
 * Whether Fragments mode would call this assembled graph (before the assembly's nitro normalisation) the
 * answer: the game's own steps, in its order: structureGraph's nitro normalisation, readAssembledGraph's
 * exact read-back, the formula, then the identity (isSolved). The fragment checker confirms with this.
 */
export function assembledGraphSolves(targetSmiles: string, graph: AssembledGraph): boolean {
  const read = readAssembledGraph(withNormalizedNitroGroups(graph));
  if (read.status !== "ready" || !read.structure) return false;
  let targetFormula: string;
  try {
    targetFormula = formulaFromCounts(elementCounts(OCL.Molecule.fromSmiles(targetSmiles)));
  } catch {
    return false;
  }
  return formulaFromCounts(elementCounts(read.molecule)) === targetFormula && isSolved(targetSmiles, read.structure);
}
