// @vitest-environment jsdom
/**
 * Every built-in puzzle through seeded random joins, breaks, undos and window resizes (between the
 * reviewers' sizes, with and without the Debug panel): after each step every atom and port is in the world,
 * apart, and reachable, and no step is refused for lack of room.
 */
import { describe, expect, it } from "vitest";
import { FragmentAssembly, type PortRef } from "./assembly";
import { fragmentsForProblem } from "./fragments";
import { LEVELS } from "./levels";
import { pageAt, PAGE_UI } from "./testMolecules";
import { expectReachable, SIZES } from "./testReachability";

/** mulberry32 */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function joinablePairs(assembly: FragmentAssembly): [PortRef, PortRef][] {
  const open = assembly.fragments.flatMap(fragment => fragment.ports.filter(port => !port.connectedTo)
    .map(port => ({ ref: { fragmentId: fragment.id, portId: port.id }, order: port.bondOrder })));
  const pairs: [PortRef, PortRef][] = [];
  for (let i = 0; i < open.length; i++) {
    for (let j = i + 1; j < open.length; j++) {
      if (open[i].ref.fragmentId !== open[j].ref.fragmentId && open[i].order === open[j].order) pairs.push([open[i].ref, open[j].ref]);
    }
  }
  return pairs;
}

const problems = LEVELS.flatMap(level => level.problems);

describe.each(LEVELS.map((level, index) => [index + 1, level] as const))("level %i puzzles through random sessions", (_, level) => {
  it("keep every atom and port in the world, apart and reachable after every join, break, undo and resize", () => {
    let joins = 0;
    let resizes = 0;
    for (const problem of level.problems) {
      const random = seeded(31 * (problems.indexOf(problem) + 1));
      const pickPage = () => {
        const [width, height] = SIZES[Math.floor(random() * SIZES.length)];
        const debug = width >= 640 ? PAGE_UI.debug : { ...PAGE_UI.debug, width: 320 };
        return pageAt(width, height, random() < 0.3 ? { hud: debug } : {});
      };
      let page = pickPage();
      const assembly = new FragmentAssembly();
      assembly.load(fragmentsForProblem(problem), page.view);
      expectReachable(assembly, page, `${problem.name} dealt`);
      for (let step = 0; step < 12; step++) {
        const roll = random();
        const joined = assembly.joinedBonds();
        let label: string;
        if (roll < 0.15) {
          page = pickPage();
          resizes++;
          label = `resize to ${page.layout.spectrum.maxX + 12} wide`;
        } else if (roll < 0.3 && joined.length > 0) {
          const pick = joined[Math.floor(random() * joined.length)];
          label = "break";
          expect(assembly.breakBond(pick.fragment.id, pick.port.id, page.view) || assembly.notice !== null, `${problem.name} ${label}`).toBe(true);
        } else if (roll < 0.4) {
          label = "undo";
          assembly.undo();
        } else {
          const pairs = joinablePairs(assembly);
          if (pairs.length === 0) continue;
          const [a, b] = pairs[Math.floor(random() * pairs.length)];
          label = "join";
          if (assembly.join(a, b, page.view)) joins++;
          // Only a layout ChemDraft cannot draw, an already-bonded pair or mismatched orders refuse a join.
          else expect(assembly.notice, `${problem.name} join refused`).not.toBeNull();
        }
        expectReachable(assembly, page, `${problem.name} step ${step} (${label})`);
      }
    }
    expect(joins).toBeGreaterThan(level.problems.length * 3);
    expect(resizes).toBeGreaterThan(0);
  });
});
