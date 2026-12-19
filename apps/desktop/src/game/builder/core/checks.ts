/**
 * The Problem Setter's chemistry checks, as the worker runs them (checksWorker.ts boots it; checksClient.ts is
 * the page's side). Each request is answered synchronously inside the worker, within its time budget:
 * - default cuts for a target (cuts.ts defaultCutsWithin: every check and retry share one budget);
 * - a tutor's cuts (checkCuts) or a tap (toggleCut), within one budget;
 * - Done: the whole set written and its exact text parsed by the game's own reader at the game's own limits
 *   (GAME_READ_LIMITS: TOTAL_CHECK_NODES 1,000,000 and TOTAL_CHECK_MS 1500, shared across the file), each
 *   problem's faithful check within its own budget (writeStructuresFile.ts checkBuilderSet).
 * Nothing here touches the DOM, so it runs in a module Web Worker.
 */
import { TOTAL_CHECK_MS, TOTAL_CHECK_NODES, type ReadLimits } from "../../mark/structuresFile";
import { checkCuts, defaultCutsWithin, toggleCut, type BuilderFragments, type DefaultCutsOutcome } from "./cuts";
import { checkBuilderSet, type BuilderSet, type BuilderSetIssue } from "./writeStructuresFile";

/** The game's own read limits for Done's exact-text parse (structuresFile.ts), stated, not defaulted. */
export const GAME_READ_LIMITS: Readonly<Required<Pick<ReadLimits, "checkNodes" | "checkMs">>> = Object.freeze({
  checkNodes: TOTAL_CHECK_NODES,
  checkMs: TOTAL_CHECK_MS
});

export type ChecksRequest =
  | { kind: "defaultCuts"; smiles: string; budgetMs: number }
  | { kind: "checkCuts"; smiles: string; cuts: number[]; budgetMs: number }
  | { kind: "toggleCut"; smiles: string; cuts: number[]; bond: number; budgetMs: number }
  /** `budgetMs` is each problem's own faithful-check budget; the parse keeps the game's limits. */
  | { kind: "checkSet"; set: BuilderSet; budgetMs: number };

/** A request that a newer one for the same tile replaced, or that was cancelled: its result is never delivered. */
export interface Cancelled {
  status: "cancelled";
}

/** Default cuts: `cuts`, or `none` with a plain reason (TOO_MANY_WAYS when the budget ran out: the tile starts uncut). */
export type DefaultCutsReply = DefaultCutsOutcome | Cancelled;

/**
 * A tutor's cuts or a tap: `ok` with the cuts as they stand, or `refused` with the reason to show. A refusal that
 * is not about the cuts at all says so: `timedOut` (CHECK_TOO_LONG: out of time) or `failed` (CHECKS_FAILED: the
 * check could not run). Only a refusal with neither is a verdict on the cuts.
 */
export type CutsReply =
  | { status: "ok"; cuts: number[]; fragments: BuilderFragments }
  | { status: "refused"; reason: string; timedOut?: true; failed?: true }
  | Cancelled;

/** Done: `ok` with the exact text to download and the parse time, or `refused` with every issue (and the text when one was written). */
export type SetReply =
  | { status: "ok"; text: string; parseMs: number }
  | { status: "refused"; issues: BuilderSetIssue[]; text?: string }
  | Cancelled;

export type ChecksAnswer = Exclude<DefaultCutsReply | CutsReply | SetReply, Cancelled>;

/** Why a request could not run at all (a crash in the check, a worker that would not start). */
export const CHECKS_FAILED = (message: string) => `The check could not run (${message}). Reload the page and try again.`;

/** Done's own answer when the worker had to be stopped. */
export const SET_CHECK_TOO_LONG = "Checking the set took too long. Remove a problem or cut fewer bonds, then try again.";

/** Done (the exact-text guarantee of plan decision 4) at the game's limits; `limits` is for tests only. */
export function checkSetAnswer(set: BuilderSet, budgetMs: number, limits: ReadLimits = GAME_READ_LIMITS): Exclude<SetReply, Cancelled> {
  const check = checkBuilderSet(set, limits, undefined, budgetMs);
  return check.ok ? { status: "ok", text: check.text, parseMs: check.parseMs } : { status: "refused", issues: check.issues, ...(check.text !== undefined ? { text: check.text } : {}) };
}

/** The answer to one request when it fails outright (a thrown error), shaped like its kind's answers. */
export function failedAnswer(kind: ChecksRequest["kind"], reason: string): ChecksAnswer {
  if (kind === "defaultCuts") return { status: "none", reason, timedOut: false };
  if (kind === "checkSet") return { status: "refused", issues: [{ message: reason }] };
  return { status: "refused", reason, failed: true };
}

/** Answer one request, synchronously, within its budget. Never throws. */
export function answerChecksRequest(request: ChecksRequest): ChecksAnswer {
  try {
    switch (request.kind) {
      case "defaultCuts":
        return defaultCutsWithin(request.smiles, request.budgetMs);
      case "checkCuts":
      case "toggleCut": {
        const result = request.kind === "checkCuts"
          ? checkCuts(request.smiles, request.cuts, request.budgetMs)
          : toggleCut(request.smiles, request.cuts, request.bond, request.budgetMs);
        if (result.ok) return { status: "ok", cuts: result.cuts, fragments: result.fragments };
        return { status: "refused", reason: result.reason, ...(result.timedOut ? { timedOut: true as const } : {}) };
      }
      case "checkSet":
        return checkSetAnswer(request.set, request.budgetMs);
      default:
        return failedAnswer("checkCuts", CHECKS_FAILED("unknown request"));
    }
  } catch (error) {
    return failedAnswer(request.kind, CHECKS_FAILED((error as Error)?.message ?? String(error)));
  }
}

/** Client → worker. */
export interface ChecksMessage {
  id: number;
  request: ChecksRequest;
}

/** Worker → client: `ready` once its listener is installed, then one `answer` per message. */
export type ChecksWorkerMessage = { kind: "ready" } | { kind: "answer"; id: number; answer: ChecksAnswer };

/** What a worker global scope offers (a DedicatedWorkerGlobalScope, or a test's stand-in). */
export interface ChecksWorkerScope {
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  postMessage(message: ChecksWorkerMessage): void;
}

/** Install the request handler on a worker scope, synchronously (no message is lost), then say `ready`. */
export function installChecksWorker(scope: ChecksWorkerScope): void {
  scope.addEventListener("message", event => {
    const message = event.data as Partial<ChecksMessage> | undefined;
    if (!message || typeof message.id !== "number" || !message.request) return;
    scope.postMessage({ kind: "answer", id: message.id, answer: answerChecksRequest(message.request) });
  });
  scope.postMessage({ kind: "ready" });
}
