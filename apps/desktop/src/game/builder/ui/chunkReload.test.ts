// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { CHUNK_RETRY_DELAYS_MS, isChunkLoadError, loadStylesheet, loadWithRetry, type ChunkRetryOptions } from "./chunkReload";

const SAFARI = new TypeError("Importing a module script failed.");
const CSS = new Error("Unable to preload CSS for /assets/surface-abc.css");
const OTHER_CSS = new Error("Unable to preload CSS for /assets/MainWindow-def.css");

function harness(options: Partial<ChunkRetryOptions> = {}) {
  const target = new EventTarget();
  const delays: number[] = [];
  const styles: string[] = [];
  const report = (payload: unknown) => {
    const event = Object.assign(new Event("vite:preloadError", { cancelable: true }), { payload });
    target.dispatchEvent(event);
    return event;
  };
  const run = (load: () => Promise<unknown>) => loadWithRetry(load, {
    target,
    cancelled: () => false,
    delay: async ms => { delays.push(ms); },
    loadStylesheet: async href => { styles.push(href); },
    ...options
  });
  return { target, delays, styles, report, run };
}

describe("isChunkLoadError", () => {
  it("knows each browser's failed import and Vite's failed stylesheet", () => {
    for (const message of [
      "Failed to fetch dynamically imported module: https://x/assets/a.js",
      "error loading dynamically imported module: https://x/assets/a.js",
      "Importing a module script failed.",
      "'text/html' is not a valid JavaScript MIME type."
    ]) expect(isChunkLoadError(new TypeError(message)), message).toBe(true);
    expect(isChunkLoadError(CSS)).toBe(true);
  });

  it("takes no runtime error for one, whatever its text mentions", () => {
    for (const error of [
      new ReferenceError("Failed to fetch dynamically imported module: https://x/assets/a.js"),
      new ReferenceError("dynamically imported module is not defined"),
      new TypeError("Cannot read properties of undefined (reading 'dynamically imported module')"),
      new Error("Importing a module script failed."),
      new Error("boom: Unable to preload CSS for /a.css"),
      new EvalError("Refused to evaluate a string as JavaScript"),
      { message: "Importing a module script failed." },
      undefined
    ]) expect(isChunkLoadError(error), String((error as Error | undefined)?.message)).toBe(false);
  });
});

describe("loadWithRetry", () => {
  it("succeeds on the second try after the first delay", async () => {
    const { run, delays } = harness();
    const load = vi.fn().mockRejectedValueOnce(SAFARI).mockResolvedValue(undefined);
    await run(load);
    expect(load).toHaveBeenCalledTimes(2);
    expect(delays).toEqual([CHUNK_RETRY_DELAYS_MS[0]]);
  });

  it("gives up after two retries, about 1 s and 3 s apart", async () => {
    const { run, delays } = harness();
    const load = vi.fn().mockRejectedValue(SAFARI);
    await expect(run(load)).rejects.toBe(SAFARI);
    expect(load).toHaveBeenCalledTimes(3);
    expect(delays).toEqual([1000, 3000]);
  });

  it("throws any other error at once, also when a preload failed in the same attempt", async () => {
    const { run, report, delays } = harness();
    const fault = new ReferenceError("x is not defined");
    const load = vi.fn(async () => { report(CSS); throw fault; });
    await expect(run(load)).rejects.toBe(fault);
    expect(load).toHaveBeenCalledTimes(1);
    expect(delays).toEqual([]);
  });

  it("fails an attempt whose stylesheet failed though its imports answered, and loads that file by hand", async () => {
    const { run, report, styles, delays } = harness();
    const order: string[] = [];
    const load = vi.fn(async () => {
      order.push(`load after ${styles.length}`);
      if (load.mock.calls.length === 1) {
        report(CSS);
        report(OTHER_CSS);
      }
    });
    await run(load);
    expect(order).toEqual(["load after 0", "load after 2"]);
    expect(styles).toEqual(["/assets/surface-abc.css", "/assets/MainWindow-def.css"]);
    expect(delays).toEqual([1000]);
  });

  it("counts a stylesheet failure reported after the attempt was already rejected", async () => {
    const styles: string[] = [];
    let report!: (payload: unknown) => Event;
    const h = harness({
      // The late report arrives while the retry waits.
      delay: async () => { report(CSS); },
      loadStylesheet: async href => { styles.push(href); }
    });
    report = h.report;
    const load = vi.fn().mockRejectedValueOnce(SAFARI).mockResolvedValue(undefined);
    await h.run(load);
    expect(styles).toEqual(["/assets/surface-abc.css"]);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("fails a retry during which an earlier attempt's stylesheet failure arrives", async () => {
    const { run, report, styles } = harness();
    const load = vi.fn(async () => {
      if (load.mock.calls.length === 1) throw SAFARI;
      if (load.mock.calls.length === 2) report(CSS);
    });
    await run(load);
    expect(load).toHaveBeenCalledTimes(3);
    expect(styles).toEqual(["/assets/surface-abc.css"]);
  });

  it("never succeeds while the stylesheet keeps failing", async () => {
    const loadStyle = vi.fn().mockRejectedValue(CSS);
    const { run, report, delays } = harness({ loadStylesheet: loadStyle });
    const load = vi.fn(async () => { report(CSS); });
    await expect(run(load)).rejects.toBe(CSS);
    expect(delays).toEqual([1000, 3000]);
    expect(loadStyle).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("calls preventDefault only for the stylesheets it loads itself, and stops listening afterwards", async () => {
    const { run, report } = harness();
    const events: Event[] = [];
    await run(async () => {
      if (events.length) return;
      events.push(report(CSS), report(SAFARI), report(new EvalError("refused")));
    });
    expect(events.map(event => event.defaultPrevented)).toEqual([true, false, false]);
    expect(report(CSS).defaultPrevented).toBe(false);
  });

  it("tries nothing more once cancelled, before or during the wait", async () => {
    const load = vi.fn().mockRejectedValue(SAFARI);
    const before = harness({ cancelled: () => true });
    await expect(before.run(load)).rejects.toBe(SAFARI);
    expect(before.delays).toEqual([]);
    let cancelled = false;
    const during = harness({ cancelled: () => cancelled, delay: async () => { cancelled = true; } });
    await expect(during.run(load)).rejects.toBe(SAFARI);
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("loadStylesheet", () => {
  it("asks again in the failed link's place, and says when it fails", async () => {
    const href = "/assets/surface-abc.css";
    document.head.innerHTML = `<link rel="stylesheet" href="${href}"><style></style>`;
    const current = () => document.head.querySelector("link")!;
    const original = current();
    const first = loadStylesheet(document, href);
    const second = current();
    expect(second).not.toBe(original);
    second.dispatchEvent(new Event("error"));
    await expect(first).rejects.toSatisfy(isChunkLoadError);
    const again = loadStylesheet(document, href);
    current().dispatchEvent(new Event("load"));
    await expect(again).resolves.toBeUndefined();
    expect(document.head.querySelectorAll("link")).toHaveLength(1);
    expect(document.head.firstElementChild).toBe(current());
    document.head.innerHTML = "";
  });
});
