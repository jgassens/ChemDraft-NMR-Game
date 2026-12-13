// @vitest-environment jsdom
/**
 * A page of several molecules (or a drawn neutral nitro group) is read as one molecule put together from
 * the page. It must keep the chemistry the one-molecule read keeps: a dative (dashed) bond is refused
 * whether or not another molecule is on the page, and a wedge keeps its configuration.
 */
import { describe, expect, it } from "vitest";
import * as OCL from "openchemlib";
import { applyPatch, type ChemDraftDocument, type MoleculeAtom, type MoleculeBond, type MoleculeObject } from "@chemdraft/chem-core";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { emptyGameDocument, nativeMolecule, readDrawing, type ReadMolecule } from "./molecule";

type Bond = [from: number, to: number, order: MoleculeBond["order"], style?: NonNullable<MoleculeBond["display"]>["bondStyle"]];

function withMolecule(document: ChemDraftDocument, id: string, atoms: [string, number, number][], bonds: Bond[]): ChemDraftDocument {
  const drawn: MoleculeAtom[] = atoms.map(([element, x, y], index) => ({ id: `a${index}`, element, x, y, formalCharge: 0 }));
  const molecule = nativeMolecule(document, id, drawn, bonds.map(([from, to, order, style], index) => ({
    id: `b${index}`, fromAtomId: `a${from}`, toAtomId: `a${to}`, order, ...(style ? { display: { bondStyle: style } } : {})
  })));
  return applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object: molecule });
}

/** H3N→BH3 drawn with a dashed (dative) N-B bond. */
const amineBorane = (document: ChemDraftDocument) => withMolecule(document, "adduct", [["N", 100, 100], ["B", 122, 100]], [[0, 1, "single", "dashed"]]);
/** A chloride ion, drawn on its own. */
const chloride = (document: ChemDraftDocument) => withMolecule(document, "ion", [["Cl", 300, 300]], []);
/** CHFClBr with a wedge from the centre to F, and a hash to Br: one configuration. */
const halomethane = (document: ChemDraftDocument, mirror = false) => withMolecule(document, "chiral",
  [["C", 100, 100], ["F", 100, 78], ["Cl", 81, 111], ["Br", 119, 111]],
  [[0, 1, "single", mirror ? "hashed" : "wedge"], [0, 2, "single"], [0, 3, "single"]]);
/** Methane, a separate molecule. */
const methane = (document: ChemDraftDocument) => withMolecule(document, "other", [["C", 300, 300]], []);
/** A drawn neutral nitro group, which takes the put-together read even alone. */
const nitromethane = (document: ChemDraftDocument) => withMolecule(document, "nitro",
  [["C", 400, 100], ["N", 422, 100], ["O", 433, 81], ["O", 433, 119]], [[0, 1, "single"], [1, 2, "double"], [1, 3, "double"]]);

const fresh = () => emptyGameDocument("components");
/** The configuration of the halomethane component (OpenChemLib's isomeric SMILES of that fragment). */
function chiralFragment(read: ReadMolecule): string {
  const fragment = read.molecule.getFragments().find(candidate => candidate.getAllAtoms() >= 4 && candidate.toSmiles().includes("Br"))!;
  return fragment.toIsomericSmiles();
}

