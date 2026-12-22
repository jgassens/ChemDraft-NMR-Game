/**
 * A code file of the drawing canvas that would not load (/builder/): the load is tried again, twice. Nothing here
 * reloads the page; a canvas still missing says so, with the tutor's own Reload button (page.ts).
 * Some browsers cache a failed module fetch (Firefox before 155; WebKit for a module whose static dependency
 * failed): there the retries only delay the Reload button.
 *
 * A failed stylesheet needs more than a retry: Vite's preload never asks for that file again, so the next import()
 * would succeed without it. Each one reported (vite:preloadError) is loaded here by hand, and the canvas does not
 * come up until it is in.
 */
export const CHUNK_RETRY_DELAYS_MS: readonly number[] = [1000, 3000];

/** A rejected import() of a script, as Chrome and Edge, Firefox and Safari word it (Safari, also for a page served as one). */
const SCRIPT_FAILED = [
  /^Failed to fetch dynamically imported module: \S+$/,
  /^error loading dynamically imported module(: \S+)?$/,
  /^Importing a module script failed\.$/,
  /^'[^']*' is not a valid JavaScript MIME type\.?$/
];
/** Vite's preload of a chunk's stylesheet. */
const STYLESHEET_FAILED = /^Unable to preload CSS for (\S+)$/;

const stylesheetOf = (error: unknown) => (error instanceof Error ? STYLESHEET_FAILED.exec(error.message)?.[1] : undefined);

/** Whether `error` is a script or style file that could not be fetched (not a fault in code that did load). */
export function isChunkLoadError(error: unknown): boolean {
  if (stylesheetOf(error) !== undefined) return true;
  return error instanceof TypeError && SCRIPT_FAILED.some(pattern => pattern.test(error.message));
}

/**
 * Ask for a stylesheet again, in the failed link's place (so the rules keep their order). A link that fails stays
 * there to mark it.
 */
export function loadStylesheet(doc: Document, href: string): Promise<void> {
  const failed = [...doc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].find(link => link.getAttribute("href") === href);
  return new Promise((resolve, reject) => {
    const link = doc.createElement("link");
    link.rel = "stylesheet";
    link.crossOrigin = "";
    link.href = href;
    link.addEventListener("load", () => resolve());
    link.addEventListener("error", () => reject(new Error(`Unable to preload CSS for ${href}`)));
    if (failed) failed.replaceWith(link);
    else doc.head.append(link);
  });
}

export interface ChunkRetryOptions {
  /** Where Vite reports a failed preload: the page's window. */
  target: EventTarget;
  loadStylesheet(href: string): Promise<void>;
  /** True once the load is no longer wanted: nothing more is tried. */
  cancelled(): boolean;
  delay?(ms: number): Promise<void>;
}

/**
 * Run `load`, again after each delay while a file of it fails to load; then throw the last failure. An attempt also
 * fails when any preload was reported failed while it ran, whatever `load` answered. Any other error is thrown at
 * once. `load` should settle only when all of its imports have, so no failure of one attempt arrives after the next.
 */
export async function loadWithRetry(load: () => Promise<unknown>, options: ChunkRetryOptions): Promise<void> {
  const delay = options.delay ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  /** Stylesheets reported failed and not loaded since. */
  const missing = new Set<string>();
  let reported: unknown;
  const onPreloadError = (event: Event & { payload?: unknown }) => {
    if (!isChunkLoadError(event.payload)) return;
    reported = event.payload;
    const href = stylesheetOf(event.payload);
    if (href === undefined) return; // A script's failure also rejects its import(): Vite is left to throw it.
    missing.add(href);
    // Handled here. Vite goes on to report the preload's other failed stylesheets instead of stopping at this one.
    event.preventDefault();
  };
  options.target.addEventListener("vite:preloadError", onPreloadError);
  try {
    for (let attempt = 0; ; attempt++) {
      reported = undefined;
      try {
        const again = await Promise.allSettled([...missing].map(async href => {
          await options.loadStylesheet(href);
          missing.delete(href);
        }));
        for (const result of again) if (result.status === "rejected") throw result.reason;
        await load();
        if (reported !== undefined) throw reported;
        return;
      } catch (error) {
        const wait = CHUNK_RETRY_DELAYS_MS[attempt];
        if (wait === undefined || !isChunkLoadError(error) || options.cancelled()) throw error;
        await delay(wait);
        if (options.cancelled()) throw error;
      }
    }
  } finally {
    options.target.removeEventListener("vite:preloadError", onPreloadError);
  }
}
