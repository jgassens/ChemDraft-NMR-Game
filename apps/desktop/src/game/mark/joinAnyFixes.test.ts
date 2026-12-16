// @vitest-environment jsdom
/**
 * Regression tests for the review of the join-any change (no starting fragment): a disconnected card is refused
 * when a bank is read; a hydrogen-only piece made or touched last is the current piece; a broken bond to a
 * hydrogen stays broken; nothing is predicted before the first join (a card with no open valence excepted); a join keeps
 * the larger piece where it was; a deal that fits at full size in rows is not shrunk.
 */
import { describe, expect, it, vi } from "vitest";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { FragmentAssembly, type PortRef } from "./assembly";
import { DEAL_MARGIN, dealCards } from "./fragmentDeal";
import { fragmentsForProblem, OPEN_VALENCE, templateFromSmiles } from "./fragments";
import { LEVELS } from "./levels";
import { parseStructuresFile } from "./structuresFile";
import { pageMolecules } from "./molecule";
import { pageAt } from "./testMolecules";

const area = pageAt(1280, 800).view;
const port = (fragmentId: number, index: number): PortRef => ({ fragmentId, portId: `port-${fragmentId}-${index}` });
const templates = (...smiles: string[]) => smiles.map((entry, index) => templateFromSmiles(`f${index}`, entry));

describe("1. a disconnected card", () => {
  it("is refused when it is read, naming it", () => {
    expect(() => templateFromSmiles("bad", "O*.N*")).toThrow(/O\*\.N\* is several separate pieces/);
  });

  it("is refused when a bank is loaded: its problem is Draw-only, with a notice naming the fragment", () => {
    const bank = parseStructuresFile(JSON.stringify({
      levels: [{ title: "L", problems: [{ name: "Methanol", smiles: "CO", fragments: [{ smiles: "O*.N*" }, { smiles: "C*" }] }] }]
    }));
    const [problem] = bank.levels[0].problems;
    expect(problem.fragmentsError).toMatch(/fragment 1 SMILES O\*\.N\* cannot be read/);
    expect(bank.notices.join("\n")).toMatch(/O\*\.N\*.*several separate pieces/);
  });

  it("is never a built-in fragment: every built-in problem's fragments load, each card one connected piece", () => {
    for (const problem of LEVELS.flatMap(level => level.problems)) {
      const cards = fragmentsForProblem(problem);
      expect(cards.length, problem.name).toBeGreaterThan(0);
      const assembly = new FragmentAssembly();
      assembly.load(cards, area);
      // One molecule per card: no card's atoms sit in two molecules.
      expect(assembly.molecules, problem.name).toHaveLength(cards.length);
      for (const fragment of assembly.fragments) {
        const real = fragment.atomIds.filter((_, index) => fragment.template.atoms[index].element !== OPEN_VALENCE);
        expect(new Set(real.map(id => assembly.objectOfAtom(id)?.id)).size, `${problem.name} ${fragment.smiles}`).toBe(1);
      }
    }
  });
});

describe("2. a hydrogen-only piece", () => {
  it("made by a join is the current piece (with no structure), not the piece joined before it", () => {
    const assembly = new FragmentAssembly();
    assembly.load(templates("C*", "C*", "[H]*", "[H]*", "[H]*"), area);
    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
    expect(assembly.currentCluster()).toEqual(new Set([0, 1]));
    expect(assembly.join(port(2, 0), port(3, 0), area)).toBe(true);
    expect(assembly.currentCluster()).toEqual(new Set([2, 3]));
    // Nothing to predict, score or carry: not the ethane any more.
    expect(assembly.structureGraph()).toBeNull();
  });

  it("tapped or dragged is the current piece, not the one before it", () => {
    const assembly = new FragmentAssembly();
    assembly.load(templates("C*", "C*", "[H]*"), area);
    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
    expect(assembly.makeCurrent(2)).toBe(true);
    expect(assembly.currentCluster()).toEqual(new Set([2]));
    expect(assembly.structureGraph()).toBeNull();
  });
});

