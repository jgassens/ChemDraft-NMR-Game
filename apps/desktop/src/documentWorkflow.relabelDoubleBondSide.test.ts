import { describe, expect, it } from "vitest";
import {
  createDocumentHistory, deserializeDocument, redo, serializeDocument, undo,
  type ChemDraftDocument, type MoleculeBond, type MoleculeObject
} from "@chemdraft/chem-core";
import { insertSmilesMolecule } from "@chemdraft/document-workflow-core";
import { renderedDoubleBondSide } from "@chemdraft/layout-engine";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { relayoutMolfile2D } from "@chemdraft/ocl-adapter";
import {
  applyMoleculeDoubleBondPosition,
  applyNativeAtomElementTarget,
  applyNativeMoleculeBondOrderValueTarget,
  applyNativeMoleculeEngineRelayout,
  createPhase4Document,
  insertNativeTemplateMolecule,
  moveNativeMoleculeParts
} from "./documentWorkflow";
import { doubleBondGestureCycle } from "./doubleBondCycle";

// Owner requirement: a ketone's C=O draws centred (two equal lines) however it is made. A side the app
// computes as a drawing default is stored with that provenance (`doubleBondDefaultSide`), and the renderer
// treats it as automatic, so an acyclic C=X centres whatever default side its C=C had. A relabel writes no
// bonds. A side of unknown provenance (every saved document and import), a user's or a file's is honoured.

function molecule(document: ChemDraftDocument): MoleculeObject {
  return document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule")!;
}

const bondById = (document: ChemDraftDocument, bondId: string) => molecule(document).bonds.find(bond => bond.id === bondId)!;

/** Isobutane, every bond single, drawn from a depiction as a paste would draw it. */
function isobutane(): ChemDraftDocument {
  return insertSmilesMolecule(createPhase4Document("Ketone"), { x: 300, y: 300 }, {
    atoms: [
      { element: "C", x: 0, y: 0, charge: 0 }, { element: "C", x: 0.866, y: 0.5, charge: 0 },
      { element: "C", x: 1.732, y: 0, charge: 0 }, { element: "C", x: 0.866, y: 1.5, charge: 0 }
    ],
    bonds: [
      { from: 0, to: 1, order: "single", wedge: null }, { from: 1, to: 2, order: "single", wedge: null },
      { from: 1, to: 3, order: "single", wedge: null }
    ]
  }, "CC(C)C");
}

/** The bond from the centre to the terminal atom `terminal` made double with the double-bond tool's order change. */
function withDouble(document: ChemDraftDocument, terminal: number): { document: ChemDraftDocument; bond: MoleculeBond; farAtomId: string } {
  const object = molecule(document);
  const farAtomId = object.atoms[terminal].id;
  const bond = object.bonds.find(candidate => candidate.fromAtomId === farAtomId || candidate.toAtomId === farAtomId)!;
  const next = applyNativeMoleculeBondOrderValueTarget(document, {
    kind: "bond", objectId: object.id, bondId: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, distanceToPointer: 0
  }, "double");
  return { document: next, bond: bondById(next, bond.id), farAtomId };
}

const relabel = (document: ChemDraftDocument, atomId: string, element: string) =>
  applyNativeAtomElementTarget(document, { kind: "atom", objectId: molecule(document).id, atomId, distanceToPointer: 0 }, element);

const side = (document: ChemDraftDocument, bondId: string) => {
  const object = molecule(document);
  return renderedDoubleBondSide(object, object.bonds.find(bond => bond.id === bondId)!);
};

/** The document with `bondId`'s display replaced (a side as a saved file or another writer left it). */
function withDisplay(document: ChemDraftDocument, bondId: string, display: MoleculeBond["display"]): ChemDraftDocument {
  const object = molecule(document);
  return {
    ...document,
    pages: document.pages.map(page => ({ ...page, objects: page.objects.map(candidate => candidate.id === object.id
      ? { ...object, bonds: object.bonds.map(bond => bond.id === bondId ? { ...bond, display } : bond) }
      : candidate) }))
  } as ChemDraftDocument;
}

