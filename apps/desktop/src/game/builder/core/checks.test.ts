// @vitest-environment node
/**
 * The Problem Setter's checks off the UI thread (checks.ts, checksWorker.ts, checksClient.ts): they run with no DOM
 * (as in a Web Worker), every request for a target keeps one time budget (the branched 40-carbon target included),
 * a newer request for a tile cancels the older and the older never delivers, a worker that overruns is stopped,
 * and Done's exact-text parse keeps the game's own limits.
 *
 * Timing assertions bound elapsed time by the budget plus a generous margin, so a loaded runner does not fail them.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TOTAL_CHECK_MS, TOTAL_CHECK_NODES } from "../../mark/structuresFile";
import {
  answerChecksRequest, checkSetAnswer, CHECKS_FAILED, GAME_READ_LIMITS, installChecksWorker, SET_CHECK_TOO_LONG,
  type ChecksAnswer, type ChecksMessage, type ChecksWorkerMessage
} from "./checks";
import {
  createBuilderChecks, createInThreadChecksWorker, MAX_WORKER_FAILURES, type BuilderChecks, type ChecksWorkerLike
} from "./checksClient";
import {
  CHECK_TOO_LONG, checkCuts, clearCutCaches, cuttableBonds, defaultCuts, defaultCutsWithin, NOT_SINGLE, TOO_MANY_WAYS
} from "./cuts";
import { CHECK_BUDGET_MS } from "./limits";
import { canonical } from "./testSet";
import { checkBuilderSet } from "./writeStructuresFile";

/** The target that blocked the page for 10-15 s in default-cut retries before the budget. */
const BRANCHED_40 = canonical("CC(C)".repeat(12) + "CCCC");
/** Room for a loaded runner: one step of a check may run past the deadline before it looks again. */
const MARGIN_MS = 4000;

const ESTER = canonical("CCOC(C)=O");

