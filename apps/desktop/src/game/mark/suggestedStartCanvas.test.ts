// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { FragmentAssembly, type FragmentView, type PortRef } from "./assembly";
import { renderFragmentCanvas, type FragmentCanvasState } from "./fragmentCanvas";
import { fragmentsForProblem } from "./fragments";
import { LEVELS } from "./levels";
import { suggestedStartFragment } from "./suggestedStart";
import { fakeContext2d, type RecordedCall } from "./testContext2d";
import { pageAt } from "./testMolecules";

const problem = LEVELS[0].problems[0];
const templates = fragmentsForProblem(problem);
const area = pageAt(1280, 800).view;
const port = (fragmentId: number, index: number): PortRef => ({ fragmentId, portId: `port-${fragmentId}-${index}` });
const startTexts = (calls: readonly RecordedCall[]) => calls.filter(call => call.name === "fillText" && call.args[0] === "Start here");

function dealt(view: FragmentView = area): FragmentAssembly {
  const assembly = new FragmentAssembly();
  assembly.load(templates, view, suggestedStartFragment(problem, templates));
  return assembly;
}

function paint(assembly: FragmentAssembly, view: FragmentView = area, state: Partial<FragmentCanvasState> = {}, scroll = { x: 0, y: 0 }) {
  const recorder = fakeContext2d();
  const strokes: unknown[] = [];
  const context = new Proxy(recorder.context, {
    get(target, key) {
      if (key === "stroke") return () => { strokes.push(Reflect.get(target, "strokeStyle")); };
      return Reflect.get(target, key);
    },
    set: (target, key, value) => Reflect.set(target, key, value)
  });
  const canvas = document.createElement("canvas");
  vi.spyOn(canvas, "getContext").mockReturnValue(context as never);
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
    left: 0, top: 0, width: view.width, height: view.height, right: view.width, bottom: view.height, x: 0, y: 0, toJSON: () => ({})
  });
  renderFragmentCanvas(canvas, assembly, {
    selectedPort: null, hoverPort: null, breakBondMode: false, hoverJoinedBond: null, ...state
  }, { viewport: { minX: 0, minY: 0, maxX: view.width, maxY: view.height }, scroll });
  return { calls: recorder.calls, strokes };
}

describe("the suggested-start paint", () => {
  it("marks one fresh card, goes at a join of two other cards, and returns after Undo and Reset", () => {
    const assembly = dealt();
    expect(assembly.suggestedStart).toBe(3);
    expect(startTexts(paint(assembly).calls)).toHaveLength(1);
    expect(paint(assembly).strokes.filter(style => style === "#4f46e5")).toHaveLength(1);

    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
    const joined = paint(assembly);
    expect(startTexts(joined.calls)).toEqual([]);
    expect(joined.strokes).not.toContain("#4f46e5");

    expect(assembly.undo(area)).toBe(true);
    expect(startTexts(paint(assembly).calls)).toHaveLength(1);

    expect(assembly.join(port(0, 0), port(1, 0), area)).toBe(true);
    // Reset deals the same problem again through FragmentAssembly.load in app.ts.
    assembly.load(templates, area, suggestedStartFragment(problem, templates));
    expect(assembly.hasJoinedBonds()).toBe(false);
    expect(startTexts(paint(assembly).calls)).toHaveLength(1);
  });

  it("moves with its card when dragged, without creating a join", () => {
    const assembly = dealt();
    const before = startTexts(paint(assembly).calls)[0];
    assembly.moveCluster(3, 30, 20);
    expect(assembly.hasJoinedBonds()).toBe(false);
    const after = startTexts(paint(assembly).calls)[0];
    expect(after).toBeDefined();
    expect(Number(after.args[1]) - Number(before.args[1])).toBeCloseTo(30, 6);
    expect(Number(after.args[2]) - Number(before.args[2])).toBeCloseTo(20, 6);
  });

  it("draws only the indigo border when the pill's text would be too small", () => {
    const view: FragmentView = { width: 160, height: 140 };
    const assembly = dealt(view);
    expect(assembly.scale).toBeLessThan(9 / 11);
    const painted = paint(assembly, view);
    expect(startTexts(painted.calls)).toEqual([]);
    expect(painted.strokes.filter(style => style === "#4f46e5")).toHaveLength(1);
  });

  it.each([
    ["right", area.width, 0],
    ["bottom", 0, area.height]
  ])("omits only the pill when its card crosses the %s edge", (_edge, dx, dy) => {
    const assembly = dealt();
    assembly.moveCluster(3, dx, dy);
    const painted = paint(assembly);
    expect(startTexts(painted.calls)).toEqual([]);
    expect(painted.strokes.filter(style => style === "#4f46e5")).toHaveLength(1);
  });

  it("omits only the pill when it crosses the left edge", () => {
    const assembly = dealt();
    const box = assembly.cardBox(assembly.cluster(3));
    const painted = paint(assembly, area, {}, { x: box.maxX, y: 0 });
    expect(startTexts(painted.calls)).toEqual([]);
    expect(painted.strokes.filter(style => style === "#4f46e5")).toHaveLength(1);
  });

  it("checks the pill against a scrolled viewport", () => {
    const assembly = dealt();
    assembly.moveCluster(3, area.width, 0);
    expect(startTexts(paint(assembly, area, {}, { x: area.width, y: 0 }).calls)).toHaveLength(1);

    const clipped = paint(assembly, area, {}, { x: area.width * 2, y: 0 });
    expect(startTexts(clipped.calls)).toEqual([]);
    expect(clipped.strokes.filter(style => style === "#4f46e5")).toHaveLength(1);
  });

  it("omits the pill when its top would be clipped, and the whole mark on a solved problem", () => {
    const assembly = dealt();
    const box = assembly.cardBox(assembly.cluster(3));
    const clipped = paint(assembly, area, {}, { x: 0, y: box.minY - 4 });
    expect(startTexts(clipped.calls)).toEqual([]);
    expect(clipped.strokes.filter(style => style === "#4f46e5")).toHaveLength(1);

    const solved = paint(assembly, area, { problemSolved: true });
    expect(startTexts(solved.calls)).toEqual([]);
    expect(solved.strokes).not.toContain("#4f46e5");
  });
});
