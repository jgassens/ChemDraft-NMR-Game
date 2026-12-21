/**
 * The page's side of the Problem Setter's checks: default cuts, a tutor's cuts and taps, and Done, run off the
 * UI thread in a module Web Worker (checksWorker.ts), each within a time budget. The page never stalls:
 * - every request for a target shares one budget (CHECK_BUDGET_MS, 2 s; default cuts' retries count against
 *   it), kept by the worker itself; what does not fit comes back as a plain refusal (TOO_MANY_WAYS for default
 *   cuts, CHECK_TOO_LONG for cuts);
 * - if a worker does not answer within the budget and a grace period (one step of a check ran long), it is
 *   stopped (terminated) and the request gets that same refusal; the next request starts a new worker;
 * - requests run one at a time, in order; a newer request for the same tile replaces the older one, which
 *   resolves `{ status: "cancelled" }` at once and never delivers a result (a running one is stopped);
 * - Done (`checkSet`) is a tile of its own: a newer Done replaces an older one.
 * Where there is no Worker (a test environment), the same checks run in this thread, after a macrotask, with
 * the same budgets (but nothing can stop a running check there).
 */
import { TOTAL_CHECK_MS } from "../../mark/structuresFile";
import { CHECK_TOO_LONG, TOO_MANY_WAYS } from "./cuts";
import {
  answerChecksRequest, CHECKS_FAILED, failedAnswer, SET_CHECK_TOO_LONG,
  type ChecksAnswer, type ChecksMessage, type ChecksRequest, type ChecksWorkerMessage, type CutsReply, type DefaultCutsReply, type SetReply
} from "./checks";
import { CHECK_BUDGET_MS } from "./limits";
import type { BuilderSet } from "./writeStructuresFile";

/** The tile key Done's requests use. */
export const SET_TILE = "\u0000set";
/** Extra time a worker gets past its budget before it is stopped, ms. */
export const HARD_STOP_GRACE_MS = 1500;
/** The longest a worker may take to start, ms; one that does not is taken to have failed. */
export const WORKER_STARTUP_MS = 20_000;
/** Workers that fail (crash, or never start) before the checks give up for the page's life. Stops for time do not count. */
export const MAX_WORKER_FAILURES = 3;

/** What the client needs of a worker (a Web Worker, the in-thread stand-in, or a test's fake). */
export interface ChecksWorkerLike {
  postMessage(message: ChecksMessage): void;
  addEventListener(type: "message", listener: (event: { data: ChecksWorkerMessage }) => void): void;
  addEventListener(type: "error" | "messageerror", listener: (event: unknown) => void): void;
  terminate(): void;
}

export interface BuilderChecksOptions {
  /** Makes a worker; default: the module worker, or the in-thread stand-in where there is no Worker. */
  workerFactory?: () => ChecksWorkerLike;
  /** Each target request's budget, ms (CHECK_BUDGET_MS). */
  budgetMs?: number;
  /** Past the budget, before a worker is stopped, ms (HARD_STOP_GRACE_MS). */
  graceMs?: number;
  /** How long a worker may take to start, ms (WORKER_STARTUP_MS). */
  startupMs?: number;
}

export interface BuilderChecks {
  /** Default cuts for a tile's target. */
  defaultCuts(tile: string, smiles: string): Promise<DefaultCutsReply>;
  /** Whether exactly these cuts stand (a restored draft's). */
  checkCuts(tile: string, smiles: string, cuts: readonly number[]): Promise<CutsReply>;
  /** A tap on a bond: the cuts with it toggled, or why not. */
  toggleCut(tile: string, smiles: string, cuts: readonly number[], bond: number): Promise<CutsReply>;
  /** Done: the exact text to download, checked by the game's reader at the game's limits, or every issue. */
  checkSet(set: BuilderSet): Promise<SetReply>;
  /** Cancel a tile's queued or running request (it resolves `cancelled`). */
  cancel(tile: string): void;
  /** Cancel everything and stop the worker. */
  dispose(): void;
}