describe("3. a broken bond to a hydrogen", () => {
  /** Ethane with six H cards, joined and filled (Mark's auto-fill). */
  const filledEthane = () => {
    const assembly = new FragmentAssembly();
    assembly.load(templates("C(*)(*)(*)*", "C(*)(*)(*)*", "[H]*", "[H]*", "[H]*", "[H]*", "[H]*", "[H]*"), area);
    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
    expect(assembly.fillOpenValencesWithHydrogens(area)).toBe(true);
    expect(assembly.joinedBonds()).toHaveLength(7);
    return assembly;
  };
  const hydrogenBond = (assembly: FragmentAssembly) => assembly.joinedBonds().find(({ other }) => other.id >= 2)!;

  it("stays broken: the auto-fill is held until the player's next join", () => {
    const assembly = filledEthane();
    const bond = hydrogenBond(assembly);
    expect(assembly.breakBond(bond.fragment.id, bond.port.id, area)).toBe(true);
    expect(assembly.joinedBonds()).toHaveLength(6);
    // The match refresh after the break runs the fill: it does nothing.
    expect(assembly.fillOpenValencesWithHydrogens(area)).toBe(false);
    expect(assembly.joinedBonds()).toHaveLength(6);
    // A tap is no join: still held.
    assembly.makeCurrent(0);
    expect(assembly.fillOpenValencesWithHydrogens(area)).toBe(false);
    // The player's next join lifts the hold.
    const breakAgain = hydrogenBond(assembly);
    expect(assembly.breakBond(breakAgain.fragment.id, breakAgain.port.id, area)).toBe(true);
    const free = assembly.fragments.filter(fragment => fragment.id >= 2 && !fragment.ports[0].connectedTo).map(fragment => fragment.id);
    const open = assembly.fragments[0].ports.find(entry => !entry.connectedTo) ?? assembly.fragments[1].ports.find(entry => !entry.connectedTo)!;
    expect(assembly.join({ fragmentId: open.fragmentId, portId: open.id }, port(free[0], 0), area)).toBe(true);
    expect(assembly.fillOpenValencesWithHydrogens(area)).toBe(true);
    expect(assembly.joinedBonds()).toHaveLength(7);
  });

  it("is held after Undo no more", () => {
    const assembly = filledEthane();
    const bond = hydrogenBond(assembly);
    expect(assembly.breakBond(bond.fragment.id, bond.port.id, area)).toBe(true);
    expect(assembly.fillHeld).toBe(true);
    expect(assembly.undo()).toBe(true);
    expect(assembly.fillHeld).toBe(false);
  });
});

describe("4. nothing is predicted before the first join", () => {
  it("a tap or drag before any join makes nothing current", () => {
    const assembly = new FragmentAssembly();
    assembly.load(fragmentsForProblem(LEVELS[0].problems[0]), area);
    expect(assembly.makeCurrent(0)).toBe(false);
    expect(assembly.current).toBeNull();
    expect(assembly.structureGraph()).toBeNull();
  });

  it("except on a card with no open valence (a finished structure)", () => {
    const assembly = new FragmentAssembly();
    assembly.load(templates("c1ccccc1"), area);
    expect(assembly.makeCurrent(0)).toBe(true);
    expect(assembly.structureGraph()).not.toBeNull();
  });

  it("a break that leaves no joined bond anywhere leaves nothing current", () => {
    const assembly = new FragmentAssembly();
    assembly.load(templates("C*", "C*", "O*"), area);
    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
    const [bond] = assembly.joinedBonds();
    expect(assembly.breakBond(bond.fragment.id, bond.port.id, area)).toBe(true);
    expect(assembly.current).toBeNull();
    expect(assembly.structureGraph()).toBeNull();
    expect(assembly.makeCurrent(0)).toBe(false);
  });
});

