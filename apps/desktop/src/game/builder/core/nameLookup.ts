/**
 * Name suggestions for the builder's problems. ChemDraft's native naming does not run in the browser, so a
 * target is named by its OpenChemLib ID code (stereo-sensitive):
 * 1. Mark Elliott's built-in problem names (levels.ts), so a tutor rebuilding one of his problems gets his name;
 * 2. the reverse name index built from the offline name dictionary at game-build time
 *    (scripts/build-name-index.mjs), fetched lazily, once, on the first lookup that needs it; only the builder
 *    page fetches it;
 * 3. otherwise undefined: the name box stays empty for the tutor.
 * A failed fetch is a miss, and the next lookup tries the fetch again.
 */
import * as OCL from "openchemlib";
import { LEVELS } from "../../mark/levels";

/** Where the game build puts the index (beside the builder page, same origin: the game's CSP allows only self). */
export const NAME_INDEX_URL = "/builder/name-index.json";
export const NAME_INDEX_FORMAT = "chemdraft-builder-name-index.v1";
/** The index is about 0.7 MB; anything far larger is not ours. */
export const MAX_NAME_INDEX_CHARS = 8_000_000;
/** The longest name taken from the index. */
const MAX_NAME_LENGTH = 120;

/** The ID code a target is looked up by, or undefined for an unreadable SMILES. */
export function nameKeyOf(smiles: string): string | undefined {
  try {
    return OCL.Molecule.fromSmiles(smiles).getIDCode() || undefined;
  } catch {
    return undefined;
  }
}

let levelNames: Map<string, string> | undefined;

/** Mark's built-in problem names by ID code (an ID code two of his problems share with different names is left out). */
export function builtInNames(): ReadonlyMap<string, string> {
  if (!levelNames) {
    const names = new Map<string, string>();
    const clashing = new Set<string>();
    for (const problem of LEVELS.flatMap(level => level.problems)) {
      const key = nameKeyOf(problem.smiles);
      if (!key || clashing.has(key)) continue;
      if (names.has(key) && names.get(key) !== problem.name) {
        names.delete(key);
        clashing.add(key);
      } else {
        names.set(key, problem.name);
      }
    }
    levelNames = names;
  }
  return levelNames;
}

/** The index's text read into a map; throws for text that is not the index. */
export function parseNameIndex(text: string): Map<string, string> {
  if (text.length > MAX_NAME_INDEX_CHARS) throw new Error("the name index is larger than expected");
  const data: unknown = JSON.parse(text);
  if (typeof data !== "object" || data === null || (data as { format?: unknown }).format !== NAME_INDEX_FORMAT) {
    throw new Error("this is not the builder's name index");
  }
  const entries = (data as { entries?: unknown }).entries;
  if (typeof entries !== "object" || entries === null || Array.isArray(entries)) throw new Error("the name index has no entries");
  const names = new Map<string, string>();
  for (const [key, name] of Object.entries(entries as Record<string, unknown>)) {
    if (typeof name === "string" && name.trim() !== "" && name.length <= MAX_NAME_LENGTH) names.set(key, name);
  }
  return names;
}

/** The index's text from the game's own origin (`fetchImpl` for tests). */
export async function fetchNameIndexText(url = NAME_INDEX_URL, fetchImpl: typeof fetch = fetch): Promise<string> {
  const response = await fetchImpl(url, { credentials: "same-origin" });
  if (!response.ok) throw new Error(`the name index could not be fetched (HTTP ${response.status})`);
  const length = Number(response.headers.get("content-length") ?? "0");
  if (length > MAX_NAME_INDEX_CHARS) throw new Error("the name index is larger than expected");
  return response.text();
}

export interface NameLookup {
  /** A suggested name for a target SMILES, or undefined (the box stays empty). Never rejects. */
  lookup(smiles: string): Promise<string | undefined>;
}

/** A lookup that loads the index with `loadIndexText` on first need (fetchNameIndexText by default). */
export function createNameLookup(loadIndexText: () => Promise<string> = () => fetchNameIndexText()): NameLookup {
  let index: Promise<Map<string, string>> | undefined;
  return {
    async lookup(smiles: string) {
      const key = nameKeyOf(smiles);
      if (!key) return undefined;
      const builtIn = builtInNames().get(key);
      if (builtIn) return builtIn;
      index ??= loadIndexText().then(parseNameIndex);
      try {
        return (await index).get(key);
      } catch {
        index = undefined;
        return undefined;
      }
    }
  };
}
