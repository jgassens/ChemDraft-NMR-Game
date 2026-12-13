import { describe, expect, it } from "vitest";
import { createEmptyDocument, serializeDocument, type MoleculeBond, type MoleculeObject } from "./index";
import { ringBondIds, withRingDoubleBondDefaultSides, withoutRingDoubleBondDefaultSideBonds, withoutRingDoubleBondDefaultSides } from "./doubleBondDefaultSide";

const LEFT_DEFAULT = { doubleBondSide: "left" as const, doubleBondDefaultSide: "left" as const };

/** Cyclobutene a-b=c-d-a with a methyl e on a; `closed` false leaves out the d-a bond. */
function bonds(display: MoleculeBond["display"], closed = true): MoleculeBond[] {
  return [
    { id: "ab", fromAtomId: "a", toAtomId: "b", order: "single" },
    { id: "bc", fromAtomId: "b", toAtomId: "c", order: "double", ...(display ? { display } : {}) },
    { id: "cd", fromAtomId: "c", toAtomId: "d", order: "single" },
    ...(closed ? [{ id: "da", fromAtomId: "d", toAtomId: "a", order: "single" as const }] : []),
    { id: "ae", fromAtomId: "a", toAtomId: "e", order: "single" }
  ];
}

describe("recorded default sides and rings", () => {
  it("finds ring bonds", () => {
    expect([...ringBondIds(bonds(undefined))].sort()).toEqual(["ab", "bc", "cd", "da"]);
    expect(ringBondIds(bonds(undefined, false)).size).toBe(0);
  });

  it("keeps a default a bond already carries, on a ring bond too, and leaves untouched bonds as they are", () => {
    const chain = { bonds: bonds(LEFT_DEFAULT, false) };
    const ring = { bonds: bonds(LEFT_DEFAULT) };
    // A bond closing the ring over a defaulted chain bond changes nothing else.
    expect(withRingDoubleBondDefaultSides(chain, ring)).toBe(ring.bonds);
    expect(withRingDoubleBondDefaultSides(ring, { bonds: [...ring.bonds] })).toEqual(ring.bonds);
    // An opened ring bond that already carries a default keeps it as it is.
    const opened = { bonds: bonds(LEFT_DEFAULT, false) };
    expect(withRingDoubleBondDefaultSides(ring, opened)).toBe(opened.bonds);
  });

  it("drops a ring bond's default only for writing", () => {
    const ring = bonds(LEFT_DEFAULT);
    const written = withoutRingDoubleBondDefaultSideBonds(ring);
    expect(written[1]!.display).toEqual({ doubleBondSide: "left" });
    expect(written[0]).toBe(ring[0]);
    const chain = bonds(LEFT_DEFAULT, false);
    expect(withoutRingDoubleBondDefaultSideBonds(chain)).toBe(chain);
    const onlyDefault = bonds({ doubleBondDefaultSide: "left" });
    expect("display" in withoutRingDoubleBondDefaultSideBonds(onlyDefault)[1]!).toBe(false);
  });

  it("records a ring side the ring code gave (sourceless) as the default when an edit makes the bond acyclic", () => {
    const opened = withRingDoubleBondDefaultSides({ bonds: bonds({ doubleBondSide: "left" }) }, { bonds: bonds({ doubleBondSide: "left" }, false) });
    expect(opened[1]!.display).toEqual(LEFT_DEFAULT);
  });

  it("keeps a user's or a file's ring side as chosen, and a side of a bond that was acyclic before, when nothing opens", () => {
    for (const source of ["user", "imported"] as const) {
      const display = { doubleBondSide: "left" as const, doubleBondSideSource: source };
      const after = { bonds: bonds(display, false) };
      expect(withRingDoubleBondDefaultSides({ bonds: bonds(display) }, after)).toBe(after.bonds);
    }
    const chain = { bonds: bonds({ doubleBondSide: "left" }, false) };
    expect(withRingDoubleBondDefaultSides(chain, { bonds: [...chain.bonds] })).toEqual(chain.bonds);
    // A side the same edit changed is not the ring's any more.
    const changed = { bonds: bonds({ doubleBondSide: "right" }, false) };
    expect(withRingDoubleBondDefaultSides({ bonds: bonds({ doubleBondSide: "left" }) }, changed)).toBe(changed.bonds);
  });

  it("writes no default for a ring bond, so a file with only plain rings keeps its reader version", () => {
    const molecule = (display: MoleculeBond["display"], closed: boolean): MoleculeObject => ({
      id: "m", type: "molecule", x: 0, y: 0, width: 40, height: 40, rotation: 0, style: {}, structureFormat: "smiles", structure: "",
      atoms: ["a", "b", "c", "d", "e"].map((id, index) => ({ id, element: "C", x: index * 10, y: index % 2 * 10, formalCharge: 0 })),
      bonds: bonds(display, closed), superatoms: [], rGroups: []
    });
    const document = createEmptyDocument({ now: "2026-12-13T00:00:00.000Z" });
    document.pages[0].objects = [molecule(LEFT_DEFAULT, true)];
    expect(withoutRingDoubleBondDefaultSides(document).pages[0].objects[0]).toEqual(molecule({ doubleBondSide: "left" }, true));
    const saved = JSON.parse(serializeDocument(document));
    expect(saved.pages[0].objects[0].bonds[1].display).toEqual({ doubleBondSide: "left" });
    expect(saved.minAppVersion ?? "1.1.1").not.toBe("1.2.4");
    expect(saved.ignorableFields ?? []).toEqual([]);
    // An acyclic bond's default is written, with the 1.2.4 minimum.
    document.pages[0].objects = [molecule(LEFT_DEFAULT, false)];
    expect(withoutRingDoubleBondDefaultSides(document)).toBe(document);
    expect(JSON.parse(serializeDocument(document)).minAppVersion).toBe("1.2.4");
  });
});
