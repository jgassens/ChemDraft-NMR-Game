// @vitest-environment jsdom
/**
 * The Problem Setter's canvas (createBuilderSurface: ChemDraft's real editor) under touch, driven by real
 * PointerEvents on the editor's page: one finger draws a bond, while a two-finger gesture (a pinch) draws
 * nothing, cancels the bond the first finger had started, and leaves the canvas drawing again once every
 * finger has lifted (multiTouchGuard.ts). An iPhone pinch once drew a stray bond that became an extra problem.
 */
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pageMolecules, type Point } from "../../mark/molecule";
import { useCanvasTestEnvironment } from "../../mark/testCanvas";
import type { BuilderSurface } from "./page";
import { createBuilderSurface } from "./surface";

vi.hoisted(() => vi.stubEnv("CHEMDRAFT_TOOLBAR_PROFILE", "molecule-drawing"));
vi.mock("@scena/react-ruler", () => ({ default: () => null }));

useCanvasTestEnvironment();

let surface: BuilderSurface | undefined;
let host: HTMLElement | undefined;
let scale = 1;
afterEach(async () => {
  const mounted = surface;
  surface = undefined;
  await act(async () => mounted?.dispose());
  host?.remove();
  host = undefined;
});

async function mountBuilderCanvas(): Promise<BuilderSurface> {
  host = document.createElement("div");
  host.id = "b-editor";
  document.body.append(host);
  await act(async () => { surface = createBuilderSurface(host!, undefined); });
  for (let wait = 0; wait < 600 && !surface!.ready; wait++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  }
  expect(surface!.ready, "ChemDraft's editor loaded").toBe(true);
  const stage = host.querySelector<HTMLElement>(".page-stage")!;
  scale = Number(stage.style.getPropertyValue("--page-scale") || 1);
  const document_ = surface!.document!;
  const sheet = document_.pages.find(candidate => candidate.id === document_.selection.pageId) ?? document_.pages[0];
  vi.spyOn(page(), "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, sheet.width * scale, sheet.height * scale));
  await act(async () => surface!.selectTool("bond-1"));
  return surface!;
}

const page = () => host!.querySelector<HTMLElement>(".page")!;

type PointerType = "pointerdown" | "pointermove" | "pointerup";

/** A real PointerEvent of `pointerType` at a page point, sent to `target` (the editor's page by default). */
async function pointer(type: PointerType, pointerType: "touch" | "mouse" | "pen", pointerId: number, point: Point, isPrimary: boolean,
  target: EventTarget = page()) {
  const event = new PointerEvent(type, {
    bubbles: true, cancelable: true, composed: true, pointerId, pointerType, isPrimary,
    button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1,
    clientX: point.x * scale, clientY: point.y * scale, width: 20, height: 20, pressure: type === "pointerup" ? 0 : 0.5
  });
  expect(event).toBeInstanceOf(PointerEvent);
  let delivered = true;
  await act(async () => { delivered = target.dispatchEvent(event); });
  return { event, delivered };
}

/** A drawn molecule's element: where a press on its bond lands (the test DOM has no hit testing). */
const moleculeElement = (objectId: string) => host!.querySelector<HTMLElement>(`.native-molecule-object[data-object-id="${objectId}"]`)!;

/** A real touch PointerEvent at a page point, sent to the editor's page, or to the molecule `objectId`. */
async function touch(type: PointerType, pointerId: number, point: Point, isPrimary: boolean, objectId?: string) {
  await pointer(type, "touch", pointerId, point, isPrimary, objectId ? moleculeElement(objectId) : page());
}

/** One finger pressed at `from`, dragged through the midpoint to `to`, and lifted. */
async function oneFingerDrag(pointerId: number, from: Point, to: Point) {
  await touch("pointerdown", pointerId, from, true);
  await touch("pointermove", pointerId, { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, true);
  await touch("pointermove", pointerId, to, true);
  await touch("pointerup", pointerId, to, true);
}

const bondCount = () => pageMolecules(surface!.document!).reduce((count, molecule) => count + molecule.bonds.length, 0);
const bondOrders = () => pageMolecules(surface!.document!).flatMap(molecule => molecule.bonds.map(bond => bond.order));

/**
 * A drawing with history on both sides: bond A drawn (one undo entry), then bond B drawn and undone (one redo
 * entry). Returns the document showing.
 */
async function drawingWithUndoAndRedo() {
  await oneFingerDrag(1, { x: 200, y: 300 }, { x: 260, y: 300 });
  await oneFingerDrag(2, { x: 200, y: 450 }, { x: 260, y: 450 });
  expect(bondCount()).toBe(2);
  await act(async () => surface!.undo());
  expect(bondCount()).toBe(1);
  expect(bondOrders()).toEqual(["single"]);
  const [molecule] = pageMolecules(surface!.document!);
  const bond = molecule!.bonds[0]!;
  const a = molecule!.atoms.find(atom => atom.id === bond.fromAtomId)!;
  const b = molecule!.atoms.find(atom => atom.id === bond.toAtomId)!;
  return { before: surface!.document!, moleculeId: molecule!.id, bondA: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
}

/** The history is as drawingWithUndoAndRedo left it: Redo brings bond B back, and two Undos empty the page. */
async function expectHistoryUntouched() {
  await act(async () => surface!.redo());
  expect(bondCount(), "the redo entry (bond B) is still there").toBe(2);
  await act(async () => surface!.undo());
  expect(bondCount()).toBe(1);
  await act(async () => surface!.undo());
  expect(pageMolecules(surface!.document!), "one undo entry before the gesture, and none added by it").toHaveLength(0);
}

describe("the Problem Setter's canvas under touch", () => {
  it("draws a bond with one finger", async () => {
    await mountBuilderCanvas();
    expect(pageMolecules(surface!.document!)).toHaveLength(0);
    await oneFingerDrag(1, { x: 200, y: 300 }, { x: 260, y: 300 });
    expect(pageMolecules(surface!.document!)).toHaveLength(1);
    expect(bondCount()).toBe(1);
  });

  it("draws nothing for a two-finger pinch, cancelling the first finger's bond, and draws again afterwards", async () => {
    await mountBuilderCanvas();
    // The first finger starts a bond and drags it out far enough to be drawn...
    await touch("pointerdown", 11, { x: 200, y: 300 }, true);
    await touch("pointermove", 11, { x: 230, y: 300 }, true);
    await touch("pointermove", 11, { x: 260, y: 300 }, true);
    // ...then a second finger lands and the two pinch apart, and both lift (the first finger last).
    await touch("pointerdown", 12, { x: 400, y: 320 }, false);
    await touch("pointermove", 11, { x: 240, y: 300 }, true);
    await touch("pointermove", 12, { x: 430, y: 330 }, false);
    await touch("pointermove", 11, { x: 220, y: 300 }, true);
    await touch("pointermove", 12, { x: 460, y: 340 }, false);
    await touch("pointerup", 12, { x: 460, y: 340 }, false);
    await touch("pointermove", 11, { x: 210, y: 300 }, true);
    await touch("pointerup", 11, { x: 210, y: 300 }, true);
    expect(pageMolecules(surface!.document!), "a pinch adds nothing to the drawing").toHaveLength(0);

    // Every finger lifted: one finger draws again.
    await oneFingerDrag(13, { x: 200, y: 400 }, { x: 260, y: 400 });
    expect(pageMolecules(surface!.document!)).toHaveLength(1);
    expect(bondCount()).toBe(1);
  });

  it("draws nothing when two fingers land at once, before either moves", async () => {
    await mountBuilderCanvas();
    await touch("pointerdown", 21, { x: 200, y: 300 }, true);
    await touch("pointerdown", 22, { x: 300, y: 300 }, false);
    await touch("pointermove", 21, { x: 180, y: 300 }, true);
    await touch("pointermove", 22, { x: 340, y: 300 }, false);
    await touch("pointerup", 21, { x: 180, y: 300 }, true);
    await touch("pointerup", 22, { x: 340, y: 300 }, false);
    expect(pageMolecules(surface!.document!)).toHaveLength(0);
  });

  it("restores a Double Bond press on an existing bond when a second finger lands, with no undo entry", async () => {
    await mountBuilderCanvas();
    const { before, bondA, moleculeId } = await drawingWithUndoAndRedo();
    await act(async () => surface!.selectTool("bond-2"));
    // The Double Bond tool commits on the press itself...
    await touch("pointerdown", 31, bondA, true, moleculeId);
    expect(bondOrders(), "the press made the bond double").toEqual(["double"]);
    // ...and a second finger turns the gesture into a pinch: the bond is single again.
    await touch("pointerdown", 32, { x: 400, y: 320 }, false);
    expect(bondOrders()).toEqual(["single"]);
    expect(surface!.document, "the drawing as it was before the press").toBe(before);
    await touch("pointermove", 32, { x: 430, y: 330 }, false);
    await touch("pointerup", 31, bondA, true, moleculeId);
    await touch("pointerup", 32, { x: 430, y: 330 }, false);
    expect(bondOrders()).toEqual(["single"]);
    await expectHistoryUntouched();
  });

  it("restores an eraser press when a second finger lands, with no undo entry", async () => {
    await mountBuilderCanvas();
    const { before, bondA, moleculeId } = await drawingWithUndoAndRedo();
    await act(async () => surface!.selectTool("erase"));
    await touch("pointerdown", 41, bondA, true, moleculeId);
    expect(bondCount(), "the press erased the bond").toBe(0);
    await touch("pointerdown", 42, { x: 400, y: 320 }, false);
    expect(bondCount()).toBe(1);
    expect(surface!.document).toBe(before);
    await touch("pointerup", 42, { x: 400, y: 320 }, false);
    await touch("pointerup", 41, bondA, true, moleculeId);
    expect(bondCount()).toBe(1);
    await expectHistoryUntouched();
  });

  it("counts a finger off the canvas: the canvas finger is cancelled and restored, the page still gets its events", async () => {
    await mountBuilderCanvas();
    const { before, bondA, moleculeId } = await drawingWithUndoAndRedo();
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      const received: string[] = [];
      outside.addEventListener("pointerdown", event => received.push(`${event.type}:${event.defaultPrevented}`));
      outside.addEventListener("pointerup", event => received.push(`${event.type}:${event.defaultPrevented}`));
      await act(async () => surface!.selectTool("bond-2"));
      await touch("pointerdown", 51, bondA, true, moleculeId);
      expect(bondOrders()).toEqual(["double"]);
      // The second finger of the pinch is on the page around the canvas, not on it.
      const off = await pointer("pointerdown", "touch", 52, { x: 900, y: 900 }, false, outside);
      expect(off.delivered, "the page's own touch is never prevented").toBe(true);
      expect(bondOrders(), "the canvas finger's press is undone").toEqual(["single"]);
      expect(surface!.document).toBe(before);
      // The canvas finger now drags and lifts: it draws nothing.
      await act(async () => surface!.selectTool("bond-1"));
      await touch("pointermove", 51, { x: 230, y: 360 }, true);
      await touch("pointermove", 51, { x: 230, y: 400 }, true);
      await touch("pointerup", 51, { x: 230, y: 400 }, true);
      await pointer("pointerup", "touch", 52, { x: 900, y: 900 }, false, outside);
      expect(received).toEqual(["pointerdown:false", "pointerup:false"]);
      expect(bondCount()).toBe(1);
      await expectHistoryUntouched();
      // Every finger lifted: one finger draws again.
      await oneFingerDrag(53, { x: 200, y: 600 }, { x: 260, y: 600 });
      expect(bondCount()).toBe(1);
    } finally {
      outside.remove();
    }
  });

  it("does not draw with a canvas finger that lands while a finger is down off the canvas", async () => {
    await mountBuilderCanvas();
    const outside = document.createElement("div");
    document.body.append(outside);
    try {
      await pointer("pointerdown", "touch", 61, { x: 900, y: 900 }, true, outside);
      await touch("pointerdown", 62, { x: 200, y: 300 }, false);
      await touch("pointermove", 62, { x: 230, y: 300 }, false);
      await touch("pointermove", 62, { x: 260, y: 300 }, false);
      await touch("pointerup", 62, { x: 260, y: 300 }, false);
      await pointer("pointerup", "touch", 61, { x: 900, y: 900 }, true, outside);
      expect(pageMolecules(surface!.document!)).toHaveLength(0);
    } finally {
      outside.remove();
    }
  });

  it("on window blur, ends a touch gesture and leaves no preview for the next mouse stroke", async () => {
    await mountBuilderCanvas();
    const { before, bondA, moleculeId } = await drawingWithUndoAndRedo();
    await act(async () => surface!.selectTool("bond-2"));
    await touch("pointerdown", 71, bondA, true, moleculeId);
    expect(bondOrders()).toEqual(["double"]);
    await act(async () => { window.dispatchEvent(new FocusEvent("blur")); });
    expect(bondOrders(), "the interrupted touch press is undone").toEqual(["single"]);
    expect(surface!.document).toBe(before);
    // The finger's release never comes. The next stroke is the mouse's: it draws its own bond, and only it.
    await act(async () => surface!.selectTool("bond-1"));
    await pointer("pointerdown", "mouse", 1, { x: 200, y: 600 }, true);
    await pointer("pointermove", "mouse", 1, { x: 230, y: 600 }, true);
    await pointer("pointermove", "mouse", 1, { x: 260, y: 600 }, true);
    await pointer("pointerup", "mouse", 1, { x: 260, y: 600 }, true);
    expect(bondCount()).toBe(2);
    expect(bondOrders()).toEqual(["single", "single"]);
  });

  it("on window blur, ends a touch bond preview: the next mouse stroke draws only its own bond", async () => {
    await mountBuilderCanvas();
    await touch("pointerdown", 75, { x: 200, y: 300 }, true);
    await touch("pointermove", 75, { x: 230, y: 300 }, true);
    await touch("pointermove", 75, { x: 260, y: 300 }, true);
    await act(async () => { window.dispatchEvent(new FocusEvent("blur")); });
    expect(pageMolecules(surface!.document!), "no preview bond is left").toHaveLength(0);
    await pointer("pointerdown", "mouse", 1, { x: 200, y: 500 }, true);
    await pointer("pointermove", "mouse", 1, { x: 230, y: 500 }, true);
    await pointer("pointermove", "mouse", 1, { x: 260, y: 500 }, true);
    await pointer("pointerup", "mouse", 1, { x: 260, y: 500 }, true);
    expect(bondCount()).toBe(1);
    const [molecule] = pageMolecules(surface!.document!);
    expect(molecule!.atoms.every(atom => Math.abs(atom.y - 500) < 40), "the bond is the mouse's").toBe(true);
  });

  it("recovers from a missed touch release: the stale gesture is cancelled before the next touch draws", async () => {
    await mountBuilderCanvas();
    // A finger starts a bond, and its release is never seen.
    await touch("pointerdown", 81, { x: 200, y: 300 }, true);
    await touch("pointermove", 81, { x: 230, y: 300 }, true);
    await touch("pointermove", 81, { x: 260, y: 300 }, true);
    // The next touch is the browser's primary one: the old finger is gone. It draws exactly its own bond.
    await oneFingerDrag(82, { x: 200, y: 500 }, { x: 260, y: 500 });
    expect(pageMolecules(surface!.document!)).toHaveLength(1);
    expect(bondCount()).toBe(1);
    const molecule = pageMolecules(surface!.document!)[0]!;
    expect(molecule.atoms.every(atom => Math.abs(atom.y - 500) < 40), "the bond is the new finger's").toBe(true);
  });

  it("leaves mouse and pen drawing alone, with blur and with touches elsewhere absent", async () => {
    await mountBuilderCanvas();
    await pointer("pointerdown", "pen", 91, { x: 200, y: 300 }, true);
    await pointer("pointermove", "pen", 91, { x: 230, y: 300 }, true);
    await pointer("pointermove", "pen", 91, { x: 260, y: 300 }, true);
    await pointer("pointerup", "pen", 91, { x: 260, y: 300 }, true);
    await act(async () => { window.dispatchEvent(new FocusEvent("blur")); });
    await pointer("pointerdown", "mouse", 1, { x: 200, y: 450 }, true);
    await pointer("pointermove", "mouse", 1, { x: 230, y: 450 }, true);
    await pointer("pointermove", "mouse", 1, { x: 260, y: 450 }, true);
    await pointer("pointerup", "mouse", 1, { x: 260, y: 450 }, true);
    expect(bondCount()).toBe(2);
  });
});
