/**
 * The builder's structures.js: a complete fixture bank written exactly, every set the tests make read back by
 * the game's own reader with zero notices (plan decision 4), Start here first, the set's refusals, budget
 * exhaustion refused at Done, and the parse time of a 60-problem set.
 */
import { describe, expect, it } from "vitest";
import { fragmentsForProblem } from "../../mark/fragments";
import { suggestedStartFragment } from "../../mark/suggestedStart";
import { parseStructuresFile, TOTAL_CHECK_MS } from "../../mark/structuresFile";
import { GAME_READ_LIMITS } from "./checks";
import { cutTarget, defaultCuts, fragmentsForCuts, fragmentsStartingAtAtom, fragmentWeight } from "./cuts";
import { canonical, MOLECULE_SET, movedCuts, SIXTY } from "./testSet";
import {
  builderSetIssues, BuilderSetError, checkBuilderSet, MAX_BUILDER_PROBLEMS, writeStructuresFile, type BuilderProblem, type BuilderSet
} from "./writeStructuresFile";

const problem = (name: string, smiles: string, extra: Partial<BuilderProblem> = {}): BuilderProblem =>
  ({ name, smiles, cuts: defaultCuts(smiles)!.cuts, ...extra });

const FIXTURE_SET: BuilderSet = {
  levels: [
    { title: "Esters and ketones", problems: [problem("Ethyl acetate", "CCOC(C)=O", { timeLimit: 25 }), problem("Acetone", "CC(C)=O", { hint: "A ketone", timeLimit: 30 })] },
    { title: "Rings", problems: [problem("Benzene", "c1ccccc1")] }
  ]
};

/** The complete bank FIXTURE_SET writes, byte for byte. */
const FIXTURE_TEXT = `// A problem set for NMR Match, made with its Problem Setter.
// To play it in the game, open Options (the gear) and press Load structures.js, or, on your own hosted copy of the game,
// save it as structures.js beside the game's index.html.
window.NMR_STRUCTURES = {
  "defaultTimeLimit": 25,
  "levels": [
    {
      "title": "Esters and ketones",
      "problems": [
        {
          "name": "Ethyl acetate",
          "smiles": "CCOC(C)=O",
          "hint": "",
          "timeLimit": 25,
          "fragments": [
            {
              "name": "CO (2 open valencies)",
              "smiles": "O=C(*)*",
              "formula": "CO",
              "openValencies": 2
            },
            {
              "name": "CH3 (1 open valency)",
              "smiles": "C*",
              "formula": "CH3",
              "openValencies": 1
            },
            {
              "name": "CH2 (2 open valencies)",
              "smiles": "*C*",
              "formula": "CH2",
              "openValencies": 2
            },
            {
              "name": "CH3 (1 open valency)",
              "smiles": "C*",
              "formula": "CH3",
              "openValencies": 1
            },
            {
              "name": "O (2 open valencies)",
              "smiles": "*O*",
              "formula": "O",
              "openValencies": 2
            }
          ]
        },
        {
          "name": "Acetone",
          "smiles": "CC(C)=O",
          "hint": "A ketone",
          "timeLimit": 30,
          "fragments": [
            {
              "name": "CO (2 open valencies)",
              "smiles": "O=C(*)*",
              "formula": "CO",
              "openValencies": 2
            },
            {
              "name": "CH3 (1 open valency)",
              "smiles": "C*",
              "formula": "CH3",
              "openValencies": 1
            },
            {
              "name": "CH3 (1 open valency)",
              "smiles": "C*",
              "formula": "CH3",
              "openValencies": 1
            }
          ]
        }
      ]
    },
    {
      "title": "Rings",
      "problems": [
        {
          "name": "Benzene",
          "smiles": "c1ccccc1",
          "hint": "",
          "timeLimit": 25,
          "fragments": [
            {
              "name": "C6H6 (0 open valencies)",
              "smiles": "c1ccccc1",
              "formula": "C6H6",
              "openValencies": 0
            }
          ]
        }
      ]
    }
  ]
};
`;

