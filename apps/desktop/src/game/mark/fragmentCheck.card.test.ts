import { describe, expect, it } from "vitest";
import { checkBeforeDeal, checkFragmentsBuildTarget, confirmedAnswerBeforeDeal, interchangeableCards } from "./fragmentCheck";
import { fragmentsForProblem, fragmentsFromCuts, generateFragments, preparedTarget, templateFromSmiles, type FragmentTemplate } from "./fragments";
import { LEVELS } from "./levels";

const cards = (...smiles: string[]) => smiles.map((entry, index) => templateFromSmiles(`card ${index}`, entry));

describe("the answer the check before a deal confirmed", () => {
  it("reports the cards of the answer the check before a deal confirmed, from the same cached search", () => {
    for (const problem of LEVELS.flatMap(level => level.problems).slice(0, 12)) {
      const templates = fragmentsForProblem(problem);
      expect(checkBeforeDeal(problem.smiles, templates).status, problem.name).toBe("buildable");
      // No built-in deal has a spare card: its answer uses every card.
      expect(confirmedAnswerBeforeDeal(problem.smiles, templates), problem.name).toEqual(templates.map((_, index) => index));
    }
    const ethanol = cards("C*", "*C*", "O*", "Cl*");
    expect(confirmedAnswerBeforeDeal("CCO", ethanol)).toEqual([0, 1, 2]);
    expect(confirmedAnswerBeforeDeal("CCN", ethanol)).toBeNull();
  });
});

describe("cards of one SMILES with other fixed hydrogens", () => {
  /** [CH2]C cut: C* with 2 hydrogens and C* with 3. */
  const radicalCut = () => {
    const [first, second] = generateFragments("[CH2]C");
    return first.atoms[0].hCount === 2 ? [first, second] : [second, first];
  };

  it("are different cards; one card with its atoms in another order is the same card", () => {
    const [ch2, ch3] = radicalCut();
    expect(ch2.smiles).toBe(ch3.smiles);
    expect(interchangeableCards(ch2, ch3)).toBe(false);
    expect(interchangeableCards(templateFromSmiles("CH3", "C*"), ch3)).toBe(true);
    const ethyl = templateFromSmiles("Et", "CC*");
    const flip = (index: number) => ethyl.atoms.length - 1 - index;
    const reordered: FragmentTemplate = {
      ...ethyl, atoms: [...ethyl.atoms].reverse(), bonds: ethyl.bonds.map(bond => ({ ...bond, a1: flip(bond.a1), a2: flip(bond.a2) }))
    };
    expect(interchangeableCards(ethyl, reordered)).toBe(true);
    const moved: FragmentTemplate = { ...ethyl, atoms: ethyl.atoms.map(atom => (atom.element === "C" ? { ...atom, hCount: 5 - atom.hCount } : atom)) };
    expect(interchangeableCards(ethyl, moved)).toBe(false);
  });

  it("are each tried by the search", () => {
    const cut = generateFragments("O([CH2])C");
    // The oxygen joins both carbons, whichever of the two C* cards comes first.
    expect(checkFragmentsBuildTarget("O([CH2])C", cut).status).toBe("buildable");
    expect(checkFragmentsBuildTarget("O([CH2])C", [...cut].reverse()).status).toBe("buildable");
  });

  it("make another deal for the cached check", () => {
    const [ch2, ch3] = radicalCut();
    const oxygen = templateFromSmiles("O", "O*");
    expect(confirmedAnswerBeforeDeal("CO", [ch3, ch2, oxygen])).toEqual([0, 2]);
    expect(confirmedAnswerBeforeDeal("CO", [ch2, ch3, oxygen])).toEqual([1, 2]);
  });
});

describe("the cache of the check before a deal", () => {
  /** A target cut at its one C-O bond, the carbon card first. */
  const cutAtCO = (smiles: string) => {
    const molecule = preparedTarget(smiles);
    const bond = Array.from({ length: molecule.getBonds() }, (_, index) => index)
      .find(index => ([0, 1] as const).map(end => molecule.getAtomLabel(molecule.getBondAtom(end, index))).sort().join() === "C,O")!;
    return fragmentsFromCuts(molecule, new Set([bond])).sort((a, b) => Number(a.smiles.includes("O")) - Number(b.smiles.includes("O")));
  };

  it("takes cards of one SMILES and one list of hydrogens, the open valence on another atom, for different cards", () => {
    const onCH = cutAtCO("[CH2][CH]O");
    const onCH2 = cutAtCO("O[CH2][CH]");
    // Both carbon cards read CC* with hydrogens 2, 1, 0; the open valence is on the CH in one and the CH2 in the other.
    expect(onCH[0].smiles).toBe(onCH2[0].smiles);
    expect(onCH[0].atoms.map(atom => atom.hCount)).toEqual([2, 1, 0]);
    expect(onCH2[0].atoms.map(atom => atom.hCount)).toEqual([2, 1, 0]);
    expect(onCH[0].bonds).not.toEqual(onCH2[0].bonds);
    // Either deal asked first, each gets its own verdict.
    expect(checkBeforeDeal("[CH2][CH]O", onCH2).status).toBe("unbuildable");
    expect(checkBeforeDeal("[CH2][CH]O", onCH).status).toBe("buildable");
    expect(checkBeforeDeal("O[CH2][CH]", onCH).status).toBe("unbuildable");
    expect(checkBeforeDeal("O[CH2][CH]", onCH2).status).toBe("buildable");
  });
});
