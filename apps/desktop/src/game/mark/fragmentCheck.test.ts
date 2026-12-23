/**
 * The loader's check that a bank's fragments can be assembled into their target (fragmentCheck.ts):
 * buildable sets of every kind the game deals (Mark's lists, generated sets, distractors, rings closed
 * within a fragment, a ring fragment in the other Kekulé form, hydrogen fragments), and sets that can never
 * give their target (missing atoms, wrong bond orders, wrong substitution pattern). No fragment is fixed: a foreign
 * piece, first or not, is a distractor.
 */
import { describe, expect, it } from "vitest";
import { checkBeforeDeal, checkFragmentsBuildTarget, checkFragmentsWithin, NODE_BUDGET } from "./fragmentCheck";
import { fragmentsForProblem, fragmentsSupportTarget, templateFromSmiles } from "./fragments";
import { LEVELS } from "./levels";

const check = (target: string, fragments: readonly string[]) =>
  checkFragmentsBuildTarget(target, fragments.map((smiles, index) => templateFromSmiles(`f${index}`, smiles)));

describe("fragments that can give their target", () => {
  it("accepts every built-in puzzle's fragments, Mark's lists and the generated sets", () => {
    for (const problem of LEVELS.flatMap(level => level.problems)) {
      if (!fragmentsSupportTarget(problem.smiles)) continue;
      expect(checkFragmentsBuildTarget(problem.smiles, fragmentsForProblem(problem)), problem.name).toEqual({ status: "buildable" });
    }
  });

  it("accepts distractors, ring closures within a fragment, either Kekulé form of a ring, and spare hydrogen fragments", () => {
    const buildable: [string, string[]][] = [
      ["C(CBr)Cl", ["C(*)(*)", "C(*)(*)", "Br(*)", "Cl(*)", "Cl(*)", "Br(*)"]],
      ["C1CCCCC1", ["*CCCCCC*"]],
      // No fragment is fixed: a distractor first, and a hydrogen first, are left out.
      ["CCO", ["N(*)*", "C*", "C(*)*", "O*"]],
      ["C", ["[H]*", "C(*)(*)(*)*"]],
      ["c1ccc2ccccc2c1", ["*c1ccccc1*", "*C=CC=C*"]],
      ["Cc1ccccc1", ["C1(*)=CC=CC=C1", "C*"]],
      ["Cc1ccccc1", ["C1(*)C=CC=CC=1", "C*"]],
      ["COC1=CC=C(C=C1)C=C", ["C1(*)=CC=C(*)C=C1", "C(*)", "O(*)(*)", "C(*)=C"]],
      ["CC", ["C(*)(*)*", "C(*)(*)*", "[H]*", "[H]*", "[H]*", "[H]*"]],
      ["C", ["C(*)(*)*", "[H]*"]],
      ["[2H]C(Cl)Cl", ["[2H]C(*)*", "Cl*", "Cl*"]],
      ["C[N+](=O)[O-]", ["C*", "*[N+](=O)[O-]"]]
    ];
    for (const [target, fragments] of buildable) expect(check(target, fragments), `${target} from ${fragments.join(" ")}`).toEqual({ status: "buildable" });
  });
});