describe("the written file", () => {
  it("is the complete fixture bank, byte for byte: ethyl acetate with all five pieces, the CO piece first", () => {
    expect(writeStructuresFile(FIXTURE_SET)).toBe(FIXTURE_TEXT);
  });

  it("is still read when its header comment names the button's earlier place", () => {
    const header = FIXTURE_TEXT.slice(0, FIXTURE_TEXT.indexOf("window.NMR_STRUCTURES"));
    const earlier = FIXTURE_TEXT.replace(header, [
      "// A problem set for NMR Match, made with its Problem Setter.",
      "// Load it in the game with the folder button (Load structures.js), or, on your own hosted copy of the game,",
      "// save it as structures.js beside the game's index.html.", ""
    ].join("\n"));
    expect(earlier).not.toBe(FIXTURE_TEXT);
    expect(parseStructuresFile(earlier)).toEqual(parseStructuresFile(FIXTURE_TEXT));
  });

  it("is read by the game with no notices, and the game suggests the heaviest piece, written first (none for one card)", () => {
    const check = checkBuilderSet(FIXTURE_SET);
    expect(check.ok, check.ok ? "" : JSON.stringify(check.issues)).toBe(true);
    const bank = parseStructuresFile(FIXTURE_TEXT);
    expect(bank.notices).toEqual([]);
    const [ethylAcetate, acetone] = bank.levels[0].problems;
    for (const read of [ethylAcetate, acetone]) {
      const templates = fragmentsForProblem(read);
      expect(suggestedStartFragment(read, templates)).toBe(0);
      expect(templates[0].formula).toBe("CO");
      expect(Math.max(...templates.map(fragmentWeight))).toBeCloseTo(fragmentWeight(templates[0]), 6);
    }
    const benzene = bank.levels[1].problems[0];
    expect(suggestedStartFragment(benzene, fragmentsForProblem(benzene))).toBeNull();
  });

  it("writes the molecule set with default and with moved cuts, and the game reads both back exactly with zero notices", () => {
    for (const moved of [false, true]) {
      const set: BuilderSet = {
        levels: [{ title: moved ? "Moved cuts" : "Default cuts", problems: MOLECULE_SET.map(entry => problem(entry.name, entry.smiles, moved ? { cuts: movedCuts(entry.smiles) } : {})) }]
      };
      const check = checkBuilderSet(set);
      expect(check.ok, check.ok ? "" : JSON.stringify(check.issues)).toBe(true);
      if (!check.ok) continue;
      expect(check.bank.notices).toEqual([]);
      check.bank.levels[0].problems.forEach((read, index) => {
        const templates = fragmentsForProblem(read);
        const weights = templates.map(fragmentWeight);
        expect(suggestedStartFragment(read, templates), MOLECULE_SET[index].name).toBe(templates.length > 1 ? 0 : null);
        expect(Math.max(...weights)).toBeCloseTo(weights[0], 6);
      });
    }
  });

  it("trims and escapes text fields and keeps Unicode", () => {
    const set: BuilderSet = {
      defaultTimeLimit: 40,
      levels: [{ title: "  Δ level \"one\"  ", problems: [problem("  Acétone \\ 日本語 😀 ", "CC(C)=O", { hint: " line one\nline \"two\" </script> " })] }]
    };
    const text = writeStructuresFile(set);
    expect(text).toContain('"title": "Δ level \\"one\\""');
    expect(text).toContain('"name": "Acétone \\\\ 日本語 😀"');
    expect(text).toContain('"defaultTimeLimit": 40');
    const check = checkBuilderSet(set);
    expect(check.ok, check.ok ? "" : JSON.stringify(check.issues)).toBe(true);
    if (!check.ok) return;
    const [read] = check.bank.levels[0].problems;
    expect(read.name).toBe("Acétone \\ 日本語 😀");
    expect(read.hint).toBe("line one\nline \"two\" </script>");
    expect(read.timeLimit).toBe(40);
    expect(check.bank.levels[0].title).toBe("Δ level \"one\"");
  });
});

