import { applyPatch, createEmptyDocument, MoleculeObjectSchema } from "@chemdraft/chem-core";
import { mapMolfileAtomIds } from "@nmr-game/core";
import { describe, expect, it } from "vitest";
import { buildPluginPageMolecules } from "../plugins/selectionSnapshot";
import { inspectDrawing, lossyConversionReason, readGameDrawing } from "./gameDrawing";

type BondOptions = { order?: "single" | "double" | "unknown"; bondStyle?: "dashed" };

function ethanolDocument(co: BondOptions = {}) {
  const molecule = MoleculeObjectSchema.parse({
    id: "ethanol", type: "molecule", x: 0, y: 0, width: 50, height: 20,
    structureFormat: "smiles", structure: "CCO",
    atoms: [
      { id: "c1", element: "C", x: 0, y: 0, formalCharge: 0 },
      { id: "c2", element: "C", x: 20, y: 0, formalCharge: 0 },
      { id: "o", element: "O", x: 40, y: 0, formalCharge: 0 }
    ],
    bonds: [
      { id: "cc", fromAtomId: "c1", toAtomId: "c2", order: "single" },
      {
        id: "co", fromAtomId: "c2", toAtomId: "o", order: co.order ?? "single",
        ...(co.bondStyle ? { display: { bondStyle: co.bondStyle } } : {})
      }
    ]
  });
  return applyPatch(createEmptyDocument({ pageId: "p1" }), { op: "addObject", pageId: "p1", object: molecule });
}

describe("game drawing conversion", () => {
  it("uses the live graph and maps predictor atoms back to the drawing after hydrogen reordering", async () => {
    const molecule = MoleculeObjectSchema.parse({
      id: "m1", type: "molecule", x: 0, y: 0, width: 50, height: 20,
      structureFormat: "smiles", structure: "CCCCCC",
      atoms: [
        { id: "hydrogen", element: "H", x: 0, y: 0, formalCharge: 0 },
        { id: "carbon", element: "C", x: 20, y: 0, formalCharge: 0 },
        { id: "oxygen", element: "O", x: 42, y: 5, formalCharge: 0 }
      ],
      bonds: [
        { id: "ch", fromAtomId: "hydrogen", toAtomId: "carbon", order: "single" },
        { id: "co", fromAtomId: "carbon", toAtomId: "oxygen", order: "single" }
      ]
    });
    const document = applyPatch(createEmptyDocument({ pageId: "p1" }), {
      op: "addObject", pageId: "p1", object: molecule
    });
    const result = readGameDrawing(document);
    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw new Error(result.status);
    const { structure, atomIds } = result.drawing;
    expect(structure.value).toBe(buildPluginPageMolecules(document)[0].structure);
    expect(mapMolfileAtomIds(structure, atomIds)).toEqual(["oxygen", "carbon", "hydrogen"]);
    const identity = await inspectDrawing(structure, new AbortController().signal);
    expect(identity).toEqual({ canonicalIsomericSmiles: "[H]CO", formula: "CH4O" });
  }, 20_000);

  it("reads plain ethanol as ready", () => {
    const result = readGameDrawing(ethanolDocument());
    expect(result).toMatchObject({ status: "ready", drawing: { warnings: [] } });
    expect(result.kind).toBeUndefined();
  });

  it("refuses ethanol drawn with a dative C–O bond: V2000 would write it as an ordinary single bond", () => {
    const result = readGameDrawing(ethanolDocument({ bondStyle: "dashed" }));
    expect(result).toEqual({
      status: "unsupported", kind: "lossy",
      reason: "This drawing can't be checked: a dashed (dative) bond would be read as an ordinary single bond.",
      message: "This drawing can't be checked: a dashed (dative) bond would be read as an ordinary single bond."
    });
    expect("drawing" in result).toBe(false);
  });

  it("refuses an unknown-order bond, which the writer turns into a query bond", () => {
    expect(readGameDrawing(ethanolDocument({ order: "unknown" }))).toMatchObject({
      status: "unsupported", kind: "lossy", reason: expect.stringMatching(/no set bond order/)
    });
  });

  it("keeps a dashed double bond, whose dashed style is display only", () => {
    const result = readGameDrawing(ethanolDocument({ order: "double", bondStyle: "dashed" }));
    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw new Error(result.status);
    expect(result.drawing.warnings).toEqual([expect.stringMatching(/^Dashed display on a double bond/)]);
  });

  it("treats every unrecognised conversion warning as identity-changing", () => {
    expect(lossyConversionReason([])).toBeUndefined();
    expect(lossyConversionReason(["Something new the writer could not keep."]))
      .toBe("This drawing can't be checked: part of it could not be passed to the predictor unchanged.");
    expect(lossyConversionReason([
      "Atom a1 has 3 radical electrons; MDL radical codes cannot represent this count. The radical property was omitted."
    ])).toMatch(/a radical cannot be passed/);
    expect(lossyConversionReason([
      "Label \"Xy\" is not an element; written as R-group placeholder R1 — the label's group is not represented in the molfile."
    ])).toMatch(/a label is not an element/);
  });
});
