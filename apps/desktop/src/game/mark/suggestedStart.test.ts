import { describe, expect, it } from "vitest";
import { fragmentsForProblem, generateFragments, templateFromSmiles } from "./fragments";
import { LEVELS, type MarkProblem } from "./levels";
import { parseStructuresFile } from "./structuresFile";
import { suggestedStartFragment } from "./suggestedStart";

const problems = LEVELS.flatMap(level => level.problems);
const problem = (name: string) => problems.find(entry => entry.name === name)!;
const choice = (entry: MarkProblem) => suggestedStartFragment(entry, fragmentsForProblem(entry));

describe("the suggested starting fragment", () => {
  it("uses the hand-written choices without reordering the built-in lists", () => {
    for (const [name, index, formula] of [
      ["Ethyl Acetate", 3, "CO"],
      ["Diethyl Ether", 4, "O"],
      ["Methyl Salicylate", 0, "C6H4"]
    ] as const) {
      const entry = problem(name);
      const templates = fragmentsForProblem(entry);
      const order = templates.map(template => template.smiles);
      expect(choice(entry), name).toBe(index);
      expect(templates[index].formula, name).toBe(formula);
      expect(templates.map(template => template.smiles), name).toEqual(order);
    }
  });

  it("uses the first fragment kept from a structures file, including after a leading null is skipped", () => {
    const bank = parseStructuresFile(JSON.stringify({ levels: [{ title: "Loaded", problems: [
      {
        name: "Ethyl Acetate", smiles: "CCOC(=O)C", hint: "", timeLimit: 20,
        fragments: [
          { name: "Fragment 1 (Anchor)", smiles: "C*" },
          { name: "Fragment 2", smiles: "C(*)*" },
          { name: "Fragment 3", smiles: "O(*)*" },
          { name: "Fragment 4", smiles: "C(*)(=O)*" },
          { name: "Fragment 5", smiles: "C*" }
        ]
      },
      {
        name: "Ethane", smiles: "CC", hint: "", timeLimit: 20,
        fragments: [null, { name: "Fragment 1 (Anchor)", smiles: "C*" }, { name: "Fragment 2", smiles: "C*" }]
      }
    ] }] }));
    for (const entry of bank.levels[0].problems) {
      expect(entry).not.toHaveProperty("suggestedStart");
      expect(choice(entry), entry.name).toBe(0);
    }
  });

  it("uses heavy atoms, open valences and then dealt order for generated lists", () => {
    for (const [name, formula] of [
      ["2-Butanone", "CO"],
      ["1-Propanol", "CH2"],
      ["Ethylbenzene", "C6H5"]
    ] as const) {
      const entry = problem(name);
      const templates = fragmentsForProblem(entry);
      const index = choice(entry);
      expect(index, name).not.toBeNull();
      expect(templates[index!].formula, name).toBe(formula);
    }

    const tie: MarkProblem = { name: "Tie", smiles: "CC", hint: "", timeLimit: 20 };
    const tied = [templateFromSmiles("first", "C*"), templateFromSmiles("second", "C*")];
    expect(suggestedStartFragment(tie, tied)).toBe(0);
  });

  it("suggests nothing for one fragment or a problem Fragments mode cannot play", () => {
    const one = generateFragments("C");
    expect(suggestedStartFragment(problem("Ethyl Acetate"), one)).toBeNull();
    const entry = problem("2-Butanone");
    const templates = fragmentsForProblem(entry);
    expect(suggestedStartFragment({ ...entry, fragmentsError: "unbuildable" }, templates)).toBeNull();
    expect(suggestedStartFragment({ ...entry, targetRefusal: "unreadable" }, templates)).toBeNull();
    const stereo: MarkProblem = { name: "Alkene", smiles: "C/C=C/C", hint: "", timeLimit: 20 };
    expect(suggestedStartFragment(stereo, generateFragments(stereo.smiles))).toBeNull();
  });
});
