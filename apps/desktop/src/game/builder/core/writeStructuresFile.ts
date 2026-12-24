/**
 * Writing the Problem Setter's problem set as a structures.js in the v17 format the game reads, and the guarantee
 * of plan decision 4: before a download, the exact text about to be downloaded is parsed by the game's own
 * reader (parseStructuresFile) at the game's own limits, and the download is allowed only when that reading
 * has no notices, drops no entry, defers no check for lack of time, and gives back every problem as written,
 * each positively buildable from its fragments (the faithful check, cuts.ts, and the reader's own check).
 *
 * The set is at most MAX_BUILDER_PROBLEMS problems (the game reads up to 300); the reader shares a 1.5 s
 * budget across a file, and a set of that size must parse in well under a third of it.
 *
 * The file:
 *
 *     // header comment
 *     window.NMR_STRUCTURES = { "defaultTimeLimit": 25, "levels": [ { "title", "problems": [ { "name",
 *       "smiles", "hint", "timeLimit", "fragments": [ { "name", "smiles", "formula", "openValencies" } ] } ] } ] };
 *
 * as indented JSON. Text fields are trimmed and escaped by JSON.stringify, Unicode kept. A fragment's
 * `formula` and `openValencies` come from its read-back template (templateFromSmiles), so the reader's
 * declared-versus-actual check always agrees. The Start here fragment (the chosen atom's piece, or the heaviest
 * by default) is written first: the game suggests a loaded list's first fragment.
 */
import { NODE_BUDGET } from "../../mark/fragmentCheck";
import { OPEN_VALENCE } from "../../mark/fragments";
import { parseStructuresFile, type ReadLimits, type StructuresBank } from "../../mark/structuresFile";
import { faithfulCheck, fragmentsStartingAtAtom, type BuilderFragments } from "./cuts";
import { CHECK_BUDGET_MS, MAX_BUILDER_PROBLEMS, now } from "./limits";
import { builderTargetRefusal } from "./readMolecule";

export { MAX_BUILDER_PROBLEMS };
/** The default time limit, seconds (the game's own default). */
export const BUILDER_DEFAULT_TIME_LIMIT = 25;

export interface BuilderProblem {
  name: string;
  /** The builder's canonical target SMILES (readMolecule.ts). */
  smiles: string;
  hint?: string;
  /** Seconds; positive and finite. Absent: the set's default. */
  timeLimit?: number;
  /** Cut bond indices (cuts.ts). */
  cuts: readonly number[];
  /** The target atom whose containing piece is written first; absent uses the heaviest piece. */
  startAtom?: number;
}

export interface BuilderLevel {
  title: string;
  problems: readonly BuilderProblem[];
}

export interface BuilderSet {
  /** Seconds; BUILDER_DEFAULT_TIME_LIMIT when absent. */
  defaultTimeLimit?: number;
  levels: readonly BuilderLevel[];
}

export interface BuilderSetIssue {
  /** 0-based level index, or undefined for the whole set. */
  level?: number;
  /** 0-based problem index within the level. */
  problem?: number;
  message: string;
}

export class BuilderSetError extends Error {
  readonly issues: readonly BuilderSetIssue[];
  constructor(issues: readonly BuilderSetIssue[]) {
    super(issues.map(issue => issue.message).join(" "));
    this.name = "BuilderSetError";
    this.issues = issues;
  }
}

export const FILE_HEADER = [
  "// A problem set for NMR Match, made with its Problem Setter.",
  "// To play it in the game, open Options (the gear) and press Load structures.js, or, on your own hosted copy of the game,",
  "// save it as structures.js beside the game's index.html."
].join("\n");

const positiveSeconds = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

/**
 * What is wrong with a set before anything is written (an empty list when nothing is). Each problem's faithful
 * check gets `budgetMs` of its own (CHECK_BUDGET_MS); one that does not fit is an issue, never a stall.
 */
export function builderSetIssues(set: BuilderSet, budgetMs = CHECK_BUDGET_MS): BuilderSetIssue[] {
  const issues: BuilderSetIssue[] = [];
  const total = set.levels.reduce((sum, level) => sum + level.problems.length, 0);
  if (set.defaultTimeLimit !== undefined && !positiveSeconds(set.defaultTimeLimit)) {
    issues.push({ message: "The default time limit must be a positive number of seconds." });
  }
  if (set.levels.length === 0 || total === 0) issues.push({ message: "The set has no problems." });
  if (total > MAX_BUILDER_PROBLEMS) issues.push({ message: `The set has ${total} problems; the builder makes sets of at most ${MAX_BUILDER_PROBLEMS}.` });
  set.levels.forEach((level, levelIndex) => {
    const title = level.title.trim();
    if (title === "") issues.push({ level: levelIndex, message: `Level ${levelIndex + 1} has no title.` });
    if (level.problems.length === 0) issues.push({ level: levelIndex, message: `Level ${levelIndex + 1}${title ? ` (${title})` : ""} has no problems: add one or remove the level.` });
    level.problems.forEach((problem, problemIndex) => {
      const where = `Level ${levelIndex + 1}, problem ${problemIndex + 1}${problem.name.trim() ? ` (${problem.name.trim()})` : ""}`;
      const add = (message: string) => issues.push({ level: levelIndex, problem: problemIndex, message: `${where}: ${message}` });
      if (problem.name.trim() === "") add("it has no name.");
      if (problem.timeLimit !== undefined && !positiveSeconds(problem.timeLimit)) add("its time limit must be a positive number of seconds.");
      const refusal = builderTargetRefusal(problem.smiles);
      if (refusal) {
        add(refusal);
        return;
      }
      const check = faithfulCheck(problem.smiles, problem.cuts, NODE_BUDGET, now() + budgetMs);
      if (!check.ok && check.timedOut) add("checking its cuts took too long. Cut fewer bonds, or cut them elsewhere.");
      else if (!check.ok) add(`its cuts do not give fragments the game can join (${check.failures.join("; ")}).`);
    });
  });
  return issues;
}

