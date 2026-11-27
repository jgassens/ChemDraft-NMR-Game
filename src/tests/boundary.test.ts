import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { checkPluginBoundary, listModuleSpecifiers } from "../../tools/plugin-extract/checkBoundary";

const root = fileURLToPath(new URL("../../", import.meta.url));

describe("SDK boundary", () => {
  it("runtime source imports only the SDK, npm packages and the pinned predictor", () => {
    expect(checkPluginBoundary(root)).toEqual([]);
  });

  it("would still refuse a ChemDraft core package", () => {
    const specifiers = listModuleSpecifiers('import { x } from "@chemdraft/chem-core";');
    expect(specifiers).toEqual(["@chemdraft/chem-core"]);
  });
});
