import { describe, expect, it } from "vitest";
import { cardCanBeInAnswer, checkBeforeDeal, checkFragmentsBuildTarget, confirmedAnswerBeforeDeal } from "./fragmentCheck";
import { fragmentsForProblem, templateFromSmiles } from "./fragments";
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
