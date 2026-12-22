// @vitest-environment jsdom
/**
 * The builder's cuts: which bonds may be cut, default cuts, ring cuts, the faithful check (a)-(f), Start
 * here, and, for every set the tests make, the game's own FragmentAssembly joining the fragments along the
 * bonds they were cut from back into the target.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_VIEW, FragmentAssembly, NO_LAYOUT_NOTICE } from "../../mark/assembly";
import { OPEN_VALENCE, templateFromSmiles, type FragmentTemplate } from "../../mark/fragments";
import { isSolved } from "../../mark/solved";
import { assembledStructure, cutBondPairs } from "../../mark/testMolecules";
import {
  CANNOT_JOIN, clearCutCaches, cutTarget, cuttableBonds, defaultCuts, defaultCutsWithin, faithfulCheck, fragmentWeight, fragmentsForCuts, fragmentsStartingAtAtom, HYDROGEN_BOND, HYDROGEN_ONLY_REFUSAL, isCuttableBond,
  MAX_BUILDER_HEAVY_ATOMS, NITRO_BOND, NO_SUCH_BOND, NOT_SINGLE, startHereIndex, toggleCut, TOO_LARGE_FOR_SET, CutError
} from "./cuts";
import { CHECK_BUDGET_MS } from "./limits";
import { canonical, MOLECULE_SET, movedCuts, SIXTY } from "./testSet";

/** Joins a set's fragments in the game's FragmentAssembly along their cut bonds; whether it is the target. */
function assemblesInGame(smiles: string, templates: FragmentTemplate[]): boolean {
  const assembly = new FragmentAssembly();
  assembly.load(templates, DEFAULT_VIEW, templates.length > 1 ? 0 : null);
  for (const ports of cutBondPairs(assembly)) {
    expect(ports).toHaveLength(2);
    if (!assembly.join(ports[0], ports[1], DEFAULT_VIEW)) return false;
  }
  if (templates.length === 1) assembly.makeCurrent(0);
  return isSolved(smiles, assembledStructure(assembly));
}

const weightOrder = (templates: readonly FragmentTemplate[]) => templates.map(fragmentWeight);

describe("the molecule set", () => {
  it.each(MOLECULE_SET.map(entry => [entry.name, entry.smiles]))("%s passes the faithful check with default and moved cuts, and assembles in the game", (_name, smiles) => {
    const defaults = defaultCuts(smiles)!;
    expect(defaults).toBeDefined();
    expect(defaults.adjusted).toBe(false);
    for (const cuts of [defaults.cuts, movedCuts(smiles)]) {
      const check = faithfulCheck(smiles, cuts);
      expect(check.ok, check.ok ? "" : check.failures.join("; ")).toBe(true);
      if (!check.ok) continue;
      for (const bond of check.fragments.cuts) expect(isCuttableBond(cutTarget(smiles), bond).cuttable).toBe(true);
      // Start here is the heaviest, written first.
      const weights = weightOrder(check.fragments.templates);
      if (weights.length > 1) {
        expect(check.fragments.startHere).toBe(0);
        expect(Math.max(...weights)).toBeCloseTo(weights[0], 6);
      } else {
        expect(check.fragments.startHere).toBeNull();
      }
      expect(assemblesInGame(smiles, check.fragments.templates)).toBe(true);
    }
  });

  it("ethyl acetate's defaults are the generator's five pieces, the CO piece first", () => {
    const { fragments } = defaultCuts(canonical("CCOC(=O)C"))!;
    expect(fragments.templates.map(template => template.formula)).toEqual(["CO", "CH3", "CH2", "CH3", "O"]);
    expect(fragments.templates[0].smiles).toBe("O=C(*)*");
  });

  it("keeps but-2-ene's double bond and acrylonitrile's C≡N whole: only single bonds are cut by default", () => {
    expect(defaultCuts("CC=CC")!.fragments.templates.map(template => template.smiles).sort()).toEqual(["*C=C*", "C*", "C*"]);
    expect(defaultCuts(canonical("C=CC#N"))!.fragments.templates.map(template => template.smiles).sort()).toEqual(["C=C*", "N#C*"]);
  });

  it("keeps an isotope label and a charge on their atoms", () => {
    const labelled = defaultCuts(canonical("[13CH3]C(=O)OC"))!.fragments.readBack;
    expect(labelled.some(template => template.atoms.some(atom => atom.mass === 13 && atom.hCount === 3))).toBe(true);
    const cation = defaultCuts(canonical("CC[N+](C)(C)C"))!.fragments.readBack;
    expect(cation.some(template => template.atoms.some(atom => atom.element === "N" && atom.charge === 1))).toBe(true);
  });
});

