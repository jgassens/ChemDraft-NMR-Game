/**
 * The Problem Setter's problems and levels, as plain data (no DOM): what Step 2 shows and what Done writes.
 *
 * - Each problem keeps a stable problem id, the canvas object it came from and a chemistry fingerprint (the
 *   stereo-sensitive OpenChemLib ID code of the molecule as drawn). Going Back to the canvas and on again keeps
 *   every edit: a problem is found again by its object id, or, for a molecule deleted and imported again, by its
 *   fingerprint. Two identical drawings are two objects, so they stay two problems.
 * - A molecule the Problem Setter refuses is still a problem, shown with its reason; Done refuses the set until it is
 *   fixed or deleted. The one exception the tutor may choose is stereo (plan decision 1): on their click only,
 *   the problem plays the stereo-free form of the drawing, and the tile says so. Nothing is removed automatically.
 * - Cuts are bond indices of the played target (cuts.ts). Nothing here checks them: the page runs every cut check
 *   off the UI thread (core/checksClient.ts) and marks the problem `checking` until the answer is in. Saved cuts
 *   are kept only for the same target and only while they still pass the faithful check; when the check refuses
 *   them the defaults are used and the tile says why. A check that ran out of time or could not run is no verdict:
 *   the saved cuts stay, marked `unchecked`, and the set cannot be written until a retry checks them.
 */
import * as OCL from "openchemlib";
import { builderTargetRefusal, smilesIdcode, STEREO_REFUSAL, type BuilderMolecule } from "../core/readMolecule";
import { BUILDER_DEFAULT_TIME_LIMIT, type BuilderSet, type BuilderSetIssue } from "../core/writeStructuresFile";

/** What the tutor removed on purpose: E/Z only, or every stated configuration. */
export type StereoRemoval = "E/Z" | "stereo";

/** What a problem keeps of the tutor's edits (saved in the draft). */
export interface ProblemEdits {
  id: string;
  /** The canvas molecule object this problem came from. */
  objectId: string;
  /** The stereo-sensitive ID code of the molecule as drawn (or a stand-in for an unreadable one). */
  fingerprint: string;
  /** Set only by the tutor's click on "Play without E/Z" or "Play without stereo". */
  stereoRemoved?: StereoRemoval;
  /** The target the cuts belong to. */
  cutsSmiles?: string;
  cuts: number[];
  /** The target atom whose containing piece is Start here; absent uses the heaviest piece. */
  startAtom?: number;
  name: string;
  /** The tutor has typed in the name box: the name is never filled in again. */
  nameEdited: boolean;
  /**
   * The name is the one typed after the pasted SMILES that became `objectId` (absent when it is not, or once the tutor
   * edits it). It belongs to that object only: a molecule matched to this problem by fingerprint alone does not inherit it.
   */
  nameTyped?: true;
  hint: string;
  /** The time-limit box's text, in seconds. */
  timeLimit: string;
}

/** A problem as shown: the edits, and what the canvas reading gives for them now. */
export interface Problem extends ProblemEdits {
  /** The molecule as read from the canvas. */
  read: BuilderMolecule;
  /** The target that is played: the drawing's, or its stereo-free form when the tutor chose that. */
  smiles?: string;
  /** Why it cannot be played (undefined when it can). */
  refusal?: string;
  /** Offered when the refusal is a stated configuration that the tutor may remove. */
  stereoChoice?: { kind: StereoRemoval; smiles: string };
  /** Said on the tile: default cuts that had to be adjusted, or saved cuts that no longer fit. */
  cutsNote?: string;
  /** Said on the tile until the tutor taps an atom: the Start here choice was dropped (START_DROPPED_NOTE). Never saved. */
  startNote?: string;
  /** The cut checks for the played target have not answered yet: Done waits, and the tile says "Checking…". */
  checking?: boolean;
  /**
   * The check of the tutor's saved cuts ran out of time or could not run: the cuts are kept as they are (never
   * replaced by the defaults for that), the tile says "Not checked yet" with Retry, and Done waits.
   */
  unchecked?: boolean;
}

