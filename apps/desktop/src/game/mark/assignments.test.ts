// @vitest-environment node
/**
 * The solved spectrum's peak assignments (Mark's v17.7 Ha, Hb, ... on the spectrum and on the structure)
 * come from the ChemDraft predictor's atom refs, on ChemDraft's depiction of the answer: the real lookup
 * predictor (HOSE tables, as the game's worker uses them while the GNN downloads) predicts known targets
 * from their SMILES, and every labelled peak, every legend line and every structure pill must name exactly
 * the atoms that predictor tied the peak to. A peak tied to no atom is never labelled.
 */
import { describe, expect, it } from "vitest";
import * as OCL from "openchemlib";
import { GNN_METHOD_LABEL, PREDICTION_OPTIONS, sharedLookupPredictor, type NmrPredictionResult } from "@nmr-game/core/predictor";
import { fakeResult } from "../../../../../games/nmr-game/src/tests/fakePrediction";
import { ASSIGN_PALETTE, assignPeaks, atomAssignments } from "./assignments";
import { LEVELS } from "./levels";
import { predictionToMultiplets } from "./multiplets";
import { layoutPeakPills, pillRows, PILL_H, xAtPpm } from "./spectrumRenderer";
import { BADGE_FONT, structureCardLayout, type StructureCardLayout } from "./structureCard";
import { READBACK_NOTE, readbackMatches, targetAssignments } from "./targetAssignments";
import { depictTarget, type TargetDepiction } from "./targetDepiction";

/** A proportional measure (narrow i/l/., wide m/w), so nothing below relies on a monospace guess. */
const measure = (text: string, font = BADGE_FONT) => {
  const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 10);
  return [...text].reduce((sum, ch) => sum + size * (/[il.·:,()/]/.test(ch) ? 0.3 : /[mwMWH]/.test(ch) ? 0.85 : /\s/.test(ch) ? 0.3 : 0.58), 0);
};

async function lookupResult(smiles: string): Promise<NmrPredictionResult> {
  const predictor = await sharedLookupPredictor();
  return predictor.predict({ structure: { format: "smiles", value: smiles }, nuclei: ["1H"], options: PREDICTION_OPTIONS });
}

/** As app.ts predictTarget: the identity ids, then the letters only through the verified gate (targetAssignments). */
async function predictTarget(smiles: string, transform: (result: NmrPredictionResult) => NmrPredictionResult = result => result) {
  const result = transform(await lookupResult(smiles));
  const molecule = OCL.Molecule.fromSmiles(smiles);
  const count = molecule.getAllAtoms();
  const multiplets = predictionToMultiplets(result, Array.from({ length: count }, (_, atom) => String(atom)));
  const refs = result.resonances.filter(resonance => resonance.nucleus === "1H")
    .map(resonance => ({ ppm: resonance.deltaPpm, atoms: [...new Set(resonance.atomRefs.map(ref => ref.sourceAtomIndex))].sort((a, b) => a - b) }));
  const gated = targetAssignments(result, multiplets, molecule, depictTarget(smiles));
  return { result, molecule, multiplets, refs, assignments: gated.assignments, note: gated.note };
}

const ready = (smiles: string): TargetDepiction => {
  const depiction = depictTarget(smiles);
  if (depiction.status !== "ready") throw new Error(`${smiles}: ${depiction.reason}`);
  return depiction;
};

/** His expanded panel at 1280 x 800: 315 + 128 px, less the 32 px header and the border; 1280 less his 12 px insets. */
const WIDE = { width: 1254, height: 409 };

const layoutFor = (smiles: string, prediction: Awaited<ReturnType<typeof predictTarget>>, hovered: number | null = null): StructureCardLayout => {
  const layout = structureCardLayout({
    width: 900, height: 420, midY: 230, padLeft: 24, padRight: 24, name: "Test", depiction: depictTarget(smiles),
    multiplets: prediction.multiplets, assignments: prediction.assignments, note: prediction.note, hovered, measure
  });
  if (!layout) throw new Error("no card");
  return layout;
};