describe("a C=C drawn as such, then relabelled to a ketone's C=O", () => {
  it("records the drawing default's side as such, and the C=O draws centred; the relabel writes no bond", () => {
    const { document, bond, farAtomId } = withDouble(isobutane(), 0);
    expect(bond.display?.doubleBondSide).toMatch(/^(left|right)$/);
    expect(bond.display?.doubleBondDefaultSide).toBe(bond.display?.doubleBondSide);
    expect(side(document, bond.id)).toBe(bond.display?.doubleBondSide);
    const ketone = relabel(document, farAtomId, "O");
    expect(molecule(ketone).chemistry?.formula).toBe("C3H6O");
    expect(molecule(ketone).bonds).toEqual(molecule(document).bonds);
    expect(side(ketone, bond.id)).toBe("center");
    // Back to C: the C=C's side is drawn again, as it was.
    expect(side(relabel(ketone, farAtomId, "C"), bond.id)).toBe(bond.display?.doubleBondSide);
  });

  it("centres after an endpoint is moved, and after the whole molecule is moved", () => {
    const { document, bond, farAtomId } = withDouble(isobutane(), 0);
    const objectId = molecule(document).id;
    const movedEnd = moveNativeMoleculeParts(document, { objectId, kind: "atom", atomId: farAtomId }, { x: 7, y: -11 });
    expect(molecule(movedEnd).atoms.find(atom => atom.id === farAtomId)).not.toEqual(molecule(document).atoms.find(atom => atom.id === farAtomId));
    expect(side(relabel(movedEnd, farAtomId, "O"), bond.id)).toBe("center");
    const all = molecule(document);
    const movedAll = moveNativeMoleculeParts(document,
      { objectId, kind: "parts", atomIds: all.atoms.map(atom => atom.id), bondIds: all.bonds.map(candidate => candidate.id) }, { x: 40, y: 25 });
    expect(side(relabel(movedAll, farAtomId, "O"), bond.id)).toBe("center");
  });

  it("centres after substituents are added, after Clean Up, and for a C=C from a SMILES insertion", () => {
    const { document, bond, farAtomId } = withDouble(isobutane(), 0);
    // A methyl relabelled Cl beside it: the C=C is still a drawing default.
    const substituted = relabel(document, molecule(document).atoms[2].id, "Cl");
    expect(side(relabel(substituted, farAtomId, "O"), bond.id)).toBe("center");
    // Clean Up recomputes a chain C=C's side as a default, even one stored without provenance.
    const cleaned = applyNativeMoleculeEngineRelayout(withDisplay(document, bond.id, { doubleBondSide: "right" }), molecule(document).id, relayoutMolfile2D);
    const cleanedBond = bondById(cleaned, bond.id);
    expect(cleanedBond.display?.doubleBondSide).toMatch(/^(left|right)$/);
    expect(cleanedBond.display?.doubleBondDefaultSide).toBe(cleanedBond.display?.doubleBondSide);
    expect(side(relabel(cleaned, farAtomId, "O"), bond.id)).toBe("center");
    // Isobutene inserted from a depiction: its C=C's side is the insertion's default.
    const inserted = insertSmilesMolecule(createPhase4Document("Insert"), { x: 300, y: 300 }, {
      atoms: [
        { element: "C", x: 0, y: 0, charge: 0 }, { element: "C", x: 0.866, y: 0.5, charge: 0 },
        { element: "C", x: 1.732, y: 0, charge: 0 }, { element: "C", x: 0.866, y: 1.5, charge: 0 }
      ],
      bonds: [
        { from: 0, to: 1, order: "double", wedge: null }, { from: 1, to: 2, order: "single", wedge: null },
        { from: 1, to: 3, order: "single", wedge: null }
      ]
    }, "C=C(C)C");
    const double = molecule(inserted).bonds.find(candidate => candidate.order === "double")!;
    expect(double.display?.doubleBondSide).toMatch(/^(left|right)$/);
    expect(double.display?.doubleBondDefaultSide).toBe(double.display?.doubleBondSide);
    expect(side(relabel(inserted, molecule(inserted).atoms[0].id, "O"), double.id)).toBe("center");
  });

  it("centres after undo and redo of the relabel and of the bond edit", () => {
    const start = isobutane();
    const { document, bond, farAtomId } = withDouble(start, 0);
    let history = createDocumentHistory(start);
    for (const next of [document, relabel(document, farAtomId, "O")]) {
      history = { past: [...history.past, history.present], present: next, future: [] };
    }
    expect(side(history.present, bond.id)).toBe("center");
    history = undo(history);
    expect(side(history.present, bond.id)).toBe(bond.display?.doubleBondSide);
    history = undo(history);
    expect(bondById(history.present, bond.id).order).toBe("single");
    history = redo(redo(history));
    expect(side(history.present, bond.id)).toBe("center");
  });

  it("keeps the default through a native save and open: saved, reopened and relabelled, the C=O is centred", () => {
    const { document, bond, farAtomId } = withDouble(isobutane(), 0);
    const saved = serializeDocument(document);
    const header = JSON.parse(saved) as { minAppVersion?: string; ignorableFields?: string[] };
    // A reader that knows the field reads it; one that does not (1.2.3) is told it may set it aside.
    expect(header.minAppVersion).toBe("1.2.4");
    expect(header.ignorableFields).toContain("pages.*.objects.*[type=molecule].bonds.*.display.doubleBondDefaultSide");
    const reopened = deserializeDocument(saved);
    expect(bondById(reopened, bond.id).display).toEqual(bond.display);
    expect(side(relabel(reopened, farAtomId, "O"), bond.id)).toBe("center");
    expect(serializeDocument(reopened)).toBe(saved);
  });
});

