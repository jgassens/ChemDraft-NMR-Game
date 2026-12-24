// @vitest-environment node
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GAME_STARTED_EVENT } from "./startGuardSignal";

const GUARD = readFileSync(new URL("./startGuard.js", import.meta.url), "utf8");
const ORIGIN = "https://game.example";
const FLAG = "spectrumMatch.startReload.v1";
const RETRYING = "Part of the game didn't load. Trying again…";
const GIVE_UP = "Part of the game didn't load. Check your connection, then reload the page.";

type FakeStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function memoryStorage(): FakeStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, String(value)),
    removeItem: key => void data.delete(key)
  };
}

const throwing = (): FakeStorage => {
  const blocked = () => { throw new Error("SecurityError"); };
  return { getItem: blocked, setItem: blocked, removeItem: blocked };
};

type FakeFetch = (url: string, init?: RequestInit) => Promise<{ arrayBuffer: () => Promise<ArrayBuffer> }>;

/** Answers at once with an empty body, like a file that is back. */
const answering = (): FakeFetch => vi.fn(() => Promise.resolve({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) }));

/**
 * One page load: the guard's own text run in a fresh document, with a fake location, navigator, storage and fetch.
 * `page`: the guard's tag carries data-page with that value (document.currentScript); without it, it has none.
 * The body has both the game's Start Now and the Problem Setter's loading line.
 */
