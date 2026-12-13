/**
 * Reading a question bank is bounded in count and time, whatever its targets: every entry counts toward the
 * problem cap, read or refused; an oversize target is refused from its text, never laid out; and the
 * targets share one time budget (kept here by a fake clock, and counted by the layouts made), the rest
 * read when their problem is dealt, never dealt unread.
 */
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_PROBLEMS, MAX_TARGET_ATOMS, MAX_TARGET_HEAVY_ATOMS, MAX_TARGET_PARTS, parseStructuresFile, smilesAtomCounts, smilesHeavyAtomCount,
  TOTAL_CHECK_MS, validateBeforeDeal
} from "./structuresFile";

// The importer's layout, counted: what reading a target costs.
vi.mock("@chemdraft/ocl-adapter", async importOriginal => {
  const actual = await importOriginal<typeof import("@chemdraft/ocl-adapter")>();
  return { ...actual, depictSmiles2D: vi.fn(actual.depictSmiles2D) };
});
const layouts = vi.mocked(depictSmiles2D);

const bankOf = (problems: readonly string[]) => JSON.stringify({ levels: [{ title: "L", problems: problems.map((smiles, index) => ({ name: `P${index + 1}`, smiles })) }] });
/** A clock that never moves: only the count bounds the read. */
const stopped = () => 0;
/** A clock that moves `step` ms each time it is read. */
const ticking = (step: number) => {
  let now = 0;
  return () => (now += step);
};

beforeEach(() => {
  layouts.mockClear();
});

describe("counting heavy atoms from a SMILES text", () => {
  it("counts every atom but hydrogen, bracketed or not, Cl and Br once", () => {
    expect(smilesHeavyAtomCount("CCO")).toBe(3);
    expect(smilesHeavyAtomCount("c1ccccc1Br")).toBe(7);
    expect(smilesHeavyAtomCount("ClCCl")).toBe(3);
    expect(smilesHeavyAtomCount("[2H]C([H])([H+])[NH4+]")).toBe(2);
    expect(smilesHeavyAtomCount("[Hg]C")).toBe(2);
    expect(smilesHeavyAtomCount("C%12CCCC%12")).toBe(5);
    expect(smilesHeavyAtomCount("O=[N]=O")).toBe(3);
    expect(smilesHeavyAtomCount("ICI")).toBe(3);
  });

  it("counts every atom written, bracketed hydrogens and isotopes too, and the separate molecules", () => {
    expect(smilesAtomCounts("[2H]C([H])([H+])[NH4+]")).toEqual({ atoms: 5, heavy: 2, parts: 1 });
    expect(smilesAtomCounts("[H][H].[H][H]")).toEqual({ atoms: 4, heavy: 0, parts: 2 });
    expect(smilesAtomCounts("CCO")).toEqual({ atoms: 3, heavy: 3, parts: 1 });
    expect(smilesAtomCounts("[Na+].[Cl-]")).toEqual({ atoms: 2, heavy: 2, parts: 2 });
  });
});

