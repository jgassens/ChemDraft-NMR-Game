// @vitest-environment jsdom
/**
 * Fragments -> Draw: the carried drawing reads back, as Draw mode reads it, as exactly the structure
 * Fragments mode predicts and checks (canonical SMILES, formula, game identity), laid out at the
 * document's bond length and centred where asked.
 */
import { describe, expect, it } from "vitest";
import { applyPatch } from "@chemdraft/chem-core";
import { readAssembledGraph, type AssembledGraph } from "./assembledStructure";
import { FragmentAssembly } from "./assembly";
import { generateFragments, templateFromSmiles } from "./fragments";
import {
  assembledGraphKey, canonicalSmiles, CARRIED_MOLECULE_ID, documentWithDrawing, drawingFromAssembledGraph, pageCentre, sameStructure
} from "./fragmentsToDraw";
import { documentBondLength, elementCounts, emptyGameDocument, formulaFromCounts, nativeMolecule, pageMolecules, readDrawing } from "./molecule";
import { isSolved } from "./solved";
import { cutBondPairs, pageAt } from "./testMolecules";

const area = pageAt(1280, 800).view;

/** An assembly of a SMILES's generated fragments with every cut bond joined (or only the first `joins`). */
function assembled(smiles: string, joins = Infinity): FragmentAssembly {
  const assembly = new FragmentAssembly();
  assembly.load(generateFragments(smiles), area);
  let done = 0;
  for (const [a, b] of cutBondPairs(assembly, true)) {
    if (done >= joins) break;
    if (assembly.join(a, b, area)) done++;
  }
  return assembly;
}

/** Carry a graph onto an empty document and check the read-back against Fragments mode's own reading. */
function carry(graph: AssembledGraph | null) {
  const document = emptyGameDocument("draw");
  const result = drawingFromAssembledGraph(graph, document, { x: 300, y: 200 });
  if (result.status !== "ready") throw new Error(result.status === "refused" ? result.reason : "nothing to carry");
  const drawn = documentWithDrawing(document, result.molecule);
  const read = readDrawing(drawn);
  const expected = readAssembledGraph(graph);
  return { document, drawn, molecule: result.molecule, read, expected };
}

const bondLengths = (molecule: ReturnType<typeof carry>["molecule"]) => molecule.bonds.map(bond => {
  const a = molecule.atoms.find(atom => atom.id === bond.fromAtomId)!;
  const b = molecule.atoms.find(atom => atom.id === bond.toAtomId)!;
  return Math.hypot(a.x - b.x, a.y - b.y);
});

