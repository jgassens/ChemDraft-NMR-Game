import { describe, expect, it } from "vitest";
import * as OCL from "openchemlib";
import { explainCarbonPeak, explainPeak } from "./peakExplanation";
import type { MarkMultiplet } from "./multiplets";
const peak: MarkMultiplet = { shift: 2, integration: 3, multiplicity: "t", jCouplings: [7, 7], isExchangeable: false, isDiastereotopic: false, isEstimate: true, source: "rule", atoms: [], sticks: [] };
function explain(smiles: string, atom: number, changes: Partial<MarkMultiplet> = {}) {
  const mol = OCL.Molecule.fromSmiles(smiles);
  return explainPeak(mol, { multiplet: 0, label: "Ha", color: "red", atoms: [atom] }, { ...peak, ...changes });
}
describe("peak explanations", () => {
  it("describes ethanol neighbours and predicted values", () => {
    const methyl = explain("CCO", 0);
    expect(methyl.splitting).toContain("2 neighbouring H on the CH2, so n+1 = 3 lines: a triplet, as predicted");
    expect(methyl.header).toContain("Predicted Ha: δ ≈2.00 ppm, t, 3H, J = 7 Hz");
    expect(explain("CCO", 1).shift).toContain("next to the alcohol OH, which deshields it");
    expect(explain("CCO", 2, { isExchangeable: true, integration: 1 }).splitting).toContain("An exchangeable proton usually shows no coupling");
    expect(explain("CCO", 2, { isExchangeable: true }).splitting).toContain("Exchangeable protons usually show no coupling");
  });
  it("identifies carbonyl types and aldehydes", () => {
    expect(explain("CC(=O)OCC", 0).shift).toContain("ester carbonyl");
    expect(explain("CC(=O)O", 0).shift).toContain("carboxylic acid carbonyl");
    expect(explain("CC=O", 1).shift).toContain("aldehyde H");
    expect(explain("CC(=O)C", 0).shift).toContain("ketone carbonyl");
  });
  it("recognizes aromatic environments and different neighbouring groups", () => {
    expect(explain("Cc1ccccc1", 0).shift).toContain("aromatic ring");
    expect(explain("CCC(C)C", 2).splitting).toContain("8 neighbouring carbon-bound H");
  });
});

describe("plain explanations", () => {
  it("explains ethyl acetate and simple predicted splitting", () => {
    const methylene = explain("CCOC(=O)C", 1, { multiplicity: "q", integration: 2 });
    expect(methylene.protons).toBe("Which protons: the CH2 protons, on the carbon bonded to the CH3 and the ester O.");
    expect(methylene.shift).toContain("next to the ester O, which deshields it (moves it downfield)");
    expect(methylene.splitting).toContain("3 neighbouring H on the CH3, so n+1 = 4 lines: a quartet, as predicted.");
    expect(methylene.splitting).not.toContain("complex");
    const methyl = explain("CCOC(=O)C", 0);
    expect(methyl.splitting).toContain("2 neighbouring H on the CH2, so n+1 = 3 lines: a triplet, as predicted.");
    expect(methyl.splitting).not.toContain("complex");
    expect(explain("Cc1ccccc1", 0).protons).toContain("bonded to the aromatic ring");
  });
});

