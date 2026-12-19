/**
 * The reverse name index's choice of one name per dictionary row (scripts/build-name-index.mjs): names with
 * positive chemical-name provenance only: column 5 (names OPSIN understood), or a column-2 name the README's
 * `!` marker says upstream preferred; never an unmarked column-2 name, which may be a brand. The index over the real dictionary is tested in
 * scripts/build-name-index.test.ts.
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

  it("names a row from column 2 only by the one name the README's `!` marker says upstream preferred", () => {
    expect(chooseName("!propane|propyl hydride", "")).toBe("Propane");
    expect(chooseName("!xanax|Xanax", "")).toBeUndefined();
    expect(chooseName("!oxobutane|!methyl acetone", "")).toBeUndefined();
    expect(chooseName("!oxobutane|butanone", "butanone")).toBe("Butanone");
  });
});