export interface Level {
  id: string;
  title: string;
  problemIds: string[];
}

export interface BuilderState {
  levels: Level[];
  problems: Record<string, Problem>;
  /** The next id number for problems and levels. */
  nextId: number;
}

export const ADJUSTED_NOTE = "Some of the default cuts were left out so that the game can join the pieces.";
export const SAVED_CUTS_NOTE = "The saved cuts no longer fit this molecule, so the default cuts are used.";
export const START_DROPPED_NOTE = "The Start here choice no longer fits this drawing. Tap an atom to choose again.";

export function emptyState(): BuilderState {
  return { levels: [{ id: "level-1", title: "Level 1", problemIds: [] }], problems: {}, nextId: 2 };
}

/** The Problem Setter's canonical SMILES of a structure (as readMolecule.ts writes targets). */
function canonical(smiles: string): string {
  return OCL.Molecule.fromSmiles(smiles).toIsomericSmiles();
}

/** Which kind of stereo a SMILES states: E/Z only, or a configuration at a centre (with or without E/Z). */
export function statedStereoKind(smiles: string): StereoRemoval {
  return /@/.test(smiles) ? "stereo" : /[/\\]/.test(smiles) ? "E/Z" : "stereo";
}

/**
 * The stereo-free form of a target the Problem Setter refused for its stereo, when that form can be played; else
 * undefined. Every stated configuration is dropped (E/Z double bonds become open, centres unstated). A drawing
 * refused only for a drawn wedge whose SMILES states nothing (wedged ethane) gets the same SMILES back: the
 * tutor's click then plays it as written, without the wedge.
 */
export function stereoFreeTarget(smiles: string): { kind: StereoRemoval; smiles: string } | undefined {
  let stripped: string;
  try {
    const molecule = OCL.Molecule.fromSmiles(smiles);
    molecule.stripStereoInformation();
    stripped = canonical(molecule.toIsomericSmiles());
  } catch {
    return undefined;
  }
  if (builderTargetRefusal(stripped) !== undefined) return undefined;
  return { kind: statedStereoKind(smiles), smiles: stripped };
}

/** The fingerprint of a canvas reading: its ID code, or a stand-in that keeps an unreadable molecule distinct. */
export function fingerprintOf(read: BuilderMolecule): string {
  const smiles = read.smiles;
  return (smiles !== undefined ? smilesIdcode(smiles) : undefined) ?? `refused:${read.objectId}:${read.status === "refused" ? read.reason : ""}`;
}

/**
 * A problem's derived fields from its edits and its reading: the played target and the refusal. The cuts are
 * the edits' until the page's checks answer (`checking`): saved cuts are checked again, else the defaults are
 * asked for (ADJUSTED_NOTE / SAVED_CUTS_NOTE say so on the tile).
 *
 * The Start here atom is an index into the target string it was tapped on, which is always `cutsSmiles` (an atom
 * can be tapped only once the checks have set it). One molecule can be written as two strings (o-xylene as
 * `Cc1c(C)cccc1` or `Cc1ccccc1C`, by how the ring's double bonds are drawn), so a played target other than
 * `cutsSmiles` drops the atom, and the tile says so (START_DROPPED_NOTE).
 */
