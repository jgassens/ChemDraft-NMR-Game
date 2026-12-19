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

/** The clock budgets are kept by, ms (the game's fragment check keeps its deadline by the same one). */
export const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());
