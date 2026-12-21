// @vitest-environment jsdom
/**
 * The Problem Setter's canvas (createBuilderSurface: ChemDraft's real editor) under touch, driven by real
 * PointerEvents on the editor's page: one finger draws a bond, while a two-finger gesture (a pinch), the browser's
 * own pointercancel, or a window blur cancels the bond the first finger was dragging, so it is never committed, and
 * the canvas draws again once every finger has lifted (multiTouchGuard.ts). Nothing is put back: an edit a tool
 * made on the first finger's press stays, an ordinary undoable edit. An iPhone pinch once drew a stray bond that
 * became an extra problem.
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

type PointerType = "pointerdown" | "pointermove" | "pointerup" | "pointercancel";

/** A real PointerEvent of `pointerType` at a page point, sent to `target` (the editor's page by default). */
async function pointer(type: PointerType, pointerType: "touch" | "mouse" | "pen", pointerId: number, point: Point, isPrimary: boolean,
  target: EventTarget = page()) {
  const event = new PointerEvent(type, {
    bubbles: true, cancelable: true, composed: true, pointerId, pointerType, isPrimary,
    button: type === "pointermove" || type === "pointercancel" ? -1 : 0, buttons: type === "pointerup" || type === "pointercancel" ? 0 : 1,
    clientX: point.x * scale, clientY: point.y * scale, width: 20, height: 20, pressure: type === "pointerup" || type === "pointercancel" ? 0 : 0.5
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

/** One bond drawn with one finger; returns its molecule and the midpoint of the bond (where a press lands on it). */
async function drawingWithOneBond() {
  await oneFingerDrag(1, { x: 200, y: 300 }, { x: 260, y: 300 });
  expect(bondOrders()).toEqual(["single"]);
  const [molecule] = pageMolecules(surface!.document!);
  const bond = molecule!.bonds[0]!;
  const a = molecule!.atoms.find(atom => atom.id === bond.fromAtomId)!;
  const b = molecule!.atoms.find(atom => atom.id === bond.toAtomId)!;
  return { moleculeId: molecule!.id, bondA: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
}

/** The first finger presses at `from` and drags a bond out far enough to be drawn, without lifting. */
async function startDrag(pointerId: number, from: Point) {
  await touch("pointerdown", pointerId, from, true);
  await touch("pointermove", pointerId, { x: from.x + 30, y: from.y }, true);
  await touch("pointermove", pointerId, { x: from.x + 60, y: from.y }, true);
}

describe("the Problem Setter's canvas under touch", () => {
  it("draws a bond with one finger", async () => {
    await mountBuilderCanvas();
    expect(pageMolecules(surface!.document!)).toHaveLength(0);
    await oneFingerDrag(1, { x: 200, y: 300 }, { x: 260, y: 300 });
    expect(pageMolecules(surface!.document!)).toHaveLength(1);
    expect(bondCount()).toBe(1);
  });

  it("draws an explicit H with the H tool", async () => {
    await mountBuilderCanvas();
    const { moleculeId } = await drawingWithOneBond();
    const before = pageMolecules(surface!.document!)[0]!;
    const target = before.atoms[0]!;
    await act(async () => surface!.selectTool("atom-H"));
    await touch("pointerdown", 15, target, true, moleculeId);
    await touch("pointerup", 15, target, true, moleculeId);
    const atoms = pageMolecules(surface!.document!)[0]!.atoms;
    expect(atoms.map(atom => atom.element).sort()).toEqual(["C", "H"]);
    expect(surface!.tool).toBe("atom-H");
  });

  it("commits no dragged bond when a second finger lands on the canvas, and draws again afterwards", async () => {
    await mountBuilderCanvas();
    await startDrag(11, { x: 200, y: 300 });
    // A second finger lands and the two pinch apart, and both lift (the first finger last).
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

  it("commits no dragged bond when the second finger lands off the canvas, and the page still gets its events", async () => {
    await mountBuilderCanvas();
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      const received: string[] = [];
      outside.addEventListener("pointerdown", event => received.push(`${event.type}:${event.defaultPrevented}`));
      outside.addEventListener("pointerup", event => received.push(`${event.type}:${event.defaultPrevented}`));
      await startDrag(31, { x: 200, y: 300 });
      const off = await pointer("pointerdown", "touch", 32, { x: 900, y: 900 }, false, outside);
      expect(off.delivered, "the page's own touch is never prevented").toBe(true);
      // The canvas finger drags on and lifts: it draws nothing.
      await touch("pointermove", 31, { x: 230, y: 360 }, true);
      await touch("pointermove", 31, { x: 230, y: 400 }, true);
      await touch("pointerup", 31, { x: 230, y: 400 }, true);
      await pointer("pointerup", "touch", 32, { x: 900, y: 900 }, false, outside);
      expect(received).toEqual(["pointerdown:false", "pointerup:false"]);
      expect(pageMolecules(surface!.document!)).toHaveLength(0);
      // Every finger lifted: one finger draws again.
      await oneFingerDrag(33, { x: 200, y: 600 }, { x: 260, y: 600 });
      expect(bondCount()).toBe(1);
    } finally {
      outside.remove();
    }
  });

  it("keeps a Double Bond press when a second finger lands: an ordinary edit that Undo removes", async () => {
    await mountBuilderCanvas();
    const { bondA, moleculeId } = await drawingWithOneBond();
    await act(async () => surface!.selectTool("bond-2"));
    // The Double Bond tool commits on the press itself...
    await touch("pointerdown", 41, bondA, true, moleculeId);
    expect(bondOrders(), "the press made the bond double").toEqual(["double"]);
    // ...and a second finger turns the gesture into a pinch: nothing is put back.
    await touch("pointerdown", 42, { x: 400, y: 320 }, false);
    await touch("pointermove", 41, { x: bondA.x, y: bondA.y + 80 }, true);
    await touch("pointermove", 42, { x: 430, y: 330 }, false);
    await touch("pointerup", 41, { x: bondA.x, y: bondA.y + 80 }, true);
    await touch("pointerup", 42, { x: 430, y: 330 }, false);
    expect(bondOrders(), "the press stays, and the pinch adds no bond").toEqual(["double"]);
    await act(async () => surface!.undo());
    expect(bondOrders(), "Undo removes the press").toEqual(["single"]);
    await act(async () => surface!.redo());
    expect(bondOrders()).toEqual(["double"]);
  });

  it("does not draw with a canvas finger that lands while a finger is down off the canvas", async () => {
    await mountBuilderCanvas();
    const outside = document.createElement("div");
    document.body.append(outside);
    try {
      await pointer("pointerdown", "touch", 51, { x: 900, y: 900 }, true, outside);
      await touch("pointerdown", 52, { x: 200, y: 300 }, false);
      await touch("pointermove", 52, { x: 230, y: 300 }, false);
      await touch("pointermove", 52, { x: 260, y: 300 }, false);
      await touch("pointerup", 52, { x: 260, y: 300 }, false);
      await pointer("pointerup", "touch", 51, { x: 900, y: 900 }, true, outside);
      expect(pageMolecules(surface!.document!)).toHaveLength(0);
    } finally {
      outside.remove();
    }
  });

  it("commits nothing on the browser's own pointercancel mid-drag, and the editor gets exactly one cancel", async () => {
    await mountBuilderCanvas();
    const cancels: boolean[] = [];
    const listener = (event: Event) => cancels.push(event.isTrusted);
    page().addEventListener("pointercancel", listener);
    try {
      await startDrag(61, { x: 200, y: 300 });
      // iOS takes the touch over for a pinch: a real pointercancel on the canvas touch.
      await touch("pointercancel", 61, { x: 260, y: 300 }, true);
      expect(cancels, "one cancel reaches the editor").toHaveLength(1);
      expect(pageMolecules(surface!.document!), "no bond and no preview is left").toHaveLength(0);
    } finally {
      page().removeEventListener("pointercancel", listener);
    }
    // One finger then draws again.
    await oneFingerDrag(62, { x: 200, y: 500 }, { x: 260, y: 500 });
    expect(bondCount()).toBe(1);
  });

  it("gives the editor one cancel when a second finger lands and the browser then cancels the first", async () => {
    await mountBuilderCanvas();
    const cancels: boolean[] = [];
    const listener = (event: Event) => cancels.push(event.isTrusted);
    page().addEventListener("pointercancel", listener);
    try {
      await startDrag(65, { x: 200, y: 300 });
      await touch("pointerdown", 66, { x: 400, y: 320 }, false);
      await touch("pointercancel", 65, { x: 260, y: 300 }, true);
      await touch("pointercancel", 66, { x: 400, y: 320 }, false);
      expect(cancels).toHaveLength(1);
      expect(pageMolecules(surface!.document!)).toHaveLength(0);
    } finally {
      page().removeEventListener("pointercancel", listener);
    }
  });

  it("on window blur mid-drag, leaves no preview for the next mouse stroke, which draws only its own bond", async () => {
    await mountBuilderCanvas();
    await startDrag(71, { x: 200, y: 300 });
    await act(async () => { window.dispatchEvent(new FocusEvent("blur")); });
    expect(pageMolecules(surface!.document!), "no preview bond is left").toHaveLength(0);
    // The finger's release never comes. The next stroke is the mouse's.
    await pointer("pointerdown", "mouse", 1, { x: 200, y: 500 }, true);
    await pointer("pointermove", "mouse", 1, { x: 230, y: 500 }, true);
    await pointer("pointermove", "mouse", 1, { x: 260, y: 500 }, true);
    await pointer("pointerup", "mouse", 1, { x: 260, y: 500 }, true);
    expect(bondCount()).toBe(1);
    const [molecule] = pageMolecules(surface!.document!);
    expect(molecule!.atoms.every(atom => Math.abs(atom.y - 500) < 40), "the bond is the mouse's").toBe(true);
  });

  it("on window blur after a Double Bond press, keeps the press and the next mouse stroke draws its own bond", async () => {
    await mountBuilderCanvas();
    const { bondA, moleculeId } = await drawingWithOneBond();
    await act(async () => surface!.selectTool("bond-2"));
    await touch("pointerdown", 75, bondA, true, moleculeId);
    expect(bondOrders()).toEqual(["double"]);
    await act(async () => { window.dispatchEvent(new FocusEvent("blur")); });
    expect(bondOrders(), "nothing is put back").toEqual(["double"]);
    await act(async () => surface!.selectTool("bond-1"));
    await pointer("pointerdown", "mouse", 1, { x: 200, y: 600 }, true);
    await pointer("pointermove", "mouse", 1, { x: 230, y: 600 }, true);
    await pointer("pointermove", "mouse", 1, { x: 260, y: 600 }, true);
    await pointer("pointerup", "mouse", 1, { x: 260, y: 600 }, true);
    expect(bondOrders().sort()).toEqual(["double", "single"]);
  });

  it("recovers from a missed touch release: the stale gesture is cancelled before the next touch draws", async () => {
    await mountBuilderCanvas();
    // A finger starts a bond, and its release is never seen.
    await startDrag(81, { x: 200, y: 300 });
    // The next touch is the browser's primary one: the old finger is gone. It draws exactly its own bond.
    await oneFingerDrag(82, { x: 200, y: 500 }, { x: 260, y: 500 });
    expect(pageMolecules(surface!.document!)).toHaveLength(1);
    expect(bondCount()).toBe(1);
    const molecule = pageMolecules(surface!.document!)[0]!;
    expect(molecule.atoms.every(atom => Math.abs(atom.y - 500) < 40), "the bond is the new finger's").toBe(true);
  });

  it("recovers from a missed touch release before a mouse stroke: the mouse draws only its own bond", async () => {
    await mountBuilderCanvas();
    await startDrag(85, { x: 200, y: 300 });
    await pointer("pointerdown", "mouse", 1, { x: 200, y: 500 }, true);
    await pointer("pointermove", "mouse", 1, { x: 230, y: 500 }, true);
    await pointer("pointermove", "mouse", 1, { x: 260, y: 500 }, true);
    await pointer("pointerup", "mouse", 1, { x: 260, y: 500 }, true);
    expect(bondCount()).toBe(1);
    const molecule = pageMolecules(surface!.document!)[0]!;
    expect(molecule.atoms.every(atom => Math.abs(atom.y - 500) < 40), "the bond is the mouse's").toBe(true);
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