export function deriveProblem(edits: ProblemEdits, read: BuilderMolecule): Problem {
  const problem: Problem = {
    ...edits, read, smiles: undefined, refusal: undefined, stereoChoice: undefined, cutsNote: undefined, startNote: undefined, checking: undefined, unchecked: undefined
  };
  if (read.status === "target") {
    problem.smiles = read.smiles;
    problem.stereoRemoved = undefined;
  } else {
    const choice = read.reason === STEREO_REFUSAL && read.smiles ? stereoFreeTarget(read.smiles) : undefined;
    if (choice && edits.stereoRemoved) {
      problem.smiles = choice.smiles;
      problem.stereoRemoved = choice.kind;
    } else {
      problem.refusal = read.reason;
      problem.stereoRemoved = undefined;
      problem.stereoChoice = choice;
    }
  }
  if (problem.smiles !== undefined && problem.startAtom !== undefined && problem.cutsSmiles !== problem.smiles) {
    problem.startAtom = undefined;
    problem.startNote = START_DROPPED_NOTE;
  }
  if (problem.smiles !== undefined) problem.checking = true;
  return problem;
}

/** The part of a problem the draft keeps. */
export function problemEdits(problem: ProblemEdits): ProblemEdits {
  const { id, objectId, fingerprint, stereoRemoved, cutsSmiles, cuts, startAtom, name, nameEdited, nameTyped, hint, timeLimit } = problem;
  return {
    id, objectId, fingerprint, ...(stereoRemoved ? { stereoRemoved } : {}), ...(cutsSmiles ? { cutsSmiles } : {}), cuts: [...cuts],
    ...(startAtom !== undefined ? { startAtom } : {}), name, nameEdited,
    ...(nameTyped ? { nameTyped } : {}), hint, timeLimit
  };
}

export interface Reconciled {
  state: BuilderState;
  /** Problems that are new, or whose played target changed while their name was never edited: their names are looked up. */
  needsName: string[];
  /** Problems with a played target: their cuts are checked (they are `checking` until then). */
  needsChecks: string[];
}

/**
 * The canvas read again (Next): every molecule object becomes a problem, in page order for new ones. A problem
 * is matched by its object id first, then by fingerprint (a deleted and re-imported copy); its edits are kept.
 * New problems go to the last level. Problems whose molecule is gone are dropped; empty levels stay.
 *
 * `typedNames` holds the name typed after a pasted SMILES, by the canvas object the paste became. It is the name of
 * a new problem for that object (and of a problem found again by fingerprint for it: the paste is the newer word),
 * kept as an edited name, so the lookup never replaces it; a problem found by its object id keeps its own name. A
 * typed name stays with its object: a problem found again by fingerprint for an object with no typed name of its own
 * drops the name typed for the old object (nameTyped) and has its name looked up; a name the tutor edited is kept.
 */
export function reconcile(state: BuilderState, reads: readonly BuilderMolecule[], typedNames: ReadonlyMap<string, string> = new Map()): Reconciled {
  const old = Object.values(state.problems);
  const used = new Set<string>();
  const matches = new Map<number, Problem>();
  reads.forEach((read, index) => {
    const byObject = old.find(problem => problem.objectId === read.objectId && !used.has(problem.id));
    if (byObject) {
      used.add(byObject.id);
      matches.set(index, byObject);
    }
  });
  reads.forEach((read, index) => {
    if (matches.has(index)) return;
    const fingerprint = fingerprintOf(read);
    const byFingerprint = old.find(problem => problem.fingerprint === fingerprint && !used.has(problem.id) &&
      !reads.some(other => other.objectId === problem.objectId));
    if (byFingerprint) {
      used.add(byFingerprint.id);
      matches.set(index, byFingerprint);
    }
  });
  let nextId = state.nextId;
  const problems: Record<string, Problem> = {};
  const needsName: string[] = [];
  const needsChecks: string[] = [];
  const added: string[] = [];
  reads.forEach((read, index) => {
    const fingerprint = fingerprintOf(read);
    const previous = matches.get(index);
    const edits: ProblemEdits = previous
      ? { ...problemEdits(previous), objectId: read.objectId, fingerprint }
      : { id: `problem-${nextId++}`, objectId: read.objectId, fingerprint, cuts: [], name: "", nameEdited: false, hint: "", timeLimit: String(BUILDER_DEFAULT_TIME_LIMIT) };
    // A changed drawing keeps its name and fields, but not choices whose atom or stereo indices no longer apply.
    if (previous && previous.fingerprint !== fingerprint) {
      edits.stereoRemoved = undefined;
      edits.startAtom = undefined;
    }
    const typed = typedNames.get(read.objectId);
    if (typed !== undefined && previous?.objectId !== read.objectId) {
      edits.name = typed;
      edits.nameEdited = true;
      edits.nameTyped = true;
    } else if (previous && previous.objectId !== read.objectId && previous.nameTyped) {
      edits.name = "";
      edits.nameEdited = false;
      delete edits.nameTyped;
    }
    const problem = deriveProblem(edits, read);
    problems[problem.id] = problem;
    if (!previous) added.push(problem.id);
    if (problem.checking) needsChecks.push(problem.id);
    const targetChanged = !previous || (previous.smiles ?? previous.cutsSmiles) !== problem.smiles;
    if (problem.smiles && !problem.nameEdited && (targetChanged || problem.name === "")) {
      if (previous && targetChanged) problem.name = "";
      needsName.push(problem.id);
    }
  });
  const levels = state.levels.map(level => ({ ...level, problemIds: level.problemIds.filter(id => problems[id]) }));
  levels[levels.length - 1]!.problemIds.push(...added);
  return { state: { levels, problems, nextId }, needsName, needsChecks };
}