/** The module worker (bundled by the game build's Vite config as an ES module worker). */
export function createChecksWorker(): ChecksWorkerLike {
  return new Worker(new URL("./checksWorker.ts", import.meta.url), { type: "module", name: "problem-setter-checks" }) as unknown as ChecksWorkerLike;
}

/** The checks in this thread, answered after a macrotask: for environments with no Worker (tests). */
export function createInThreadChecksWorker(): ChecksWorkerLike {
  const listeners: ((event: { data: ChecksWorkerMessage }) => void)[] = [];
  let stopped = false;
  const send = (data: ChecksWorkerMessage) => setTimeout(() => {
    if (!stopped) for (const listener of [...listeners]) listener({ data });
  }, 0);
  send({ kind: "ready" });
  return {
    postMessage(message) {
      setTimeout(() => {
        if (stopped) return;
        const answer = answerChecksRequest(message.request);
        if (!stopped) for (const listener of [...listeners]) listener({ data: { kind: "answer", id: message.id, answer } });
      }, 0);
    },
    addEventListener(type: string, listener: (event: { data: ChecksWorkerMessage }) => void) {
      if (type === "message") listeners.push(listener);
    },
    terminate() {
      stopped = true;
    }
  } as ChecksWorkerLike;
}

interface Job {
  id: number;
  tile: string;
  request: ChecksRequest;
  /** How long it may run before its worker is stopped, ms. */
  hardMs: number;
  /** Its answer if the worker is stopped for time. */
  outOfTime: ChecksAnswer;
  resolve(answer: ChecksAnswer | { status: "cancelled" }): void;
}

interface WorkerState {
  instance: ChecksWorkerLike;
  ready: boolean;
  startTimer?: ReturnType<typeof setTimeout>;
}