const boxesOverlap = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe("peak assignments from the predictor's atom refs", () => {
  it("labels each ethyl acetate peak with exactly the atoms the predictor tied it to, on ChemDraft's depiction", async () => {
    const smiles = "CCOC(=O)C";
    const prediction = await predictTarget(smiles);
    const { multiplets, assignments, refs } = prediction;
    expect(multiplets).toHaveLength(3);
    // Downfield first: OCH2 (atom 1), C(=O)CH3 (atom 5), CH2CH3 (atom 0), as the predictor numbers them.
    expect(assignments.map(assignment => assignment && [assignment.label, assignment.color, assignment.atoms])).toEqual([
      ["Ha", ASSIGN_PALETTE[0], [1]], ["Hb", ASSIGN_PALETTE[1], [5]], ["Hc", ASSIGN_PALETTE[2], [0]]
    ]);
    // Every labelled peak's atoms are the predictor's own refs for that peak (multiplets are sorted downfield).
    for (const [index, assignment] of assignments.entries()) {
      const ref = refs.find(entry => Math.abs(entry.ppm - multiplets[index].shift) < 1e-9)!;
      expect(assignment!.atoms, `peak ${index}`).toEqual(ref.atoms);
    }

    const depiction = ready(smiles);
    // Atom k of ChemDraft's depiction is OpenChemLib's atom k of the SMILES, element for element.
    expect(depiction.molecule.atoms.map(atom => atom.element)).toEqual(["C", "C", "O", "C", "O", "C"]);
    const layout = layoutFor(smiles, prediction);
    expect(layout.molecule).not.toBeNull();
    expect(layout.badges.map(badge => [badge.atom, badge.text, badge.color]).sort()).toEqual([
      [0, "Hc", ASSIGN_PALETTE[2]], [1, "Ha", ASSIGN_PALETTE[0]], [5, "Hb", ASSIGN_PALETTE[1]]
    ]);
    // Each pill sits beside its atom: 15-18 px out from a bare carbon, but pushed further out (still under 45 px)
    // to clear a wide condensed label such as a CH3 or CH2 (structureCard.test.ts covers label overlap).
    const { box, zoom, origin } = layout.molecule!;
    for (const badge of layout.badges) {
      const atom = depiction.molecule.atoms[badge.atom];
      const distance = Math.hypot(box.x + (atom.x - origin.x) * zoom - badge.x, box.y + (atom.y - origin.y) * zoom - badge.y);
      expect(distance, `pill of atom ${badge.atom}`).toBeGreaterThan(14.9);
      expect(distance, `pill of atom ${badge.atom}`).toBeLessThan(45);
      // Atom 1 is the bare chain carbon (no drawn label), so its pill keeps the original short offset.
      if (badge.atom === 1) expect(distance, "pill of the unlabelled atom 1").toBeLessThan(18.1);
    }
    expect(layout.legend.map(line => line.text)).toEqual(
      assignments.map((assignment, index) => `${assignment!.label}: ${multiplets[index].isEstimate ? "≈" : ""}${multiplets[index].shift.toFixed(2)} ppm (${multiplets[index].integration}H, ${multiplets[index].multiplicity})`)
    );
    // Hovering a peak highlights its legend line and its structure pill only.
    const hovered = layoutFor(smiles, prediction, 1);
    expect(hovered.badges.filter(badge => badge.highlighted).map(badge => badge.atom)).toEqual([5]);
    expect(hovered.legend.filter(line => line.highlighted).map(line => line.multiplet)).toEqual([1]);
  });

  it("puts one pill on each of the equivalent atoms the predictor groups (toluene's ring CH pairs)", async () => {
    const smiles = "Cc1ccccc1";
    const prediction = await predictTarget(smiles);
    const byAtom = atomAssignments(prediction.assignments);
    for (const [index, assignment] of prediction.assignments.entries()) {
      expect(assignment, `peak ${index}`).not.toBeNull();
      const ref = prediction.refs.find(entry => Math.abs(entry.ppm - prediction.multiplets[index].shift) < 1e-9)!;
      expect(assignment!.atoms).toEqual(ref.atoms);
      for (const atom of ref.atoms) expect(byAtom.get(atom)).toContain(assignment);
    }
    const layout = layoutFor(smiles, prediction);
    const assignedAtoms = prediction.assignments.flatMap(assignment => assignment!.atoms).sort((a, b) => a - b);
    expect(layout.badges.map(badge => badge.atom).sort((a, b) => a - b)).toEqual(assignedAtoms);
    // The quaternary ring carbon (atom 1) carries no proton and gets no pill.
    expect(assignedAtoms).not.toContain(1);
  });

  it("never labels a peak the predictor tied to no atom of the structure", () => {
    // fakeResult ties peak k to atom k: atoms 0 and 1 exist, atom 7 does not (a ref the structure lacks).
    const base = fakeResult([{ nucleus: "1H", peaks: [{ ppm: 4.1, nH: 2, multiplicity: "q" }, { ppm: 2.0, nH: 3, multiplicity: "s" }] }]);
    const result = {
      ...base,
      resonances: [
        ...base.resonances,
        { ...base.resonances[1], id: "1H-extra", deltaPpm: 1.2, atomRefs: [{ sourceAtomIndex: 7, element: "C" }] },
        { ...base.resonances[1], id: "1H-none", deltaPpm: 0.9, atomRefs: [] }
      ]
    };
    const multiplets = predictionToMultiplets(result, ["0", "1", "2"]);
    const assignments = assignPeaks(multiplets, 3);
    expect(assignments.map(assignment => assignment?.label ?? null)).toEqual(["Ha", "Hb", null, null]);
    // An atom without a hydrogen is a numbering mismatch: the peak is not placed on it.
    expect(assignPeaks(multiplets, 3, atom => atom !== 1).map(assignment => assignment?.label ?? null)).toEqual(["Ha", null, null, null]);
    // No pill for the unassigned peaks over the spectrum either.
    const rows = pillRows(900, 420, 1);
    const pills = layoutPeakPills(assignments, multiplets, 900, ppm => xAtPpm(ppm, 900), rows, text => measure(text));
    expect(pills.map(pill => pill.multiplet).sort()).toEqual([0, 1]);
    expect(pills.map(pill => pill.text).sort()).toEqual(["Ha · 2H (q)", "Hb · 3H (s)"]);
  });

  it("keeps his pills apart and inside the plot when peaks crowd together", () => {
    const multiplets = Array.from({ length: 6 }, (_, index) => ({
      shift: 1.2 + index * 0.03, integration: 1, multiplicity: "m", jCouplings: [], isExchangeable: false, isDiastereotopic: false,
      isEstimate: false, source: "hose" as const, atoms: [index], sticks: []
    }));
    const assignments = assignPeaks(multiplets, 6);
    // His panels as the page sizes them: 375 px wide (290 + 107 px expanded) and 1280 x 800.
    for (const [width, height] of [[351, 365], [WIDE.width, WIDE.height]]) {
      const rows = pillRows(width, height, 1);
      const pills = layoutPeakPills(assignments, multiplets, width, ppm => xAtPpm(ppm, width), rows, text => measure(text));
      expect(pills).toHaveLength(6);
      for (const pill of pills) {
        expect(pill.x).toBeGreaterThanOrEqual(24 + 2 - 1e-9);
        expect(pill.x + pill.pw).toBeLessThanOrEqual(width - 24 - 2 + 1e-9);
        expect(pill.y).toBeGreaterThanOrEqual(rows.minTopY - 1e-9);
      }
      for (let i = 0; i < pills.length; i++) {
        for (let j = i + 1; j < pills.length; j++) {
          const [a, b] = [pills[i], pills[j]];
          expect(boxesOverlap({ x: a.x, y: a.y, w: a.pw, h: PILL_H }, { x: b.x, y: b.y, w: b.pw, h: PILL_H }), `${width}: ${a.text} / ${b.text}`).toBe(false);
        }
      }
    }
  });

  it("gives a GNN-labelled result the same letters (the letters come from the atom refs, whatever made the shift)", async () => {
    // The game's GNN path returns the same structure readback (the HOSE engine's, which GnnShiftPredictor
    // keeps) with GNN-labelled resonances; the real model is not loaded in unit tests.
    const smiles = "CCOC(=O)C";
    const lookup = await predictTarget(smiles);
    const gnn = await predictTarget(smiles, result => ({
      ...result, resonances: result.resonances.map(resonance => ({ ...resonance, method: GNN_METHOD_LABEL }))
    }));
    expect(gnn.note).toBeNull();
    expect(gnn.assignments).toEqual(lookup.assignments);
  });

  it("gives no letters unless the predictor's readback is the game's reading atom for atom (same-element permutations too)", async () => {
    const smiles = "CCO";
    const molecule = OCL.Molecule.fromSmiles(smiles);
    const result = await lookupResult(smiles);
    expect(readbackMatches(result.depiction, molecule)).toBe(true);
    // Atoms 0 and 1 (both carbon) swapped: the element-only check would pass; the bonds do not.
    const swap = (index: number) => (index === 0 ? 1 : index === 1 ? 0 : index);
    const permuted = {
      ...result.depiction!,
      atoms: result.depiction!.atoms.map((atom, index) => ({ ...result.depiction!.atoms[swap(index)], index })),
      bonds: result.depiction!.bonds.map(bond => ({ ...bond, from: swap(bond.from), to: swap(bond.to) }))
    };
    expect(readbackMatches(permuted, molecule)).toBe(false);
    expect(readbackMatches(undefined, molecule)).toBe(false);
    expect(readbackMatches({ ...result.depiction!, atoms: result.depiction!.atoms.slice(1) }, molecule)).toBe(false);
    expect(readbackMatches({ ...result.depiction!, atoms: result.depiction!.atoms.map(atom => (atom.index === 2 ? { ...atom, charge: -1 } : atom)) }, molecule)).toBe(false);
    const gated = await predictTarget(smiles, raw => ({ ...raw, depiction: permuted }));
    expect(gated.note).toBe(READBACK_NOTE);
    expect(gated.assignments.every(assignment => assignment === null)).toBe(true);
    // The card still shows the structure, with the note and no pills or legend.
    const layout = layoutFor(smiles, gated);
    expect(layout.molecule).not.toBeNull();
    expect(layout.badges).toEqual([]);
    expect(layout.legend).toEqual([]);
    expect(layout.subtitle.join(" ")).toBe(READBACK_NOTE);
  });

  it("splits a pill of two peaks (Ha/Hb) into one hover region per peak", () => {
    const smiles = "CC";
    const multiplets = [0, 1].map(index => ({
      shift: 1 + index * 0.1, integration: 3, multiplicity: "s", jCouplings: [], isExchangeable: false, isDiastereotopic: true,
      isEstimate: false, source: "hose" as const, atoms: [0], sticks: []
    }));
    const assignments = assignPeaks(multiplets, 2);
    const layout = structureCardLayout({
      width: 900, height: 420, midY: 230, padLeft: 24, padRight: 24, name: "Ethane", depiction: depictTarget(smiles),
      multiplets, assignments, hovered: null, measure
    })!;
    const badge = layout.badges.find(entry => entry.atom === 0)!;
    expect(badge.text).toBe("Ha/Hb");
    const regions = layout.hitTargets.filter(hit => hit.box.y < badge.y && hit.box.y + hit.box.h > badge.y);
    expect(regions.map(region => region.multiplet)).toEqual([0, 1]);
    const [a, b] = regions.map(region => region.box);
    expect(a.x + a.w).toBeCloseTo(b.x, 6);
    // The left half is over "Ha", the right over "Hb".
    expect(a.x).toBeLessThan(badge.x - badge.w / 2);
    expect(b.x + b.w).toBeGreaterThan(badge.x + badge.w / 2);
    expect(a.x + a.w).toBeGreaterThan(badge.x - badge.w / 2 + 4 + measure("Ha"));
    expect(a.x + a.w).toBeLessThan(badge.x - badge.w / 2 + 4 + measure("Ha/"));
  });
});