describe("hydrogen-only targets", () => {
  it("names the game's hydrogen-only limitation for H2", () => {
    expect(defaultCutsWithin(canonical("[H][H]"))).toEqual({ status: "none", reason: HYDROGEN_ONLY_REFUSAL, timedOut: false });
    expect(HYDROGEN_ONLY_REFUSAL).toContain("molecule made only of hydrogen");
  });
});

describe("bonds that may not be cut", () => {
  it("refuses aromatic bonds whatever their Kekulé order, double and triple bonds", () => {
    const toluene = cutTarget(canonical("Cc1ccccc1"));
    const { molecule } = toluene;
    for (let bond = 0; bond < molecule.getBonds(); bond++) {
      if (molecule.isAromaticBond(bond)) {
        expect(isCuttableBond(toluene, bond)).toEqual({ cuttable: false, reason: NOT_SINGLE });
        // Its Kekulé single bonds too.
        if (molecule.getBondOrder(bond) === 1) expect(toggleCut(toluene.smiles, [], bond)).toEqual({ ok: false, reason: NOT_SINGLE });
      }
    }
    const nitrile = cutTarget(canonical("C=CC#N"));
    for (let bond = 0; bond < nitrile.molecule.getBonds(); bond++) {
      if (nitrile.molecule.getBondOrder(bond) > 1) expect(toggleCut(nitrile.smiles, [], bond)).toEqual({ ok: false, reason: NOT_SINGLE });
    }
  });

  it("refuses a nitro group's N–O bonds, charged or neutral", () => {
    for (const smiles of [canonical("[O-][N+](=O)c1ccccc1"), canonical("CN(=O)=O")]) {
      const target = cutTarget(smiles);
      const { molecule } = target;
      const no = Array.from({ length: molecule.getBonds() }, (_, bond) => bond).filter(bond =>
        [molecule.getAtomLabel(molecule.getBondAtom(0, bond)), molecule.getAtomLabel(molecule.getBondAtom(1, bond))].sort().join("") === "NO");
      expect(no).toHaveLength(2);
      for (const bond of no) {
        const refusal = isCuttableBond(target, bond);
        expect(refusal.cuttable).toBe(false);
        if (molecule.getBondOrder(bond) === 1) expect(refusal).toEqual({ cuttable: false, reason: NITRO_BOND });
      }
    }
  });

  it("refuses bonds to hydrogen and to deuterium", () => {
    for (const smiles of ["[2H]C(C)=O", "[1H]C(C)=O"]) {
      const target = cutTarget(smiles);
      expect(target.molecule.getAtomicNo(target.molecule.getBondAtom(0, 0))).toBe(1);
      expect(isCuttableBond(target, 0)).toEqual({ cuttable: false, reason: HYDROGEN_BOND });
    }
    // Deuterium stays on its carbon by default (the generator alone would make it a piece of its own).
    const labelled = defaultCuts(canonical("[2H]C([2H])([2H])C(C)=O"))!;
    expect(labelled.fragments.templates.some(template => template.smiles.includes("[2H]") && template.atoms.some(atom => atom.element === "C"))).toBe(true);
  });

  it("refuses an index that is not a bond, and never builds fragments from a refused cut", () => {
    const target = cutTarget("CCO");
    expect(isCuttableBond(target, 7)).toEqual({ cuttable: false, reason: NO_SUCH_BOND });
    expect(isCuttableBond(target, -1).cuttable).toBe(false);
    expect(isCuttableBond(target, 0.5).cuttable).toBe(false);
    expect(() => fragmentsForCuts(canonical("CC(C)=O"), [2])).toThrow(CutError);
    expect(faithfulCheck(canonical("CC(C)=O"), [2]).ok).toBe(false);
  });

  it("offers only cuttable bonds, and every default cut is one", () => {
    for (const { smiles } of MOLECULE_SET) {
      const target = cutTarget(smiles);
      const cuttable = cuttableBonds(smiles);
      for (let bond = 0; bond < target.molecule.getBonds(); bond++) {
        expect(cuttable.includes(bond)).toBe(isCuttableBond(target, bond).cuttable);
      }
      for (const bond of defaultCuts(smiles)!.cuts) expect(cuttable).toContain(bond);
    }
  });
});