describe("5. after a join the larger piece stays put", () => {
  for (const [small, large] of [["C*", "*CCCCCC"], ["O*", "*CCC(C)CC"], ["C*", "*c1ccccc1"]]) {
    it(`${small} joined to ${large}: the larger piece's atoms barely move, and the layout is only turned and moved`, () => {
      // What the join's alignment is given and gives back: the laid-out molecule, and it placed.
      const proto = FragmentAssembly.prototype as unknown as Record<string, (...args: unknown[]) => ChemDraftDocument>;
      const original = proto.alignedTo;
      const placed: { laid: ChemDraftDocument; aligned: ChemDraftDocument; id: string }[] = [];
      const spy = vi.spyOn(proto, "alignedTo").mockImplementation(function (this: unknown, ...args: unknown[]) {
        const aligned = original.apply(this, args);
        placed.push({ laid: args[0] as ChemDraftDocument, aligned, id: args[1] as string });
        return aligned;
      });
      for (const clickFirst of [0, 1]) {
        const assembly = new FragmentAssembly();
        assembly.load(templates(small, large), area);
        const hexyl = assembly.fragments[1];
        const heavy = hexyl.atomIds.filter((_, index) => hexyl.template.atoms[index].element !== OPEN_VALENCE);
        const before = heavy.map(id => assembly.atomPosition(id)!);
        const refs = [port(0, 0), port(1, 0)];
        expect(assembly.join(refs[clickFirst], refs[1 - clickFirst], area)).toBe(true);
        const after = heavy.map(id => assembly.atomPosition(id)!);
        const moved = Math.max(...after.map((point, index) => Math.hypot(point.x - before[index].x, point.y - before[index].y)));
        expect(moved, `${small} + ${large}`).toBeLessThan(25);
      }
      spy.mockRestore();
      expect(placed).toHaveLength(2);
      // A rotation and a translation of the layout, never a mirror image: every distance and every turn's sense kept.
      for (const { laid, aligned, id } of placed) {
        const atomsOf = (document: ChemDraftDocument) => pageMolecules(document).find(molecule => molecule.id === id)!.atoms;
        const [p, q] = [atomsOf(laid), atomsOf(aligned)];
        expect(q.map(atom => atom.id)).toEqual(p.map(atom => atom.id));
        for (let i = 0; i < p.length; i++) {
          for (let j = i + 1; j < p.length; j++) {
            expect(Math.hypot(q[i].x - q[j].x, q[i].y - q[j].y)).toBeCloseTo(Math.hypot(p[i].x - p[j].x, p[i].y - p[j].y), 6);
            for (let k = j + 1; k < p.length; k++) {
              const sense = (a: typeof p) => (a[j].x - a[i].x) * (a[k].y - a[i].y) - (a[j].y - a[i].y) * (a[k].x - a[i].x);
              if (Math.abs(sense(p)) > 1e-3) expect(Math.sign(sense(q))).toBe(Math.sign(sense(p)));
            }
          }
        }
      }
    });
  }
});

describe("6. the deal", () => {
  it("does not shrink cards that fit at full size in rows", () => {
    // Six cards that fit a 389 x 258 viewport at full size in two rows, where the ring alone needs a smaller scale.
    const cards = [[99, 91], [99, 77], [122, 104], [133, 81], [86, 93], [113, 81]].map(([width, height]) => ({ width, height }));
    const deal = dealCards(cards, 389, 258);
    expect(deal.scale).toBe(1);
    for (const box of deal.boxes) {
      expect(box.minX).toBeGreaterThanOrEqual(DEAL_MARGIN - 1e-6);
      expect(box.minY).toBeGreaterThanOrEqual(DEAL_MARGIN - 1e-6);
      expect(box.maxX).toBeLessThanOrEqual(389 - DEAL_MARGIN + 1e-6);
      expect(box.maxY).toBeLessThanOrEqual(258 - DEAL_MARGIN + 1e-6);
    }
    for (let i = 0; i < deal.boxes.length; i++) {
      for (let j = i + 1; j < deal.boxes.length; j++) {
        const [a, b] = [deal.boxes[i], deal.boxes[j]];
        expect(a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY, `${i}/${j}`).toBe(false);
      }
    }
  });

  it("still prefers the ring where it fits", () => {
    const cards = [{ width: 100, height: 60 }, { width: 60, height: 60 }, { width: 60, height: 60 }];
    const deal = dealCards(cards, 400, 200);
    expect(deal.scale).toBe(1);
    // The largest card at the centre, the others beside it: one row, the first card in the middle.
    expect(deal.centres[0].x).toBeCloseTo(200, 6);
  });
});