describe("Start here never decides whether the set passes", () => {
  it("passes cholesterol with no choice and with every atom as Start here, that atom's piece written first", () => {
    // Every bond but the ring closures cut (25 pieces). The game's check once tried the pieces in the order
    // written, and with atom 1's piece first (and 17 other atoms') it could not settle the set within its budget.
    const smiles = canonical("CC(C)CCCC(C)C1CCC2C1(CCC3C2CC=C4C3(CCC(C4)O)C)C");
    const cuts = Array.from({ length: 28 }, (_, bond) => bond);
    const fragments = fragmentsForCuts(smiles, cuts);
    expect(fragments.templates).toHaveLength(25);
    const atoms = cutTarget(smiles).molecule.getAtoms();
    for (const startAtom of [undefined, ...Array.from({ length: atoms }, (_, atom) => atom)]) {
      const check = checkBuilderSet({ levels: [{ title: "Steroids", problems: [{ name: "Cholesterol", smiles, cuts, ...(startAtom === undefined ? {} : { startAtom }) }] }] }, GAME_READ_LIMITS);
      expect(check.ok, `start atom ${startAtom}: ${check.ok ? "" : JSON.stringify(check.issues)}`).toBe(true);
      if (!check.ok) continue;
      const expected = fragmentsStartingAtAtom(fragments, startAtom);
      expect(check.bank.levels[0].problems[0].fragments!.map(fragment => fragment.smiles)).toEqual(expected.readBack.map(template => template.smiles));
      if (startAtom !== undefined) expect(expected.templates[0].atoms.some(atom => atom.source === startAtom), `start atom ${startAtom}`).toBe(true);
    }
  });

  it("passes 15 tocopherols, each started at a CH2, at the game's own limits", () => {
    // Each once took about 68,000 nodes of the file's shared 1,000,000, so the set was refused.
    const smiles = canonical("CC1=C(C2=C(CCC(O2)(C)CCCC(C)CCCC(C)CCCC(C)C)C(=C1O)C)C");
    const molecule = cutTarget(smiles).molecule;
    const ch2 = Array.from({ length: molecule.getAtoms() }, (_, atom) => atom).filter(atom => molecule.getAtomicNo(atom) === 6 && molecule.getAllHydrogens(atom) === 2);
    expect(ch2.length).toBeGreaterThan(0);
    const { cuts } = defaultCuts(smiles)!;
    const problems = Array.from({ length: 15 }, (_, index) => ({ name: `Tocopherol ${index + 1}`, smiles, cuts, startAtom: ch2[index % ch2.length] }));
    const check = checkBuilderSet({ levels: [{ title: "Tocopherols", problems }] }, GAME_READ_LIMITS);
    expect(check.ok, check.ok ? "" : JSON.stringify(check.issues)).toBe(true);
  });

  it("passes 15 problems of one three-armed amine with the tutor's own cuts, at the game's own limits", () => {
    // Trying the pieces in the check's own order once took 72,476 nodes each, so the set was refused.
    const smiles = "CCCCCCCCCCCCN(CCCCCCCCCCCC)CCCCCCCCCCCC";
    const cuts = [1, 7, 8, 11, 17, 19, 26, 27, 30, 31, 34];
    const problems = Array.from({ length: 15 }, (_, index) => ({ name: `Trial ${index + 1}`, smiles, cuts }));
    const check = checkBuilderSet({ levels: [{ title: "Custom cuts", problems }] }, GAME_READ_LIMITS);
    expect(check.ok, check.ok ? "" : JSON.stringify(check.issues)).toBe(true);
  });
});