describe("reading a bank in bounded count and time", () => {
  it("counts every entry toward the problem cap, read or refused", () => {
    // 20,000 refused entries (as many as the 729 KB file of the review) behind one good one.
    const bank = parseStructuresFile(bankOf(["CCO", ...Array<string>(20_000).fill("O=[N]=O")]), { clock: stopped });
    expect(bank.levels[0].problems.map(problem => problem.smiles)).toEqual(["CCO"]);
    expect(layouts.mock.calls.length).toBeLessThanOrEqual(MAX_PROBLEMS);
    expect(bank.notices.filter(notice => /O=\[N\]=O cannot be read/.test(notice))).toHaveLength(MAX_PROBLEMS - 1);
    expect(bank.notices.at(-1)).toBe(`The file has more than ${MAX_PROBLEMS} problems: only the first ${MAX_PROBLEMS} are used; ${20_001 - MAX_PROBLEMS} more were left out.`);
  });

  it("refuses a target of more than MAX_TARGET_HEAVY_ATOMS heavy atoms from its text, without laying it out", () => {
    const big = "C".repeat(360);
    const bank = parseStructuresFile(bankOf(["CC", ...Array<string>(21).fill(big), "C".repeat(MAX_TARGET_HEAVY_ATOMS)]), { clock: stopped });
    expect(bank.levels[0].problems.map(problem => problem.name)).toEqual(["P1", "P23"]);
    // Only the two kept targets were laid out.
    expect(layouts.mock.calls.map(call => call[0])).toEqual(["CC", "C".repeat(MAX_TARGET_HEAVY_ATOMS)]);
    expect(bank.notices[0]).toBe(`Level 1, problem 2 (P2): target SMILES ${big} cannot be read (it has 360 heavy atoms, more than the ${MAX_TARGET_HEAVY_ATOMS} a target may have); left out.`);
    expect(bank.notices).toHaveLength(21);
    // Past the time budget too: the text alone refuses it.
    const late = parseStructuresFile(bankOf(["CC", big]), { checkMs: 0 });
    expect(late.levels[0].problems.map(problem => problem.name)).toEqual(["P1"]);
    expect(late.notices[0]).toMatch(/P2.*360 heavy atoms/);
  });

  it("refuses a hydrogen-only or isotope-heavy target, or one of many molecules, from its text, quickly", () => {
    const hydrogens = Array<string>(1000).fill("[H][H]").join(".");
    const deuterated = `C${"C([2H])([2H])".repeat(60)}`;
    const many = Array<string>(MAX_TARGET_PARTS + 1).fill("C").join(".");
    for (const checkMs of [undefined, 0]) {
      layouts.mockClear();
      const started = Date.now();
      const bank = parseStructuresFile(bankOf(["CC", hydrogens, deuterated, many]), { checkMs });
      expect(Date.now() - started).toBeLessThan(2000);
      expect(bank.levels[0].problems.map(problem => problem.name)).toEqual(["P1"]);
      expect(layouts.mock.calls.map(call => call[0])).toEqual(checkMs === 0 ? [] : ["CC"]);
      expect(bank.notices[0]).toBe(`Level 1, problem 2 (P2): target SMILES ${hydrogens} cannot be read (it writes 2000 atoms, hydrogens included, more than the ${MAX_TARGET_ATOMS} a target may have); left out.`);
      expect(bank.notices[1]).toBe(`Level 1, problem 3 (P3): target SMILES ${deuterated} cannot be read (it writes 181 atoms, hydrogens included, more than the ${MAX_TARGET_ATOMS} a target may have); left out.`);
      expect(bank.notices[2]).toBe(`Level 1, problem 4 (P4): target SMILES ${many} cannot be read (it is ${MAX_TARGET_PARTS + 1} separate molecules, more than the ${MAX_TARGET_PARTS} a target may be); left out.`);
    }
    // A few dozen hydrogen molecules is refused for being too many molecules, before any layout.
    layouts.mockClear();
    const few = parseStructuresFile(bankOf(["CC", Array<string>(30).fill("[H][H]").join(".")]), { clock: stopped });
    expect(few.notices[0]).toMatch(/P2.*it is 30 separate molecules/);
    expect(layouts.mock.calls.map(call => call[0])).toEqual(["CC"]);
  });

  it("still reads ordinary targets that write their hydrogens", () => {
    const targets = ["[H]C([H])([H])O[H]", "[2H]C([2H])([2H])C(=O)O", "[H]OC(=O)c1ccccc1", "C.C", `${"C".repeat(50)}.[H][H]`];
    const bank = parseStructuresFile(bankOf(targets), { clock: stopped });
    expect(bank.notices.filter(notice => /cannot be read/.test(notice))).toEqual([]);
    expect(bank.levels[0].problems.map(problem => problem.smiles)).toEqual(targets);
    // Read when dealt, the same.
    const late = parseStructuresFile(bankOf(targets), { checkMs: 0 });
    for (const problem of late.levels[0].problems) expect(validateBeforeDeal(problem)).toBeUndefined();
  });

  it("keeps a deferred target's fragment notices, naming the problem by its place in the file", () => {
    const source = JSON.stringify({ levels: [{ title: "L", problems: [
      null,
      { name: "Ethane", smiles: "CC", fragments: [{ smiles: "C(*)(*)*", formula: "CH2", openValencies: 3 }, { smiles: "C(*)(*)*", openValencies: 1 }] }
    ] }] });
    const bank = parseStructuresFile(source, { checkMs: 0 });
    const [ethane] = bank.levels[0].problems;
    expect(ethane.entry).toBe("Level 1, problem 2");
    const notices: string[] = [];
    expect(validateBeforeDeal(ethane, notices)).toBeUndefined();
    expect(notices).toEqual([
      "Level 1, problem 2 (Ethane): fragment 1 (C(*)(*)*) says formula CH2; its SMILES gives CH, which is what is used.",
      "Level 1, problem 2 (Ethane): fragment 2 (C(*)(*)*) says 1 open valencies; its SMILES has 3, which is what is used."
    ]);
    // Read once: asked again, nothing more is said.
    const again: string[] = [];
    expect(validateBeforeDeal(ethane, again)).toBeUndefined();
    expect(again).toEqual([]);
  });

  it("reads targets in one time budget for the whole file; the rest are read when dealt", () => {
    // Each reading of the clock moves it 100 ms: the 1.5 s budget is spent after a handful of targets.
    const smiles = Array.from({ length: 250 }, (_, index) => (index % 2 === 0 ? "CCO" : "O=[N]=O"));
    const bank = parseStructuresFile(bankOf(smiles), { clock: ticking(100) });
    const problems = bank.levels[0].problems;
    const read = layouts.mock.calls.length;
    expect(read).toBeGreaterThan(0);
    expect(read).toBeLessThanOrEqual(TOTAL_CHECK_MS / 100);
    // The refused targets among those read are left out; the unread ones are kept, unread, for the deal.
    const unread = problems.filter(problem => problem.targetUnchecked);
    expect(unread).toHaveLength(250 - read);
    expect(problems.length).toBe(250 - Math.floor(read / 2));
    expect(bank.notices.at(-1)).toBe(`The targets of ${250 - read} problems were not read when the file was read (it would take too long); each is read when it is dealt, and skipped then if it cannot be.`);
  });

  it("reads a deferred target before it is dealt: refused once, kept refused; read ones pass", () => {
    const source = JSON.stringify({ levels: [{ title: "L", problems: [
      { name: "good", smiles: "CCO" },
      { name: "radical", smiles: "O=[N]=O" },
      { name: "two", smiles: "C.C" },
      { name: "bad fragment", smiles: "C", fragments: [{ smiles: "C(*)(*)*" }, { smiles: "[H][*oops]" }] }
    ] }] });
    const bank = parseStructuresFile(source, { checkMs: 0 });
    expect(layouts).not.toHaveBeenCalled();
    const [good, radical, two, badFragment] = bank.levels[0].problems;
    expect(bank.levels[0].problems.every(problem => problem.targetUnchecked)).toBe(true);

    expect(validateBeforeDeal(good)).toBeUndefined();
    expect(good.targetUnchecked).toBeUndefined();
    expect(good.fragmentsError).toBeUndefined();

    const refusal = validateBeforeDeal(radical);
    expect(refusal).toMatch(/^its target SMILES O=\[N\]=O cannot be read \(/);
    expect(radical.targetRefusal).toBe(refusal);
    const laidOut = layouts.mock.calls.length;
    expect(validateBeforeDeal(radical)).toBe(refusal);
    expect(layouts.mock.calls.length).toBe(laidOut);

    expect(validateBeforeDeal(two)).toBeUndefined();
    expect(two.fragmentsError).toBe("its target is several separate molecules, which fragments cannot be assembled into");

    expect(validateBeforeDeal(badFragment)).toBeUndefined();
    expect(badFragment.fragmentsError).toMatch(/^fragment 2 SMILES \[H\]\[\*oops\] cannot be read/);

    // A problem read when its file was passes as it is, with no layout.
    const read = parseStructuresFile(bankOf(["CC"])).levels[0].problems[0];
    layouts.mockClear();
    expect(validateBeforeDeal(read)).toBeUndefined();
    expect(layouts).not.toHaveBeenCalled();
  });
});
