import { describe, expect, it, vi } from "vitest";
import { fragmentsForProblem, generateFragments, templateFromSmiles } from "./fragments";
import { LEVELS, type MarkProblem } from "./levels";
import { buildAreaStart, buildAreaUsable, suggestedStartFragment, type AnswerChecks } from "./suggestedStart";

const cards = (...smiles: string[]) => smiles.map((entry, index) => templateFromSmiles(`card ${index}`, entry));
const problem = (smiles: string, suggestedStart?: number): MarkProblem =>
  ({ name: "Test", smiles, hint: "", timeLimit: 60, ...(suggestedStart === undefined ? {} : { suggestedStart }) });

describe("the build area's start card (rule 2)", () => {
  it("is the suggested start of every built-in problem, none of which has a spare card", () => {
    for (const entry of LEVELS.flatMap(level => level.problems)) {
      const templates = fragmentsForProblem(entry);
      expect(buildAreaStart(entry, templates), entry.name).toBe(suggestedStartFragment(entry, templates));
    }
  });

  it("is the first card that is not a bare hydrogen when there is no suggestion or it is a hydrogen, else card 0", () => {
    expect(buildAreaStart(problem("CC"), cards("[H]*", "C*", "C*"), null)).toBe(1);
    expect(buildAreaStart(problem("CC", 0), cards("[H]*", "C*", "C*"))).toBe(1);
    expect(buildAreaStart(problem("C"), cards("C"))).toBe(0);
    expect(buildAreaStart(problem("[H][H]"), cards("[H]*", "[H]*"))).toBe(0);
  });

  it("has no anchor for an empty deal", () => {
    expect(buildAreaStart(problem("CC"), [])).toBeNull();
  });

  it("never names a spare card no answer can use: it takes the largest card of the confirmed answer", () => {
    // Cl* is suggested but spare: no answer to propanol uses it.
    expect(buildAreaStart(problem("CCCO", 4), cards("C*", "*C*", "*C*", "O*", "Cl*"))).toBe(0);
    expect(buildAreaStart(problem("CC(=O)O", 0), cards("Cl*", "C*", "O=C(*)O"))).toBe(2);
  });

  it("keeps a spare suggested start the answer uses, or whose SMILES a card of the answer has", () => {
    // A spare C*: the answer uses card 0 or card 3, and either way the start card can be part of one.
    expect(buildAreaStart(problem("CCO", 3), cards("C*", "*C*", "O*", "C*"))).toBe(3);
    expect(buildAreaStart(problem("CCO", 0), cards("C*", "*C*", "O*", "C*"))).toBe(0);
  });

  it("takes the answer's largest card when the confirmed answer leaves the start card out, with no search of its own", () => {
    const checks: AnswerChecks = { confirmedAnswer: vi.fn(() => [0, 1, 2, 3]) };
    // *CC* could be in another answer, but only the deal's own check counts.
    expect(buildAreaStart(problem("CCCC", 4), cards("C*", "*C*", "*C*", "C*", "*CC*"), undefined, checks)).toBe(0);
    expect(checks.confirmedAnswer).toHaveBeenCalledTimes(1);
    expect(buildAreaStart(problem("CCCC", 4), cards("C*", "*C*", "*C*", "C*", "*CC*"))).toBe(0);
  });

  it("keeps the suggested start when no answer is confirmed (undecided)", () => {
    const undecided: AnswerChecks = { confirmedAnswer: () => null };
    expect(buildAreaStart(problem("CCCO", 4), cards("C*", "*C*", "*C*", "O*", "Cl*"), undefined, undecided)).toBe(4);
    const answer: AnswerChecks = { confirmedAnswer: () => [0, 1, 2] };
    expect(buildAreaStart(problem("CCCO", 3), cards("C*", "*C*", "*CC*", "Cl*"), undefined, answer)).toBe(2);
  });
});

describe("the cards an answer can use (rule 8)", () => {
  it("are every card but a bare hydrogen without a spare card", () => {
    expect(buildAreaUsable(problem("CCO"), cards("C*", "[H]*", "*C*", "O*"))).toEqual([0, 2, 3]);
  });

  it("are the confirmed answer's cards and those interchangeable with one with a spare card, or all but hydrogens undecided", () => {
    expect(buildAreaUsable(problem("CCO"), cards("C*", "*C*", "O*", "C*", "Cl*", "[H]*"))).toEqual([0, 1, 2, 3]);
    expect(buildAreaUsable(problem("CCO"), cards("C*", "*C*", "O*", "Cl*", "[H]*"), { confirmedAnswer: () => null })).toEqual([0, 1, 2, 3]);
  });
});

describe("the build area's start card, cards of one SMILES and the cost of the search", () => {
  it("does not keep a card because a card of its SMILES with other fixed hydrogens is in the answer", () => {
    // CO from [CH2]C's cut, reversed (C* with 3 hydrogens, C* with 2), and O*: only card 0 can be the methyl.
    const templates = [...generateFragments("[CH2]C").reverse(), templateFromSmiles("O", "O*")];
    expect(templates[0].atoms[0].hCount).toBe(3);
    expect(buildAreaStart(problem("CO", 1), templates)).toBe(0);
  });

  it("searches once for a deal, the deal's own check: a second call reads no clock", () => {
    const deal = () => cards("C*", "*C*", "*C*", "*C*", "C*", "*CC*");
    expect(buildAreaStart(problem("CCCCC", 5), deal())).toBe(0);
    const clock = vi.spyOn(performance, "now");
    try {
      expect(buildAreaStart(problem("CCCCC", 5), deal())).toBe(0);
      expect(clock).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });
});