describe("ring cuts", () => {
  const ringCases: [string, string, number[]][] = [
    ["one ring cut opens cyclohexane into a chain with both open valences", "C1CCCCC1", [0]],
    ["adjacent ring cuts leave a CH2 and a chain", "C1CCCCC1", [0, 1]],
    ["a cut of the fusion bond opens decalin into a ten-membered ring", "C1CCC2CCCCC2C1", []],
    ["a bridged ring cut", "C1CC2CCC1C2", []],
    ["methylcyclohexane with one ring cut", "CC1CCCCC1", []]
  ];

  it.each(ringCases)("%s", (_title, raw, given) => {
    const smiles = canonical(raw);
    const target = cutTarget(smiles);
    const ringBonds = Array.from({ length: target.molecule.getBonds() }, (_, bond) => bond).filter(bond => target.molecule.isRingBond(bond));
    const cuts = given.length > 0 ? given : [ringBonds.find(bond => {
      // Decalin: the fusion bond (both atoms in two rings); otherwise the first ring bond.
      if (raw.startsWith("C1CCC2")) {
        const a = target.molecule.getBondAtom(0, bond);
        const b = target.molecule.getBondAtom(1, bond);
        return target.molecule.getConnAtoms(a) === 3 && target.molecule.getConnAtoms(b) === 3;
      }
      return true;
    })!];
    const check = faithfulCheck(smiles, cuts);
    expect(check.ok, check.ok ? "" : check.failures.join("; ")).toBe(true);
    if (!check.ok) return;
    // A single ring cut keeps the piece whole: one fragment with two open valences on it.
    if (cuts.length === 1 && raw !== "CC1CCCCC1") {
      expect(check.fragments.templates).toHaveLength(1);
      expect(check.fragments.templates[0].atoms.filter(atom => atom.element === OPEN_VALENCE)).toHaveLength(2);
    }
    expect(assemblesInGame(smiles, check.fragments.templates)).toBe(true);
  });

  it("reopens: cuts every ring bond, then takes them back one by one, every step faithful and assembled", () => {
    const smiles = canonical("CC1CCCCC1");
    const ring = cuttableBonds(smiles).filter(bond => cutTarget(smiles).molecule.isRingBond(bond));
    let cuts: number[] = [];
    for (const bond of [...ring, ...ring]) {
      const toggled = toggleCut(smiles, cuts, bond);
      expect(toggled.ok).toBe(true);
      if (!toggled.ok) return;
      cuts = toggled.cuts;
      expect(assemblesInGame(smiles, toggled.fragments.templates)).toBe(true);
    }
    expect(cuts).toEqual([]);
  });
});

describe("Start here", () => {
  it("is the heaviest piece: a bromine outweighs anisole's ring", () => {
    const { fragments } = defaultCuts(canonical("COc1ccc(Br)cc1"))!;
    expect(fragments.templates[0].smiles).toBe("Br*");
    const nitro = defaultCuts(canonical("[O-][N+](=O)c1ccccc1"))!.fragments;
    expect(nitro.templates[0].formula).toBe("C6H5");
  });

  it("counts isotope masses and hydrogens, and gives an open valence no weight", () => {
    const methyl = templateFromSmiles("a", "C*");
    const labelled = templateFromSmiles("b", "[13CH3]*");
    const deuterated = templateFromSmiles("c", "[2H]C([2H])([2H])*");
    expect(fragmentWeight(methyl)).toBeCloseTo(12.011 + 3 * 1.00794, 3);
    expect(fragmentWeight(labelled)).toBeCloseTo(13.00335 + 3 * 1.00794, 3);
    expect(fragmentWeight(deuterated)).toBeCloseTo(12.011 + 3 * 2.0141, 3);
    expect(fragmentWeight(templateFromSmiles("d", "C(*)(*)*"))).toBeCloseTo(12.011 + 1.00794, 3);
  });

  it("breaks a weight tie by more open valences, then by the generator's order", () => {
    const allene = templateFromSmiles("allene", "C=C=C");
    const ring = templateFromSmiles("ring", "*C1CC1*");
    const chain = templateFromSmiles("chain", "*CC=C*");
    expect(fragmentWeight(allene)).toBeCloseTo(fragmentWeight(ring), 6);
    expect(startHereIndex([allene, ring])).toBe(1);
    expect(startHereIndex([ring, allene])).toBe(0);
    expect(startHereIndex([ring, chain])).toBe(0);
    expect(startHereIndex([chain, ring])).toBe(0);
  });

  it("picks the first of repeated pieces, and keeps every copy", () => {
    const dioxane = defaultCuts(canonical("C1COCCO1"))!.fragments.templates;
    expect(dioxane.map(template => template.formula).sort()).toEqual(["CH2", "CH2", "CH2", "CH2", "O", "O"]);
    expect(dioxane[0].formula).toBe("O");
  });

  it("follows a chosen atom through a join and a cut, and falls back when the atom is absent", () => {
    const smiles = canonical("CCNCC");
    const molecule = cutTarget(smiles).molecule;
    const nitrogen = Array.from({ length: molecule.getAllAtoms() }, (_, atom) => atom).find(atom => molecule.getAtomLabel(atom) === "N")!;
    const initial = fragmentsStartingAtAtom(defaultCuts(smiles)!.fragments, nitrogen);
    expect(initial.templates[0]!.atoms.some(atom => atom.source === nitrogen)).toBe(true);
    const bond = initial.cuts.find(cut => [molecule.getBondAtom(0, cut), molecule.getBondAtom(1, cut)].includes(nitrogen))!;
    const joined = toggleCut(smiles, initial.cuts, bond);
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;
    const afterJoin = fragmentsStartingAtAtom(joined.fragments, nitrogen);
    expect(afterJoin.templates[0]!.atoms.some(atom => atom.source === nitrogen)).toBe(true);
    expect(afterJoin.templates[0]!.atoms.length).toBeGreaterThan(initial.templates[0]!.atoms.length);
    const cut = toggleCut(smiles, afterJoin.cuts, bond);
    expect(cut.ok).toBe(true);
    if (!cut.ok) return;
    const afterCut = fragmentsStartingAtAtom(cut.fragments, nitrogen);
    expect(afterCut.templates[0]!.atoms.some(atom => atom.source === nitrogen)).toBe(true);
    expect(fragmentsStartingAtAtom(afterCut, 999)).toBe(afterCut);
  });

  it("is none for one card: benzene", () => {
    const benzene = defaultCuts("c1ccccc1")!;
    expect(benzene.cuts).toEqual([]);
    expect(benzene.fragments.templates).toHaveLength(1);
    expect(benzene.fragments.startHere).toBeNull();
    expect(startHereIndex(benzene.fragments.templates)).toBeNull();
  });
});

