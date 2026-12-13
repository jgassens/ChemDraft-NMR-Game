import { describe, expect, it } from "vitest";
import { moleculeToMolfileV3000, type MoleculeObject } from "@chemdraft/chem-core";
import { computeStructureIdentifiers } from "@chemdraft/rdkit-adapter/identifiers";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import { nativeSingleBondGraphSmiles } from "../../document-workflow-core/src/index";
import { renderedDoubleBondSide } from "@chemdraft/layout-engine";
import { canonicalVisibleCdxml, exportDocumentToCdxml, openChemDraftPayload } from "./index";

describe("CDXML double bond position", () => {
  it.each([["Center", "center"], ["Left", "left"], ["Right", "right"]] as const)(
    "round-trips %s through the visible CDXML layer without changing chemistry", (position, side) => {
      const fixture = `<CDXML><page id="p"><fragment id="m">
        <n id="a" p="0 26"/><n id="b" p="15 0"/><n id="c" p="45 0"/><n id="d" p="60 -26"/>
        <b id="ab" B="a" E="b" Order="1"/>
        <b id="bc" B="b" E="c" Order="2" DoublePosition="${position}"/>
        <b id="cd" B="c" E="d" Order="1"/>
      </fragment></page></CDXML>`;
      const document = openChemDraftPayload(fixture).document!;
      const molecule = document.pages[0].objects[0] as MoleculeObject;
      expect(molecule.bonds.find((bond) => bond.order === "double")?.display?.doubleBondSide).toBe(side);
      const exported = exportDocumentToCdxml(document);
      expect(exported.contents).toContain(`DoublePosition="${position}"`);
      // Strip the native payload so this checks actual CDXML import, not embedded JSON recovery.
      const reopened = openChemDraftPayload(canonicalVisibleCdxml(exported.contents));
      expect(reopened.source).toBe("external-cdxml");
      const restored = reopened.document!.pages[0].objects[0] as MoleculeObject;
      expect(restored.bonds.find((bond) => bond.order === "double")?.display?.doubleBondSide).toBe(side);
      expect(restored.bonds.map((bond) => bond.order)).toEqual(molecule.bonds.map((bond) => bond.order));
      expect(restored.atoms).toHaveLength(molecule.atoms.length);
      expect(nativeSingleBondGraphSmiles(restored.atoms, restored.bonds)).toBe(nativeSingleBondGraphSmiles(molecule.atoms, molecule.bonds));
    }
  );

  it.each([["Left", "left"], ["Right", "right"]] as const)(
    "imports an acyclic C=O's DoublePosition=%s as a stored side with no provenance, drawn and written back as stated", (position, side) => {
      const fixture = `<CDXML><page id="p"><fragment id="m">
        <n id="a" p="0 26"/><n id="b" p="15 0"/><n id="o" Element="8" p="45 0"/>
        <b id="ab" B="a" E="b" Order="1"/>
        <b id="bo" B="b" E="o" Order="2" DoublePosition="${position}"/>
      </fragment></page></CDXML>`;
      const document = openChemDraftPayload(fixture).document!;
      const molecule = document.pages[0].objects[0] as MoleculeObject;
      const carbonyl = molecule.bonds.find((bond) => bond.order === "double")!;
      // Not a drawing default: the file's side is honoured exactly, on a C=O as on any bond.
      expect(carbonyl.display).toEqual({ doubleBondSide: side });
      expect(renderedDoubleBondSide(molecule, carbonyl)).toBe(side);
      expect(canonicalVisibleCdxml(exportDocumentToCdxml(document).contents)).toContain(`DoublePosition="${position}"`);
    }
  );

  it("writes no DoublePosition for a drawing-default side on a C=X (drawn centred), and keeps it on a C=C", () => {
    const fixture = `<CDXML><page id="p"><fragment id="m">
      <n id="a" p="0 26"/><n id="b" p="15 0"/><n id="o" Element="8" p="45 0"/>
      <n id="c" p="0 80"/><n id="d" p="15 54"/><n id="e" p="45 54"/>
      <b id="ab" B="a" E="b"/><b id="bo" B="b" E="o" Order="2"/>
      <b id="cd" B="c" E="d"/><b id="de" B="d" E="e" Order="2"/>
    </fragment></page></CDXML>`;
    const document = openChemDraftPayload(fixture).document!;
    const molecule = document.pages[0].objects[0] as MoleculeObject;
    for (const bond of molecule.bonds) {
      if (bond.order === "double") bond.display = { doubleBondSide: "right", doubleBondDefaultSide: "right" };
    }
    const [carbonyl, alkene] = molecule.bonds.filter((bond) => bond.order === "double");
    expect(renderedDoubleBondSide(molecule, carbonyl!)).toBe("center");
    expect(renderedDoubleBondSide(molecule, alkene!)).toBe("right");
    const visible = canonicalVisibleCdxml(exportDocumentToCdxml(document).contents);
    expect(visible.match(/DoublePosition="[A-Za-z]+"/g)).toEqual(['DoublePosition="Right"']);
    const restored = openChemDraftPayload(visible).document!.pages[0].objects[0] as MoleculeObject;
    const restoredDoubles = restored.bonds.filter((bond) => bond.order === "double");
    expect(restoredDoubles.map((bond) => renderedDoubleBondSide(restored, bond)).sort()).toEqual(["center", "right"]);
  });

  it.each([undefined, "automatic"] as const)("keeps a missing C=X DoublePosition automatic (native side: %s)", (side) => {
    const fixture = `<CDXML><page id="p"><fragment id="m">
      <n id="a" p="0 26"/><n id="b" p="15 0"/><n id="o" Element="8" p="45 0"/>
      <b id="ab" B="a" E="b"/><b id="bo" B="b" E="o" Order="2" BondCircularOrdering="ab 0 0 0"/>
    </fragment></page></CDXML>`;
    const document = openChemDraftPayload(fixture).document!;
    const molecule = document.pages[0].objects[0] as MoleculeObject;
    const carbonyl = molecule.bonds.find((bond) => bond.order === "double")!;
    expect(carbonyl.display?.doubleBondSide).toBeUndefined();
    if (side) carbonyl.display = { doubleBondSide: side };
    // The exporter only writes explicit positions today, so automatic positions remain omitted.
    const visible = canonicalVisibleCdxml(exportDocumentToCdxml(document).contents);
    expect(visible).not.toContain("DoublePosition=");
    const restored = openChemDraftPayload(visible).document!.pages[0].objects[0] as MoleculeObject;
    expect(restored.bonds.find((bond) => bond.order === "double")?.display?.doubleBondSide).toBeUndefined();
    expect(nativeSingleBondGraphSmiles(restored.atoms, restored.bonds)).toBe(nativeSingleBondGraphSmiles(molecule.atoms, molecule.bonds));
  });

  it("preserves an explicit Center in a ring instead of assigning an interior side", () => {
    const fixture = `<CDXML><page id="p"><fragment id="m">
      <n id="a" p="0 0"/><n id="b" p="30 0"/><n id="c" p="30 30"/><n id="d" p="0 30"/>
      <b id="ab" B="a" E="b" Order="2" DoublePosition="Center"/>
      <b id="bc" B="b" E="c"/><b id="cd" B="c" E="d"/><b id="da" B="d" E="a"/>
    </fragment></page></CDXML>`;
    const document = openChemDraftPayload(fixture).document!;
    const molecule = document.pages[0].objects[0] as MoleculeObject;
    expect(molecule.bonds[0].display?.doubleBondSide).toBe("center");
    const reopened = openChemDraftPayload(canonicalVisibleCdxml(exportDocumentToCdxml(document).contents));
    expect((reopened.document!.pages[0].objects[0] as MoleculeObject).bonds[0].display?.doubleBondSide).toBe("center");
  });

  it("preserves RDKit canonical SMILES and E/Z when changing only the display position", async () => {
    installNodeRdkitModuleLoader();
    const fixture = `<CDXML><page id="p"><fragment id="m">
      <n id="a" p="0 26"/><n id="b" p="15 0"/><n id="c" p="45 0"/><n id="d" p="60 -26"/>
      <b id="ab" B="a" E="b"/><b id="bc" B="b" E="c" Order="2" DoublePosition="Left"/>
      <b id="cd" B="c" E="d"/>
    </fragment></page></CDXML>`;
    const document = openChemDraftPayload(fixture).document!;
    const molecule = document.pages[0].objects[0] as MoleculeObject;
    const identifiers = (m: MoleculeObject) => computeStructureIdentifiers(moleculeToMolfileV3000(m, {
      kekuleBondOrders: new Map(), fromDocFrame: true
    }).contents);
    const original = await identifiers(molecule);
    expect(original?.smiles).toBe("C/C=C/C");
    molecule.bonds[1].display = { doubleBondSide: "center" };
    expect(await identifiers(molecule)).toEqual(original);
    const reopened = openChemDraftPayload(canonicalVisibleCdxml(exportDocumentToCdxml(document).contents));
    expect(await identifiers(reopened.document!.pages[0].objects[0] as MoleculeObject)).toEqual(original);
  });
});