describe("fragments that can never give their target", () => {
  it("refuses with the reason", () => {
    const unbuildable: [string, string[], RegExp][] = [
      ["C(CBr)Cl", ["C(*)(*)", "C(*)(*)", "I(*)", "Cl(*)"], /too few Br atoms/],
      ["CC(=O)C", ["C(*)(*)*", "O*", "C*", "C*"], /no way of joining them gives the target/],
      // A para target from an ortho ring piece.
      ["Cc1ccc(C)cc1", ["*c1ccccc1*", "C*", "C*"], /no way of joining them gives the target/],
      // A foreign piece first is only a distractor, but C*, C* and O* cannot make ethanol.
      ["CCO", ["N(*)*", "C*", "C*", "O*"], /no way of joining them gives the target/],
      ["C.C", ["C*", "C*"], /not one connected molecule/],
      // A piece's hydrogens are its own: a CH3 cannot sit where the target has a CH2 with nothing left to join.
      ["CCC", ["C*", "C*", "C*"], /too few|no way/],
      ["CC", [], /there are no fragments/]
    ];
    for (const [target, fragments, reason] of unbuildable) {
      const result = check(target, fragments);
      expect(result.status, `${target} from ${fragments.join(" ")}`).toBe("unbuildable");
      expect(result.status === "unbuildable" && result.reason, `${target} from ${fragments.join(" ")}`).toMatch(reason);
    }
  });
});

describe("judging as the game does, and never a false verdict", () => {
  it("joins many aromatic bonds by order, one at a time (anthracene from one-carbon pieces)", () => {
    const pieces = [...Array<string>(4).fill("C(=*)(*)*"), ...Array<string>(10).fill("C(=*)*")];
    expect(check("c1ccc2cc3ccccc3cc2c1", pieces)).toEqual({ status: "buildable" });
    expect(check("c1ccccc1", Array<string>(6).fill("C(=*)*"))).toEqual({ status: "buildable" });
  });

  it("applies the assembly's nitro normalisation: a neutral N(=O)=O built from pieces is the charge-separated target", () => {
    expect(check("C[N+](=O)[O-]", ["C*", "N(*)(=*)=*", "O=*", "O=*"])).toEqual({ status: "buildable" });
    expect(check("C[N+](=O)[O-]", ["N(*)(=*)=*", "C*", "O=*", "O=*"])).toEqual({ status: "buildable" });
  });

  it("refuses what the game's own read-back and identity check refuse ([H-]C from C* and [H-]*)", () => {
    expect(check("[H-]C", ["C*", "[H-]*"]).status).toBe("unbuildable");
  });

  it("says undecided, never unbuildable, when the search runs out of budget", () => {
    const pieces = [...Array<string>(4).fill("C(=*)(*)*"), ...Array<string>(10).fill("C(=*)*")].map((smiles, index) => templateFromSmiles(`f${index}`, smiles));
    const { check: result, nodes } = checkFragmentsWithin("c1ccc2cc3ccccc3cc2c1", pieces, 40);
    expect(result).toEqual({ status: "undecided" });
    expect(nodes).toBeGreaterThan(40);
    // A deadline already passed: undecided too, and said to be the clock.
    const late = checkFragmentsWithin("c1ccc2cc3ccccc3cc2c1", pieces, 200_000, performance.now() - 1);
    expect(late.check).toEqual({ status: "undecided" });
    expect(late.timedOut).toBe(true);
    // The same with room to finish.
    expect(checkFragmentsWithin("c1ccc2cc3ccccc3cc2c1", pieces, 200_000).check).toEqual({ status: "buildable" });
  });
});

