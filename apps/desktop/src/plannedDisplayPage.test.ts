import { describe, expect, it } from "vitest";
import type { MoleculeObject } from "@chemdraft/chem-core";
import { doubleBondRendersSymmetric } from "@chemdraft/layout-engine";
import { applyMoleculeDoubleBondPosition, applyNativeAtomElementTarget, commitNativeAtomLabelTarget, createPhase4Document, insertNativeTemplateMolecule, insertNativeTextObject } from "./documentWorkflow";
import { planDisplayPage } from "./plannedDisplayPage";

function fixture() {
  const document = insertNativeTextObject(insertNativeTemplateMolecule(
    insertNativeTemplateMolecule(createPhase4Document(), { x: 300, y: 300 }, "cyclohexane"),
    { x: 500, y: 300 }, "benzene"), { x: 100, y: 100 }, "Unchanged text");
  const page = document.pages[0];
  const molecule = page.objects[0] as MoleculeObject;
  const target = { objectId: molecule.id, kind: "atom" as const, atomId: molecule.atoms[0]!.id, distanceToPointer: 0 };
  return { document, page, molecule, target };
}

describe("display page identity", () => {
  it("returns the exact page with no edit or double-bond hover", () => {
    const { page } = fixture();
    expect(planDisplayPage(page)).toBe(page);
  });
  it("returns the exact page for an ordinary relabel draft", () => {
    const { document, molecule, target } = fixture();
    const draft = applyNativeAtomElementTarget(document, target, "NMe", { literal: true });
    const page = draft.pages[0];
    const preview = commitNativeAtomLabelTarget(draft, target, "NMe", {
      literal: true, beforeAtom: molecule.atoms[0], beforeMolecule: molecule
    });
    expect(preview.target).toBe(target);
    expect(planDisplayPage(page, preview)).toBe(page);
  });
  it("changes only the edited molecule for a substituent preview", () => {
    const { document, page, target } = fixture();
    const preview = commitNativeAtomLabelTarget(document, target, "OMe", { literal: true });
    const display = planDisplayPage(page, preview);
    expect(display).not.toBe(page);
    expect(display.objects[0]).not.toBe(page.objects[0]);
    expect((display.objects[0] as MoleculeObject).atoms).toHaveLength(7);
    for (let i = 1; i < page.objects.length; i++) expect(display.objects[i]).toBe(page.objects[i]);
    expect((page.objects[0] as MoleculeObject).atoms).toHaveLength(6);
  });
});

describe("double-bond side hover preview", () => {
  it("previews a side as the commit stores it: a defaulted C=O previewing its default side shows it offset", () => {
    const molecule: MoleculeObject = {
      id: "ketone", type: "molecule", rotation: 0, style: {}, structureFormat: "smiles", structure: "CC(C)=O",
      atoms: [
        { id: "a1", element: "C", x: 0, y: 0, formalCharge: 0 },
        { id: "a2", element: "C", x: 20, y: 10, formalCharge: 0 },
        { id: "a3", element: "C", x: 40, y: 0, formalCharge: 0 },
        { id: "a4", element: "O", x: 20, y: 30, formalCharge: 0 }
      ],
      bonds: [
        { id: "b1", fromAtomId: "a1", toAtomId: "a2", order: "single" },
        { id: "b2", fromAtomId: "a2", toAtomId: "a3", order: "single" },
        { id: "b3", fromAtomId: "a2", toAtomId: "a4", order: "double", display: { doubleBondSide: "left", doubleBondDefaultSide: "left" } }
      ],
      superatoms: [], rGroups: [], x: 0, y: 0, width: 40, height: 30
    } as unknown as MoleculeObject;
    const document = createPhase4Document();
    const page = { ...document.pages[0], objects: [molecule] };
    const committed = (applyMoleculeDoubleBondPosition(
      { ...document, pages: [page] }, [{ objectId: "ketone", bondId: "b3" }], "left"
    ).pages[0].objects[0] as MoleculeObject).bonds[2]!;
    const previewed = (planDisplayPage(page, undefined, { objectId: "ketone", bondId: "b3", side: "left" })
      .objects[0] as MoleculeObject).bonds[2]!;
    expect(committed.display?.doubleBondDefaultSide).toBeUndefined();
    expect(previewed.display).toEqual(committed.display);
    const [from, to] = [molecule.atoms[1]!, molecule.atoms[3]!];
    expect(doubleBondRendersSymmetric(from, to, molecule, committed, undefined)).toBe(false);
    expect(doubleBondRendersSymmetric(from, to, molecule, previewed, undefined)).toBe(false);
  });
});