describe("carbon peak explanations", () => {
  function carbon(smiles: string, atom: number, count = 1) {
    return explainCarbonPeak(OCL.Molecule.fromSmiles(smiles), { multiplet: 0, label: "Ca", color: "red", atoms: [atom] }, { ...peak, nucleus: "13C", integration: count });
  }
  it("describes the four ethyl acetate carbon environments", () => {
    const ester = carbon("CCOC(=O)C", 3);
    expect(ester.header).toContain("≈2.0 ppm, singlet (proton-decoupled), 1 equivalent carbon");
    expect(ester.protons).toContain("ester C=O carbon");
    expect(ester.shift).toContain("160–185 ppm");
    expect(carbon("CCOC(=O)C", 1).shift).toContain("attached to O");
    expect(carbon("CCOC(=O)C", 0).protons).toContain("CH3 of an ethyl group");
    expect(carbon("CCOC(=O)C", 5).shift).toContain("Alkyl sp3");
    expect(Object.values(ester).join(" ")).not.toMatch(/integration|n\+1|\dH/);
    expect(ester.splitting).toBe("");
  });
  it("distinguishes aromatic CH, quaternary carbon and methyl without calling aromatic bonds alkenes", () => {
    expect(carbon("Cc1ccccc1", 0).protons).toContain("CH3");
    expect(carbon("Cc1ccccc1", 1).protons).toContain("quaternary aromatic carbon");
    const ring = carbon("Cc1ccccc1", 2, 2);
    expect(ring.protons).toContain("aromatic CH");
    expect(ring.header).toContain("2 equivalent carbons");
    expect(ring.shift).not.toContain("C=C");
  });
  it("recognizes aldehydes, ketones, nitriles and alkynes", () => {
    expect(carbon("CC=O", 1).protons).toContain("aldehyde C=O");
    expect(carbon("CC(=O)C", 1).shift).toContain("190–220 ppm");
    expect(carbon("CC(=O)C", 1).protons).toContain("ketone C=O");
    expect(carbon("N#Cc1ccccc1", 1).protons).toContain("nitrile carbon");
    expect(carbon("C#CC", 0).shift).toContain("Alkyne sp");
  });
  it("names carboxylate and thioester carbonyls with suitable general ranges", () => {
    const carboxylate = carbon("CC(=O)[O-]", 1);
    expect(carboxylate.protons).toContain("carboxylate C=O carbon");
    expect(carboxylate.shift).toContain("170–185 ppm");
    const thioester = carbon("CC(=O)SC", 1);
    expect(thioester.protons).toContain("thioester C=O carbon");
    expect(thioester.shift).toContain("190–200 ppm");
  });
  it.each(["CCCO", "CCCBr", "CCCC(=O)C"])("calls the terminal methyl a chain end in %s", smiles => {
    expect(carbon(smiles, 0).protons).toContain("chain-end CH3");
    expect(explain(smiles, 0).protons).not.toContain("ethyl");
  });
  it("names quaternary sp3 carbons without repeating carbon", () => {
    expect(carbon("COC(C)(C)C", 2).protons).toContain("a quaternary carbon.");
    expect(carbon("CCC(C)(C)O", 2).protons).toContain("a quaternary carbon.");
  });
  it.each([
    ["CC=NO", 1, "C=N", "150–170"],
    ["CC(=S)N", 1, "C=S", "190–210"],
    ["COC(=O)N", 2, "carbamate", "150–160"],
    ["NC(=O)N", 1, "urea", "150–160"]
  ])("describes the functional carbon in %s", (smiles, atom, name, range) => {
    expect(carbon(smiles, atom).protons).toContain(name);
    expect(carbon(smiles, atom).shift).toContain(range);
  });
});

describe("explanation regressions", () => {
  it.each([
    ["Cc1ccccc1", 0, 2], ["CCc1ccccc1", 1, 3],
    ["CC(=O)OCc1ccccc1", 4, 6], ["COC(=O)c1ccccc1O", 5, 5]
  ])("does not call aromatic bonds alkenes in %s", (smiles, side, ring) => {
    const sideShift = explain(smiles, side).shift;
    if (side !== ring) expect(sideShift).toContain("next to an aromatic ring (benzylic)");
    expect(sideShift).not.toContain("C=C");
    const ringShift = explain(smiles, ring).shift;
    expect(ringShift).toContain("on an aromatic ring");
    expect(ringShift).not.toContain("C=C");
    expect(ringShift.match(/aromatic ring/g)).toHaveLength(1);
  });
  it("classifies phenols and carbonyl derivatives without calling formyl groups aldehydes", () => {
    expect(explain("COC(=O)c1ccccc1O", 10, { isExchangeable: true }).shift).toContain("Phenol OH");
    expect(explain("COC=O", 2).shift).not.toContain("aldehyde H");
    expect(explain("NC=O", 1).shift).not.toContain("aldehyde H");
    expect(explain("CC(=O)Cl", 0).shift).toContain("an acid chloride carbonyl");
    expect(explain("CC(=O)OC(=O)C", 0).shift).toContain("an anhydride carbonyl");
    expect(explain("CC(=O)OC", 0).shift).toContain("an ester carbonyl");
    expect(explain("CC(=O)N", 0).shift).toContain("an amide carbonyl");
    expect(explain("CC=O", 0).shift).toContain("an aldehyde carbonyl");
    expect(explain("CC(=O)F", 0).shift).toContain("an acyl halide carbonyl (C=O)");
  });
  it("uses grammatical aromatic and exchangeable proton wording", () => {
    expect(explain("c1ccccc1", 0, { integration: 1 }).shift).toContain("This H is on an aromatic ring");
    for (const integration of [1, 2]) {
      expect(explain("CCO", 2, { integration, isExchangeable: true }).shift).toContain(
        `Alcohol OH proton${integration === 1 ? "" : "s"}: exchangeable with other OH/NH protons, so coupling is usually not seen, the peak is often broad, and its shift varies with concentration.`
      );
      expect(explain("NC(=O)N", 0, { integration, isExchangeable: true }).shift).toContain(
        `Urea NH proton${integration === 1 ? "" : "s"}: exchangeable with other OH/NH protons, so coupling is usually not seen, the peak is often broad, and its shift varies with concentration.`
      );
    }
  });
  it("describes simple singlets and other couplings without contradicting the prediction", () => {
    expect(explain("CC(=O)C", 0, { multiplicity: "s" }).splitting).toContain("no H on neighbouring atoms, so a singlet");
    expect(explain("C=C", 0, { multiplicity: "dd" }).splitting).toContain("other couplings");
    expect(explain("C#CC", 0, { multiplicity: "t" }).splitting).toContain("other couplings");
    expect(explain("CC", 0, { multiplicity: "q" }).splitting).toContain("4 lines");
  });
  it("explains complex patterns alongside the simple neighbour count", () => {
    const vinyl = explain("C=CC1=CC=CC=C1", 1, { multiplicity: "dd" }).splitting;
    expect(vinyl).toContain("2 neighbouring carbon-bound H");
    expect(vinyl).toContain("n+1 rule gives 3 lines");
    expect(vinyl).toContain("non-equivalent neighbouring H");
    const terminal = explain("C=CC1=CC=CC=C1", 0, { multiplicity: "dd" }).splitting;
    expect(terminal).toContain("1 neighbouring carbon-bound H");
    expect(terminal).toContain("n+1 rule gives 2 lines");
    expect(terminal).toContain("geminal couplings");
    const middle = explain("CCCC", 1, { multiplicity: "m" }).splitting;
    expect(middle).toContain("5 neighbouring carbon-bound H");
    expect(middle).toContain("n+1 rule gives 6 lines");
    expect(middle).toContain("non-equivalent neighbouring H");
    const branched = explain("CC(C)C", 1, { multiplicity: "m" }).splitting;
    expect(branched).toContain("9 neighbouring carbon-bound H");
    expect(branched).toContain("n+1 rule gives 10 lines");
    expect(branched).not.toContain("non-equivalent neighbouring H");
  });
});

