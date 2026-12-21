/**
 * Test helpers (imported by tests only): the plan's teaching molecules that the builder offers, in the
 * builder's canonical SMILES, and another valid set of cuts for each.
 */
import * as OCL from "openchemlib";
import { LEVELS } from "../../mark/levels";
import { cuttableBonds, defaultCuts } from "./cuts";

/** The builder's canonical SMILES of a structure (readMolecule.ts writes these). */
export const canonical = (smiles: string) => OCL.Molecule.fromSmiles(smiles).toIsomericSmiles();

/** The teaching molecules of the plan's molecule set that are offered (the salt and the stereo target are refused: readMolecule.test.ts). */
export const MOLECULE_SET: readonly { name: string; smiles: string }[] = [
  { name: "Ethyl acetate", smiles: "CCOC(C)=O" },
  { name: "Acetone", smiles: "CC(C)=O" },
  { name: "Butanone", smiles: "CCC(C)=O" },
  { name: "Toluene", smiles: "Cc1ccccc1" },
  { name: "4-Bromoanisole", smiles: "COc1ccc(Br)cc1" },
  { name: "Acetophenone", smiles: "CC(=O)c1ccccc1" },
  { name: "But-2-ene", smiles: "CC=CC" },
  { name: "Acrylonitrile", smiles: "C=CC#N" },
  { name: "Nitrobenzene", smiles: "[O-][N+](=O)c1ccccc1" },
  { name: "N,N-Dimethylacetamide", smiles: "CC(=O)N(C)C" },
  { name: "Cyclohexanone", smiles: "O=C1CCCCC1" },
  { name: "Methylcyclohexane", smiles: "CC1CCCCC1" },
  { name: "Methyl acetate-13C", smiles: "[13CH3]C(=O)OC" },
  { name: "Ethyltrimethylammonium", smiles: "CC[N+](C)(C)C" }
].map(entry => ({ ...entry, smiles: canonical(entry.smiles) }));

/** Another valid set of cuts: the defaults with the first cut removed and the first uncut cuttable bond added. */
export function movedCuts(smiles: string): number[] {
  const defaults = defaultCuts(smiles)!.cuts;
  const next = defaults.slice(1);
  const added = cuttableBonds(smiles).find(bond => !defaults.includes(bond));
  return added === undefined ? next : [...next, added];
}

/** Mark's sixty built-in targets in the builder's canonical SMILES, with his names (the 60-problem set). */
export const SIXTY = LEVELS.flatMap(level => level.problems).map(problem => ({ name: problem.name, smiles: canonical(problem.smiles) }));
