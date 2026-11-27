/** Reading a drawn molecule's structure and identity. */
import type { PluginCommandContext, PluginSelectedMolecule } from "@chemdraft/plugin-api";

import { oclIdCode, type StructureSource } from "../puzzles/identity";

export function structureSourceOf(molecule: PluginSelectedMolecule): StructureSource | undefined {
  const format = molecule.structureFormat;
  if (format === "smiles" || format === "molfile-v2000" || format === "molfile-v3000") {
    return { format, value: molecule.structure };
  }
  return undefined;
}

/** The host's canonical isomeric SMILES for a structure, when chemistry.inspectStructure is available. */
export async function hostCanonicalSmiles(
  context: PluginCommandContext,
  source: StructureSource
): Promise<string | undefined> {
  const inspect = context.chemistry?.inspectStructure;
  if (!inspect) return undefined;
  try {
    const result = await inspect({
      kind: "serialized",
      source: source.format === "smiles" ? { format: "smiles", structure: source.value } : { format: source.format, structure: source.value }
    });
    return result.ok ? result.value.canonicalIsomericSmiles : undefined;
  } catch {
    return undefined;
  }
}

export function safeOclIdCode(source: StructureSource): string | undefined {
  try {
    return oclIdCode(source);
  } catch {
    return undefined;
  }
}

