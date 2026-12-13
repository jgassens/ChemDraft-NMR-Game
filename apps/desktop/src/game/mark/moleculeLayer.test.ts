// @vitest-environment jsdom
import { exportDocumentToSvg } from "@chemdraft/export-engine";
import { describe, expect, it } from "vitest";
import { MoleculeLayer, moleculeSvg } from "./moleculeLayer";
import { drawnDocument } from "./testMolecules";

describe("Fragments mode's molecules are drawn by ChemDraft's SVG export", () => {
  it("shows exportDocumentToSvg's drawing unchanged, only at the game's zoom", () => {
    const document = drawnDocument(["C", "C", "O", "C", "O", "C"], [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 2], [3, 5, 1]]);
    const svg = moleculeSvg(document, 900, 600);
    const exported = exportDocumentToSvg(document, { background: "transparent", outputWidth: 900, outputHeight: 600 }).contents;
    const body = (text: string) => text.replace(/^<svg\b[^>]*>/, "");
    expect(body(svg)).toBe(body(exported));
    expect(svg).toMatch(/viewBox="0 0 514\.286 342\.857"/);
    expect(svg).toContain('data-object-type="molecule"');
    expect(svg).toContain('data-bond-order="double"');
    const host = window.document.createElement("div");
    const layer = new MoleculeLayer(host);
    layer.render(document, 900, 600);
    expect(host.innerHTML).toContain("data-bond-id");
    expect(host.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("orients a terminal label as Mark's v17.7 getOrientedAtomLabelLayout does: HO when the bond comes from the right, OH from the left", () => {
    // ChemDraft's own label placement does this, so the game draws no second label layout of its own.
    const runs = (elements: string[]) => [...moleculeSvg(drawnDocument(elements, [[0, 1, 1]]), 300, 200)
      .matchAll(/<text data-atom-label-run="[^"]*" x="([^"]+)"[^>]*>([^<]*)<\/text>/g)].map(match => [match[2], Number(match[1])] as const);
    // O at x 60, its carbon to the right: H drawn before O.
    const flipped = runs(["O", "C"]);
    expect(flipped.map(([label]) => label)).toEqual(["H", "O"]);
    expect(flipped[0][1]).toBeLessThan(flipped[1][1]);
    // The carbon first, the O to its right: "OH".
    expect(runs(["C", "O"]).map(([label]) => label)).toEqual(["OH"]);
  });
});