export function createBuilderChecks(options: BuilderChecksOptions = {}): BuilderChecks {
  const budgetMs = options.budgetMs ?? CHECK_BUDGET_MS;
  const graceMs = options.graceMs ?? HARD_STOP_GRACE_MS;
  const startupMs = options.startupMs ?? WORKER_STARTUP_MS;
  const factory = options.workerFactory ?? (typeof Worker === "undefined" ? createInThreadChecksWorker : createChecksWorker);

  const queue: Job[] = [];
  let running: { job: Job; timer: ReturnType<typeof setTimeout> } | undefined;
  let worker: WorkerState | undefined;
  let failures = 0;
  let disposed = false;
  let nextId = 1;

  const stopWorker = () => {
    if (!worker) return;
    if (worker.startTimer) clearTimeout(worker.startTimer);
    try {
      worker.instance.terminate();
    } catch {
      // Already gone.
    }
    worker = undefined;
  };

  const finishRunning = (answer: ChecksAnswer | { status: "cancelled" }) => {
    if (!running) return;
    clearTimeout(running.timer);
    const { job } = running;
    running = undefined;
    job.resolve(answer);
  };

  /**
   * A worker crashed or never started: its running job fails (or, when it never started, every waiting job), and
   * after MAX_WORKER_FAILURES every later job fails at once. The next request starts a new worker.
   */
  const workerFailed = (instance: ChecksWorkerLike, message: string) => {
    if (!worker || worker.instance !== instance) return;
    const started = worker.ready;
    stopWorker();
    failures++;
    if (running) finishRunning(failedAnswer(running.job.request.kind, CHECKS_FAILED(message)));
    else if (!started) for (const job of queue.splice(0)) job.resolve(failedAnswer(job.request.kind, CHECKS_FAILED(message)));
    pump();
  };

  const startWorker = (): boolean => {
    if (worker) return true;
    if (failures >= MAX_WORKER_FAILURES) return false;
    let instance: ChecksWorkerLike;
    try {
      instance = factory();
    } catch {
      failures++;
      return startWorker();
    }
    const state: WorkerState = { instance, ready: false };
    worker = state;
    state.startTimer = setTimeout(() => workerFailed(instance, "the checks did not start in time"), startupMs);
    instance.addEventListener("message", event => {
      if (!worker || worker.instance !== instance) return;
      const data = event.data;
      if (data?.kind === "ready") {
        state.ready = true;
        if (state.startTimer) clearTimeout(state.startTimer);
        state.startTimer = undefined;
        pump();
        return;
      }
      // Only the running job's answer is delivered; anything else is stale.
      if (data?.kind === "answer" && running && running.job.id === data.id) {
        finishRunning(data.answer);
        pump();
      }
    });
    instance.addEventListener("error", () => workerFailed(instance, "the checks stopped with an error"));
    instance.addEventListener("messageerror", () => workerFailed(instance, "the checks sent an unreadable answer"));
    return true;
  };

  function pump(): void {
    if (disposed || running || queue.length === 0) return;
    if (!startWorker()) {
      // No worker can run: every waiting job fails, plainly.
      for (const job of queue.splice(0)) job.resolve(failedAnswer(job.request.kind, CHECKS_FAILED("this browser could not start them")));
      return;
    }
    if (!worker!.ready) return;
    const job = queue.shift()!;
    const instance = worker!.instance;
    const timer = setTimeout(() => {
      // Out of time: stop the worker (a new one serves the next job); this does not count as a failure.
      if (!running || running.job !== job) return;
      if (worker?.instance === instance) stopWorker();
      finishRunning(job.outOfTime);
      pump();
    }, job.hardMs);
    running = { job, timer };
    try {
      instance.postMessage({ id: job.id, request: job.request });
    } catch (error) {
      workerFailed(instance, (error as Error)?.message ?? "the request could not be sent");
    }
  }

  const cancel = (tile: string) => {
    for (let index = queue.length - 1; index >= 0; index--) {
      if (queue[index]!.tile === tile) queue.splice(index, 1)[0]!.resolve({ status: "cancelled" });
    }
    if (running && running.job.tile === tile) {
      // Its answer is no use now: stop it rather than make the newer request wait for it.
      stopWorker();
      finishRunning({ status: "cancelled" });
      pump();
    }
  };

  const submit = <Reply>(tile: string, request: ChecksRequest, hardMs: number, outOfTime: ChecksAnswer): Promise<Reply> => {
    if (disposed) return Promise.resolve({ status: "cancelled" } as Reply);
    cancel(tile);
    return new Promise<Reply>(resolve => {
      queue.push({ id: nextId++, tile, request, hardMs, outOfTime, resolve: resolve as Job["resolve"] });
      pump();
    });
  };

  const targetHardMs = budgetMs + graceMs;
  const cutsOutOfTime: ChecksAnswer = { status: "refused", reason: CHECK_TOO_LONG, timedOut: true };

  return {
    defaultCuts: (tile, smiles) =>
      submit<DefaultCutsReply>(tile, { kind: "defaultCuts", smiles, budgetMs }, targetHardMs, { status: "none", reason: TOO_MANY_WAYS, timedOut: true }),
    checkCuts: (tile, smiles, cuts) =>
      submit<CutsReply>(tile, { kind: "checkCuts", smiles, cuts: [...cuts], budgetMs }, targetHardMs, cutsOutOfTime),
    toggleCut: (tile, smiles, cuts, bond) =>
      submit<CutsReply>(tile, { kind: "toggleCut", smiles, cuts: [...cuts], bond, budgetMs }, targetHardMs, cutsOutOfTime),
    checkSet: set => {
      const problems = set.levels.reduce((sum, level) => sum + level.problems.length, 0);
      // Each problem's check (its own budget), the exact-text parse (the game's TOTAL_CHECK_MS), and the grace.
      const hardMs = budgetMs * Math.max(1, problems) + TOTAL_CHECK_MS + graceMs;
      return submit<SetReply>(SET_TILE, { kind: "checkSet", set, budgetMs }, hardMs, { status: "refused", issues: [{ message: SET_CHECK_TOO_LONG }] });
    },
    cancel,
    dispose() {
      if (disposed) return;
      for (const job of queue.splice(0)) job.resolve({ status: "cancelled" });
      finishRunning({ status: "cancelled" });
      stopWorker();
      disposed = true;
    }
  };
}
