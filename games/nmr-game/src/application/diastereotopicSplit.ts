/**
 * Rule-of-thumb split of diastereotopic CH2 protons.
 *
 * The predictor gives one ¹H shift per heavy atom, so the two hydrogens of a CH2 always share it, even
 * where they are diastereotopic and would give two signals (the C3 CH2 of 2-butanol). Until a per-hydrogen
 * model replaces it, this module splits such a pair around the predictor's own shift:
 *
 * - Detection is topological. OpenChemLib's `getDiastereotopicAtomIDs()` adds the missing chirality to
 *   every hydrogen (so an undrawn, racemic stereocentre still counts) and gives each atom a stereo-aware
 *   canonical ID; two hydrogens on one carbon with different IDs are diastereotopic. Enantiotopic pairs
 *   (ethanol's CH2) share an ID and are left alone. Two kinds of site are split: an sp3 CH2, and a
 *   terminal =CH2 whose partner carbon carries two different groups (propene, but not 2-methylpropene).
 * - The predicted shift stays the mean of the pair: the two hydrogens sit at mean ± gap / 2.
 * - The gap comes from SPLIT_GAP_PPM below, and each peak gets a geminal coupling (and, for =CH2,
 *   cis/trans couplings to the vinylic H) from SPLIT_J_HZ.
 * - Every split peak is flagged as an estimate with DIASTEREOTOPIC_SPLIT_NOTE, and the result gains an
 *   info warning with the same text. The gap is never presented as predicted.
 */
import * as OCL from "openchemlib";

import type { NmrCoupling, NmrPredictionResult, NmrResonance } from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";

import { DIASTEREOTOPIC_SPLIT_NOTE } from "../domain/spectrum";
import type { StructureSource } from "../puzzles/identity";

/**
 * Gap between the two hydrogens of a split pair, in ppm. Rule-of-thumb teaching defaults: they are NOT
 * fitted to any data set and are not predictions. They will go when a per-hydrogen model replaces the
 * split.
 */
export const SPLIT_GAP_PPM = {
  /** sp3 CH2 bonded to a stereocentre. */
  sp3OneBond: 0.2,
  /** sp3 CH2 two bonds from the nearest stereocentre. */
  sp3TwoBonds: 0.1,
  /**
   * sp3 CH2 three or more bonds from the nearest stereocentre; also an open-chain CH2 that is
   * diastereotopic with no stereocentre at all (next to a prochiral centre, as in 3-pentanol).
   */
  sp3Distant: 0.05,
  /** sp3 ring CH2 that is diastereotopic only because of ring stereo (no stereocentre in the molecule). */
  sp3RingOnly: 0.25,
  /** Terminal =CH2 with two different groups on its partner carbon. */
  terminalAlkene: 0.15
} as const;

/** Coupling constants for a split pair, in Hz (magnitudes; typical textbook values, also not fitted). */
export const SPLIT_J_HZ = {
  /** |²J| between the two hydrogens of an sp3 CH2. */
  geminalSp3: 14,
  /** |²J| between the two hydrogens of a terminal =CH2. */
  geminalAlkene: 1.5,
  /** ³J from a =CH2 hydrogen to the vinylic H on the partner carbon, trans across the double bond. */
  vinylTrans: 17,
  /** ³J from a =CH2 hydrogen to the vinylic H on the partner carbon, cis across the double bond. */
  vinylCis: 10
} as const;

/** Resonance flag on every split peak; the second flag names the kind of site. */
export const DIASTEREOTOPIC_SPLIT_FLAG = "diastereotopic-split";
export const DIASTEREOTOPIC_SPLIT_WARNING_CODE = "NMR_GAME_DIASTEREOTOPIC_SPLIT";

export type SplitKind = "sp3" | "alkene";

export interface SplitSite {
  /** The CH2 carbon (OpenChemLib index of the parsed structure, as the predictor uses). */
  atom: number;
  kind: SplitKind;
  gapPpm: number;
  /** For a terminal =CH2: its double-bond partner. */
  partner?: number;
}

export function isDiastereotopicSplitResonance(resonance: NmrResonance): boolean {
  return resonance.nucleus === "1H" && resonance.flags.includes(DIASTEREOTOPIC_SPLIT_FLAG);
}

