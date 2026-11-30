import * as OCL from "openchemlib";

import type { NmrPredictionResult, NmrResonance } from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";

import {
  BROAD_SINGLET,
  EXCHANGEABLE_PROTON_KINDS,
  EXCHANGEABLE_PROTON_NOTE,
  type ExchangeableProtonKind
} from "../domain/spectrum";
import type { StructureSource } from "../puzzles/identity";

// Typical positions in ppm for these four neutral functional groups only. See the README for
// the interpretation and scoring tolerances. These are teaching estimates, with no solvent model.
const TYPICAL_PPM: Readonly<Record<ExchangeableProtonKind, number>> = {
  alcohol: 2,
  "carboxylic-acid": 11,
  amine: 1.5,
  amide: 7
};
const EXCHANGEABLE_FLAG = "exchangeable-proton";

function flagsFor(kind?: ExchangeableProtonKind): string[] {
  return kind ? [EXCHANGEABLE_FLAG, `${EXCHANGEABLE_FLAG}:${kind}`] : [EXCHANGEABLE_FLAG];
}

export function isExchangeableResonance(resonance: NmrResonance): boolean {
  return resonance.nucleus === "1H" && resonance.flags.includes(EXCHANGEABLE_FLAG);
}

export function exchangeableResonanceKind(resonance: NmrResonance): ExchangeableProtonKind | undefined {
  return EXCHANGEABLE_PROTON_KINDS.find(kind => resonance.flags.includes(`${EXCHANGEABLE_FLAG}:${kind}`));
}

function isCarbonylCarbon(molecule: OCL.Molecule, atom: number): boolean {
  if (molecule.getAtomicNo(atom) !== 6) return false;
  for (let index = 0; index < molecule.getConnAtoms(atom); index++) {
    if (molecule.getAtomicNo(molecule.getConnAtom(atom, index)) === 8 &&
        molecule.getConnBondOrder(atom, index) === 2) return true;
  }
  return false;
}

/** Match only the environments covered by the estimate table. */
function estimateKind(molecule: OCL.Molecule, atom: number): ExchangeableProtonKind | undefined {
  if (molecule.getAtomCharge(atom) !== 0 || molecule.getAtomRadical(atom) !== OCL.Molecule.cAtomRadicalStateNone) {
    return undefined;
  }
  const element = molecule.getAtomicNo(atom);
  const neighbors: number[] = [];
  for (let index = 0; index < molecule.getConnAtoms(atom); index++) {
    const neighbor = molecule.getConnAtom(atom, index);
    if (molecule.getAtomicNo(neighbor) === 1) continue;
    if (molecule.getAtomicNo(neighbor) !== 6 || molecule.getConnBondOrder(atom, index) !== 1) return undefined;
    neighbors.push(neighbor);
  }
  if (element === 8 && neighbors.length === 1) {
    if (isCarbonylCarbon(molecule, neighbors[0])) return "carboxylic-acid";
    if (molecule.getAtomPi(neighbors[0]) === 0) return "alcohol";
  }
  if (element === 7 && neighbors.length > 0 && !molecule.isAromaticAtom(atom) && molecule.getAtomPi(atom) === 0) {
    return neighbors.some(neighbor => isCarbonylCarbon(molecule, neighbor)) ? "amide" : "amine";
  }
  return undefined;
}

function protonCount(molecule: OCL.Molecule, atom: number): number {
  let count = molecule.getImplicitHydrogens(atom);
  for (let index = 0; index < molecule.getAllConnAtoms(atom); index++) {
    const neighbor = molecule.getConnAtom(atom, index);
    if (molecule.getAtomicNo(neighbor) === 1 && molecule.getAtomMass(neighbor) <= 1) count++;
  }
  return count;
}

const multiplet = { label: BROAD_SINGLET, couplings: [] } as const;

/** Enrich ¹H results at the predictor boundary so the live board and code generator see the same peaks. */
export function withExchangeableProtons(result: NmrPredictionResult, structure: StructureSource): NmrPredictionResult {
  // Match the predictor's OpenChemLib indexing so the live game can highlight the host atoms.
  const molecule = structure.format === "smiles"
    ? OCL.Molecule.fromSmiles(structure.value)
    : OCL.Molecule.fromMolfile(structure.value);
  molecule.ensureHelperArrays(OCL.Molecule.cHelperRings);
  const sites = new Map<number, { count: number; kind?: ExchangeableProtonKind }>();
  let omittedSulfurProtons = 0;
  for (let atom = 0; atom < molecule.getAtoms(); atom++) {
    const element = molecule.getAtomicNo(atom);
    if (element !== 7 && element !== 8 && element !== 16) continue;
    const count = protonCount(molecule, atom);
    if (count === 0) continue;
    if (element === 16) omittedSulfurProtons += count;
    else sites.set(atom, { count, kind: estimateKind(molecule, atom) });
  }
  if (sites.size === 0) return result;

  const covered = new Set<number>();
  const resonances = result.resonances.map(resonance => {
    if (resonance.nucleus !== "1H" || resonance.atomRefs.length === 0 ||
        !resonance.atomRefs.every(ref => sites.has(ref.sourceAtomIndex))) return resonance;
    for (const ref of resonance.atomRefs) covered.add(ref.sourceAtomIndex);
    const kind = sites.get(resonance.atomRefs[0].sourceAtomIndex)?.kind;
    return { ...resonance, multiplet, flags: [...resonance.flags, ...flagsFor(kind)] };
  });

  const estimates = new Map<number, { kind: ExchangeableProtonKind; refs: NmrResonance["atomRefs"][number][] }>();
  if ([...sites].some(([atom, site]) => site.kind && !covered.has(atom))) {
    molecule.ensureHelperArrays(OCL.Molecule.cHelperSymmetrySimple);
    for (const [atom, { count, kind }] of sites) {
      if (!kind || covered.has(atom)) continue;
      const rank = molecule.getSymmetryRank(atom);
      const group = estimates.get(rank) ?? { kind, refs: [] };
      group.refs.push({ sourceAtomIndex: atom, element: "H", equivalentCount: count });
      estimates.set(rank, group);
      covered.add(atom);
    }
  }
  for (const { kind, refs } of estimates.values()) {
    resonances.push({
      id: `exchangeable-h-${refs[0].sourceAtomIndex}`,
      nucleus: "1H",
      source: "rule-estimate",
      deltaPpm: TYPICAL_PPM[kind],
      atomRefs: refs,
      equivalentNuclei: refs.reduce((sum, ref) => sum + (ref.equivalentCount ?? 0), 0),
      evidence: {
        method: "rule-estimated",
        estimator: { id: "spectrum-match.exchangeable-proton", version: "1", method: "Typical exchangeable-proton shift" }
      },
      multiplet,
      flags: flagsFor(kind)
    });
  }
  if (covered.size === 0) return result;

  let omitted = omittedSulfurProtons;
  for (const [atom, { count }] of sites) {
    if (!covered.has(atom)) omitted += count;
  }
  return {
    ...result,
    resonances,
    warnings: [
      ...result.warnings.flatMap(warning => {
        if (warning.code !== "NMR_LABILE_PROTON_OMITTED") return [warning];
        return omitted > 0 ? [{ ...warning, message: `${omitted} exchangeable (labile) proton(s) were omitted.` }] : [];
      }),
      { code: "NMR_GAME_EXCHANGEABLE_PROTON", severity: "info", message: EXCHANGEABLE_PROTON_NOTE }
    ]
  };
}