describe("drawingFromAssembledGraph", () => {
  it.each([
    ["a chain", "CCCC", "CCCC"],
    ["a ring", "C1CCCCC1", "C1CCCCC1"],
    ["an ester", "CCOC(=O)C", "CCOC(C)=O"],
    ["a nitro compound", "CC[N+](=O)[O-]", "CC[N+]([O-])=O"],
    ["an aromatic ring", "Cc1ccccc1", "Cc1ccccc1"],
    ["a nitrile and a chloride", "N#CCCCl", "N#CCCCl"],
    ["an isotope label", "[13CH3]C(=O)O", "C([13CH3])(O)=O"],
    ["an alkene", "CC=CC", "CC=CC"],
    ["an amide and an amine", "CC(=O)NCCN", "CC(=O)NCCN"]
  ])("carries %s as the same structure, at the document's bond length", (_name, smiles) => {
    const assembly = assembled(smiles);
    const { read, expected, molecule, document } = carry(assembly.structureGraph());
    expect(read.status).toBe("ready");
    expect(canonicalSmiles(read)).toBe(canonicalSmiles(expected));
    expect(formulaFromCounts(elementCounts(read.molecule))).toBe(formulaFromCounts(elementCounts(expected.molecule)));
    expect(sameStructure(read, expected)).toBe(true);
    // The whole target was assembled, so the carried drawing is the target itself.
    expect(sameStructure(read, readDrawing(applyPatch(emptyGameDocument("t"), {
      op: "addObject", pageId: "t-page", object: molecule
    })))).toBe(true);
    const length = documentBondLength(document);
    for (const bond of bondLengths(molecule)) expect(Math.abs(bond - length) / length).toBeLessThan(0.08);
    expect(molecule.id).toBe(CARRIED_MOLECULE_ID);
  });

  it("carries a partial structure, its open valences as hydrogens", () => {
    // Ethyl acetate, two joins made: the rest are open valences, read as H.
    const assembly = assembled("CCOC(=O)C", 1);
    const graph = assembly.structureGraph()!;
    expect(graph.atoms.length).toBeLessThan(6);
    const { read, expected } = carry(graph);
    expect(canonicalSmiles(read)).toBe(canonicalSmiles(expected));
    expect(sameStructure(read, expected)).toBe(true);
  });

  it("draws a lone card alone (the page carries only a current piece with a join; the drawing itself has no such rule)", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CH3", "C*"), templateFromSmiles("O", "O(*)*"), templateFromSmiles("CH3", "C*")], area);
    // A tap makes a lone card current once something is joined.
    expect(assembly.join({ fragmentId: 1, portId: "port-1-0" }, { fragmentId: 2, portId: "port-2-0" }, area)).toBe(true);
    expect(assembly.makeCurrent(0)).toBe(true);
    const { read } = carry(assembly.structureGraph());
    expect(canonicalSmiles(read)).toBe("C");
    expect(pageMolecules(carry(assembly.structureGraph()).drawn)[0].atoms).toHaveLength(1);
  });

  it("keeps charges and stated hydrogen counts, and refuses with the reason what it cannot draw exactly", () => {
    const glycine: AssembledGraph = {
      atoms: [
        { id: "n", element: "N", charge: 1, hydrogens: 3 }, { id: "c", element: "C", charge: 0, hydrogens: 2 },
        { id: "k", element: "C", charge: 0, hydrogens: 0 }, { id: "o1", element: "O", charge: 0, hydrogens: 0 },
        { id: "o2", element: "O", charge: -1, hydrogens: 0 }
      ],
      bonds: [{ a: 0, b: 1, order: 1 }, { a: 1, b: 2, order: 1 }, { a: 2, b: 3, order: 2 }, { a: 2, b: 4, order: 1 }]
    };
    const phosphine: AssembledGraph = {
      atoms: [{ id: "p", element: "P", charge: 0, hydrogens: 1 }, { id: "a", element: "C", charge: 0, hydrogens: 3 }, { id: "b", element: "C", charge: 0, hydrogens: 3 }],
      bonds: [{ a: 0, b: 1, order: 1 }, { a: 0, b: 2, order: 1 }]
    };
    const deuterated: AssembledGraph = {
      atoms: [{ id: "a", element: "C", charge: 0, hydrogens: 3 }, { id: "d", element: "H", charge: 0, mass: 2, hydrogens: 0 }],
      bonds: [{ a: 0, b: 1, order: 1 }]
    };
    for (const graph of [glycine, phosphine, deuterated]) {
      const { read, expected } = carry(graph);
      expect(canonicalSmiles(read)).toBe(canonicalSmiles(expected));
      expect(sameStructure(read, expected)).toBe(true);
    }
    // An ethyl radical ([CH2] with three bonds' worth of hydrogens missing): never drawn as something else.
    const radical: AssembledGraph = {
      atoms: [{ id: "a", element: "C", charge: 0, hydrogens: 3 }, { id: "b", element: "C", charge: 0, hydrogens: 2 }], bonds: [{ a: 0, b: 1, order: 1 }]
    };
    const result = drawingFromAssembledGraph(radical, emptyGameDocument("draw"));
    expect(result).toEqual({ status: "refused", reason: expect.stringMatching(/^The Fragments structure was not brought along: Draw mode /) });
  });

  it("draws a double bond Fragments mode leaves unspecified as ChemDraft's either double bond, never as E or Z", () => {
    const { molecule, read, expected } = carry(assembled("CC=CC").structureGraph());
    expect(molecule.bonds.filter(bond => bond.order === "double").map(bond => bond.stereo)).toEqual(["either"]);
    expect(canonicalSmiles(read)).toBe("CC=CC");
    expect(isSolved("CC=CC", read.structure)).toBe(true);
    expect(isSolved("C/C=C/C", read.structure)).toBe(false);
    expect(sameStructure(read, expected)).toBe(true);
    // A C=O has no E/Z: drawn as an ordinary double bond.
    expect(carry(assembled("CCOC(=O)C").structureGraph()).molecule.bonds.some(bond => bond.stereo !== undefined)).toBe(false);
  });

  it("carries the answer as a drawing that solves the problem", () => {
    for (const smiles of ["CCOC(=O)C", "CC[N+](=O)[O-]", "Cc1ccccc1"]) {
      expect(isSolved(smiles, carry(assembled(smiles).structureGraph()).read.structure), smiles).toBe(true);
    }
  });

  it("centres the drawing on the point given, or on the page", () => {
    const assembly = assembled("CCOC(=O)C");
    const document = emptyGameDocument("draw");
    for (const centre of [{ x: 300, y: 200 }, pageCentre(document)]) {
      const result = drawingFromAssembledGraph(assembly.structureGraph(), document, centre);
      expect(result.status).toBe("ready");
      if (result.status !== "ready") return;
      const xs = result.molecule.atoms.map(atom => atom.x);
      const ys = result.molecule.atoms.map(atom => atom.y);
      expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(centre.x, 3);
      expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(centre.y, 3);
    }
  });

  it("carries nothing for no assembly", () => {
    const document = emptyGameDocument("draw");
    expect(drawingFromAssembledGraph(null, document)).toEqual({ status: "none" });
    expect(drawingFromAssembledGraph({ atoms: [], bonds: [] }, document)).toEqual({ status: "none" });
    expect(new FragmentAssembly().structureGraph()).toBeNull();
  });

  it("refuses, with the reason, a structure that cannot be read", () => {
    const graph: AssembledGraph = { atoms: [{ id: "h", element: "H", charge: 0, hydrogens: 1 }], bonds: [] };
    const result = drawingFromAssembledGraph(graph, emptyGameDocument("draw"));
    expect(result.status).toBe("refused");
    expect(result.status === "refused" && result.reason).toMatch(/cannot be read/);
  });

  it("replaces whatever was on the page with the one molecule", () => {
    const document = emptyGameDocument("draw");
    const other = nativeMolecule(document, "old", [{ id: "x", element: "O", x: 10, y: 10, formalCharge: 0 }], []);
    const before = applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object: other });
    const result = drawingFromAssembledGraph(assembled("CCO").structureGraph(), before);
    if (result.status !== "ready") throw new Error("not ready");
    const after = documentWithDrawing(before, result.molecule);
    expect(pageMolecules(after).map(molecule => molecule.id)).toEqual([CARRIED_MOLECULE_ID]);
  });
});

describe("assembledGraphKey", () => {
  it("changes with the assembly and not otherwise", () => {
    const partial = assembled("CCOC(=O)C", 1);
    const key = assembledGraphKey(partial.structureGraph());
    expect(key).not.toBeNull();
    expect(assembledGraphKey(partial.structureGraph())).toBe(key);
    expect(assembledGraphKey(assembled("CCOC(=O)C").structureGraph())).not.toBe(key);
    expect(assembledGraphKey(null)).toBeNull();
    expect(assembledGraphKey({ atoms: [], bonds: [] })).toBeNull();
  });
});