describe("the checks worker in the game build", () => {
  it("is bundled as an ES module worker (worker.format \"es\" for every mode, the game's included)", () => {
    const config = readFileSync(resolve(process.cwd(), "apps/desktop/vite.config.ts"), "utf8");
    expect(config).toMatch(/\n  worker: \{\n    format: "es",/);
    const client = readFileSync(resolve(process.cwd(), "apps/desktop/src/game/builder/core/checksClient.ts"), "utf8");
    expect(client).toContain('new Worker(new URL("./checksWorker.ts", import.meta.url), { type: "module"');
  });
});

describe("the checks, as the worker answers them", () => {
  it("run with no DOM, as in a Web Worker", () => {
    expect(typeof (globalThis as { document?: unknown }).document).toBe("undefined");
    expect(answerChecksRequest({ kind: "defaultCuts", smiles: ESTER, budgetMs: CHECK_BUDGET_MS })).toMatchObject({ status: "cuts", adjusted: false });
  });

  it("return the branched 40-carbon target within the budget, with or without default cuts", () => {
    expect(CHECK_BUDGET_MS).toBe(2000);
    clearCutCaches();
    const started = performance.now();
    const outcome = defaultCutsWithin(BRANCHED_40);
    const elapsed = performance.now() - started;
    expect(elapsed).toBeLessThan(CHECK_BUDGET_MS + MARGIN_MS);
    if (outcome.status === "none") expect(outcome).toEqual({ status: "none", reason: TOO_MANY_WAYS, timedOut: true });
    else expect(outcome.cuts.length).toBeGreaterThan(0);
    // With a small budget it settles or gives up plainly, long before the old 10-15 s.
    clearCutCaches();
    const small = performance.now();
    const quick = defaultCutsWithin(BRANCHED_40, 100);
    expect(performance.now() - small).toBeLessThan(100 + MARGIN_MS);
    if (quick.status === "none") expect(quick).toEqual({ status: "none", reason: TOO_MANY_WAYS, timedOut: true });
    else expect(quick.cuts.length).toBeGreaterThan(0);
    // With no budget at all it gives up plainly.
    clearCutCaches();
    expect(defaultCutsWithin(BRANCHED_40, 0)).toEqual({ status: "none", reason: TOO_MANY_WAYS, timedOut: true });
  }, 30_000);

  it("refuse a tutor's cuts that cannot be checked in time, and do not keep that refusal", () => {
    clearCutCaches();
    const cuts = defaultCuts(ESTER)!.cuts;
    clearCutCaches();
    expect(checkCuts(ESTER, cuts, 0)).toEqual({ ok: false, reason: CHECK_TOO_LONG, timedOut: true });
    expect(checkCuts(ESTER, cuts)).toMatchObject({ ok: true, cuts });
    expect(answerChecksRequest({ kind: "checkCuts", smiles: ESTER, cuts, budgetMs: 0 })).toMatchObject({ status: "ok" });
  });

  it("answer a tap as the synchronous toggle does, refusals included", () => {
    const { cuts } = defaultCuts(ESTER)!;
    const pi = Array.from({ length: 6 }, (_, bond) => bond).find(bond => !cuttableBonds(ESTER).includes(bond))!;
    expect(answerChecksRequest({ kind: "toggleCut", smiles: ESTER, cuts, bond: pi, budgetMs: CHECK_BUDGET_MS })).toEqual({ status: "refused", reason: NOT_SINGLE });
    const answer = answerChecksRequest({ kind: "toggleCut", smiles: ESTER, cuts, bond: cuts[0]!, budgetMs: CHECK_BUDGET_MS });
    expect(answer).toMatchObject({ status: "ok", cuts: cuts.slice(1) });
  });

  it("keep the game's own limits for Done's exact-text parse, and refuse when they run out", () => {
    expect(TOTAL_CHECK_NODES).toBe(1_000_000);
    expect(TOTAL_CHECK_MS).toBe(1500);
    expect(GAME_READ_LIMITS).toEqual({ checkNodes: 1_000_000, checkMs: 1500 });
    const set = { levels: [{ title: "Esters", problems: [{ name: "Ethyl acetate", smiles: ESTER, cuts: defaultCuts(ESTER)!.cuts }] }] };
    const answer = answerChecksRequest({ kind: "checkSet", set, budgetMs: CHECK_BUDGET_MS });
    const direct = checkBuilderSet(set);
    expect(direct.ok).toBe(true);
    expect(answer).toMatchObject({ status: "ok", text: direct.ok ? direct.text : "" });
    expect(checkSetAnswer(set, CHECK_BUDGET_MS, { checkNodes: 1 })).toMatchObject({ status: "refused", text: expect.any(String) });
    let now = 0;
    expect(checkSetAnswer(set, CHECK_BUDGET_MS, { checkMs: TOTAL_CHECK_MS, clock: () => (now += TOTAL_CHECK_MS + 1) })).toMatchObject({ status: "refused" });
  });

  it("install on a worker scope synchronously, say ready, and answer by id", () => {
    const posted: ChecksWorkerMessage[] = [];
    let listener: ((event: { data: unknown }) => void) | undefined;
    installChecksWorker({ addEventListener: (_type, handler) => (listener = handler), postMessage: message => posted.push(message) });
    expect(posted).toEqual([{ kind: "ready" }]);
    listener!({ data: { id: 7, request: { kind: "defaultCuts", smiles: ESTER, budgetMs: CHECK_BUDGET_MS } } satisfies ChecksMessage });
    listener!({ data: "noise" });
    expect(posted).toHaveLength(2);
    expect(posted[1]).toMatchObject({ kind: "answer", id: 7, answer: { status: "cuts" } });
  });
});

/** A worker that answers only when told, and records what happens to it. */
class FakeWorker implements ChecksWorkerLike {
  readonly posted: ChecksMessage[] = [];
  terminated = false;
  private readonly listeners = new Map<string, ((event: { data: ChecksWorkerMessage }) => void)[]>();
  postMessage(message: ChecksMessage) {
    this.posted.push(message);
  }
  addEventListener(type: string, listener: (event: { data: ChecksWorkerMessage }) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  terminate() {
    this.terminated = true;
  }
  emit(type: string, data?: ChecksWorkerMessage) {
    for (const listener of this.listeners.get(type) ?? []) listener({ data: data! });
  }
  ready() {
    this.emit("message", { kind: "ready" });
  }
  answer(index: number, answer: ChecksAnswer) {
    this.emit("message", { kind: "answer", id: this.posted[index]!.id, answer });
  }
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

describe("the page's client", () => {
  let checks: BuilderChecks | undefined;
  afterEach(() => checks?.dispose());

  it("runs the checks where there is no Worker, in order, with the real chemistry", async () => {
    expect(typeof (globalThis as { Worker?: unknown }).Worker).toBe("undefined");
    checks = createBuilderChecks();
    const [ester, acetone] = await Promise.all([checks.defaultCuts("a", ESTER), checks.defaultCuts("b", canonical("CC(C)=O"))]);
    expect(ester).toMatchObject({ status: "cuts" });
    expect(acetone).toMatchObject({ status: "cuts" });
    const cuts = ester.status === "cuts" ? ester.cuts : [];
    expect(await checks.checkCuts("a", ESTER, cuts)).toMatchObject({ status: "ok", cuts });
    const set = { levels: [{ title: "One", problems: [{ name: "Ethyl acetate", smiles: ESTER, cuts }] }] };
    const done = await checks.checkSet(set);
    expect(done).toMatchObject({ status: "ok", text: expect.stringContaining("window.NMR_STRUCTURES") });
  });

  it("returns the branched 40-carbon target within its budget through the client", async () => {
    clearCutCaches();
    checks = createBuilderChecks({ workerFactory: createInThreadChecksWorker });
    const started = performance.now();
    const reply = await checks.defaultCuts("big", BRANCHED_40);
    expect(performance.now() - started).toBeLessThan(CHECK_BUDGET_MS + MARGIN_MS);
    expect(["cuts", "none"]).toContain(reply.status);
    if (reply.status === "none") expect(reply.reason).toBe(TOO_MANY_WAYS);
  }, 30_000);

  it("cancels the older request for a tile: a queued one and a running one resolve cancelled and never deliver", async () => {
    const workers: FakeWorker[] = [];
    checks = createBuilderChecks({ workerFactory: () => { const worker = new FakeWorker(); workers.push(worker); return worker; } });
    const first = checks.defaultCuts("a", ESTER);
    const other = checks.defaultCuts("b", ESTER);
    const queued = checks.defaultCuts("b", ESTER);
    // "b"'s first request was queued behind "a"'s: the newer one replaced it.
    expect(await other).toEqual({ status: "cancelled" });
    workers[0]!.ready();
    expect(workers[0]!.posted).toHaveLength(1);
    // "a" is running: a newer request for "a" stops its worker; its late answer is never delivered.
    const second = checks.defaultCuts("a", ESTER);
    expect(await first).toEqual({ status: "cancelled" });
    expect(workers[0]!.terminated).toBe(true);
    workers[0]!.answer(0, { status: "none", reason: "stale", timedOut: false });
    await tick();
    // A new worker serves what is left, in order: "b", then "a".
    expect(workers).toHaveLength(2);
    workers[1]!.ready();
    expect(workers[1]!.posted.map(message => message.request.kind)).toEqual(["defaultCuts"]);
    workers[1]!.answer(0, { status: "none", reason: "for b", timedOut: false });
    expect(await queued).toEqual({ status: "none", reason: "for b", timedOut: false });
    workers[1]!.answer(1, { status: "none", reason: "for a", timedOut: false });
    expect(await second).toEqual({ status: "none", reason: "for a", timedOut: false });
    // cancel() alone does the same.
    const third = checks.toggleCut("c", ESTER, [], 0);
    checks.cancel("c");
    expect(await third).toEqual({ status: "cancelled" });
  });

  it("stops a worker that overruns its budget, answers with the plain refusal, and carries on with a new worker", async () => {
    const workers: FakeWorker[] = [];
    checks = createBuilderChecks({ budgetMs: 30, graceMs: 30, workerFactory: () => { const worker = new FakeWorker(); workers.push(worker); return worker; } });
    const started = performance.now();
    const pending = checks.defaultCuts("a", BRANCHED_40);
    workers[0]!.ready();
    expect(await pending).toEqual({ status: "none", reason: TOO_MANY_WAYS, timedOut: true });
    expect(performance.now() - started).toBeLessThan(60 + MARGIN_MS);
    expect(workers[0]!.terminated).toBe(true);
    const cuts = checks.checkCuts("a", ESTER, [1]);
    await tick();
    workers[1]!.ready();
    expect(await cuts).toEqual({ status: "refused", reason: CHECK_TOO_LONG, timedOut: true });
    const done = checks.checkSet({ levels: [{ title: "x", problems: [{ name: "y", smiles: ESTER, cuts: [] }] }] });
    await tick();
    workers[2]!.ready();
    expect(await done).toEqual({ status: "refused", issues: [{ message: SET_CHECK_TOO_LONG }] });
  });

  it("fails a crashed worker's request plainly, and gives up after repeated crashes without hanging", async () => {
    const workers: FakeWorker[] = [];
    checks = createBuilderChecks({ workerFactory: () => { const worker = new FakeWorker(); workers.push(worker); return worker; } });
    for (let crash = 0; crash < MAX_WORKER_FAILURES; crash++) {
      const pending = checks.checkCuts("a", ESTER, []);
      await tick();
      workers.at(-1)!.ready();
      workers.at(-1)!.emit("error");
      expect(await pending).toEqual({ status: "refused", reason: CHECKS_FAILED("the checks stopped with an error"), failed: true });
    }
    expect(await checks.defaultCuts("a", ESTER)).toEqual({ status: "none", reason: CHECKS_FAILED("this browser could not start them"), timedOut: false });
    expect(workers).toHaveLength(MAX_WORKER_FAILURES);
  });

  it("treats a worker that never starts as failed", async () => {
    checks = createBuilderChecks({ startupMs: 20, workerFactory: () => new FakeWorker() });
    expect(await checks.checkCuts("a", ESTER, [])).toEqual({ status: "refused", reason: CHECKS_FAILED("the checks did not start in time"), failed: true });
  });

  it("cancels everything on dispose", async () => {
    checks = createBuilderChecks({ workerFactory: () => new FakeWorker() });
    const pending = [checks.defaultCuts("a", ESTER), checks.checkSet({ levels: [] })];
    checks.dispose();
    expect(await Promise.all(pending)).toEqual([{ status: "cancelled" }, { status: "cancelled" }]);
    expect(await checks.defaultCuts("a", ESTER)).toEqual({ status: "cancelled" });
  });
});