function parse(structure: StructureSource): OCL.Molecule {
  return structure.format === "smiles" ? OCL.Molecule.fromSmiles(structure.value) : OCL.Molecule.fromMolfile(structure.value);
}

/** Plain ¹H attached to `atom` (implicit plus explicit), and whether it carries any heavier isotope. */
function hydrogens(molecule: OCL.Molecule, atom: number): { protons: number; isotopes: boolean } {
  let protons = molecule.getImplicitHydrogens(atom);
  let isotopes = false;
  for (let index = 0; index < molecule.getAllConnAtoms(atom); index++) {
    const neighbor = molecule.getConnAtom(atom, index);
    if (molecule.getAtomicNo(neighbor) !== 1) continue;
    if (molecule.getAtomMass(neighbor) <= 1) protons++;
    else isotopes = true;
  }
  return { protons, isotopes };
}

function doubleBondPartner(molecule: OCL.Molecule, atom: number): number | undefined {
  for (let index = 0; index < molecule.getConnAtoms(atom); index++) {
    if (molecule.getConnBondOrder(atom, index) === 2) return molecule.getConnAtom(atom, index);
  }
  return undefined;
}

/** Gap for an sp3 CH2 from the bond distance to its nearest stereocentre (see SPLIT_GAP_PPM). */
function sp3Gap(molecule: OCL.Molecule, atom: number, stereocentres: readonly number[]): number {
  let nearest = Infinity;
  for (const centre of stereocentres) {
    const distance = molecule.getPathLength(atom, centre);
    if (distance > 0 && distance < nearest) nearest = distance;
  }
  if (nearest === 1) return SPLIT_GAP_PPM.sp3OneBond;
  if (nearest === 2) return SPLIT_GAP_PPM.sp3TwoBonds;
  if (Number.isFinite(nearest)) return SPLIT_GAP_PPM.sp3Distant;
  return molecule.isRingAtom(atom) ? SPLIT_GAP_PPM.sp3RingOnly : SPLIT_GAP_PPM.sp3Distant;
}

/**
 * The CH2 sites whose two hydrogens are diastereotopic, keyed by carbon. Atom indices are those of the
 * structure as parsed by OpenChemLib (the predictor's indexing). Returns an empty map when the structure
 * cannot be analysed.
 */
export function findDiastereotopicSites(structure: StructureSource): Map<number, SplitSite> {
  const sites = new Map<number, SplitSite>();
  const molecule = parse(structure);
  molecule.ensureHelperArrays(OCL.Molecule.cHelperParities);
  const heavy = molecule.getAtoms();
  const stereocentres: number[] = [];
  for (let atom = 0; atom < heavy; atom++) if (molecule.isAtomStereoCenter(atom)) stereocentres.push(atom);

  const candidates: { atom: number; kind: SplitKind; partner?: number }[] = [];
  for (let atom = 0; atom < heavy; atom++) {
    if (molecule.getAtomicNo(atom) !== 6 || molecule.isAromaticAtom(atom)) continue;
    const { protons, isotopes } = hydrogens(molecule, atom);
    if (protons !== 2 || isotopes) continue;
    const pi = molecule.getAtomPi(atom);
    if (pi === 0) {
      candidates.push({ atom, kind: "sp3" });
    } else if (pi === 1) {
      const partner = doubleBondPartner(molecule, atom);
      if (partner !== undefined && molecule.getAtomicNo(partner) === 6 && molecule.getAtomPi(partner) === 1) {
        candidates.push({ atom, kind: "alkene", partner });
      }
    }
  }
  if (candidates.length === 0) return sites;

  // The topicity analysis needs every hydrogen as an atom. Adding them appends atoms after the heavy
  // ones; check the heavy-atom indexing survived before trusting any index.
  const explicit = molecule.getCompactCopy();
  explicit.addImplicitHydrogens();
  explicit.ensureHelperArrays(OCL.Molecule.cHelperNeighbours);
  if (explicit.getAtoms() !== heavy) return sites;
  for (let atom = 0; atom < heavy; atom++) {
    if (explicit.getAtomicNo(atom) !== molecule.getAtomicNo(atom)) return sites;
  }
  const ids = explicit.getDiastereotopicAtomIDs();

  for (const candidate of candidates) {
    const attached: number[] = [];
    for (let index = 0; index < explicit.getAllConnAtoms(candidate.atom); index++) {
      const neighbor = explicit.getConnAtom(candidate.atom, index);
      if (explicit.getAtomicNo(neighbor) === 1) attached.push(neighbor);
    }
    if (attached.length !== 2 || ids[attached[0]] === ids[attached[1]]) continue;
    const gapPpm = candidate.kind === "alkene" ? SPLIT_GAP_PPM.terminalAlkene : sp3Gap(molecule, candidate.atom, stereocentres);
    sites.set(candidate.atom, { ...candidate, gapPpm });
  }
  return sites;
}