describe("the faithful check", () => {
  it("reports what fails instead of passing an unproven set: a budget too small to decide (e) is a failure", () => {
    const smiles = canonical("CCOC(C)=O");
    const check = faithfulCheck(smiles, defaultCuts(smiles)!.cuts, 1);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.failures.join(" ")).toMatch(/\(e\).*undecided/);
  });

  it("refuses an unreadable target", () => {
    expect(faithfulCheck("C(", []).ok).toBe(false);
    expect(defaultCuts("not smiles")).toBeUndefined();
    expect(toggleCut("C(", [], 0)).toMatchObject({ ok: false });
  });

  it("is the same answer every time (cached) and for the cuts in any order", () => {
    const smiles = canonical("CC(=O)N(C)C");
    const cuts = defaultCuts(smiles)!.cuts;
    const forward = faithfulCheck(smiles, cuts);
    const backward = faithfulCheck(smiles, [...cuts].reverse());
    expect(forward).toBe(backward);
  });

  describe("(f) joins the read-back cards in the game's own FragmentAssembly, layout included", () => {
    afterEach(() => vi.restoreAllMocks());

    it("deals the read-back cards (not the generated ones) and joins every cut bond", () => {
      const smiles = canonical("CCOC(C)=O");
      const cuts = [0, 1, 2];
      const load = vi.spyOn(FragmentAssembly.prototype, "load");
      const join = vi.spyOn(FragmentAssembly.prototype, "join");
      const check = faithfulCheck(smiles, cuts);
      expect(check.ok, check.ok ? "" : check.failures.join("; ")).toBe(true);
      if (!check.ok) return;
      expect(load).toHaveBeenCalledTimes(1);
      expect(load.mock.calls[0][0]).toBe(check.fragments.readBack);
      expect(join).toHaveBeenCalledTimes(cuts.length);
      expect(join.mock.results.every(result => result.value === true)).toBe(true);
    });

    it("fails when the game refuses a join (ChemDraft cannot lay the piece out without atoms overlapping)", () => {
      // A target no other test checks: faithfulCheck caches its answers.
      const smiles = canonical("CCCOC(=O)CCC");
      const cuts = [1, 3];
      const original = FragmentAssembly.prototype.join;
      vi.spyOn(FragmentAssembly.prototype, "join").mockImplementation(function (this: FragmentAssembly, ...args) {
        // Every join but the last succeeds; the last is refused as the game refuses an overlapping layout.
        if (this.fragments.filter(fragment => fragment.ports.some(port => !port.connectedTo)).length > 2) return original.apply(this, args);
        this.notice = NO_LAYOUT_NOTICE;
        return false;
      });
      const check = faithfulCheck(smiles, cuts);
      expect(check.ok).toBe(false);
      if (!check.ok) expect(check.failures.join(" ")).toContain(`(f) the game refuses to join the open valences of cut bond 3 (${NO_LAYOUT_NOTICE})`);
    });

    it("finds a join sequence the game lays out for a strained cage cut everywhere but one bond", () => {
      // Joined in the deal's port order the game refuses one of these joins as overlapping; pieces first, then
      // ring closures, every join is laid out, and the finished piece is the target.
      const smiles = "C1C2C3C4C2C1C1C2C4C3C12";
      const target = cutTarget(smiles);
      const cuts = Array.from({ length: target.molecule.getBonds() }, (_, bond) => bond).filter(bond => bond !== 2 && isCuttableBond(target, bond).cuttable);
      const join = vi.spyOn(FragmentAssembly.prototype, "join");
      const check = faithfulCheck(smiles, cuts);
      expect(check.ok, check.ok ? "" : check.failures.join("; ")).toBe(true);
      expect(join.mock.results.length).toBe(cuts.length);
      expect(join.mock.results.every(result => result.value === true)).toBe(true);
    }, 30_000);
  });

  it("names the tap refusal for a set the game cannot join", () => {
    expect(CANNOT_JOIN).toBe("These cuts would leave a piece the game cannot join");
  });
});

