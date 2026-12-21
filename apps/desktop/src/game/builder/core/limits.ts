/**
 * The Problem Setter's limits, in one place (the core's modules and the worker share them).
 */

/** The most problems one set may hold (the game reads up to 300). The page refuses a canvas with more molecules before reading it. */
export const MAX_BUILDER_PROBLEMS = 60;

/**
 * The time every chemistry request for one target shares, ms: default cuts with all their retries, a tutor's cuts, a
 * restored draft's cuts. What does not fit is refused with a plain reason, never a stall (cuts.ts, checks.ts).
 */
export const CHECK_BUDGET_MS = 2000;

/** The longest problem name, in UTF-16 code units: the Name field's maxlength, and the cut a name typed after a pasted
 *  SMILES gets (limitName). */
export const MAX_PROBLEM_NAME_LENGTH = 120;

/** `name` cut to MAX_PROBLEM_NAME_LENGTH, as the Name field cuts a longer paste (never half of a surrogate pair). */
export function limitName(name: string): string {
  if (name.length <= MAX_PROBLEM_NAME_LENGTH) return name;
  const cut = name.slice(0, MAX_PROBLEM_NAME_LENGTH);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/** The clock budgets are kept by, ms (the game's fragment check keeps its deadline by the same one). */
export const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());