/** The predictor's first-order vicinal estimate (v0.4.0 `J_VICINAL`) and its merge tolerance, in Hz. */
const PREDICTOR_VICINAL_J_HZ = 7;
const J_MERGE_TOLERANCE = 0.6;
const NAMES: Record<number, string> = { 1: "d", 2: "t", 3: "q", 4: "quint", 5: "sext", 6: "sept" };

/**
 * The label the predictor's first-order builder gives a set of merged coupling groups: d/t/q... for one
 * group, a compound label such as dq or ddd for several, and "m" once any group of a compound pattern
 * has more than three partners (the same collapse the builder applies).
 */
function labelFor(groups: readonly NmrCoupling[]): string {
  if (groups.length === 0) return "s";
  const order = (group: NmrCoupling) => group.partnerCount * (group.partnerNucleus === "2H" ? 2 : 1);
  if (groups.length === 1) return NAMES[order(groups[0])] ?? "m";
  const letters = groups.map(group => (order(group) <= (group.partnerNucleus === "2H" ? 6 : 3) ? NAMES[order(group)] : "m"));
  return letters.includes("m") ? "m" : letters.join("");
}

function multipletOf(couplings: readonly NmrCoupling[]): NonNullable<NmrResonance["multiplet"]> {
  const groups = [...couplings].sort((a, b) => b.jHz - a.jHz);
  return { label: labelFor(groups), couplings: groups };
}

/** Remove `count` ¹H partners from the merged vicinal group the predictor built for coupling to `atom`. */
function withoutVicinalPartners(couplings: readonly NmrCoupling[], jHz: number, count: number): NmrCoupling[] {
  let remaining = count;
  return couplings.flatMap(coupling => {
    if (remaining === 0 || coupling.partnerNucleus !== undefined || coupling.kind !== "vicinal" ||
        Math.abs(coupling.jHz - jHz) > J_MERGE_TOLERANCE) return [coupling];
    const removed = Math.min(remaining, coupling.partnerCount);
    remaining -= removed;
    return coupling.partnerCount - removed > 0 ? [{ ...coupling, partnerCount: coupling.partnerCount - removed }] : [];
  });
}

function protonCountOf(molecule: OCL.Molecule, atom: number): number {
  return hydrogens(molecule, atom).protons;
}

/**
 * Split every diastereotopic CH2 resonance of a ¹H result into two 1H-per-carbon peaks at mean ± gap / 2.
 * Resonances are split only when every carbon they cover is a split site of the same kind and gap.
 */