describe("size", () => {
  /**
   * Default cuts from cold caches, in ms: preparing the target, the generator's cuts and the faithful check
   * (a)-(f) of them, which defaultCuts runs itself (its result is that check's; the app never repeats it).
   */
  function coldDefaultsAndCheck(smiles: string): number {
    clearCutCaches();
    const start = performance.now();
    const defaults = defaultCuts(smiles);
    const elapsed = performance.now() - start;
    expect(defaults, smiles).toBeDefined();
    expect(faithfulCheck(smiles, defaults!.cuts).ok, smiles).toBe(true);
    return elapsed;
  }
  /** The best of three cold runs: the work itself, without a busy machine's pauses. */
  const bestOfThree = (smiles: string) => Math.min(...[0, 1, 2].map(() => coldDefaultsAndCheck(smiles)));

  it("refuses to cut or check a target above 40 heavy atoms", () => {
    expect(MAX_BUILDER_HEAVY_ATOMS).toBe(40);
    const big = canonical("C".repeat(41));
    expect(() => cutTarget(big)).toThrow(TOO_LARGE_FOR_SET);
    expect(defaultCuts(big)).toBeUndefined();
    expect(faithfulCheck(big, [])).toEqual({ ok: false, failures: [TOO_LARGE_FOR_SET] });
    expect(toggleCut(big, [], 0)).toEqual({ ok: false, reason: TOO_LARGE_FOR_SET });
  });

  /** The time the work is meant to take, ms: logged with the run, not asserted (it depends on how busy the machine is). */
  const TARGET_MS = 1000;

  // The product runs these checks in a Worker that gives each target CHECK_BUDGET_MS (limits.ts, checksClient.ts):
  // what does not fit is refused, so that budget is what the test guards.
  it("default cuts and their check fit the worker's per-target budget for the slowest accepted test molecule and a 40-carbon chain", () => {
    coldDefaultsAndCheck(canonical("CCOC(C)=O")); // warm-up: the first run loads the game's layout engine
    const scan = [...MOLECULE_SET, ...SIXTY].map(entry => ({ ...entry, ms: coldDefaultsAndCheck(entry.smiles) }));
    const slowest = scan.reduce((worst, entry) => (entry.ms > worst.ms ? entry : worst));
    const chain = canonical("C".repeat(MAX_BUILDER_HEAVY_ATOMS));
    const times = { [slowest.name]: bestOfThree(slowest.smiles), [`${MAX_BUILDER_HEAVY_ATOMS}-carbon chain`]: bestOfThree(chain) };
    // Recorded with the run (vitest prints it with the test's output).
    console.info(`builder size timing (default cuts + faithful check, best of 3 cold runs; target ${TARGET_MS} ms, budget ${CHECK_BUDGET_MS} ms): ${Object.entries(times).map(([name, ms]) => `${name} ${ms.toFixed(0)} ms${ms < TARGET_MS ? "" : " (over target)"}`).join(", ")}`);
    for (const [name, ms] of Object.entries(times)) expect(ms, name).toBeLessThan(CHECK_BUDGET_MS);
  }, 120_000);
});