describe("what the set refuses", () => {
  it("refuses more than the builder's 60 problems", () => {
    const many = Array.from({ length: MAX_BUILDER_PROBLEMS + 1 }, (_, index) => problem(`P${index}`, "CC(C)=O"));
    const check = checkBuilderSet({ levels: [{ title: "Too many", problems: many }] });
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.issues.map(issue => issue.message).join(" ")).toMatch(/61 problems; the builder makes sets of at most 60/);
  });

  it("refuses an empty set, an empty level, a missing name or title, and a time limit that is not a positive number", () => {
    expect(builderSetIssues({ levels: [] }).map(issue => issue.message)).toEqual(["The set has no problems."]);
    const issues = builderSetIssues({
      defaultTimeLimit: 0,
      levels: [
        { title: "", problems: [problem(" ", "CC(C)=O"), problem("A", "CC(C)=O", { timeLimit: 0 }), problem("B", "CC(C)=O", { timeLimit: Number.NaN }),
          problem("C", "CC(C)=O", { timeLimit: Number.POSITIVE_INFINITY }), problem("D", "CC(C)=O", { timeLimit: -3 })] },
        { title: "Empty", problems: [] }
      ]
    }).map(issue => issue.message);
    expect(issues).toEqual([
      "The default time limit must be a positive number of seconds.",
      "Level 1 has no title.",
      "Level 1, problem 1: it has no name.",
      "Level 1, problem 2 (A): its time limit must be a positive number of seconds.",
      "Level 1, problem 3 (B): its time limit must be a positive number of seconds.",
      "Level 1, problem 4 (C): its time limit must be a positive number of seconds.",
      "Level 1, problem 5 (D): its time limit must be a positive number of seconds.",
      "Level 2 (Empty) has no problems: add one or remove the level."
    ]);
  });

  it("refuses a stereo target, a salt, a cut that is not cuttable, and never writes a file for them", () => {
    const set: BuilderSet = {
      levels: [{
        title: "Refused", problems: [
          { name: "Stereo", smiles: canonical("C[C@H](O)CC"), cuts: [] },
          { name: "Salt", smiles: canonical("CC[N+](C)(C)C.[I-]"), cuts: [] },
          { name: "Double bond", smiles: "CC(C)=O", cuts: [2] }
        ]
      }]
    };
    const issues = builderSetIssues(set).map(issue => issue.message);
    expect(issues[0]).toMatch(/Stereo.*states a configuration/);
    expect(issues[1]).toMatch(/Salt.*several separate parts/);
    expect(issues[2]).toMatch(/Double bond.*Only single bonds can be cut/);
    expect(() => writeStructuresFile(set)).toThrow(BuilderSetError);
    const check = checkBuilderSet(set);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.text).toBeUndefined();
  });

  it("refuses at Done when the game's reader would run out of budget (ReadLimits), however the budget runs out", () => {
    const set: BuilderSet = { levels: [{ title: "L", problems: MOLECULE_SET.slice(0, 4).map(entry => problem(entry.name, entry.smiles)) }] };
    const nodes = checkBuilderSet(set, { checkNodes: 1 });
    expect(nodes.ok).toBe(false);
    if (!nodes.ok) expect(nodes.issues.map(issue => issue.message).join(" ")).toMatch(/not checked when the file was read/);
    let now = 0;
    const time = checkBuilderSet(set, { checkMs: 1, clock: () => (now += 5) });
    expect(time.ok).toBe(false);
    if (!time.ok) expect(time.issues.map(issue => issue.message).join(" ")).toMatch(/not read when the file was read|not checked when the file was read/);
    const count = checkBuilderSet(set, { problems: 2 });
    expect(count.ok).toBe(false);
    if (!count.ok) expect(count.issues.map(issue => issue.message).join(" ")).toMatch(/more than 2 problems/);
  });
});

describe("a 60-problem set", () => {
  it("is all of Mark's sixty targets, accepted, and the game parses it in under a third of its 1.5 s budget", () => {
    const started = performance.now();
    const problems = SIXTY.map(entry => problem(entry.name, entry.smiles));
    const set: BuilderSet = { levels: [0, 1, 2, 3, 4].map(level => ({ title: `Level ${level + 1}`, problems: problems.slice(level * 12, level * 12 + 12) })) };
    const times: number[] = [];
    for (let run = 0; run < 3; run++) {
      const check = checkBuilderSet(set);
      if (run === 0) {
        // Default cuts ran every faithful check from cold (the game's deals, joins and layouts included); Done then reuses them.
        console.info(`60-problem default cuts and first Done, from cold: ${(performance.now() - started).toFixed(0)} ms`);
      }
      expect(check.ok, check.ok ? "" : JSON.stringify(check.issues.slice(0, 3))).toBe(true);
      if (check.ok) times.push(check.parseMs);
    }
    const sorted = [...times].sort((a, b) => a - b);
    console.info(`60-problem parse: ${times.map(time => time.toFixed(0)).join(", ")} ms (fastest ${sorted[0].toFixed(0)}, median ${sorted[1].toFixed(0)} ms; budget ${TOTAL_CHECK_MS} ms)`);
    // The fastest of three runs is the parse's own cost (other test workers only add to it). Under a third of
    // the budget on a desktop; shared CI runners only have to stay inside the budget itself, which
    // checkBuilderSet enforces anyway (a check the budget defers is a notice, and refused).
    expect(sorted[0]).toBeLessThan(process.env.CI ? TOTAL_CHECK_MS : TOTAL_CHECK_MS / 3);
  }, 60_000);
});
