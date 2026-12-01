/**
 * Rule-of-thumb split of diastereotopic CH2 protons.
 *
 * The predictor gives one ¹H shift per heavy atom, so the two hydrogens of a CH2 always share it, even
 * where they are diastereotopic and would give two signals (the C3 CH2 of 2-butanol). Until a per-hydrogen
 * model replaces it, this module splits such a pair around the predictor's own shift:
 *
 * - Detection is topological and per connected component (a stereocentre in one molecule of a drawing never
 *   makes another molecule's CH2 diastereotopic). Two hydrogens on one carbon are diastereotopic when
 *   OpenChemLib's `getDiastereotopicAtomIDs()` gives them different stereo-aware canonical IDs; enantiotopic
 *   pairs (ethanol's CH2) share an ID and are left alone. Two kinds of site are split: an sp3 CH2, and a
 *   terminal =CH2 whose partner carbon carries two different groups (propene, but not 2-methylpropene).
 *   Explicit [1H] is ordinary hydrogen here (its mass label is cleared, the atom and its wedge kept); a CH2
 *   carrying D or T is not split.
 * - Undrawn configuration is handled explicitly, never by OpenChemLib's own arbitrary (atom-order dependent)
 *   choice: a CH2 is split only when its hydrogens are diastereotopic in every stereoisomer the drawing
 *   allows (each undrawn stereocentre or ring relative configuration filled both ways). An undrawn lone
 *   stereocentre (racemic 2-butanol) gives its CH2 diastereotopic H either way, so it splits; unspecified
 *   2,4-pentanediol is meso (C3 H diastereotopic) or dl (C3 H homotopic), so its C3 CH2 stays one peak.
 *   Atoms in a V3000 enhanced stereo AND/OR group count as undrawn.
 * - The game's own analysis is bounded: it runs only for a molecule of at most MAX_ANALYSED_HEAVY_ATOMS heavy
 *   atoms and at most 2^MAX_ENUMERATED_STEREO_ATOMS = 8 stereoisomers. A component it cannot analyse (too
 *   large, too many undrawn stereo atoms, an undrawn E/Z bond) is not split, and the result says so once
 *   (DIASTEREOTOPIC_SPLIT_SKIPPED_NOTE). Anything uncertain can only suppress a split, never add one.
 * - Where the component has no undrawn configuration and no isotope label, the pinned predictor has
 *   already computed the same component-local hydrogen IDs (its NMR_POTENTIALLY_DIASTEREOTOPIC_HYDROGENS
 *   disclosure lists those CH2 carbons), and the game reuses that list instead of repeating the
 *   computation (several seconds on a long chain).
 * - The predicted shift stays the mean of the pair: the two hydrogens sit at mean ± gap / 2.
 * - The gap comes from SPLIT_GAP_PPM below. Each split hydrogen's first-order couplings are rebuilt from
 *   its own neighbours: a geminal coupling (and, for =CH2, cis/trans couplings to the vinylic H) from
 *   SPLIT_J_HZ, and the predictor's own vicinal constants to every hydrogen it is not equivalent to,
 *   including the now-distinct hydrogen of a neighbouring CH2 that was split from the same resonance.
 * - Every split peak is flagged as an estimate with DIASTEREOTOPIC_SPLIT_NOTE, and the result gains an
 *   info warning with the same text, which replaces the predictor's disclosure for the sites it split. The
 *   gap is never presented as predicted.
 */
import * as OCL from "openchemlib";

import type { NmrCoupling, NmrPredictionResult, NmrResonance } from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";
import { reportedProtonCouplingHz } from "@chemdraft/plugin-nmr-predictor/src/providers/ocl/coupling";

import { DIASTEREOTOPIC_SPLIT_NOTE, DIASTEREOTOPIC_SPLIT_SKIPPED_NOTE } from "../domain/spectrum";
import type { StructureSource } from "../puzzles/identity";
import { parseStructure, stereoisomerFills, stereoSurvey } from "../puzzles/stereo";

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
export const DIASTEREOTOPIC_SPLIT_SKIPPED_CODE = "NMR_GAME_DIASTEREOTOPIC_SPLIT_SKIPPED";
/** Largest molecule (heavy atoms) whose CH2 pairs the game analyses itself; the game's puzzles are smaller. */
export const MAX_ANALYSED_HEAVY_ATOMS = 30;
/** The pinned predictor's disclosure of CH2 sites with distinct component-local hydrogen IDs. */
export const PREDICTOR_DIASTEREOTOPIC_WARNING_CODE = "NMR_POTENTIALLY_DIASTEREOTOPIC_HYDROGENS";
const DISCLOSURE_UNAVAILABLE_CODE = "NMR_DISCLOSURE_ANALYSIS_UNAVAILABLE";