function load(
  storage: FakeStorage | undefined,
  { onLine = true as boolean | undefined, withBody = true, fetch = answering() as FakeFetch | undefined, page = undefined as string | undefined } = {}
) {
  const { window } = new JSDOM(
    `<!doctype html><html><head><title>t</title><script src="/start-guard.js"></script></head><body><div id="splash-screen"><button id="btn-skip-splash">Start Now</button></div>` +
      `<main id="builder-root"><p class="builder-loading">Loading the Problem Setter…</p></main></body></html>`,
    { url: `${ORIGIN}/` }
  );
  const document = window.document;
  const tag = document.querySelector("script")!;
  if (page !== undefined) tag.setAttribute("data-page", page);
  Object.defineProperty(document, "currentScript", { configurable: true, value: tag });
  if (!withBody) document.body.remove();
  const reload = vi.fn();
  const location = { href: `${ORIGIN}/`, origin: ORIGIN, reload };
  new Function("window", "document", "navigator", "location", "sessionStorage", "setTimeout", "fetch", GUARD)(
    window, document, { onLine }, location, storage, setTimeout, fetch
  );
  const fail = (tag: "script" | "link" | "img", attrs: Record<string, string>) => {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
    document.head.append(element);
    element.dispatchEvent(new window.Event("error"));
  };
  return {
    window, document, reload,
    failModule: (src = "/assets/main-a1.js") => fail("script", { type: "module", src }),
    failStyle: (href = "/assets/main-b2.css") => fail("link", { rel: "stylesheet", href }),
    fail,
    start: () => window.dispatchEvent(new window.Event(GAME_STARTED_EVENT)),
    notice: () => document.getElementById("start-guard-notice"),
    alertText: () => document.querySelector("#start-guard-notice [role=alert]")?.textContent,
    button: () => document.querySelector<HTMLButtonElement>("#start-guard-notice button"),
    skipHidden: () => document.getElementById("btn-skip-splash")!.style.display === "none",
    loadingHidden: () => document.querySelector<HTMLElement>(".builder-loading")!.style.display === "none"
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("the shipped file", () => {
  it("is one plain IIFE without imports, well under 150 lines, and listens for the started event's name", () => {
    expect(GUARD).not.toMatch(/^\s*(import|export)\b/m);
    expect(GUARD.trim()).toMatch(/^\/\*[\s\S]*?\*\/\s*\(function \(\) \{[\s\S]*\}\)\(\);$/);
    expect(GUARD.split("\n").length).toBeLessThan(150);
    expect(GUARD).toContain(JSON.stringify(GAME_STARTED_EVENT));
    expect(GUARD).toContain(JSON.stringify(FLAG));
  });
});

describe("which failures count", () => {
  it("acts on a failed module script and a failed stylesheet of this origin", () => {
    const page = load(memoryStorage());
    page.failModule();
    expect(page.alertText()).toBe(RETRYING);
    const other = load(memoryStorage());
    other.failStyle();
    expect(other.alertText()).toBe(RETRYING);
  });

  it("ignores a failed modulepreload, classic script, image, and another origin's module or stylesheet", async () => {
    const page = load(memoryStorage());
    page.fail("link", { rel: "modulepreload", href: "/assets/dep.js" });
    page.fail("script", { src: "/assets/classic.js" });
    page.fail("img", { src: "/assets/picture.png" });
    page.failModule("https://cdn.example/main.js");
    page.failStyle("https://cdn.example/main.css");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(page.notice()).toBeNull();
    expect(page.reload).not.toHaveBeenCalled();
    expect(page.skipHidden()).toBe(false);
  });

  it("ignores failures once the game has started", async () => {
    const storage = memoryStorage();
    const page = load(storage);
    page.start();
    page.failModule("/assets/drawSurface-c3.js");
    page.failStyle("/assets/drawSurface-d4.css");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(page.notice()).toBeNull();
    expect(page.reload).not.toHaveBeenCalled();
    expect(storage.data.has(FLAG)).toBe(false);
  });

  it("counts several failures in one load as one", async () => {
    const page = load(memoryStorage());
    page.failStyle();
    page.failModule();
    page.failModule("/assets/other-e5.js");
    expect(page.document.querySelectorAll("#start-guard-notice")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(page.reload).toHaveBeenCalledTimes(1);
    expect(page.skipHidden()).toBe(true);
  });
});

describe("the first failure of a load", () => {
  it("says it is trying again, sets the flag and reloads once after 3 seconds", async () => {
    const storage = memoryStorage();
    const page = load(storage);
    page.failModule();
    expect(page.alertText()).toBe(RETRYING);
    expect(page.button()).toBeNull();
    expect(storage.data.get(FLAG)).toBe("1");
    expect(page.skipHidden()).toBe(true);
    await vi.advanceTimersByTimeAsync(2_999);
    expect(page.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(page.reload).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it("asks for a reload at once when the flag is already there; Reload keeps the flag", async () => {
    const storage = memoryStorage();
    storage.setItem(FLAG, "1");
    const page = load(storage);
    page.failModule();
    expect(page.alertText()).toBe(GIVE_UP);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.reload).not.toHaveBeenCalled();
    page.button()!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.reload).toHaveBeenCalledTimes(1);
    expect(storage.data.get(FLAG)).toBe("1");
    const again = load(storage);
    again.failModule();
    expect(again.alertText()).toBe(GIVE_UP);
  });

  it("asks for a reload when the browser says it is offline, without setting the flag", async () => {
    const storage = memoryStorage();
    const page = load(storage, { onLine: false });
    page.failModule();
    expect(page.alertText()).toBe(GIVE_UP);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.reload).not.toHaveBeenCalled();
    expect(storage.data.has(FLAG)).toBe(false);
    // navigator.onLine missing is not "false".
    const unknown = load(memoryStorage(), { onLine: undefined });
    unknown.failModule();
    expect(unknown.alertText()).toBe(RETRYING);
  });

  it.each([
    ["throws", throwing()],
    ["is missing", undefined],
    ["does not read back", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }],
    ["throws on write only", { ...memoryStorage(), setItem: () => { throw new Error("QuotaExceededError"); } }]
  ] as const)("never reloads by itself when storage %s", async (_name, storage) => {
    for (let i = 0; i < 4; i++) {
      const page = load(storage as FakeStorage | undefined);
      page.failModule();
      expect(page.alertText()).toBe(GIVE_UP);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(page.reload).not.toHaveBeenCalled();
      page.start();
    }
  });
});

describe("no endless reload", () => {
  it("reloads once while the module keeps failing, then waits for the player", async () => {
    const storage = memoryStorage();
    let automatic = 0;
    for (let i = 0; i < 5; i++) {
      const page = load(storage);
      page.failModule();
      await vi.advanceTimersByTimeAsync(60_000);
      automatic += page.reload.mock.calls.length;
      page.button()?.click();
    }
    expect(automatic).toBe(1);
  });

  it("reloads once when only a stylesheet keeps failing while the game starts", async () => {
    const storage = memoryStorage();
    const first = load(storage);
    first.failStyle();
    first.start();
    expect(first.skipHidden()).toBe(false);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(first.reload).toHaveBeenCalledTimes(1);
    expect(storage.data.get(FLAG)).toBe("1");
    for (let i = 0; i < 4; i++) {
      const next = load(storage);
      next.failStyle();
      next.start();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(next.alertText()).toBe(GIVE_UP);
      expect(next.reload).not.toHaveBeenCalled();
      expect(storage.data.get(FLAG)).toBe("1");
    }
  });

  it("clears the flag only after a start in a load without failures, which allows one retry again", async () => {
    const storage = memoryStorage();
    storage.setItem(FLAG, "1");
    const clean = load(storage);
    clean.start();
    expect(storage.data.has(FLAG)).toBe(false);
    const failing = load(storage);
    failing.failModule();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(failing.reload).toHaveBeenCalledTimes(1);
  });

  it("clears no flag while storage throws, and the start does not throw", () => {
    const page = load(throwing());
    expect(() => page.start()).not.toThrow();
  });
});

describe("the notice", () => {
  it("waits for the body when the error comes before it is parsed", async () => {
    const page = load(memoryStorage(), { withBody: false });
    expect(() => page.failModule()).not.toThrow();
    expect(page.notice()).toBeNull();
    const body = page.document.createElement("body");
    body.innerHTML = `<div id="splash-screen"><button id="btn-skip-splash">Start Now</button></div>`;
    page.document.documentElement.append(body);
    page.document.dispatchEvent(new page.window.Event("DOMContentLoaded"));
    expect(page.alertText()).toBe(RETRYING);
    expect(page.skipHidden()).toBe(true);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it("is a fixed alert above the splash whose text arrives after it is in the page", async () => {
    vi.useRealTimers();
    const storage = memoryStorage();
    storage.setItem(FLAG, "1");
    const page = load(storage);
    const records: MutationRecord[] = [];
    new page.window.MutationObserver(list => records.push(...list))
      .observe(page.document.body, { childList: true, subtree: true });
    page.failModule();
    await new Promise(resolve => setTimeout(resolve, 0));
    const notice = page.notice()!;
    const alert = notice.querySelector("[role=alert]")!;
    const added = records.findIndex(record => [...record.addedNodes].includes(notice));
    const text = records.findIndex(record => record.target === alert);
    expect(added).toBeGreaterThanOrEqual(0);
    expect(text).toBeGreaterThan(added);
    expect(alert.textContent).toBe(GIVE_UP);
    expect(notice.style.position).toBe("fixed");
    expect(Number(notice.style.zIndex)).toBeGreaterThan(50);
    expect(notice.style.background).not.toBe("");
    expect(notice.style.color).not.toBe("");
  });

  it("has a real Reload button, at least 44 px high, with a visible focus ring", () => {
    const storage = memoryStorage();
    storage.setItem(FLAG, "1");
    const page = load(storage);
    page.failModule();
    const button = page.button()!;
    expect(button.tagName).toBe("BUTTON");
    expect(button.type).toBe("button");
    expect(button.textContent).toBe("Reload");
    expect(parseFloat(button.style.minHeight)).toBeGreaterThanOrEqual(44);
    button.focus();
    expect(page.document.activeElement).toBe(button);
    expect(button.style.outline).toContain("solid");
    button.blur();
    expect(button.style.outline).toBe("");
  });

  it("keeps Start Now when only a stylesheet failed", () => {
    const page = load(memoryStorage());
    page.failStyle();
    expect(page.skipHidden()).toBe(false);
  });
});

describe("asking for the start files again before a reload", () => {
  const NO_CACHE = { cache: "no-cache" };

  function withStartFiles(page: ReturnType<typeof load>) {
    page.document.head.insertAdjacentHTML("beforeend", [
      `<link rel="modulepreload" href="/assets/dep-f6.js">`,
      `<link rel="stylesheet" href="/assets/main-b2.css">`,
      `<link rel="stylesheet" href="https://cdn.example/font.css">`,
      `<link rel="icon" href="/favicon.ico">`,
      `<script type="module" src="https://cdn.example/other.js"></script>`,
      `<script src="/start-guard.js"></script>`
    ].join(""));
    return page;
  }

  const ASKED = [`${ORIGIN}/assets/dep-f6.js`, `${ORIGIN}/assets/main-b2.css`, `${ORIGIN}/assets/main-a1.js`];

  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  }

  it("asks for every start file of this origin with no-cache after the 3 seconds, then reloads", async () => {
    const fetch = answering();
    const page = withStartFiles(load(memoryStorage(), { fetch }));
    page.failModule();
    await vi.advanceTimersByTimeAsync(2_999);
    expect(fetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url).sort()).toEqual([...ASKED].sort());
    for (const [, init] of vi.mocked(fetch).mock.calls) expect(init).toEqual(NO_CACHE);
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it("does the same for the Reload button, which reads Reloading… and is disabled until the page goes", async () => {
    const storage = memoryStorage();
    storage.setItem(FLAG, "1");
    const fetch = answering();
    const page = withStartFiles(load(storage, { fetch }));
    page.failModule();
    const button = page.button()!;
    button.click();
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe("Reloading…");
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url).sort()).toEqual([...ASKED].sort());
    for (const [, init] of vi.mocked(fetch).mock.calls) expect(init).toEqual(NO_CACHE);
    await vi.advanceTimersByTimeAsync(0);
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it("does nothing on a second press", async () => {
    const storage = memoryStorage();
    storage.setItem(FLAG, "1");
    const fetch = answering();
    const page = withStartFiles(load(storage, { fetch }));
    page.failModule();
    const button = page.button()!;
    button.click();
    button.dispatchEvent(new page.window.MouseEvent("click"));
    button.disabled = false;
    button.click();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetch).toHaveBeenCalledTimes(ASKED.length);
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it("waits until every body has been read to its end", async () => {
    const bodies = [deferred<ArrayBuffer>(), deferred<ArrayBuffer>()];
    let next = 0;
    const fetch: FakeFetch = vi.fn(() => {
      const body = bodies[next++]!;
      return Promise.resolve({ arrayBuffer: () => body.promise });
    });
    const page = load(memoryStorage(), { fetch });
    page.failStyle();
    page.failModule();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(fetch).toHaveBeenCalledTimes(2);
    bodies[0]!.resolve(new ArrayBuffer(0));
    await vi.advanceTimersByTimeAsync(0);
    expect(page.reload).not.toHaveBeenCalled();
    bodies[1]!.reject(new Error("body cut off"));
    await vi.advanceTimersByTimeAsync(0);
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it("reloads after a rejected fetch as after an answer", async () => {
    const fetch: FakeFetch = vi.fn(() => Promise.reject(new TypeError("Load failed")));
    const page = load(memoryStorage(), { fetch });
    page.failModule();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["is missing", undefined],
    ["throws", (() => { throw new TypeError("blocked"); }) as unknown as FakeFetch]
  ] as const)("reloads at once when fetch %s", async (_name, fetch) => {
    const page = load(memoryStorage(), { fetch });
    page.failModule();
    await vi.advanceTimersByTimeAsync(2_999);
    expect(page.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it("reloads 8 seconds after asking when an answer hangs", async () => {
    const fetch: FakeFetch = vi.fn(() => new Promise<never>(() => {}));
    const page = load(memoryStorage(), { fetch });
    page.failModule();
    await vi.advanceTimersByTimeAsync(3_000 + 7_999);
    expect(page.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(page.reload).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it.each(["limit first", "answers first"] as const)("reloads once when both the limit and the answers come (%s)",
    async order => {
      const answer = deferred<{ arrayBuffer: () => Promise<ArrayBuffer> }>();
      const fetch: FakeFetch = vi.fn(() => answer.promise);
      const page = load(memoryStorage(), { fetch });
      page.failModule();
      await vi.advanceTimersByTimeAsync(3_000);
      const answerNow = async () => {
        answer.resolve({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) });
        await vi.advanceTimersByTimeAsync(0);
      };
      if (order === "limit first") {
        await vi.advanceTimersByTimeAsync(8_000);
        await answerNow();
      } else {
        await answerNow();
        await vi.advanceTimersByTimeAsync(8_000);
      }
      await vi.advanceTimersByTimeAsync(60_000);
      expect(page.reload).toHaveBeenCalledTimes(1);
    });
});

describe("the Problem Setter's tag (data-page=\"builder\")", () => {
  const BUILDER_FLAG = "spectrumMatch.builderStartReload.v1";
  const BUILDER_RETRYING = "Part of the Problem Setter didn't load. Trying again…";
  const BUILDER_GIVE_UP = "Part of the Problem Setter didn't load. Check your connection, then reload the page.";
  const builder = (storage: FakeStorage) => load(storage, { page: "builder" });

  it("speaks of the Problem Setter, hides its loading line (not Start Now) and reloads once under its own flag", async () => {
    const storage = memoryStorage();
    const page = builder(storage);
    page.failModule("/assets/builder-a1.js");
    expect(page.alertText()).toBe(BUILDER_RETRYING);
    expect(page.loadingHidden()).toBe(true);
    expect(page.skipHidden()).toBe(false);
    expect([...storage.data.keys()]).toEqual([BUILDER_FLAG]);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(page.reload).toHaveBeenCalledTimes(1);
    const again = builder(storage);
    again.failModule("/assets/builder-a1.js");
    expect(again.alertText()).toBe(BUILDER_GIVE_UP);
    expect(again.button()!.textContent).toBe("Reload");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(again.reload).not.toHaveBeenCalled();
  });

  it("keeps its loading line when only a stylesheet failed", () => {
    const page = builder(memoryStorage());
    page.failStyle("/assets/builder-b2.css");
    expect(page.alertText()).toBe(BUILDER_RETRYING);
    expect(page.loadingHidden()).toBe(false);
  });

  it("neither uses up nor clears the game's reload, and the game neither uses up nor clears its own", async () => {
    const storage = memoryStorage();
    const game = load(storage);
    game.failModule();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(game.reload).toHaveBeenCalledTimes(1);
    // The Problem Setter in the same tab still has its reload; a clean start of it leaves the game's flag.
    const setter = builder(storage);
    setter.failModule("/assets/builder-a1.js");
    expect(setter.alertText()).toBe(BUILDER_RETRYING);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(setter.reload).toHaveBeenCalledTimes(1);
    const cleanSetter = builder(storage);
    cleanSetter.start();
    expect(storage.data.has(BUILDER_FLAG)).toBe(false);
    expect(storage.data.get(FLAG)).toBe("1");
    const gameAgain = load(storage);
    gameAgain.failModule();
    expect(gameAgain.alertText()).toBe(GIVE_UP);
    // A clean start of the game clears only the game's flag.
    storage.setItem(BUILDER_FLAG, "1");
    load(storage).start();
    expect(storage.data.has(FLAG)).toBe(false);
    expect(storage.data.get(BUILDER_FLAG)).toBe("1");
    const setterAgain = builder(storage);
    setterAgain.failModule("/assets/builder-a1.js");
    expect(setterAgain.alertText()).toBe(BUILDER_GIVE_UP);
  });

  it.each([["no attribute", undefined], ["an unknown value", "classic"], ["an empty value", ""], ["a prototype name", "toString"]] as const)(
    "is the game's guard with %s", async (_name, value) => {
      const storage = memoryStorage();
      const page = load(storage, { page: value });
      page.failModule();
      expect(page.alertText()).toBe(RETRYING);
      expect(page.skipHidden()).toBe(true);
      expect(page.loadingHidden()).toBe(false);
      expect([...storage.data.keys()]).toEqual([FLAG]);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(page.reload).toHaveBeenCalledTimes(1);
    });

  describe("input on a started page while an automatic reload is pending", () => {
    type Input = "pointerdown" | "keydown" | "paste" | "drop" | "input" | "click";
    const INPUTS: Input[] = ["pointerdown", "keydown", "paste", "drop", "input", "click"];

    /** Dispatches the input on the body; returns whether the page's own bubbling listener saw it, not cancelled. */
    function input(page: ReturnType<typeof load>, type: Input) {
      const target = page.document.getElementById("builder-root")!;
      let seen = false;
      page.document.body.addEventListener(type, event => { seen = !event.defaultPrevented; }, { once: true });
      const event = type === "keydown"
        ? new page.window.KeyboardEvent(type, { key: "C", bubbles: true, cancelable: true })
        : new page.window.Event(type, { bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return seen;
    }

    it.each(INPUTS)("%s calls the reload off for good, shows Reload once, and reaches the page", async type => {
      const page = builder(memoryStorage());
      page.failStyle("/assets/builder-b2.css");
      page.start();
      expect(input(page, type)).toBe(true);
      expect(page.document.querySelectorAll("#start-guard-notice")).toHaveLength(1);
      expect(page.alertText()).toBe(BUILDER_GIVE_UP);
      expect(page.button()!.textContent).toBe("Reload");
      for (const other of INPUTS) expect(input(page, other)).toBe(true);
      expect(page.document.querySelectorAll("#start-guard-notice")).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(page.reload).not.toHaveBeenCalled();
    });

    it("changes nothing before the start: the reload goes ahead", async () => {
      const page = builder(memoryStorage());
      page.failStyle("/assets/builder-b2.css");
      for (const type of INPUTS) expect(input(page, type)).toBe(true);
      expect(page.alertText()).toBe(BUILDER_RETRYING);
      page.start();
      await vi.advanceTimersByTimeAsync(3_000);
      expect(page.reload).toHaveBeenCalledTimes(1);
    });

    it("calls it off after the files were asked for, before they settled and before the 8 second limit", async () => {
      const fetch: FakeFetch = vi.fn(() => new Promise<never>(() => {}));
      const page = load(memoryStorage(), { page: "builder", fetch });
      page.failStyle("/assets/builder-b2.css");
      page.start();
      await vi.advanceTimersByTimeAsync(3_000 + 4_000);
      expect(fetch).toHaveBeenCalled();
      expect(page.alertText()).toBe(BUILDER_RETRYING);
      input(page, "keydown");
      expect(page.alertText()).toBe(BUILDER_GIVE_UP);
      expect(page.document.querySelectorAll("#start-guard-notice")).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(page.reload).not.toHaveBeenCalled();
    });

    it("lets the reload go ahead on a started page without input", async () => {
      const page = builder(memoryStorage());
      page.failStyle("/assets/builder-b2.css");
      page.start();
      await vi.advanceTimersByTimeAsync(3_000);
      expect(page.reload).toHaveBeenCalledTimes(1);
    });

    it("leaves the game page's reload alone", async () => {
      const page = load(memoryStorage());
      page.failStyle();
      page.start();
      for (const type of INPUTS) expect(input(page, type)).toBe(true);
      expect(page.alertText()).toBe(RETRYING);
      expect(page.button()).toBeNull();
      await vi.advanceTimersByTimeAsync(3_000);
      expect(page.reload).toHaveBeenCalledTimes(1);
    });

    it("still reloads from the Reload button after the reload was called off, also while files were being asked for", async () => {
      for (const wait of [0, 3_000]) {
        const fetch = vi.fn(answering());
        const hanging = wait > 0;
        const page = load(memoryStorage(), {
          page: "builder",
          fetch: hanging ? vi.fn(() => new Promise<never>(() => {})) : fetch
        });
        page.failStyle("/assets/builder-b2.css");
        page.start();
        await vi.advanceTimersByTimeAsync(wait);
        input(page, "pointerdown");
        await vi.advanceTimersByTimeAsync(60_000);
        expect(page.reload).not.toHaveBeenCalled();
        const button = page.button()!;
        button.click();
        expect(button.textContent).toBe("Reloading…");
        await vi.advanceTimersByTimeAsync(hanging ? 8_000 : 0);
        expect(page.reload).toHaveBeenCalledTimes(1);
      }
    });
  });

  it("reads the attribute from document.currentScript while it runs in a real page", () => {
    vi.useRealTimers();
    const run = (attribute: string) => {
      const dom = new JSDOM(
        `<!doctype html><html><head><title>t</title><script ${attribute}>${GUARD}</script></head><body><p class="builder-loading">Loading</p></body></html>`,
        { url: `${ORIGIN}/builder/`, runScripts: "dangerously" }
      );
      const script = dom.window.document.createElement("script");
      script.type = "module";
      script.src = "/assets/builder-a1.js";
      dom.window.document.head.append(script);
      script.dispatchEvent(new dom.window.Event("error"));
      const result = {
        text: dom.window.document.querySelector("#start-guard-notice [role=alert]")?.textContent,
        keys: Object.keys(dom.window.sessionStorage)
      };
      dom.window.close();
      return result;
    };
    expect(run(`data-page="builder"`)).toEqual({ text: BUILDER_RETRYING, keys: [BUILDER_FLAG] });
    expect(run("")).toEqual({ text: RETRYING, keys: [FLAG] });
  });
});
