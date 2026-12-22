/**
 * Recovery from a code file that would not load (/builder/): a tab left open across a deploy asks for chunks the
 * new build replaced, or asks while the deploy is still spreading. The load is retried a little, then the page is
 * reloaded once to pick up the new build. The guard is a time stamp in sessionStorage: without it (or offline)
 * nothing is reloaded, and a page that is itself the reload reloads again only after its canvas has come up.
 *
 * A browser may remember a failed import() for the life of the document (the same URL fails again at once), so a
 * retry does not replace the reload.
 */
export const CHUNK_RELOAD_KEY = "chemdraft-builder-chunk-reload";
export const CHUNK_RELOAD_WINDOW_MS = 60_000;
export const CHUNK_RETRY_DELAYS_MS: readonly number[] = [1000, 3000];

/** Chrome and Edge, Firefox, Safari, then either browser given a page in place of a script. */
const SCRIPT_FAILED = /dynamically imported module|Importing a module script failed|is not a valid JavaScript MIME type|disallowed MIME type/i;
/** Vite's preload of a chunk's stylesheet. It never asks for that file again, so a retry would load without it. */
const STYLESHEET_FAILED = /Unable to preload CSS/i;

const messageOf = (error: unknown) => String((error as { message?: unknown } | null | undefined)?.message ?? "");

/** Whether `error` is a code or style file that could not be fetched (not a fault in code that did load). */
export function isChunkLoadError(error: unknown): boolean {
  return SCRIPT_FAILED.test(messageOf(error)) || STYLESHEET_FAILED.test(messageOf(error));
}

export interface ChunkRecoveryOptions {
  reload(): void;
  /** sessionStorage, or undefined when the browser denies it. */
  storage: Storage | undefined;
  now?(): number;
  delay?(ms: number): Promise<void>;
  online?(): boolean;
}

export interface ChunkRecovery {
  /** `load`, tried again after each delay while it fails to fetch a script; then its last error. */
  retry<T>(load: () => Promise<T>, cancelled?: () => boolean): Promise<T>;
  /**
   * Reload the page, unless one was made within the window. `beforeReload` saves the work; false from it (the work
   * could not be saved) leaves the page as it is. Returns whether the page is reloading.
   */
  reloadOnce(beforeReload: () => boolean): boolean;
  /** The canvas is up: a later failure is a new one. */
  loaded(): void;
  /** The tutor's own Reload button: no guard. */
  reload(): void;
}

export function createChunkRecovery(options: ChunkRecoveryOptions): ChunkRecovery {
  const { storage } = options;
  const now = options.now ?? Date.now;
  const delay = options.delay ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const recent = () => {
    try {
      const saved = storage?.getItem(CHUNK_RELOAD_KEY);
      return saved != null && Math.abs(now() - Number(saved)) < CHUNK_RELOAD_WINDOW_MS;
    } catch {
      return true; // A guard that cannot be read allows nothing.
    }
  };
  let arrivedByReload = recent();

  return {
    async retry(load, cancelled = () => false) {
      for (let attempt = 0; ; attempt++) {
        try {
          return await load();
        } catch (error) {
          const wait = CHUNK_RETRY_DELAYS_MS[attempt];
          if (wait === undefined || !SCRIPT_FAILED.test(messageOf(error)) || cancelled()) throw error;
          await delay(wait);
          if (cancelled()) throw error;
        }
      }
    },
    reloadOnce(beforeReload) {
      if (!storage || arrivedByReload || recent() || options.online?.() === false || !beforeReload()) return false;
      try {
        storage.setItem(CHUNK_RELOAD_KEY, String(now()));
      } catch {
        return false;
      }
      options.reload();
      return true;
    },
    loaded() {
      arrivedByReload = false;
    },
    reload() {
      options.reload();
    }
  };
}

/** The page's own reload, sessionStorage (reading the property may throw) and connection state. */
export function pageChunkRecoveryOptions(win: Window): ChunkRecoveryOptions {
  let storage: Storage | undefined;
  try {
    storage = win.sessionStorage ?? undefined;
  } catch {
    storage = undefined;
  }
  return { reload: () => win.location.reload(), storage, online: () => win.navigator.onLine !== false };
}