export function withDiastereotopicSplit(result: NmrPredictionResult, structure: StructureSource): NmrPredictionResult {
  let sites: Map<number, SplitSite>;
  try {
    sites = findDiastereotopicSites(structure);
  } catch {
    return result;
  }
  if (sites.size === 0) return result;
  const molecule = parse(structure);
  molecule.ensureHelperArrays(OCL.Molecule.cHelperNeighbours);

  const splitSites = (resonance: NmrResonance): SplitSite[] | undefined => {
    if (resonance.nucleus !== "1H" || resonance.atomRefs.length === 0 || resonance.flags.includes("exchangeable-proton")) {
      return undefined;
    }
    const covered = resonance.atomRefs.map(ref => sites.get(ref.sourceAtomIndex));
    if (covered.some(site => site === undefined)) return undefined;
    const first = covered[0]!;
    if (covered.some(site => site!.kind !== first.kind || site!.gapPpm !== first.gapPpm)) return undefined;
    if (resonance.atomRefs.some(ref => (ref.equivalentCount ?? 2) !== 2)) return undefined;
    return covered as SplitSite[];
  };

  // Vinylic partners of a split =CH2: their coupling to the two CH2 hydrogens becomes one trans and one
  // cis coupling instead of the predictor's single vicinal estimate.
  const vinylPartners = new Set<number>();
  for (const resonance of result.resonances) {
    for (const site of splitSites(resonance) ?? []) {
      if (site.kind === "alkene" && site.partner !== undefined && protonCountOf(molecule, site.partner) === 1) {
        vinylPartners.add(site.partner);
      }
    }
  }

  let changed = false;
  const resonances = result.resonances.flatMap((resonance): NmrResonance[] => {
    const split = splitSites(resonance);
    if (split) {
      changed = true;
      const [site] = split;
      const base = resonance.multiplet?.couplings ?? [];
      const carbons = resonance.atomRefs.length;
      const variants: { suffix: string; sign: number; extra: NmrCoupling[] }[] = site.kind === "sp3"
        ? [
            { suffix: "a", sign: 1, extra: [] },
            { suffix: "b", sign: -1, extra: [] }
          ]
        : [
            { suffix: "a", sign: 1, extra: [{ jHz: SPLIT_J_HZ.vinylTrans, partnerCount: 1, kind: "other", toAtomIndex: site.partner }] },
            { suffix: "b", sign: -1, extra: [{ jHz: SPLIT_J_HZ.vinylCis, partnerCount: 1, kind: "other", toAtomIndex: site.partner }] }
          ];
      const geminal: NmrCoupling = {
        jHz: site.kind === "sp3" ? SPLIT_J_HZ.geminalSp3 : SPLIT_J_HZ.geminalAlkene,
        partnerCount: 1,
        kind: "other",
        toAtomIndex: site.atom
      };
      // A =CH2 has one heavy neighbour, so its ¹H couplings all go to the partner carbon's hydrogens;
      // those are replaced by the cis/trans pair when the partner has its one vinylic H.
      const kept = site.kind === "alkene" && site.partner !== undefined && vinylPartners.has(site.partner)
        ? base.filter(coupling => coupling.partnerNucleus !== undefined)
        : [...base];
      return variants.map(({ suffix, sign, extra }) => ({
        ...resonance,
        id: `${resonance.id}-${suffix}`,
        // Rounded to 1e-6 ppm only to drop floating-point noise (1.3199999… → 1.32).
        deltaPpm: Math.round((resonance.deltaPpm + (sign * site.gapPpm) / 2) * 1e6) / 1e6,
        atomRefs: resonance.atomRefs.map(ref => ({ ...ref, equivalentCount: 1 })),
        equivalentNuclei: carbons,
        multiplet: multipletOf([...kept, geminal, ...(site.kind === "alkene" && vinylPartners.has(site.partner!) ? extra : [])]),
        flags: [...resonance.flags, DIASTEREOTOPIC_SPLIT_FLAG, `${DIASTEREOTOPIC_SPLIT_FLAG}:${site.kind}`]
      }));
    }
    const partner = resonance.nucleus === "1H" ? resonance.atomRefs.find(ref => vinylPartners.has(ref.sourceAtomIndex)) : undefined;
    if (partner && resonance.multiplet) {
      // The vinylic H on the partner carbon: replace the vicinal estimate to the two =CH2 hydrogens.
      const couplings: NmrCoupling[] = [
        ...withoutVicinalPartners(resonance.multiplet.couplings, PREDICTOR_VICINAL_J_HZ, 2),
        { jHz: SPLIT_J_HZ.vinylTrans, partnerCount: 1, kind: "other", toAtomIndex: partner.sourceAtomIndex },
        { jHz: SPLIT_J_HZ.vinylCis, partnerCount: 1, kind: "other", toAtomIndex: partner.sourceAtomIndex }
      ];
      changed = true;
      return [{ ...resonance, multiplet: multipletOf(couplings) }];
    }
    return [resonance];
  });
  if (!changed) return result;
  return {
    ...result,
    resonances,
    warnings: [
      ...result.warnings,
      { code: DIASTEREOTOPIC_SPLIT_WARNING_CODE, severity: "info", message: DIASTEREOTOPIC_SPLIT_NOTE }
    ]
  };
}
