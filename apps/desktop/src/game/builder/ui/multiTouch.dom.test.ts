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

/** A real touch PointerEvent at a page point, sent to the editor's page. */
async function touch(type: "pointerdown" | "pointermove" | "pointerup", pointerId: number, point: Point, isPrimary: boolean) {
  const event = new PointerEvent(type, {
    bubbles: true, cancelable: true, composed: true, pointerId, pointerType: "touch", isPrimary,
    button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1,
    clientX: point.x * scale, clientY: point.y * scale, width: 20, height: 20, pressure: type === "pointerup" ? 0 : 0.5
  });
  expect(event).toBeInstanceOf(PointerEvent);
  await act(async () => page().dispatchEvent(event));
}

/** One finger pressed at `from`, dragged through the midpoint to `to`, and lifted. */
async function oneFingerDrag(pointerId: number, from: Point, to: Point) {
  await touch("pointerdown", pointerId, from, true);
  await touch("pointermove", pointerId, { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, true);
  await touch("pointermove", pointerId, to, true);
  await touch("pointerup", pointerId, to, true);
}

const bondCount = () => pageMolecules(surface!.document!).reduce((count, molecule) => count + molecule.bonds.length, 0);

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
});
