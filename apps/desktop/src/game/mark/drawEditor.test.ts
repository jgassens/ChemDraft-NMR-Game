// @vitest-environment jsdom
import { exportDocumentToSvg } from "@chemdraft/export-engine";
import * as OCL from "openchemlib";
import { describe, expect, it } from "vitest";
import { closestAtomPair, MIN_ATOM_SEPARATION } from "./assembly";
import { DrawingEditor, type DrawTool } from "./drawEditor";
import { LEVELS } from "./levels";
import { documentBondLength, readMolecule, type Point } from "./molecule";
import { MoleculeLayer, moleculeSvg } from "./moleculeLayer";
import { isSolved } from "./solved";
import { drawnDocument } from "./testMolecules";

const problems = LEVELS.flatMap(level => level.problems);

function use(editor: DrawingEditor, tool: DrawTool): void {
  editor.activeTool = tool;
}
function click(editor: DrawingEditor, at: Point): void {
  editor.pointerDown(at);
  editor.pointerMove(at);
  editor.pointerUp();
}
function drag(editor: DrawingEditor, from: Point, to: Point): void {
  editor.pointerDown(from);
  editor.pointerMove({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
  editor.pointerMove(to);
  editor.pointerUp();
}

interface Drawn {
  objectId: string;
  atomId: string;
}

/**
 * Draw a target with Mark's tools only, as a player would: a first bond clicked on empty canvas, every
 * further atom sprouted by clicking the atom it hangs off, ring bonds dragged from atom to atom, bond
 * orders set by clicking bonds with the 2 and 3 tools, heteroatoms set with the atom tool. His tools have
 * no charge, so a nitro group is drawn N(=O)=O.
 */
function drawWithTools(smiles: string): DrawingEditor {
  const target = OCL.Molecule.fromSmiles(smiles);
  target.ensureHelperArrays(OCL.Molecule.cHelperRings);
  const editor = new DrawingEditor(() => undefined);
  const placed = new Map<number, Drawn>();
  const position = (atom: number) => editor.atomPosition(placed.get(atom)!.objectId, placed.get(atom)!.atomId)!;
  const allAtoms = () => editor.molecules.flatMap(molecule => molecule.atoms.map(atom => ({ objectId: molecule.id, atomId: atom.id })));
  const drawnBonds = new Set<number>();
  const order = (bond: number) => {
    const a = target.getBondAtom(0, bond);
    const b = target.getBondAtom(1, bond);
    const nitro = (atom: number) => target.getAtomLabel(atom) === "N" && target.getAtomCharge(atom) === 1;
    const oxide = (atom: number) => target.getAtomLabel(atom) === "O" && target.getAtomCharge(atom) === -1;
    if ((nitro(a) && oxide(b)) || (nitro(b) && oxide(a))) return 2;
    return target.getBondOrder(bond);
  };

  use(editor, "bond-1");
  click(editor, { x: 420, y: 320 });
  const [first, second] = allAtoms();
  const firstBond = Array.from({ length: target.getBonds() }, (_, bond) => bond).find(bond => target.getBondAtom(0, bond) === 0 || target.getBondAtom(1, bond) === 0)!;
  placed.set(0, first);
  placed.set(target.getBondAtom(0, firstBond) === 0 ? target.getBondAtom(1, firstBond) : target.getBondAtom(0, firstBond), second);
  drawnBonds.add(firstBond);

  const queue = [0, ...placed.keys()].filter((value, index, all) => all.indexOf(value) === index);
  while (queue.length > 0) {
    const u = queue.shift()!;
    for (let i = 0; i < target.getConnAtoms(u); i++) {
      const v = target.getConnAtom(u, i);
      const bond = target.getConnBond(u, i);
      if (drawnBonds.has(bond)) continue;
      drawnBonds.add(bond);
      use(editor, "bond-1");
      if (!placed.has(v)) {
        const before = new Set(allAtoms().map(atom => `${atom.objectId}/${atom.atomId}`));
        click(editor, position(u));
        const added = allAtoms().filter(atom => !before.has(`${atom.objectId}/${atom.atomId}`));
        if (added.length !== 1) throw new Error(`${smiles}: sprouting from atom ${u} added ${added.length} atoms`);
        placed.set(v, added[0]);
        queue.push(v);
      } else {
        drag(editor, position(u), position(v));
      }
    }
  }
  for (let bond = 0; bond < target.getBonds(); bond++) {
    const bondOrder = order(bond);
    if (bondOrder === 1) continue;
    const a = position(target.getBondAtom(0, bond));
    const b = position(target.getBondAtom(1, bond));
    use(editor, `bond-${bondOrder}` as DrawTool);
    click(editor, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  }
  for (let atom = 0; atom < target.getAtoms(); atom++) {
    const element = target.getAtomLabel(atom);
    if (element === "C") continue;
    use(editor, `atom-${element}`);
    click(editor, position(atom));
  }
  return editor;
}

describe("Draw mode edits a ChemDraft document with ChemDraft's operations", () => {
  it("clicks a bond, sprouts at ChemDraft's chain angle, cycles bond orders, sets elements, erases and undoes", () => {
    const editor = new DrawingEditor(() => undefined);
    expect(editor.isEmpty).toBe(true);
    click(editor, { x: 300, y: 300 });
    expect(editor.molecules).toHaveLength(1);
    const [a, b] = editor.molecules[0].atoms;
    const length = documentBondLength(editor.document);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeCloseTo(length, 3);
    click(editor, editor.atomPosition(editor.molecules[0].id, b.id)!);
    const atoms = editor.molecules[0].atoms;
    expect(atoms).toHaveLength(3);
    // The chain angle of ChemDraft's bond tool: 120° at the middle atom.
    const angle = Math.abs(Math.atan2(atoms[0].y - atoms[1].y, atoms[0].x - atoms[1].x) - Math.atan2(atoms[2].y - atoms[1].y, atoms[2].x - atoms[1].x));
    expect(Math.min(angle, 2 * Math.PI - angle) * 180 / Math.PI).toBeCloseTo(120, 0);
    const p0 = editor.atomPosition(editor.molecules[0].id, atoms[0].id)!;
    const p1 = editor.atomPosition(editor.molecules[0].id, atoms[1].id)!;
    const middle = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
    // His rule: a bond of another order takes the tool's; one already of the tool's order cycles 1→2→3→1.
    use(editor, "bond-2");
    click(editor, middle);
    expect(editor.molecules[0].bonds[0].order).toBe("double");
    click(editor, middle);
    expect(editor.molecules[0].bonds[0].order).toBe("triple");
    click(editor, middle);
    expect(editor.molecules[0].bonds[0].order).toBe("double");
    use(editor, "bond-3");
    click(editor, middle);
    expect(editor.molecules[0].bonds[0].order).toBe("triple");
    click(editor, middle);
    expect(editor.molecules[0].bonds[0].order).toBe("single");
    use(editor, "atom-O");
    click(editor, editor.atomPosition(editor.molecules[0].id, atoms[2].id)!);
    expect(isSolved("CCO", readMolecule(editor.document).structure)).toBe(true);
    use(editor, "erase");
    click(editor, editor.atomPosition(editor.molecules[0].id, atoms[2].id)!);
    expect(isSolved("CC", readMolecule(editor.document).structure)).toBe(true);
    editor.undo();
    expect(isSolved("CCO", readMolecule(editor.document).structure)).toBe(true);
    editor.clear();
    expect(editor.isEmpty).toBe(true);
    editor.undo();
    expect(editor.isEmpty).toBe(false);
  });

  it("erases a bond without its atoms, as his eraser does", () => {
    const editor = new DrawingEditor(() => undefined);
    click(editor, { x: 300, y: 300 });
    const id = editor.molecules[0].id;
    const end = editor.molecules[0].atoms[1];
    click(editor, editor.atomPosition(id, end.id)!);
    expect(editor.molecules[0].atoms).toHaveLength(3);
    const [, b, c] = editor.molecules[0].atoms;
    const pb = editor.atomPosition(id, b.id)!;
    const pc = editor.atomPosition(id, c.id)!;
    use(editor, "erase");
    // The bond to the chain end: ChemDraft's delete would take the terminal atom too.
    click(editor, { x: (pb.x + pc.x) / 2, y: (pb.y + pc.y) / 2 });
    expect(editor.molecules.flatMap(molecule => molecule.atoms)).toHaveLength(3);
    expect(editor.molecules.flatMap(molecule => molecule.bonds)).toHaveLength(1);
    expect(readMolecule(editor.document).molecule.getFragments().map(fragment => fragment.toIsomericSmiles()).sort()).toEqual(["C", "CC"]);
  });

  it("closes a ring onto the atom the drag snapped to, and a bond-tool drag across a bond sets its order", () => {
    const editor = new DrawingEditor(() => undefined);
    click(editor, { x: 300, y: 300 });
    const id = editor.molecules[0].id;
    // Sprout a chain of six atoms, then drag from its last atom onto its first: a six-membered ring.
    for (let i = 0; i < 4; i++) {
      const atoms = editor.molecules[0].atoms;
      click(editor, editor.atomPosition(id, atoms[atoms.length - 1].id)!);
    }
    const atoms = editor.molecules[0].atoms;
    expect(atoms).toHaveLength(6);
    const first = editor.atomPosition(id, atoms[0].id)!;
    const last = editor.atomPosition(id, atoms[5].id)!;
    drag(editor, last, first);
    expect(editor.molecules).toHaveLength(1);
    expect(editor.molecules[0].atoms).toHaveLength(6);
    expect(editor.molecules[0].bonds).toHaveLength(6);
    expect(isSolved("C1CCCCC1", readMolecule(editor.document).structure)).toBe(true);
    // The double-bond tool dragged from one atom of a single bond to the other makes that bond double.
    const bonds = editor.molecules[0].bonds.length;
    use(editor, "bond-2");
    const a0 = editor.atomPosition(id, atoms[0].id)!;
    const a1 = editor.atomPosition(id, atoms[1].id)!;
    drag(editor, a0, a1);
    expect(editor.molecules[0].bonds).toHaveLength(bonds);
    expect(isSolved("C1=CCCCC1", readMolecule(editor.document).structure)).toBe(true);
  });

  it("ends a gesture in progress on Undo or Clear, so the release changes nothing and does not throw", () => {
    const editor = new DrawingEditor(() => undefined);
    click(editor, { x: 300, y: 300 });
    const id = editor.molecules[0].id;
    const atom = editor.molecules[0].atoms[1];
    const from = editor.atomPosition(id, atom.id)!;
    editor.pointerDown(from);
    editor.pointerMove({ x: from.x + 40, y: from.y + 30 });
    editor.undo();
    expect(editor.isDragging).toBe(false);
    expect(() => editor.pointerUp()).not.toThrow();
    expect(editor.isEmpty).toBe(true);

    click(editor, { x: 300, y: 300 });
    const again = editor.molecules[0];
    const start = editor.atomPosition(again.id, again.atoms[1].id)!;
    editor.pointerDown(start);
    editor.pointerMove({ x: start.x + 40, y: start.y + 30 });
    editor.clear();
    expect(editor.isDragging).toBe(false);
    expect(() => editor.pointerUp()).not.toThrow();
    expect(editor.isEmpty).toBe(true);
    editor.undo();
    expect(editor.molecules[0].atoms).toHaveLength(2);
  });

  it("releases onto the atom the snapped preview ended on: a double-bond drag along a single bond makes it double", () => {
    const editor = new DrawingEditor(() => undefined);
    editor.pointerDown({ x: 300, y: 300 });
    editor.pointerMove({ x: 338.5, y: 300 });
    editor.pointerUp();
    expect(editor.molecules[0].atoms).toHaveLength(2);
    expect(editor.molecules[0].bonds).toHaveLength(1);
    const id = editor.molecules[0].id;
    const end = editor.molecules[0].atoms.find(atom => {
      const point = editor.atomPosition(id, atom.id)!;
      return Math.hypot(point.x - 300, point.y - 300) > 1;
    })!;
    use(editor, "bond-2");
    editor.pointerDown({ x: 300, y: 300 });
    editor.pointerMove({ x: 380, y: 300 });
    // The preview snaps to one bond length, which is the existing atom: that atom is the drag's target.
    expect(editor.dragTarget).toEqual({ objectId: id, atomId: end.id });
    expect(editor.dragCurrentPos).toEqual(editor.atomPosition(id, end.id));
    editor.pointerUp();
    expect(editor.molecules).toHaveLength(1);
    expect(editor.molecules[0].atoms).toHaveLength(2);
    expect(editor.molecules[0].bonds).toHaveLength(1);
    expect(editor.molecules[0].bonds[0].order).toBe("double");
    expect(isSolved("C=C", readMolecule(editor.document).structure)).toBe(true);
  });

  it("repaints on Undo and Clear with nothing to undo or clear, so a gesture's preview never lingers", () => {
    let repaints = 0;
    const editor = new DrawingEditor(() => repaints++);
    editor.pointerDown({ x: 300, y: 300 });
    editor.pointerMove({ x: 360, y: 300 });
    expect(editor.dragCurrentPos).not.toBeNull();
    editor.undo();
    expect(editor.isDragging).toBe(false);
    expect(editor.dragCurrentPos).toBeNull();
    expect(repaints).toBe(1);
    editor.pointerDown({ x: 300, y: 300 });
    editor.pointerMove({ x: 360, y: 300 });
    editor.clear();
    expect(editor.isDragging).toBe(false);
    expect(repaints).toBe(2);
    expect(editor.undoStack).toHaveLength(0);
  });

  it("drags a bond off empty canvas, places a lone atom and a benzene ring", () => {
    const editor = new DrawingEditor(() => undefined);
    drag(editor, { x: 200, y: 200 }, { x: 260, y: 200 });
    expect(editor.molecules[0].atoms).toHaveLength(2);
    use(editor, "atom-Cl");
    click(editor, { x: 500, y: 500 });
    use(editor, "ring-6");
    click(editor, { x: 700, y: 300 });
    expect(editor.molecules).toHaveLength(3);
    const read = readMolecule(editor.document);
    expect(read.molecule.getFragments().map(fragment => fragment.getIDCode()).sort())
      .toEqual(["CC", "Cl", "c1ccccc1"].map(smiles => OCL.Molecule.fromSmiles(smiles).getIDCode()).sort());
  });

  it.each(problems.map(problem => [problem.name, problem.smiles]))("%s drawn with Mark's tools solves it", (_name, smiles) => {
    const editor = drawWithTools(smiles);
    expect(editor.molecules).toHaveLength(1);
    expect(closestAtomPair(editor.molecules[0], documentBondLength(editor.document))).toBeGreaterThanOrEqual(MIN_ATOM_SEPARATION);
    expect(isSolved(smiles, readMolecule(editor.document).structure)).toBe(true);
  });
});

describe("molecules are drawn by ChemDraft's SVG export", () => {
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
});
