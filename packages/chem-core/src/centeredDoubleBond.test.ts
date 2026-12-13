import { describe, expect, it } from "vitest";
import {
  MoleculeBondDisplaySchema,
  createEmptyDocument,
  deserializeDocument,
  serializeDocument,
  type MoleculeObject
} from "./index";
import { readDocument, serializeDocumentWithWarnings } from "./document";

describe("centered double bond display data", () => {
  it.each(["left", "right", "center", "automatic", undefined] as const)("round-trips %s without changing chemistry", (side) => {
    const display = side === undefined ? undefined : { doubleBondSide: side };
    if (display) {
      expect(MoleculeBondDisplaySchema.parse(display)).toEqual(display);
    }
    const molecule: MoleculeObject = {
      id: "m", type: "molecule", x: 0, y: 0, width: 60, height: 40, rotation: 0,
      style: {}, structureFormat: "smiles", structure: "C/C=C/C",
      atoms: [
        { id: "a", element: "C", x: 0, y: 0, formalCharge: 0 },
        { id: "b", element: "C", x: 20, y: 10, formalCharge: 0 },
        { id: "c", element: "C", x: 40, y: 10, formalCharge: 0 },
        { id: "d", element: "C", x: 60, y: 20, formalCharge: 0 }
      ],
      bonds: [
        { id: "ab", fromAtomId: "a", toAtomId: "b", order: "single" },
        { id: "bc", fromAtomId: "b", toAtomId: "c", order: "double", ...(display ? { display } : {}) },
        { id: "cd", fromAtomId: "c", toAtomId: "d", order: "single" }
      ],
      superatoms: [], rGroups: []
    };
    const document = createEmptyDocument({ now: "2026-10-09T00:00:00.000Z" });
    document.pages[0].objects = [molecule];
    const saved = serializeDocument(document);
    const restored = deserializeDocument(saved);
    expect(restored.pages[0].objects[0]).toEqual(molecule);
    expect(serializeDocument(restored)).toBe(saved);
    if (side === undefined) {
      expect(saved).not.toContain("doubleBondSide");
      expect(saved).not.toContain('"display"');
    }
  });

  it("rejects unsupported double bond positions", () => {
    expect(MoleculeBondDisplaySchema.safeParse({ doubleBondSide: "middle" }).success).toBe(false);
  });
});

describe("a double bond's recorded default side (doubleBondDefaultSide)", () => {
  const BOND_FIELD = "pages.*.objects.*[type=molecule].bonds.*.display.doubleBondDefaultSide";

  function documentWith(display: NonNullable<MoleculeObject["bonds"][number]["display"]>) {
    const molecule: MoleculeObject = {
      id: "m", type: "molecule", x: 0, y: 0, width: 40, height: 20, rotation: 0,
      style: {}, structureFormat: "smiles", structure: "CC=C",
      atoms: [
        { id: "a", element: "C", x: 0, y: 0, formalCharge: 0 },
        { id: "b", element: "C", x: 20, y: 10, formalCharge: 0 },
        { id: "c", element: "C", x: 40, y: 0, formalCharge: 0 }
      ],
      bonds: [
        { id: "ab", fromAtomId: "a", toAtomId: "b", order: "single" },
        { id: "bc", fromAtomId: "b", toAtomId: "c", order: "double", display }
      ],
      superatoms: [], rGroups: []
    };
    const document = createEmptyDocument({ now: "2026-12-13T00:00:00.000Z" });
    document.pages[0].objects = [molecule];
    return document;
  }

  it("validates in the schema, for left and right only", () => {
    for (const side of ["left", "right"] as const) {
      const display = { doubleBondSide: side, doubleBondDefaultSide: side };
      expect(MoleculeBondDisplaySchema.parse(display)).toEqual(display);
    }
    expect(MoleculeBondDisplaySchema.safeParse({ doubleBondSide: "center", doubleBondDefaultSide: "center" }).success).toBe(false);
    expect(MoleculeBondDisplaySchema.safeParse({ doubleBondDefaultSide: true }).success).toBe(false);
  });

  it("round-trips through a native save and open, declared ignorable with a 1.2.4 minimum", () => {
    const document = documentWith({ doubleBondSide: "left", doubleBondDefaultSide: "left" });
    const saved = serializeDocument(document);
    const header = JSON.parse(saved);
    expect(header.minAppVersion).toBe("1.2.4");
    expect(header.ignorableFields).toEqual([BOND_FIELD]);
    const restored = deserializeDocument(saved);
    expect(restored.pages[0].objects[0]).toEqual(document.pages[0].objects[0]);
    expect(serializeDocument(restored)).toBe(saved);
  });

  it("does not raise the version of a document without it (a sourceless side stays a 1.1.1-readable file)", () => {
    const saved = JSON.parse(serializeDocument(documentWith({ doubleBondSide: "left" })));
    expect(saved.minAppVersion ?? "1.1.1").not.toBe("1.2.4");
    expect(saved.ignorableFields ?? []).not.toContain(BOND_FIELD);
  });

  /**
   * How ChemDraft 1.2.3 treats it. 1.2.3's reader does not know the field; this build's does, so the test
   * stands in for 1.2.3 with a field this reader does not know either (the same name with a suffix), in a file
   * whose minAppVersion is above this reader's, exactly as a 1.2.4 file is above 1.2.3's. Such a reader opens
   * the file in forward mode: a display-only field the file declares in ignorableFields is set aside (not in
   * the active model, so the stored side is drawn as stored, one-sided) and written back unchanged on save.
   */
  it("is ignorable by an older reader: set aside on open, the side drawn as stored, and written back on save", () => {
    const unknownField = "doubleBondDefaultSideFromTheFuture";
    const raw = JSON.parse(serializeDocument(documentWith({ doubleBondSide: "left", doubleBondDefaultSide: "left" })));
    const bond = raw.pages[0].objects[0].bonds[1];
    bond.display = { doubleBondSide: "left", [unknownField]: "left" };
    raw.minAppVersion = "1.3.0";
    raw.ignorableFields = [`pages.*.objects.*[type=molecule].bonds.*.display.${unknownField}`];
    const read = readDocument(raw);
    expect(read.warnings).toEqual([expect.objectContaining({ code: "NATIVE_UNKNOWN_FIELD_PRESERVED",
      path: ["pages", 0, "objects", 0, "bonds", 1, "display", unknownField] })]);
    expect((read.document.pages[0].objects[0] as MoleculeObject).bonds[1].display).toEqual({ doubleBondSide: "left" });
    expect(JSON.parse(serializeDocumentWithWarnings(read.document).contents)).toEqual(raw);
    // Undeclared, the same unknown field is refused, which is why the writer always declares it.
    raw.ignorableFields = [];
    expect(() => readDocument(raw)).toThrow(/not declared in ignorableFields/);
  });
});