/** The tutor's click on "Play without E/Z" / "Play without stereo": the problem plays the stereo-free form (its cuts are then checked). */
export function removeStereo(state: BuilderState, problemId: string): { state: BuilderState; changed: boolean } {
  const problem = state.problems[problemId];
  if (!problem?.stereoChoice) return { state, changed: false };
  const next = deriveProblem({ ...problemEdits(problem), stereoRemoved: problem.stereoChoice.kind }, problem.read);
  return { state: { ...state, problems: { ...state.problems, [problemId]: next } }, changed: next.smiles !== undefined };
}

export function updateProblem(state: BuilderState, problemId: string, change: Partial<Problem>): BuilderState {
  const problem = state.problems[problemId];
  if (!problem) return state;
  return { ...state, problems: { ...state.problems, [problemId]: { ...problem, ...change } } };
}

// ---------------------------------------------------------------------------------------------------------
// Levels and moves

export function levelOf(state: BuilderState, problemId: string): { level: number; index: number } | undefined {
  for (let level = 0; level < state.levels.length; level++) {
    const index = state.levels[level]!.problemIds.indexOf(problemId);
    if (index !== -1) return { level, index };
  }
  return undefined;
}

export function addLevel(state: BuilderState): BuilderState {
  const id = `level-${state.nextId}`;
  return { ...state, nextId: state.nextId + 1, levels: [...state.levels, { id, title: `Level ${state.levels.length + 1}`, problemIds: [] }] };
}

export function retitleLevel(state: BuilderState, levelId: string, title: string): BuilderState {
  return { ...state, levels: state.levels.map(level => (level.id === levelId ? { ...level, title } : level)) };
}

/** Remove a level; only an empty one, and never the last level left. */
export function removeLevel(state: BuilderState, levelId: string): BuilderState {
  const level = state.levels.find(entry => entry.id === levelId);
  if (!level || level.problemIds.length > 0 || state.levels.length === 1) return state;
  return { ...state, levels: state.levels.filter(entry => entry.id !== levelId) };
}

/** Move a problem to `index` of level `toLevel` (the index counted without the problem itself). */
export function moveProblem(state: BuilderState, problemId: string, toLevel: number, index: number): BuilderState {
  const from = levelOf(state, problemId);
  if (!from || toLevel < 0 || toLevel >= state.levels.length) return state;
  const levels = state.levels.map(level => ({ ...level, problemIds: level.problemIds.filter(id => id !== problemId) }));
  const target = levels[toLevel]!.problemIds;
  target.splice(Math.max(0, Math.min(index, target.length)), 0, problemId);
  return { ...state, levels };
}