describe("the order the fragments are listed in", () => {
  /** A seeded shuffle (mulberry32), so every run deals the same orders. */
  function shuffled<T>(items: readonly T[], seed: number): T[] {
    let state = seed >>> 0;
    const random = () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  // Cholesterol without stereo, as the Problem Setter writes it, and its 25 pieces with every bond but the ring
  // closures cut: listed with the first atom's piece first, the old search took 546,569 nodes and could not settle it.
  const cholesterol = "CC(C)CCCC(C)C(CC1)C(C)(CC2)C1C1C2C(C)(CCC(C2)O)C2=CC1";
  const cholesterolPieces = [
    "*C(CC=C(*)*)*", "C*", "*C(*)*", "*C*", "O*", "*C*", "*C*", "*C*", "C*", "*C*", "*C*", "*C(*)*", "*C(*)(*)*", "*C(*)*",
    "C*", "*C(*)*", "*C(*)(*)*", "*C*", "*C*", "*C(*)*", "*C(*)*", "C*", "C*", "*C*", "*C*"
  ];

  it("uses the same nodes and gives the same verdict however the pieces are shuffled", () => {
    const lists: [string, string[], string][] = [
      [cholesterol, cholesterolPieces, "buildable"],
      ["CCO", ["N(*)*", "C*", "C(*)*", "O*", "[H]*"], "buildable"],
      ["C[N+](=O)[O-]", ["C*", "N(*)(=*)=*", "O=*", "O=*"], "buildable"],
      ["Cc1ccc(C)cc1", ["*c1ccccc1*", "C*", "C*", "O*"], "unbuildable"]
    ];
    for (const [target, fragments, status] of lists) {
      const orders = [fragments, [...fragments].reverse(), ...[1, 2, 3, 4, 5].map(seed => shuffled(fragments, seed))];
      const results = orders.map(order => checkFragmentsWithin(target, order.map((smiles, index) => templateFromSmiles(`f${index}`, smiles)), NODE_BUDGET));
      for (const result of results) {
        expect(result.check.status, target).toBe(status);
        expect(result.nodes, target).toBe(results[0].nodes);
      }
    }
  });

  it("settles cholesterol with any piece first, far inside the node budget", () => {
    for (let first = 0; first < cholesterolPieces.length; first++) {
      const order = [cholesterolPieces[first], ...cholesterolPieces.filter((_, index) => index !== first)];
      const { check: result, nodes } = checkFragmentsWithin(cholesterol, order.map((smiles, index) => templateFromSmiles(`f${index}`, smiles)), NODE_BUDGET);
      expect(result).toEqual({ status: "buildable" });
      expect(nodes).toBeLessThan(NODE_BUDGET / 10);
    }
  });
});

describe("remembering where the search has failed", () => {
  it("settles a 40-carbon ring with a spare one-carbon card when it is dealt", () => {
    // The spare *C* is tried first: refuting it repeated the same coverings and took over 200,000 nodes (undecided).
    const ring = `C1${"C".repeat(39)}1`;
    const cards = [2, 2, 4, 4, 6, 6, 8, 8, 1].map((n, index) => templateFromSmiles(`f${index}`, `*${"C".repeat(n)}*`));
    expect(checkBeforeDeal(ring, cards)).toEqual({ status: "buildable" });
    expect(checkFragmentsWithin(ring, cards, NODE_BUDGET).nodes).toBeLessThan(10_000);
  });

  it("settles 70,000 different spare cards when they are dealt, remembering nothing", () => {
    // Numbering the SMILES by search once took 7.4 s and came back undecided; past 1,024 SMILES no key is built.
    // One spare is read and copied under 70,000 SMILES (reading each takes seconds; the search sees the same cards).
    const spare = templateFromSmiles("s", "O[*:1]");
    const spares = Array.from({ length: 70_000 }, (_, i) => ({ ...spare, name: `s${i}`, smiles: `O[*:${i + 1}]` }));
    const cards = [templateFromSmiles("f0", "C*"), ...spares];
    const started = performance.now();
    expect(checkBeforeDeal("C", cards)).toEqual({ status: "buildable" });
    expect(performance.now() - started).toBeLessThan(5000);
    expect(checkFragmentsWithin("C", cards, NODE_BUDGET).nodes).toBeLessThan(1_000);
  });

  it("does not remember a failure joinsWork decided: the same atoms and cards placed another way may build it", () => {
    // But-1-ene with its CH2 first and its =CH2 third. As far as each atom's open valences add up, C(=*)* fits the
    // CH2 and C(*)(*)* the =CH2, so the search tries that first and only the joins find no double open valence for
    // C=C. The same atoms covered by the same cards the other way round build it.
    expect(check("C(C=C)C", ["C*", "C(=*)*", "C(=*)*", "C(*)(*)*"])).toEqual({ status: "buildable" });
  });
});