describe("no overlapping labels on any built-in puzzle at 1280 x 800", () => {
  const problems = LEVELS.flatMap(level => level.problems);
  it("lays every solved puzzle's spectrum pills and structure pills out without overlap", async () => {
    let checked = 0;
    for (const problem of problems) {
      const prediction = await predictTarget(problem.smiles);
      expect(prediction.note, problem.name).toBeNull();
      const rows = pillRows(WIDE.width, WIDE.height, 1);
      const pills = layoutPeakPills(prediction.assignments, prediction.multiplets, WIDE.width, ppm => xAtPpm(ppm, WIDE.width), rows, text => measure(text, "700 10px 'JetBrains Mono'"));
      for (let i = 0; i < pills.length; i++) {
        for (let j = i + 1; j < pills.length; j++) {
          const [a, b] = [pills[i], pills[j]];
          expect(boxesOverlap({ x: a.x, y: a.y, w: a.pw, h: PILL_H }, { x: b.x, y: b.y, w: b.pw, h: PILL_H }), `${problem.name}: ${a.text} / ${b.text}`).toBe(false);
        }
      }
      const card = structureCardLayout({
        width: WIDE.width, height: WIDE.height, midY: 0.64 * WIDE.height, padLeft: 24, padRight: 24, name: problem.name,
        depiction: depictTarget(problem.smiles), multiplets: prediction.multiplets, assignments: prediction.assignments, hovered: null, measure
      });
      expect(card, problem.name).not.toBeNull();
      const badges = card!.badges.map(badge => ({ x: badge.x - badge.w / 2, y: badge.y - badge.h / 2, w: badge.w, h: badge.h }));
      for (let i = 0; i < badges.length; i++) {
        for (let j = i + 1; j < badges.length; j++) {
          expect(boxesOverlap(badges[i], badges[j]), `${problem.name}: ${card!.badges[i].text} / ${card!.badges[j].text}`).toBe(false);
        }
      }
      checked++;
    }
    expect(checked).toBe(problems.length);
  }, 60_000);
});