describe("shared environment classification", () => {
  it.each([
    ["c1ccncc1", 2, "aromatic carbon"], ["c1ccc2ncccc2c1", 3, "aromatic"],
    ["c1ncc[nH]1", 0, "aromatic"], ["n1cnccc1", 1, "aromatic"],
    ["[O-][N+](=O)c1ccccc1", 3, "aromatic"], ["CC=NO", 1, "imine"],
    ["CC=NC", 1, "imine"], ["CC(=S)N", 1, "thiocarbonyl"],
    ["COC(=O)N", 2, "carbamate"], ["NC(=O)N", 1, "urea"],
    ["COC(=O)OC", 2, "carbonate"], ["CC(=O)Cl", 1, "acid chloride"],
    ["CC(=O)OC(=O)C", 1, "anhydride"], ["N#Cc1ccccc1", 1, "nitrile"],
    ["Cc1ccccc1", 0, "CH3"], ["CC(C)(C)C", 1, "quaternary"],
    ["CC(C)C", 1, "CH"], ["CCOC(=O)C", 3, "ester"],
    ["CCO", 1, "CH2"], ["Oc1ccccc1", 1, "aromatic"],
    ["CCCO", 0, "CH3"], ["CCCC(=O)C", 3, "ketone"],
    ["C=Cc1ccccc1", 0, "alkene"], ["C#CC", 0, "alkyne"],
    ["CC=O", 1, "aldehyde"], ["CC(=O)O", 1, "carboxylic acid"],
    ["CC(=O)N", 1, "amide"], ["CCN", 1, "CH2"],
    ["CCCl", 1, "CH2"], ["COC", 0, "CH3"], ["CCC", 1, "CH2"]
  ])("describes the carbon environment of %s", (smiles, atom, wording) => {
    const mol = OCL.Molecule.fromSmiles(smiles);
    const assignment = { multiplet: 0, label: "a", color: "red", atoms: [atom] };
    const carbon = explainCarbonPeak(mol, assignment, { ...peak, nucleus: "13C" });
    expect(carbon.protons).toContain(wording);
    const proton = explainPeak(mol, assignment, peak);
    expect(proton.protons).not.toContain("bonded to the C.");
    if (mol.isAromaticAtom(atom)) {
      expect(`${carbon.protons} ${proton.shift}`).not.toMatch(/C=C|C=N/);
    }
  });
  it("guards every generated explanation in the molecule table for article and duplication errors", () => {
    const molecules: Array<[string, number]> = [
      ["c1ccncc1", 2], ["c1ccc2ncccc2c1", 3], ["c1ncc[nH]1", 0], ["n1cnccc1", 1],
      ["[O-][N+](=O)c1ccccc1", 3], ["CC=NO", 1], ["CC=NC", 1], ["CC(=S)N", 1],
      ["COC(=O)N", 2], ["NC(=O)N", 1], ["COC(=O)OC", 2], ["CC(=O)Cl", 1],
      ["CC(=O)OC(=O)C", 1], ["N#Cc1ccccc1", 1], ["Cc1ccccc1", 0], ["CC(C)(C)C", 1],
      ["CC(C)C", 1], ["CCOC(=O)C", 3], ["CCO", 1], ["Oc1ccccc1", 1], ["CCCO", 0],
      ["CCCC(=O)C", 3], ["C=Cc1ccccc1", 0], ["C#CC", 0], ["CC=O", 1],
      ["CC(=O)O", 1], ["CC(=O)N", 1], ["CCN", 1], ["CCCl", 1], ["COC", 0], ["CCC", 1]
    ];
    const text: string[] = [];
    for (const [smiles] of molecules) {
      const mol = OCL.Molecule.fromSmiles(smiles);
      for (let atom = 0; atom < mol.getAllAtoms(); atom++) {
        const assignment = { multiplet: 0, label: "Ha", color: "red", atoms: [atom] };
        const exchangeable = ["O", "N"].includes(mol.getAtomLabel(atom));
        for (const integration of [1, 2, ...(exchangeable ? [1.5] : [])]) {
          text.push(...Object.values(explainPeak(mol, assignment, { ...peak, nucleus: "1H", integration, isExchangeable: exchangeable })));
          text.push(...Object.values(explainCarbonPeak(mol, assignment, { ...peak, nucleus: "13C", integration })));
        }
      }
    }
    const all = text.join(" ");
    const vowelSound = /^(?!(?:urea|uracil|one|unit)\b)[aeiou]/i;
    const consonantSound = /^(?:urea\b|uracil\b|one\b|unit\b|[^aeiou\W])/i;
    for (const word of ["urea", "uracil", "one", "unit"]) expect(word).toMatch(consonantSound);
    for (const match of all.matchAll(/\b(an?)\s+([A-Za-z]+)/gi)) {
      const [, article, word] = match;
      if (article.toLowerCase() === "an") expect(word).not.toMatch(consonantSound);
      else expect(word).not.toMatch(vowelSound);
    }
    expect(all).not.toMatch(/\b(?:a|an)\s+(?:\w+\s+)*protons\b/i);
    expect(all).not.toMatch(/\b(?:a|an)\s+(?:\w+\s+)*carbons\b/i);
    expect(all).not.toMatch(/\b(?:a|an)\s+(?:\w+\s+)*groups\b/i);
    expect(all).not.toMatch(/\b(carbonyl)\s+\1\b/i);
    expect(all).not.toMatch(/\b([A-Za-z]+)\s+\1\b/i);
    expect(all).not.toMatch(/\b(?:the\s+)?\d+\.\d+\s+(?:\w+\s+)*protons\b/i);
    for (const match of all.matchAll(/\b([A-Z][A-Za-z]*(?:\s+[A-Z][A-Za-z]*)*) (protons?): usually (show|shows) no coupling/g)) {
      expect(match[2] === "proton").toBe(match[3] === "shows");
      expect(match[1]).not.toMatch(/\b(?:a|an|the)\b/i);
    }
    expect(all).not.toMatch(/\b(?:a|an|the)\s+(?:Carboxylic|Phenol|Alcohol|Exchangeable|Amide|Urea|Carbamate|Amine)\b/);
  });
  it.each([["c1ccncc1", 2, 4], ["n1cnccc1", 3, 5], ["Cc1ccccc1", 2, 6]])(
    "gives equivalent positions the same explanation in %s", (smiles, a, b) => {
      expect(explain(smiles, a)).toEqual(explain(smiles, b));
      const mol = OCL.Molecule.fromSmiles(smiles);
      const assignment = { multiplet: 0, label: "Ca", color: "red", atoms: [a] };
      expect(explainCarbonPeak(mol, assignment, peak)).toEqual(explainCarbonPeak(mol, { ...assignment, atoms: [b] }, peak));
    });
  it("names oxime nitrogen and counts equivalent methyl neighbours", () => {
    expect(explain("CC=NO", 1).shift).toContain("imine/oxime N");
    expect(explain("CC=NO", 3, { isExchangeable: true, integration: 1 }).protons).toContain("imine/oxime N");
    expect(explain("CC(C)C", 1, { multiplicity: "m", integration: 1 }).protons).toContain("three CH3 groups");
    expect(explain("CC(C)C", 1, { multiplicity: "m" }).splitting).toContain("nine equivalent methyl H");
    expect(explain("COC(=O)OC", 0).shift).toContain("carbonate O");
  });
  it.each([["CC=NO", 1], ["CC=NC", 1], ["CC(=S)N", 1], ["[O-][N+](=O)c1ccccc1", 3], ["N#Cc1ccccc1", 1]])(
    "does not label non-amine nitrogen as amine in %s", (smiles, atom) => {
      expect(Object.values(explain(smiles, atom)).join(" ")).not.toMatch(/\bamine\b/);
    });
});