/** One fragment as written: its generator-style name, SMILES, and the read-back formula and open valences. */
function fragmentEntries(fragments: BuilderFragments, startAtom?: number) {
  const ordered = fragmentsStartingAtAtom(fragments, startAtom);
  return ordered.readBack.map((back, index) => {
    const openValencies = back.atoms.filter(atom => atom.element === OPEN_VALENCE).length;
    return {
      name: `${back.formula} (${openValencies} open valenc${openValencies === 1 ? "y" : "ies"})`,
      smiles: ordered.templates[index]!.smiles,
      formula: back.formula,
      openValencies
    };
  });
}

/** The structures.js text of a set. Throws a BuilderSetError when builderSetIssues finds anything. */
export function writeStructuresFile(set: BuilderSet, budgetMs = CHECK_BUDGET_MS): string {
  const issues = builderSetIssues(set, budgetMs);
  if (issues.length > 0) throw new BuilderSetError(issues);
  const defaultTimeLimit = set.defaultTimeLimit ?? BUILDER_DEFAULT_TIME_LIMIT;
  const data = {
    defaultTimeLimit,
    levels: set.levels.map(level => ({
      title: level.title.trim(),
      problems: level.problems.map(problem => {
        // Passed in builderSetIssues, so cached; the deadline only guards an evicted entry.
        const check = faithfulCheck(problem.smiles, problem.cuts, NODE_BUDGET, now() + budgetMs);
        if (!check.ok) throw new BuilderSetError([{ message: check.failures.join("; ") }]);
        return {
          name: problem.name.trim(),
          smiles: problem.smiles,
          hint: (problem.hint ?? "").trim(),
          timeLimit: problem.timeLimit ?? defaultTimeLimit,
          fragments: fragmentEntries(check.fragments, problem.startAtom)
        };
      })
    }))
  };
  return `${FILE_HEADER}\nwindow.NMR_STRUCTURES = ${JSON.stringify(data, null, 2)};\n`;
}

export type BuilderSetCheck =
  | { ok: true; text: string; bank: StructuresBank; parseMs: number }
  | { ok: false; issues: BuilderSetIssue[]; text?: string };

/**
 * Plan decision 4: write the set, then parse that exact text with the game's reader at the game's limits
 * (`limits` is for tests only: the default is the game's own, TOTAL_CHECK_NODES 1,000,000 and TOTAL_CHECK_MS
 * 1500 shared across the file), and pass it only when the reading has zero notices and gives back every
 * level and problem exactly as written: names, targets, hints, time limits and fragments, with no fragment
 * error, no target left unread and no check deferred.
 */
export function checkBuilderSet(
  set: BuilderSet, limits: ReadLimits = {}, clock: () => number = () => performance.now(), budgetMs = CHECK_BUDGET_MS
): BuilderSetCheck {
  let text: string;
  try {
    text = writeStructuresFile(set, budgetMs);
  } catch (error) {
    if (error instanceof BuilderSetError) return { ok: false, issues: [...error.issues] };
    return { ok: false, issues: [{ message: (error as Error).message }] };
  }
  const start = clock();
  let bank: StructuresBank;
  try {
    bank = parseStructuresFile(text, limits);
  } catch (error) {
    return { ok: false, text, issues: [{ message: `The game cannot read the file: ${(error as Error).message}` }] };
  }
  const parseMs = clock() - start;
  const issues: BuilderSetIssue[] = bank.notices.map(notice => ({ message: `The game would say: ${notice}` }));
  const written = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf(";"))) as {
    defaultTimeLimit: number;
    levels: { title: string; problems: { name: string; smiles: string; hint: string; timeLimit: number; fragments: { smiles: string; formula: string; openValencies: number }[] }[] }[];
  };
  if (bank.defaultTimeSec !== written.defaultTimeLimit) issues.push({ message: "The game reads another default time limit than the one written." });
  if (bank.levels.length !== written.levels.length) issues.push({ message: `The game reads ${bank.levels.length} levels of the ${written.levels.length} written.` });
  written.levels.forEach((level, levelIndex) => {
    const read = bank.levels[levelIndex];
    if (!read) return;
    if (read.title !== level.title) issues.push({ level: levelIndex, message: `Level ${levelIndex + 1}: the game reads another title.` });
    if (read.problems.length !== level.problems.length) {
      issues.push({ level: levelIndex, message: `Level ${levelIndex + 1}: the game reads ${read.problems.length} problems of the ${level.problems.length} written.` });
    }
    level.problems.forEach((problem, problemIndex) => {
      const got = read.problems[problemIndex];
      const add = (message: string) => issues.push({ level: levelIndex, problem: problemIndex, message: `Level ${levelIndex + 1}, problem ${problemIndex + 1} (${problem.name}): ${message}` });
      if (!got) return;
      if (got.name !== problem.name || got.smiles !== problem.smiles || got.hint !== problem.hint || got.timeLimit !== problem.timeLimit) {
        add("the game reads it differently from what was written.");
      }
      if (got.fragmentsError) add(`the game would play it in Draw mode only (${got.fragmentsError}).`);
      if (got.targetUnchecked || got.targetRefusal) add("the game could not read its target in time.");
      const fragments = got.fragments ?? [];
      if (fragments.length !== problem.fragments.length || fragments.some((fragment, index) => fragment.smiles !== problem.fragments[index].smiles)) {
        add("the game reads other fragments than the ones written.");
      }
    });
  });
  return issues.length > 0 ? { ok: false, text, issues } : { ok: true, text, bank, parseMs };
}
