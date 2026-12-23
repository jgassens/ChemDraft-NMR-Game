// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { FragmentAssembly, type FragmentView, type PortRef } from "./assembly";
import { BUILD_AREA_CHECK_PROMPT, BUILD_AREA_FIRST_STEP, BUILD_AREA_TITLE, TRAY_TITLE } from "./buildArea";
import { renderFragmentCanvas, type FragmentCanvasState } from "./fragmentCanvas";
import { fragmentsForProblem, templateFromSmiles } from "./fragments";
import { LEVELS } from "./levels";
import { buildAreaStart, suggestedStartFragment } from "./suggestedStart";
import { fakeContext2d, type RecordedCall } from "./testContext2d";
import { pageAt } from "./testMolecules";

const problem = LEVELS[0].problems[0];
const templates = fragmentsForProblem(problem);
const area = pageAt(1280, 800).view;
const port = (fragmentId: number, index: number): PortRef => ({ fragmentId, portId: `port-${fragmentId}-${index}` });
const texts = (calls: readonly RecordedCall[]) => calls.filter(call => call.name === "fillText").map(call => call.args[0]);

function paint(assembly: FragmentAssembly, state: Partial<FragmentCanvasState> = {}, view: FragmentView = area) {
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
  }, { viewport: { minX: 0, minY: 0, maxX: view.width, maxY: view.height }, scroll: { x: 0, y: 0 } });
  return { calls: recorder.calls, strokes, texts: texts(recorder.calls) };
}

function built(): FragmentAssembly {
  const assembly = new FragmentAssembly();
  assembly.load(templates, area, suggestedStartFragment(problem, templates), buildAreaStart(problem, templates));
  return assembly;
}

describe("the build area's paint (rule 10)", () => {
  it("draws the panel in indigo with both titles and the first step, and no Start here mark", () => {
    const assembly = built();
    const painted = paint(assembly);
    expect(painted.texts).toEqual(expect.arrayContaining([TRAY_TITLE, BUILD_AREA_TITLE, BUILD_AREA_FIRST_STEP]));
    expect(painted.texts).not.toContain("Start here");
    const zones = assembly.buildAreaZones()!;
    const panel = painted.calls.find(call => call.name === "roundRect" &&
      call.args[0] === zones.panel.minX && call.args[1] === zones.panel.minY);
    expect(panel?.args.slice(2, 4)).toEqual([zones.panel.maxX - zones.panel.minX, zones.panel.maxY - zones.panel.minY]);
    // The panel's outline is the one indigo stroke: no card carries the suggested start's border.
    expect(painted.strokes.filter(style => style === "#4f46e5")).toHaveLength(1);
    // Each title sits in its own strip.
    const at = (text: string) => painted.calls.find(call => call.name === "fillText" && call.args[0] === text)!.args as number[];
    expect(at(BUILD_AREA_TITLE)[2]).toBeLessThan(zones.buildTitle.maxY);
    expect(at(BUILD_AREA_FIRST_STEP)[2]).toBeLessThan(zones.buildTitle.maxY);
    expect(at(BUILD_AREA_FIRST_STEP)[2]).toBeGreaterThan(at(BUILD_AREA_TITLE)[2]);
    expect(at(TRAY_TITLE)[2]).toBeLessThan(zones.trayTitle.maxY);
  });

  it("drops the first step at the first join and brings it back when Undo takes the join away", () => {
    const assembly = built();
    const anchor = assembly.buildAnchor!;
    const tray = assembly.fragments.find(fragment => fragment.id !== anchor && fragment.ports.some(entry => entry.bondOrder === 1))!;
    const own = assembly.fragment(anchor)!.ports.findIndex(entry => entry.bondOrder === 1);
    expect(assembly.join(port(anchor, own), port(tray.id, tray.ports.findIndex(entry => entry.bondOrder === 1)), area)).toBe(true);
    expect(paint(assembly).texts).not.toContain(BUILD_AREA_FIRST_STEP);
    expect(paint(assembly).texts).toContain(BUILD_AREA_TITLE);
    expect(assembly.undo(area)).toBe(true);
    expect(paint(assembly).texts).toContain(BUILD_AREA_FIRST_STEP);
  });

  it("asks for a tap while the build piece already is the answer and nothing has scored it", () => {
    const assembly = new FragmentAssembly();
    assembly.load([templateFromSmiles("C6H6", "c1ccccc1"), templateFromSmiles("CH3", "C*")], area, null, 0);
    expect(paint(assembly, { buildPieceIsAnswer: true }).texts).toContain(BUILD_AREA_CHECK_PROMPT);
    expect(paint(assembly, { buildPieceIsAnswer: false }).texts).not.toContain(BUILD_AREA_CHECK_PROMPT);
    expect(assembly.makeCurrent(0)).toBe(true);
    expect(paint(assembly, { buildPieceIsAnswer: true }).texts).not.toContain(BUILD_AREA_CHECK_PROMPT);
  });

  it("draws none of it on today's board", () => {
    const assembly = new FragmentAssembly();
    assembly.load(templates, area, suggestedStartFragment(problem, templates));
    const painted = paint(assembly);
    expect(painted.texts).not.toContain(BUILD_AREA_TITLE);
    expect(painted.texts).not.toContain(TRAY_TITLE);
    expect(painted.texts).toContain("Start here");
  });
});
