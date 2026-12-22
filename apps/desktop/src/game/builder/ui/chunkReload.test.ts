import { describe, expect, it, vi } from "vitest";
import {
  CHUNK_RELOAD_KEY, CHUNK_RELOAD_WINDOW_MS, CHUNK_RETRY_DELAYS_MS, createChunkRecovery, isChunkLoadError, pageChunkRecoveryOptions
} from "./chunkReload";

const SAFARI = new TypeError("Importing a module script failed.");
const CSS = new Error("Unable to preload CSS for /assets/surface-abc.css");

function memory(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: key => data.get(key) ?? null,
    key: index => [...data.keys()][index] ?? null,
    removeItem: key => { data.delete(key); },
    setItem: (key, value) => { data.set(key, value); }
  };
}

function harness(storage: Storage | undefined = memory()) {
  const clock = { at: 1_000_000 };
  const reload = vi.fn();
  const delays: number[] = [];
  const make = (online = true) => createChunkRecovery({
    reload, storage, now: () => clock.at, online: () => online, delay: async ms => { delays.push(ms); }
  });
  return { clock, reload, delays, make, storage };
}

describe("isChunkLoadError", () => {
  it("knows each browser's failed import and Vite's failed stylesheet, and nothing else", () => {
    for (const message of [
      "Failed to fetch dynamically imported module: https://x/assets/a.js",
      "error loading dynamically imported module: https://x/assets/a.js",
      "Importing a module script failed.",
      "'text/html' is not a valid JavaScript MIME type.",
      "Unable to preload CSS for /assets/a.css"
    ]) expect(isChunkLoadError(new TypeError(message)), message).toBe(true);
    expect(isChunkLoadError(new EvalError("Refused to evaluate a string as JavaScript"))).toBe(false);
    expect(isChunkLoadError(new Error("boom"))).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
  });
});

describe("retry", () => {
  it("succeeds on the second try after the first delay", async () => {
    const { make, delays } = harness();
    const load = vi.fn().mockRejectedValueOnce(SAFARI).mockResolvedValue("surface");
    await expect(make().retry(load)).resolves.toBe("surface");
    expect(load).toHaveBeenCalledTimes(2);
    expect(delays).toEqual([CHUNK_RETRY_DELAYS_MS[0]]);
  });

  it("gives up after two retries, about 1 s and 3 s apart", async () => {
    const { make, delays } = harness();
    const load = vi.fn().mockRejectedValue(SAFARI);
    await expect(make().retry(load)).rejects.toBe(SAFARI);
    expect(load).toHaveBeenCalledTimes(3);
    expect(delays).toEqual([1000, 3000]);
  });

  it("does not retry a fault in loaded code, a failed stylesheet, or a disposed page", async () => {
    const { make } = harness();
    for (const [error, cancelled] of [[new Error("boom"), false], [CSS, false], [SAFARI, true]] as const) {
      const load = vi.fn().mockRejectedValue(error);
      await expect(make().retry(load, () => cancelled)).rejects.toBe(error);
      expect(load).toHaveBeenCalledTimes(1);
    }
  });
});

describe("reloadOnce", () => {
  it("saves, then reloads once and no more, in this page or in the reloaded one", () => {
    const { make, reload, clock } = harness();
    const order: string[] = [];
    reload.mockImplementation(() => order.push("reload"));
    const first = make();
    expect(first.reloadOnce(() => { order.push("save"); return true; })).toBe(true);
    expect(order).toEqual(["save", "reload"]);
    expect(first.reloadOnce(() => true)).toBe(false);
    clock.at += 5000;
    expect(make().reloadOnce(() => true)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("lets the guard expire after the window", () => {
    const { make, reload, clock } = harness();
    make().reloadOnce(() => true);
    clock.at += CHUNK_RELOAD_WINDOW_MS - 1;
    expect(make().reloadOnce(() => true)).toBe(false);
    clock.at += 1;
    expect(make().reloadOnce(() => true)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("never loops on a slow failure: a page that is the reload waits for its canvas before another", () => {
    const { make, reload, clock } = harness();
    make().reloadOnce(() => true);
    const reloaded = make();
    clock.at += CHUNK_RELOAD_WINDOW_MS * 3;
    expect(reloaded.reloadOnce(() => true)).toBe(false);
    reloaded.loaded();
    expect(reloaded.reloadOnce(() => true)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("does nothing without a usable guard, offline, or when the work could not be saved", () => {
    const blocked = memory();
    blocked.getItem = () => { throw new Error("SecurityError"); };
    const full = memory();
    full.setItem = () => { throw new Error("QuotaExceededError"); };
    for (const storage of [blocked, full]) {
      const { make, reload } = harness(storage);
      expect(make().reloadOnce(() => true)).toBe(false);
      expect(reload).not.toHaveBeenCalled();
    }
    const none = vi.fn();
    expect(createChunkRecovery({ reload: none, storage: undefined }).reloadOnce(() => true)).toBe(false);
    expect(none).not.toHaveBeenCalled();
    const { make, reload, storage } = harness();
    expect(make(false).reloadOnce(() => true)).toBe(false);
    expect(make().reloadOnce(() => false)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(storage!.getItem(CHUNK_RELOAD_KEY)).toBeNull();
  });
});

describe("pageChunkRecoveryOptions", () => {
  it("has no storage when reading sessionStorage throws", () => {
    const win = { get sessionStorage(): Storage { throw new Error("SecurityError"); }, navigator: { onLine: false } } as unknown as Window;
    const options = pageChunkRecoveryOptions(win);
    expect(options.storage).toBeUndefined();
    expect(options.online!()).toBe(false);
  });
});