describe("sides that are not drawing defaults are honoured exactly", () => {
  it("keeps a sourceless side from a saved document (every side written before defaults were recorded) on relabel", () => {
    const { document, bond, farAtomId } = withDouble(isobutane(), 0);
    // The same bond as a document saved before this field existed holds it: a side and nothing else.
    const legacy = deserializeDocument(serializeDocument(withDisplay(document, bond.id, { doubleBondSide: "right" })));
    expect(bondById(legacy, bond.id).display).toEqual({ doubleBondSide: "right" });
    const ketone = relabel(legacy, farAtomId, "O");
    expect(side(ketone, bond.id)).toBe("right");
    expect(bondById(ketone, bond.id).display).toEqual({ doubleBondSide: "right" });
    // Opening and saving it adds no provenance and no newer version.
    expect(serializeDocument(legacy)).not.toContain("doubleBondDefaultSide");
    expect(JSON.parse(serializeDocument(legacy)).minAppVersion).not.toBe("1.2.4");
    // An imported source, or a default that no longer matches the side (another writer moved it), is explicit too.
    for (const display of [{ doubleBondSide: "right", doubleBondSideSource: "imported" },
      { doubleBondSide: "right", doubleBondDefaultSide: "left" }] as const) {
      const relabelled = relabel(withDisplay(document, bond.id, display), farAtomId, "O");
      expect(side(relabelled, bond.id)).toBe("right");
      expect(bondById(relabelled, bond.id).display).toEqual(display);
    }
  });

  it("keeps an acyclic side the user set in the inspector, recorded as the user's and no longer the default", () => {
    const { document, bond, farAtomId } = withDouble(isobutane(), 0);
    const target = [{ objectId: molecule(document).id, bondId: bond.id }];
    for (const position of ["left", "right"] as const) {
      const chosen = applyMoleculeDoubleBondPosition(document, target, position);
      // Choosing the side the default already had makes it the user's as well.
      expect(bondById(chosen, bond.id).display).toEqual({ doubleBondSide: position, doubleBondSideSource: "user" });
      const ketone = relabel(chosen, farAtomId, "O");
      expect(bondById(ketone, bond.id).display).toEqual(bondById(chosen, bond.id).display);
      expect(side(ketone, bond.id)).toBe(position);
    }
    for (const position of ["center", "automatic"] as const) {
      const display = bondById(applyMoleculeDoubleBondPosition(document, target, position), bond.id).display;
      expect(display?.doubleBondSideSource).toBeUndefined();
      expect(display?.doubleBondDefaultSide).toBeUndefined();
    }
  });

  it("keeps an acyclic side the user stepped to with the 2 key (or a Double Bond click)", () => {
    const { document, bond, farAtomId } = withDouble(isobutane(), 0);
    const target = { objectId: molecule(document).id, bondId: bond.id };
    let current = document;
    const reached = new Set<string>();
    for (let press = 0; press < 3; press++) {
      const step = doubleBondGestureCycle(current, target, "double")!;
      expect(step).toBeDefined();
      current = step.document;
      const stored = bondById(current, bond.id);
      expect(stored.display?.doubleBondDefaultSide).toBeUndefined();
      if (step.position === "center") continue;
      reached.add(step.position);
      expect(stored.display?.doubleBondSideSource).toBe("user");
      const ketone = relabel(current, farAtomId, "O");
      expect(side(ketone, bond.id)).toBe(step.position);
      expect(bondById(ketone, bond.id).display).toEqual(stored.display);
    }
    expect([...reached].sort()).toEqual(["left", "right"]);
  });

  it("keeps an acyclic side a CDXML file states (DoublePosition) when its end is relabelled O", () => {
    for (const [position, stated] of [["Left", "left"], ["Right", "right"]] as const) {
      const opened = openChemDraftPayload(`<CDXML><page id="p"><fragment id="m">
        <n id="a" p="0 26"/><n id="b" p="15 0"/><n id="c" p="45 0"/>
        <b id="ab" B="a" E="b" Order="1"/>
        <b id="bc" B="b" E="c" Order="2" DoublePosition="${position}"/>
      </fragment></page></CDXML>`).document!;
      const object = molecule(opened);
      const double = object.bonds.find(candidate => candidate.order === "double")!;
      expect(double.display).toEqual({ doubleBondSide: stated });
      const single = object.bonds.find(candidate => candidate.order === "single")!;
      const terminal = [double.fromAtomId, double.toAtomId].find(id => id !== single.fromAtomId && id !== single.toAtomId)!;
      const relabelled = relabel(opened, terminal, "O");
      expect(molecule(relabelled).atoms.find(atom => atom.id === terminal)!.element).toBe("O");
      expect(bondById(relabelled, double.id).display).toEqual(double.display);
      expect(side(relabelled, double.id)).toBe(stated);
    }
  });

  it("keeps a centred side, and leaves ring double bonds one-sided: a benzene carbon relabelled N keeps its inner lines", () => {
    const { document, bond } = withDouble(isobutane(), 0);
    const centred = applyMoleculeDoubleBondPosition(document, [{ objectId: molecule(document).id, bondId: bond.id }], "center");
    expect(bondById(relabel(centred, molecule(centred).atoms[0].id, "O"), bond.id).display?.doubleBondSide).toBe("center");
    const benzene = insertNativeTemplateMolecule(createPhase4Document("Ring"), { x: 300, y: 300 }, "benzene");
    const ring = molecule(benzene);
    const pyridine = relabel(benzene, ring.atoms[0].id, "N");
    for (const double of molecule(pyridine).bonds.filter(candidate => candidate.order === "double")) {
      expect(side(pyridine, double.id)).not.toBe("center");
      expect(double.display).toEqual(ring.bonds.find(candidate => candidate.id === double.id)!.display);
    }
  });
});
