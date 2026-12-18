/**
 * The builder's name lookup: Mark's names first, the index fetched once and only when needed, from the game's
 * own origin, refused when it is not the index, retried after a failure, and a miss left empty. The index
 * built from the real dictionary is tested in scripts/build-name-index.test.ts.
 */
import { describe, expect, it, vi } from "vitest";
import { LEVELS } from "../../mark/levels";
import {
  builtInNames, createNameLookup, fetchNameIndexText, MAX_NAME_INDEX_CHARS, NAME_INDEX_FORMAT, NAME_INDEX_URL, nameKeyOf, parseNameIndex
} from "./nameLookup";

const indexText = (entries: Record<string, unknown>) => JSON.stringify({ format: NAME_INDEX_FORMAT, entries });

describe("the name lookup", () => {
  it("names every one of Mark's sixty problems with his own name, without fetching the index", async () => {
    const load = vi.fn(async () => indexText({}));
    const lookup = createNameLookup(load);
    for (const problem of LEVELS.flatMap(level => level.problems)) expect(await lookup.lookup(problem.smiles)).toBe(problem.name);
    expect(load).not.toHaveBeenCalled();
    expect(builtInNames().size).toBe(60);
  });

  it("looks a target up in the index by its stereo-sensitive ID code, loading it once", async () => {
    const load = vi.fn(async () => indexText({ [nameKeyOf("CC(C)=O")!]: "Acetone", [nameKeyOf("CC(O)CC")!]: "2-butanol" }));
    const lookup = createNameLookup(load);
    const [a, b, c] = await Promise.all([lookup.lookup("CC(C)=O"), lookup.lookup("O=C(C)C"), lookup.lookup("C[C@H](O)CC")]);
    expect([a, b, c]).toEqual(["Acetone", "Acetone", undefined]);
    expect(await lookup.lookup("CCCCCCCCCCO")).toBeUndefined();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("treats a failed load as a miss and tries again next time; an unreadable SMILES is a miss", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(indexText({ [nameKeyOf("CC(C)=O")!]: "Acetone" }));
    const lookup = createNameLookup(load);
    expect(await lookup.lookup("CC(C)=O")).toBeUndefined();
    expect(await lookup.lookup("CC(C)=O")).toBe("Acetone");
    expect(await lookup.lookup("C1CC")).toBeUndefined();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("refuses text that is not the index, and drops entries that are not names", () => {
    expect(() => parseNameIndex("[]")).toThrow(/not the builder's name index/);
    expect(() => parseNameIndex(JSON.stringify({ format: "other", entries: {} }))).toThrow(/not the builder's name index/);
    expect(() => parseNameIndex(JSON.stringify({ format: NAME_INDEX_FORMAT }))).toThrow(/no entries/);
    expect(() => parseNameIndex(" ".repeat(MAX_NAME_INDEX_CHARS + 1))).toThrow(/larger/);
    expect([...parseNameIndex(indexText({ a: "Acetone", b: 3, c: "", d: "x".repeat(121) }))]).toEqual([["a", "Acetone"]]);
  });

  it("fetches the index from the game's own origin, and refuses an error or an oversize response", async () => {
    const ok = vi.fn(async () => new Response(indexText({}), { status: 200 }));
    expect(await fetchNameIndexText(undefined, ok as unknown as typeof fetch)).toBe(indexText({}));
    expect(ok).toHaveBeenCalledWith(NAME_INDEX_URL, { credentials: "same-origin" });
    expect(NAME_INDEX_URL.startsWith("/")).toBe(true);
    const missing = vi.fn(async () => new Response("", { status: 404 }));
    await expect(fetchNameIndexText(undefined, missing as unknown as typeof fetch)).rejects.toThrow(/HTTP 404/);
    const huge = vi.fn(async () => new Response("{}", { status: 200, headers: { "content-length": String(MAX_NAME_INDEX_CHARS + 1) } }));
    await expect(fetchNameIndexText(undefined, huge as unknown as typeof fetch)).rejects.toThrow(/larger/);
  });
});