describe("a page read as one put-together molecule keeps the drawn chemistry", () => {
  it("refuses a dative N-B bond alone and with a separate chloride, with the same notice", () => {
    const alone = readDrawing(amineBorane(fresh()));
    const withChloride = readDrawing(chloride(amineBorane(fresh())));
    expect(alone.status).toBe("unreadable");
    expect(alone.message).toMatch(/dative/);
    expect(withChloride.status).toBe("unreadable");
    expect(withChloride.message).toBe(alone.message);
    expect(withChloride.structure).toBeUndefined();
  });

  it("refuses a dative bond next to a drawn nitro group too", () => {
    const read = readDrawing(nitromethane(amineBorane(fresh())));
    expect(read.status).toBe("unreadable");
    expect(read.message).toMatch(/dative/);
  });

  it("keeps a wedge's configuration with a second molecule on the page, and tells the mirror image apart", () => {
    const alone = readDrawing(halomethane(fresh()));
    const mirrorAlone = readDrawing(halomethane(fresh(), true));
    expect(alone.status).toBe("ready");
    expect(alone.molecule.getIDCode()).not.toBe(mirrorAlone.molecule.getIDCode());
    const withMethane = readDrawing(methane(halomethane(fresh())));
    const mirrorWithMethane = readDrawing(methane(halomethane(fresh(), true)));
    expect(withMethane.status).toBe("ready");
    expect(chiralFragment(withMethane)).toBe(alone.molecule.toIsomericSmiles());
    expect(chiralFragment(mirrorWithMethane)).toBe(mirrorAlone.molecule.toIsomericSmiles());
    expect(chiralFragment(withMethane)).not.toBe(chiralFragment(mirrorWithMethane));
    // A stated stereocentre, not an unknown one.
    expect(chiralFragment(withMethane)).toMatch(/@/);
  });

  it("keeps the wedge next to a drawn nitro group", () => {
    const withNitro = readDrawing(nitromethane(halomethane(fresh())));
    const mirrorWithNitro = readDrawing(nitromethane(halomethane(fresh(), true)));
    expect(withNitro.status).toBe("ready");
    expect(chiralFragment(withNitro)).toBe(readDrawing(halomethane(fresh())).molecule.toIsomericSmiles());
    expect(chiralFragment(withNitro)).not.toBe(chiralFragment(mirrorWithNitro));
  });

  it("reads a neutral nitro group whose second N=O is drawn dashed (as a pasted CDXML has it) as nitromethane, not as a dative bond", () => {
    const expected = OCL.Molecule.fromSmiles("C[N+](=O)[O-]").getIDCode();
    for (const dashed of [[3], [2], [2, 3]]) {
      const drawn = withMolecule(fresh(), "nitro", [["C", 400, 100], ["N", 422, 100], ["O", 433, 81], ["O", 433, 119]],
        [[0, 1, "single"], [1, 2, "double", dashed.includes(2) ? "dashed" : undefined], [1, 3, "double", dashed.includes(3) ? "dashed" : undefined]]);
      const read = readDrawing(drawn);
      expect(read.status, `dashed N=O ${dashed.join(",")}`).toBe("ready");
      expect(read.molecule.getIDCode()).toBe(expected);
    }
  });

  it("reads the same nitro group pasted from a CDXML file with a dashed N=O", () => {
    const opened = openChemDraftPayload(`<CDXML><page id="p"><fragment id="m">
      <n id="c" p="400 100"/><n id="n" Element="7" p="422 100"/><n id="o1" Element="8" p="433 81"/><n id="o2" Element="8" p="433 119"/>
      <b id="cn" B="c" E="n"/><b id="no1" B="n" E="o1" Order="2"/><b id="no2" B="n" E="o2" Order="2" Display="Dash"/>
    </fragment></page></CDXML>`).document!;
    const pasted = opened.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule")!;
    expect(pasted.bonds.some(bond => bond.order === "double" && bond.display?.bondStyle === "dashed")).toBe(true);
    const page = applyPatch(fresh(), { op: "addObject", pageId: fresh().pages[0].id, object: { ...pasted, id: "pasted" } });
    const read = readDrawing(page);
    expect(read.status).toBe("ready");
    expect(read.molecule.getIDCode()).toBe(OCL.Molecule.fromSmiles("C[N+](=O)[O-]").getIDCode());
  });

  it("keeps a wedge on the nitro group's carbon when its N=O is normalised", () => {
    const drawn = withMolecule(fresh(), "nitro", [["C", 400, 100], ["N", 422, 100], ["O", 433, 81], ["O", 433, 119], ["F", 400, 78], ["Cl", 381, 111], ["Br", 419, 111]],
      [[0, 1, "single"], [1, 2, "double"], [1, 3, "double", "dashed"], [0, 4, "single", "wedge"], [0, 5, "single"], [0, 6, "single", "hashed"]]);
    const read = readDrawing(drawn);
    expect(read.status).toBe("ready");
    expect(read.molecule.toIsomericSmiles()).toMatch(/@/);
  });
});