/** A split resonance also carries the predictor's unrounded shift for the pair (the mean of the two). */
export interface DiastereotopicSplitResonance extends NmrResonance {
  diastereotopicMeanPpm?: number;
}

export function diastereotopicMeanPpm(resonance: NmrResonance): number | undefined {
  const mean = (resonance as DiastereotopicSplitResonance).diastereotopicMeanPpm;
  return typeof mean === "number" && Number.isFinite(mean) ? mean : undefined;
}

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

/** Hydrogens attached to `atom` that count as ¹H (implicit, plain and explicit [1H]), and whether any is D or T. */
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

function isProtium(molecule: OCL.Molecule, atom: number): boolean {
  return molecule.getAtomicNo(atom) === 1 && molecule.getAtomMass(atom) === 1;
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

/** Connected-component number of every atom (explicit hydrogens included). */
function componentNumbers(molecule: OCL.Molecule): number[] {
  const component = Array<number>(molecule.getAllAtoms()).fill(-1);
  let count = 0;
  for (let start = 0; start < component.length; start++) {
    if (component[start] !== -1) continue;
    const stack = [start];
    component[start] = count;
    while (stack.length > 0) {
      const atom = stack.pop()!;
      for (let index = 0; index < molecule.getAllConnAtoms(atom); index++) {
        const neighbor = molecule.getConnAtom(atom, index);
        if (component[neighbor] === -1) {
          component[neighbor] = count;
          stack.push(neighbor);
        }
      }
    }
    count++;
  }
  return component;
}

/**
 * The pinned predictor's own list of CH2 carbons with distinct component-local hydrogen IDs, or undefined
 * when its check did not run in full (then the game computes the IDs itself).
 */
export function predictorDiastereotopicSites(result: NmrPredictionResult): ReadonlySet<number> | undefined {
  const unavailable = result.warnings.some(warning => {
    if (warning.code !== DISCLOSURE_UNAVAILABLE_CODE) return false;
    const check = (warning.details as { check?: unknown } | undefined)?.check;
    return check === undefined || check === "stereochemical" || check === "diastereotopic-hydrogen";
  });
  if (unavailable) return undefined;
  return new Set(result.warnings.filter(warning => warning.code === PREDICTOR_DIASTEREOTOPIC_WARNING_CODE)
    .flatMap(warning => warning.atomIndices ?? []));
}

/**
 * Which of `atoms` (all in one component) have diastereotopic hydrogens in every stereoisomer the drawing
 * allows, computed on that component alone with explicit [1H] made ordinary. Undefined when the component
 * cannot be analysed (see stereoisomerFills).
 */
function componentDiastereotopic(molecule: OCL.Molecule, componentOf: readonly number[], component: number, atoms: readonly number[]): Set<number> | undefined {
  const copy = molecule.getCompactCopy();
  for (let atom = 0; atom < molecule.getAllAtoms(); atom++) {
    // Other components go. An explicit [1H] stays, with any wedge drawn to it, as an ordinary H.
    if (componentOf[atom] !== component) copy.markAtomForDeletion(atom);
    else if (isProtium(molecule, atom)) copy.setAtomMass(atom, 0);
  }
  const map = (copy.deleteMarkedAtomsAndBonds() as number[] | null) ?? Array.from({ length: molecule.getAllAtoms() }, (_, atom) => atom);
  copy.ensureHelperArrays(OCL.Molecule.cHelperNeighbours);
  for (const atom of atoms) {
    const mapped = map[atom];
    if (mapped === undefined || mapped < 0 || copy.getAtomicNo(mapped) !== molecule.getAtomicNo(atom)) return undefined;
  }
  const fills = stereoisomerFills(copy);
  if (!fills) return undefined;
  let diastereotopic = new Set(atoms);
  for (const fill of fills) {
    const explicit = fill.getCompactCopy();
    const heavy = explicit.getAllAtoms();
    explicit.addImplicitHydrogens();
    explicit.ensureHelperArrays(OCL.Molecule.cHelperNeighbours);
    for (let atom = 0; atom < heavy; atom++) if (explicit.getAtomicNo(atom) !== fill.getAtomicNo(atom)) return undefined;
    const ids = explicit.getDiastereotopicAtomIDs();
    const distinct = new Set<number>();
    for (const atom of diastereotopic) {
      const attached: number[] = [];
      for (let index = 0; index < explicit.getAllConnAtoms(map[atom]); index++) {
        const neighbor = explicit.getConnAtom(map[atom], index);
        if (explicit.getAtomicNo(neighbor) === 1) attached.push(neighbor);
      }
      if (attached.length === 2 && ids[attached[0]] !== ids[attached[1]]) distinct.add(atom);
    }
    diastereotopic = distinct;
    if (diastereotopic.size === 0) break;
  }
  return diastereotopic;
}

interface Analysis {
  molecule: OCL.Molecule;
  sites: Map<number, SplitSite>;
  /** Some CH2 candidates were not analysed (see MAX_ANALYSED_HEAVY_ATOMS), so they are not split. */
  skipped: boolean;
}

function analyse(structure: StructureSource, predictorSites?: ReadonlySet<number>): Analysis {
  const sites = new Map<number, SplitSite>();
  const molecule = parseStructure(structure);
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
  if (candidates.length === 0) return { molecule, sites, skipped: false };

  const componentOf = componentNumbers(molecule);
  const survey = stereoSurvey(molecule);
  // Components where the predictor's list is exact: no undrawn configuration (OpenChemLib would pick one
  // arbitrarily) and no explicit [1H] (the predictor keeps its isotope label in the IDs).
  const inexact = new Set<number>();
  for (const atom of survey.unknownAtoms) inexact.add(componentOf[atom]);
  for (const bond of survey.unknownBonds) inexact.add(componentOf[molecule.getBondAtom(0, bond)]);
  for (let atom = 0; atom < molecule.getAllAtoms(); atom++) if (isProtium(molecule, atom)) inexact.add(componentOf[atom]);

  const byComponent = new Map<number, number[]>();
  for (const { atom } of candidates) byComponent.set(componentOf[atom], [...(byComponent.get(componentOf[atom]) ?? []), atom]);
  const diastereotopic = new Set<number>();
  let skipped = false;
  for (const [component, atoms] of byComponent) {
    if (predictorSites && !inexact.has(component)) {
      for (const atom of atoms) if (predictorSites.has(atom)) diastereotopic.add(atom);
      continue;
    }
    // Cost grows with the molecule and the number of stereoisomers (seconds at 50 heavy atoms): on doubt, no split.
    const analysed = heavy <= MAX_ANALYSED_HEAVY_ATOMS ? componentDiastereotopic(molecule, componentOf, component, atoms) : undefined;
    if (!analysed) skipped = true;
    for (const atom of analysed ?? []) diastereotopic.add(atom);
  }

  for (const candidate of candidates) {
    if (!diastereotopic.has(candidate.atom)) continue;
    const gapPpm = candidate.kind === "alkene" ? SPLIT_GAP_PPM.terminalAlkene : sp3Gap(molecule, candidate.atom, stereocentres);
    sites.set(candidate.atom, { ...candidate, gapPpm });
  }
  return { molecule, sites, skipped };
}

/**
 * The CH2 sites whose two hydrogens are diastereotopic, keyed by carbon. Atom indices are those of the
 * structure as parsed by OpenChemLib (the predictor's indexing). `predictorSites` is the pinned
 * predictor's own list for this structure (predictorDiastereotopicSites), reused where it is exact.
 */
export function findDiastereotopicSites(structure: StructureSource, predictorSites?: ReadonlySet<number>): Map<number, SplitSite> {
  return analyse(structure, predictorSites).sites;
}

/** The predictor's coupling merge tolerance and reporting threshold (v0.4.0 coupling.ts), in Hz. */
const J_MERGE_TOLERANCE = 0.6;
const J_REPORTING_THRESHOLD_HZ = 1;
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

/** Merge couplings of one kind and nucleus with near-equal J, then label them, as the predictor's builder does. */
function multipletOf(couplings: readonly NmrCoupling[]): NonNullable<NmrResonance["multiplet"]> {
  const merged: NmrCoupling[] = [];
  const reported = couplings.filter(coupling => (coupling.partnerNucleus === "2H" ? coupling.jHz > 0 : coupling.jHz >= J_REPORTING_THRESHOLD_HZ));
  for (const coupling of [...reported].sort((a, b) => b.jHz - a.jHz)) {
    const existing = merged.find(group => group.kind === coupling.kind && group.partnerNucleus === coupling.partnerNucleus &&
      Math.abs(group.jHz - coupling.jHz) <= J_MERGE_TOLERANCE);
    if (existing) existing.partnerCount += coupling.partnerCount;
    else merged.push({ ...coupling });
  }
  merged.sort((a, b) => b.jHz - a.jHz);
  return { label: labelFor(merged), couplings: merged };
}

function isAldehydeCarbon(molecule: OCL.Molecule, atom: number): boolean {
  if (molecule.getAtomicNo(atom) !== 6 || molecule.getAllHydrogens(atom) !== 1) return false;
  for (let index = 0; index < molecule.getConnAtoms(atom); index++) {
    if (molecule.getAtomicNo(molecule.getConnAtom(atom, index)) === 8 && molecule.getConnBondOrder(atom, index) === 2) return true;
  }
  return false;
}

/**
 * The predictor's own vicinal coupling from the hydrogens on `host` to those on its neighbour `neighbor`
 * (its J constant and kind, labile partners excluded as in PREDICTION_OPTIONS), to `partners` of them.
 */
function vicinalCoupling(molecule: OCL.Molecule, host: number, neighbor: number, partners: number): NmrCoupling | undefined {
  const jHz = reportedProtonCouplingHz(molecule, host, neighbor, true);
  if (!(jHz > 0) || partners <= 0) return undefined;
  const kind: NmrCoupling["kind"] = molecule.isAromaticAtom(host) && molecule.isAromaticAtom(neighbor) ? "aromatic-ortho"
    : isAldehydeCarbon(molecule, host) || isAldehydeCarbon(molecule, neighbor) ? "aldehyde" : "vicinal";
  return { jHz, partnerCount: partners, kind, toAtomIndex: neighbor };
}

function protonCountOf(molecule: OCL.Molecule, atom: number): number {
  return hydrogens(molecule, atom).protons;
}

/** The predictor's disclosure narrowed to the sites the game did not split (dropped when none remain). */
type NmrPredictionWarning = NmrPredictionResult["warnings"][number];

function withoutSplitSites(warning: NmrPredictionWarning, split: ReadonlySet<number>): NmrPredictionWarning[] {
  if (warning.code !== PREDICTOR_DIASTEREOTOPIC_WARNING_CODE || !warning.atomIndices) return [warning];
  const remaining = warning.atomIndices.filter(atom => !split.has(atom));
  if (remaining.length === warning.atomIndices.length) return [warning];
  if (remaining.length === 0) return [];
  const details = warning.details ? { ...warning.details, methyleneSiteCount: remaining.length } : warning.details;
  return [{
    ...warning,
    message: warning.message.replace(/^\d+/, String(remaining.length)),
    atomIndices: remaining,
    ...(details ? { details } : {})
  }];
}

export interface DiastereotopicSplitOptions {
  /**
   * The result comes from the pinned predictor for this same structure (same atom order), so its
   * NMR_POTENTIALLY_DIASTEREOTOPIC_HYDROGENS disclosure is a complete component-local analysis that can be
   * reused. Leave unset for any other result.
   */
  fromPinnedPredictor?: boolean;
}

/**
 * Split every diastereotopic CH2 resonance of a ¹H result into two 1H-per-carbon peaks at mean ± gap / 2.
 * Resonances are split only when every carbon they cover is a split site of the same kind and gap.
 */
export function withDiastereotopicSplit(
  result: NmrPredictionResult,
  structure: StructureSource,
  options: DiastereotopicSplitOptions = {}
): NmrPredictionResult {
  let analysis: Analysis;
  try {
    analysis = analyse(structure, options.fromPinnedPredictor ? predictorDiastereotopicSites(result) : undefined);
  } catch {
    return result;
  }
  const { molecule, sites } = analysis;
  const skippedWarning: NmrPredictionWarning[] = analysis.skipped
    ? [{ code: DIASTEREOTOPIC_SPLIT_SKIPPED_CODE, severity: "info", message: DIASTEREOTOPIC_SPLIT_SKIPPED_NOTE }]
    : [];
  const unchanged = { ...result, warnings: [...result.warnings, ...skippedWarning] };
  if (sites.size === 0) return analysis.skipped ? unchanged : result;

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

  // The carbons actually split, and the vinylic partners of split =CH2 carbons: their coupling to the two
  // CH2 hydrogens becomes one trans and one cis coupling instead of the predictor's single vicinal estimate.
  const splitAtoms = new Map<number, SplitSite>();
  for (const resonance of result.resonances) {
    for (const site of splitSites(resonance) ?? []) splitAtoms.set(site.atom, site);
  }
  if (splitAtoms.size === 0) return analysis.skipped ? unchanged : result;
  const isVinylPair = (alkene: number, partner: number) => {
    const site = splitAtoms.get(alkene);
    return site?.kind === "alkene" && site.partner === partner && protonCountOf(molecule, partner) === 1;
  };
  const vinylPartners = new Set([...splitAtoms.values()].flatMap(site => (site.partner !== undefined && isVinylPair(site.atom, site.partner) ? [site.partner] : [])));

  /** First-order couplings of a hydrogen on `host`, rebuilt from its heavy neighbours. */
  const neighbourCouplings = (host: number, equivalentHosts: ReadonlySet<number>, half: 0 | 1 | undefined): NmrCoupling[] => {
    const couplings: NmrCoupling[] = [];
    for (let index = 0; index < molecule.getConnAtoms(host); index++) {
      const neighbor = molecule.getConnAtom(host, index);
      if (half !== undefined && neighbor === splitAtoms.get(host)?.partner && isVinylPair(host, neighbor)) {
        // A split =CH2 hydrogen to the vinylic H: trans for the first of the pair, cis for the second.
        couplings.push({ jHz: half === 0 ? SPLIT_J_HZ.vinylTrans : SPLIT_J_HZ.vinylCis, partnerCount: 1, kind: "other", toAtomIndex: neighbor });
      } else if (half === undefined && isVinylPair(neighbor, host)) {
        // The vinylic H to the two hydrogens of a split =CH2.
        couplings.push({ jHz: SPLIT_J_HZ.vinylTrans, partnerCount: 1, kind: "other", toAtomIndex: neighbor });
        couplings.push({ jHz: SPLIT_J_HZ.vinylCis, partnerCount: 1, kind: "other", toAtomIndex: neighbor });
      } else if (equivalentHosts.has(neighbor)) {
        // A CH2 split from the same resonance: its hydrogen in this half is equivalent to ours (no visible
        // coupling), its hydrogen in the other half is now a different signal.
        const coupling = half !== undefined && splitAtoms.has(neighbor) ? vicinalCoupling(molecule, host, neighbor, 1) : undefined;
        if (coupling) couplings.push(coupling);
      } else {
        const coupling = vicinalCoupling(molecule, host, neighbor, protonCountOf(molecule, neighbor));
        if (coupling) couplings.push(coupling);
      }
    }
    return couplings;
  };

  let changed = false;
  const resonances = result.resonances.flatMap((resonance): NmrResonance[] => {
    const split = splitSites(resonance);
    // The predictor's H–D couplings are kept as predicted; every H–H coupling is rebuilt.
    const deuterium = (resonance.multiplet?.couplings ?? []).filter(coupling => coupling.partnerNucleus !== undefined);
    const covered = new Set(resonance.atomRefs.map(ref => ref.sourceAtomIndex));
    if (split) {
      changed = true;
      const [site] = split;
      const geminal: NmrCoupling = {
        jHz: site.kind === "sp3" ? SPLIT_J_HZ.geminalSp3 : SPLIT_J_HZ.geminalAlkene,
        partnerCount: 1,
        kind: "other",
        toAtomIndex: site.atom
      };
      return ([0, 1] as const).map((half): DiastereotopicSplitResonance => ({
        ...resonance,
        id: `${resonance.id}-${half === 0 ? "a" : "b"}`,
        // Rounded to 1e-6 ppm only to drop floating-point noise (1.3199999… → 1.32).
        deltaPpm: Math.round((resonance.deltaPpm + ((half === 0 ? 1 : -1) * site.gapPpm) / 2) * 1e6) / 1e6,
        diastereotopicMeanPpm: resonance.deltaPpm,
        atomRefs: resonance.atomRefs.map(ref => ({ ...ref, equivalentCount: 1 })),
        equivalentNuclei: resonance.atomRefs.length,
        multiplet: multipletOf([...deuterium, geminal, ...neighbourCouplings(site.atom, covered, half)]),
        flags: [...resonance.flags, DIASTEREOTOPIC_SPLIT_FLAG, `${DIASTEREOTOPIC_SPLIT_FLAG}:${site.kind}`]
      }));
    }
    const partner = resonance.nucleus === "1H" ? resonance.atomRefs.find(ref => vinylPartners.has(ref.sourceAtomIndex)) : undefined;
    if (partner && resonance.multiplet) {
      // The vinylic H on the partner carbon: its couplings rebuilt with the trans/cis pair to the =CH2.
      changed = true;
      return [{ ...resonance, multiplet: multipletOf([...deuterium, ...neighbourCouplings(partner.sourceAtomIndex, covered, undefined)]) }];
    }
    return [resonance];
  });
  if (!changed) return analysis.skipped ? unchanged : result;
  const split = new Set(splitAtoms.keys());
  return {
    ...result,
    resonances,
    warnings: [
      ...result.warnings.flatMap(warning => withoutSplitSites(warning, split)),
      { code: DIASTEREOTOPIC_SPLIT_WARNING_CODE, severity: "info", message: DIASTEREOTOPIC_SPLIT_NOTE },
      ...skippedWarning
    ]
  };
}