/** One step up (-1) or down (+1); past the start or end of a level it goes to the end of the level before or the start of the next. */
export function stepProblem(state: BuilderState, problemId: string, step: -1 | 1): BuilderState {
  const from = levelOf(state, problemId);
  if (!from) return state;
  const count = state.levels[from.level]!.problemIds.length;
  if (step === -1) {
    if (from.index > 0) return moveProblem(state, problemId, from.level, from.index - 1);
    if (from.level === 0) return state;
    return moveProblem(state, problemId, from.level - 1, state.levels[from.level - 1]!.problemIds.length);
  }
  if (from.index < count - 1) return moveProblem(state, problemId, from.level, from.index + 1);
  if (from.level === state.levels.length - 1) return state;
  return moveProblem(state, problemId, from.level + 1, 0);
}

export function canStep(state: BuilderState, problemId: string, step: -1 | 1): boolean {
  const from = levelOf(state, problemId);
  if (!from) return false;
  if (step === -1) return from.index > 0 || from.level > 0;
  return from.index < state.levels[from.level]!.problemIds.length - 1 || from.level < state.levels.length - 1;
}

// ---------------------------------------------------------------------------------------------------------
// Done

/** The time-limit box's text as seconds, or undefined when it is not a positive, finite number. */
export function parseTimeLimit(text: string): number | undefined {
  const trimmed = text.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return undefined;
  const value = Number(trimmed);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

export const TIME_LIMIT_ISSUE = "The time limit must be a positive number of seconds.";
/** A problem whose cut checks have not answered (Done is unavailable meanwhile; this is the belt to that brace). */
export const CHECKING_ISSUE = "its cuts are still being checked. Wait a moment, then try again.";
/** A problem whose saved cuts could not be checked (out of time, or the check could not run). */
export const UNCHECKED_ISSUE = "its cuts have not been checked yet. Press Retry on its tile.";

/**
 * The set Done writes, and the issues of the problems that cannot be written yet: refused molecules (with
 * their reasons) and time limits that are not positive numbers. `checkBuilderSet` adds the rest.
 */
export function builderSetOf(state: BuilderState): { set: BuilderSet; issues: BuilderSetIssue[] } {
  const issues: BuilderSetIssue[] = [];
  const levels = state.levels.map((level, levelIndex) => ({
    title: level.title,
    problems: level.problemIds.map((id, problemIndex) => {
      const problem = state.problems[id]!;
      const label = `Level ${levelIndex + 1}, problem ${problemIndex + 1}${problem.name.trim() ? ` (${problem.name.trim()})` : ""}`;
      if (problem.checking) {
        issues.push({ level: levelIndex, problem: problemIndex, message: `${label}: ${CHECKING_ISSUE}` });
      } else if (problem.unchecked) {
        issues.push({ level: levelIndex, problem: problemIndex, message: `${label}: ${UNCHECKED_ISSUE}` });
      } else if (problem.refusal || !problem.smiles) {
        issues.push({ level: levelIndex, problem: problemIndex, message: `${label}: ${problem.refusal ?? "it cannot be offered."} Go Back and change or delete it on the canvas.` });
      }
      const timeLimit = parseTimeLimit(problem.timeLimit);
      if (timeLimit === undefined) issues.push({ level: levelIndex, problem: problemIndex, message: `${label}: ${TIME_LIMIT_ISSUE}` });
      return {
        name: problem.name,
        smiles: problem.checking || problem.unchecked ? "" : problem.smiles ?? "",
        hint: problem.hint,
        ...(timeLimit !== undefined ? { timeLimit } : {}),
        cuts: problem.cuts,
        ...(problem.startAtom !== undefined ? { startAtom: problem.startAtom } : {})
      };
    })
  }));
  return { set: { defaultTimeLimit: BUILDER_DEFAULT_TIME_LIMIT, levels }, issues };
}
