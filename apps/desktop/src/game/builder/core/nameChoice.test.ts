/**
 * The Problem Setter's reverse name index's choice of one name per dictionary row (scripts/build-name-index.mjs):
 * names with OPSIN's provenance only (column 5); never a column-2 name on its own, which may be a brand; and never a
 * name the README's `!` marker flags as a lookup preference ("!xanax"), from either column. The index over the real
 * dictionary is tested in scripts/build-name-index.test.ts.
 */
import { describe, expect, it } from "vitest";
// @ts-expect-error The build script is plain JavaScript with no type declarations.
import { chooseName } from "../../../../../../scripts/build-name-index.mjs";

describe("choosing a row's name", () => {
  it("never picks a lowercase trade name over a chemical name it cannot tell apart", () => {
    expect(chooseName("xanax|alprazolam", "")).toBeUndefined();
    expect(chooseName("xanax|alprazolam", "alprazolam")).toBe("Alprazolam");
  });

  it("prefers column 5's names (OPSIN understood them) over shorter column-2 aliases", () => {
    expect(chooseName("aspirin|acetylsalicylic acid", "acetylsalicylic acid")).toBe("Acetylsalicylic acid");
  });

  it("never suggests a name without chemical-name provenance: an unmarked column-2 name may be a brand", () => {
    expect(chooseName("xanax", "")).toBeUndefined();
    expect(chooseName("Niravam|U-31889|Xanax|alprazolam", "")).toBeUndefined();
    expect(chooseName("Xanax|xanax", "")).toBeUndefined();
    expect(chooseName("propane", "")).toBeUndefined();
    expect(chooseName("", "")).toBeUndefined();
  });

  it("never suggests a name the `!` marker flags (a brand or lookup preference), and never names a row from column 2 alone", () => {
    expect(chooseName("!xanax", "")).toBeUndefined();
    expect(chooseName("!xanax", "xanax")).toBeUndefined();
    expect(chooseName("!xanax|Xanax", "")).toBeUndefined();
    expect(chooseName("!propane|propyl hydride", "")).toBeUndefined();
    expect(chooseName("!oxobutane|!methyl acetone", "")).toBeUndefined();
    expect(chooseName("!oxobutane|butanone", "butanone")).toBe("Butanone");
    expect(chooseName("!oxobutane|butanone", "oxobutane|butanone")).toBe("Butanone");
  });
});
