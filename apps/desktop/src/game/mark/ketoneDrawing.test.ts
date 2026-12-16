// @vitest-environment jsdom
/**
 * A ketone's C=O is drawn centred in Fragments mode (two strokes of one length, symmetric about the bond
 * axis, as ChemDraft centres every acyclic C=X), in the C(=O)(*)* fragment as dealt and in the ketones its
 * puzzles assemble; ring C=C and aromatic bonds keep their one-sided inner line. Draw mode's ketone, drawn
 * C=C first and relabelled on ChemDraft's canvas, is tested in drawCanvas.dom.test.tsx.
 */
import { describe, expect, it } from "vitest";
import { renderedDoubleBondSide } from "@chemdraft/layout-engine";
import { FragmentAssembly } from "./assembly";
import { fragmentsForProblem, templateFromSmiles } from "./fragments";
import { LEVELS } from "./levels";
import { pageMolecules } from "./molecule";
import { moleculeSvg } from "./moleculeLayer";
import { cutBondPairs } from "./testMolecules";

interface DrawnDouble {
  elements: string;
  /** Heavy-atom neighbours of the bond's carbon, this bond included (3 for a ketone's, ester's or amide's C=O). */
  carbonDegree: number;
  side: ReturnType<typeof renderedDoubleBondSide>;
  /** The lengths of the SVG strokes drawn for it. */
  strokes: number[];
}

/** Every double bond of the assembly as Fragments mode draws it (its SVG strokes from moleculeSvg). */
function doubles(assembly: FragmentAssembly): DrawnDouble[] {
  const svg = moleculeSvg(assembly.document, 1200, 900, { zoom: assembly.zoom, openValenceBondIds: assembly.openValenceBondIds() });
  const host = document.createElement("div");
  host.innerHTML = svg;
  return pageMolecules(assembly.document).flatMap(molecule => molecule.bonds.filter(bond => bond.order === "double").map(bond => {
    const element = (id: string) => molecule.atoms.find(atom => atom.id === id)!.element;
    const strokes = [...host.querySelectorAll(`line[data-bond-id="${bond.id}"][data-bond-order="double"]`)].map(line =>
      Math.hypot(Number(line.getAttribute("x2")) - Number(line.getAttribute("x1")), Number(line.getAttribute("y2")) - Number(line.getAttribute("y1"))));
    const carbon = [bond.fromAtomId, bond.toAtomId].find(id => element(id) === "C");
    const carbonDegree = molecule.bonds.filter(other => carbon !== undefined && (other.fromAtomId === carbon || other.toAtomId === carbon)).length;
    return { elements: [element(bond.fromAtomId), element(bond.toAtomId)].sort().join("="), carbonDegree, side: renderedDoubleBondSide(molecule, bond), strokes };
  }));
}

function expectCentred(drawn: DrawnDouble, label: string) {
  expect(drawn.side, label).toBe("center");
  expect(drawn.strokes, label).toHaveLength(2);
  // To within the SVG's rounding of coordinates: a join turns the laid-out piece (assembly.ts alignedTo), so
  // its strokes no longer lie on round numbers.
  expect(drawn.strokes[0], label).toBeCloseTo(drawn.strokes[1], 2);
}

function assembled(smiles: string): FragmentAssembly {
  const assembly = new FragmentAssembly();
  assembly.load(fragmentsForProblem({ smiles }));
  for (const [a, b] of cutBondPairs(assembly)) expect(assembly.join(a, b), smiles).toBe(true);
  return assembly;
}

describe("a ketone's C=O in Fragments mode", () => {
  it("is centred in the C(=O)(*)* fragment as dealt", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("CO", "C(*)(=O)*")]);
    const [carbonyl] = doubles(assembly);
    expect(carbonyl.elements).toBe("C=O");
    expectCentred(carbonyl, "C(=O)(*)*");
  });

  it("is centred in acetone and in every built-in ketone, ester, acid and amide puzzle assembled from its fragments", () => {
    const targets = ["CC(=O)C", ...LEVELS.flatMap(level => level.problems).filter(problem => !problem.fragments && /C\(=O\)|C=O|O=C/.test(problem.smiles)).map(problem => problem.smiles)];
    expect(targets.length).toBeGreaterThan(10);
    let ketoneType = 0;
    for (const smiles of targets) {
      const carbonyls = doubles(assembled(smiles)).filter(drawn => drawn.elements === "C=O");
      expect(carbonyls.length, smiles).toBeGreaterThan(0);
      for (const carbonyl of carbonyls) {
        if (carbonyl.carbonDegree === 3) {
          expectCentred(carbonyl, smiles);
          ketoneType++;
        } else {
          // An aldehyde's C=O is centred too; ChemDraft joins its strokes to the carbon's one other bond.
          expect(carbonyl.side, smiles).toBe("center");
        }
      }
    }
    expect(ketoneType).toBeGreaterThan(10);
  });

  it("leaves ring C=C and aromatic double bonds one-sided", () => {
    for (const smiles of ["CC1=CCCCC1", "Cc1ccccc1", "O=C1CCC=CC1"]) {
      const ringDoubles = doubles(assembled(smiles)).filter(drawn => drawn.elements === "C=C");
      expect(ringDoubles.length, smiles).toBeGreaterThan(0);
      for (const drawn of ringDoubles) {
        expect(drawn.side, smiles).not.toBe("center");
        expect(drawn.strokes, smiles).toHaveLength(2);
        expect(Math.min(...drawn.strokes), smiles).toBeLessThan(Math.max(...drawn.strokes));
      }
    }
  });
});
