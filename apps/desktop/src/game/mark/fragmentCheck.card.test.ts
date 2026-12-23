import { describe, expect, it } from "vitest";
import {
  cardCanBeInAnswer, cardCanBeInAnswerBeforeDeal, checkBeforeDeal, checkFragmentsBuildTarget, confirmedAnswerBeforeDeal, interchangeableCards, NODE_BUDGET
} from "./fragmentCheck";
import { fragmentsForProblem, generateFragments, templateFromSmiles, type FragmentTemplate } from "./fragments";
import { LEVELS } from "./levels";

const cards = (...smiles: string[]) => smiles.map((entry, index) => templateFromSmiles(`card ${index}`, entry));

describe("the bounded check that a given card can be part of an answer", () => {
  it("finds an answer that uses a needed card, and none for a spare card no answer can use", () => {
    const ethanol = cards("C*", "*C*", "O*", "Cl*");
    expect(cardCanBeInAnswer("CCO", ethanol, 0).status).toBe("buildable");
    expect(cardCanBeInAnswer("CCO", ethanol, 2).status).toBe("buildable");
    expect(cardCanBeInAnswer("CCO", ethanol, 3).status).toBe("unbuildable");
    // The set as a whole still builds: the forced search is a check of its own.
    expect(checkFragmentsBuildTarget("CCO", ethanol).status).toBe("buildable");
  });

  it("finds an answer through a card the first answer found leaves out", () => {
    // Butane from four one-carbon cards or from C*, *CC* and C*: either way is an answer.
    const butane = cards("C*", "*C*", "*C*", "C*", "*CC*");
    // The answer the check confirms leaves *CC* out.
    expect(confirmedAnswerBeforeDeal("CCCC", butane)).toEqual([0, 1, 2, 3]);
    for (const card of [0, 1, 2, 3, 4]) expect(cardCanBeInAnswer("CCCC", butane, card).status, `card ${card}`).toBe("buildable");
    // Two *C* cards and a *CC* card cannot all be in one answer: a card with three carbons too many is refused.
    expect(cardCanBeInAnswer("CCCC", cards("C*", "*CCCCC*", "C*", "*CC*"), 1).status).toBe("unbuildable");
  });

  it("says undecided when the budget runs out, and for a hydrogen card, and refuses a card that is not dealt", () => {
    const ethanol = cards("C*", "*C*", "O*", "Cl*", "[H]*");
    expect(cardCanBeInAnswer("CCO", ethanol, 0, 1).status).toBe("undecided");
    expect(cardCanBeInAnswer("CCO", ethanol, 4).status).toBe("undecided");
    expect(cardCanBeInAnswer("CCO", ethanol, 5).status).toBe("unbuildable");
    expect(cardCanBeInAnswer("CCO", ethanol, -1).status).toBe("unbuildable");
  });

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

  it("are each tried by the search, forced to use a card or not", () => {
    const cut = generateFragments("O([CH2])C");
    // The oxygen joins both carbons, whichever of the two C* cards comes first.
    const deal = [...cut, templateFromSmiles("target", "O([CH2])C")];
    const oxygen = deal.findIndex(template => template.smiles === "*O*");
    expect(cardCanBeInAnswer("O([CH2])C", deal, oxygen).status).toBe("buildable");
    expect(checkFragmentsBuildTarget("O([CH2])C", cut).status).toBe("buildable");
  });

  it("make another deal for the cached check", () => {
    const [ch2, ch3] = radicalCut();
    const oxygen = templateFromSmiles("O", "O*");
    expect(confirmedAnswerBeforeDeal("CO", [ch3, ch2, oxygen])).toEqual([0, 2]);
    expect(confirmedAnswerBeforeDeal("CO", [ch2, ch3, oxygen])).toEqual([1, 2]);
  });
});

describe("the search made to use a card before a deal", () => {
  it("is kept with the deal's check and made once per card", () => {
    const deal = () => cards("C*", "*C*", "*C*", "*C*", "C*", "*CC*");
    const first = cardCanBeInAnswerBeforeDeal("CCCCC", deal(), 5);
    expect(first.status).toBe("buildable");
    expect(cardCanBeInAnswerBeforeDeal("CCCCC", deal(), 5)).toBe(first);
  });

  it("starts no confirmation that would end past its deadline", () => {
    const ethanol = cards("C*", "*C*", "O*", "Cl*");
    const now = performance.now();
    expect(cardCanBeInAnswer("CCO", ethanol, 0, NODE_BUDGET, now + 60_000, 120_000).status).toBe("undecided");
    expect(cardCanBeInAnswer("CCO", ethanol, 0, NODE_BUDGET, now + 60_000, 0).status).toBe("buildable");
  });
});
