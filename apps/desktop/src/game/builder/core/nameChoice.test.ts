/**
 * The reverse name index's choice of one name per dictionary row (scripts/build-name-index.mjs): names with
 * verified chemical-name provenance (column 5, names OPSIN understood) first, and no name when column 2's
 * aliases cannot be told apart from a brand name. The index over the real dictionary is tested in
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

  it("names a row from column 2 alone only when one candidate is left once capitalised spellings (brands) are set aside", () => {
    expect(chooseName("Niravam|U-31889|Xanax|alprazolam", "")).toBe("Alprazolam");
    expect(chooseName("Xanax|xanax", "")).toBeUndefined();
    expect(chooseName("propane", "")).toBe("Propane");
  });
});
