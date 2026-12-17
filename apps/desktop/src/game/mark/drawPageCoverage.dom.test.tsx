// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { measureObjectDepiction } from "@chemdraft/layout-engine";
import { DOM_COMMAND_EVENT } from "../../window-manager";
import { uncoveredBox } from "./drawSurface";
import { markEditorBridge } from "./editorBridge";
import { MARK_BODY_HTML } from "./markup";
import { DRAWING_ZOOM, nativeMolecule, pageMolecules } from "./molecule";
import { mountCanvasGame, useCanvasTestEnvironment } from "./testCanvas";

vi.hoisted(() => vi.stubEnv("CHEMDRAFT_TOOLBAR_PROFILE", "molecule-drawing"));
vi.mock("@scena/react-ruler", () => ({ default: () => null }));

useCanvasTestEnvironment();

interface ViewportCase {
  width: number;
  height: number;
  canvas: readonly [number, number, number, number];
  spectrum: readonly [number, number, number, number];
}

const CASES: readonly ViewportCase[] = [
  { width: 375, height: 812, canvas: [0, 176, 375, 410], spectrum: [12, 376, 351, 198] },
  { width: 844, height: 390, canvas: [0, 56, 844, 334], spectrum: [12, 220, 820, 158] },
  { width: 1024, height: 768, canvas: [0, 62, 1024, 706], spectrum: [12, 445, 1000, 311] },
  { width: 1920, height: 1000, canvas: [0, 62, 1920, 938], spectrum: [12, 677, 1896, 311] },
  { width: 3840, height: 2000, canvas: [0, 62, 3840, 1938], spectrum: [24, 1677, 3792, 311] }
];

let canvasBox = new DOMRect();
let spectrumBox = new DOMRect();
let scrollState = new WeakMap<HTMLElement, { left: number; top: number }>();

function pageLayout(element: HTMLElement): DOMRect {
  const canvas = element.closest<HTMLElement>(".canvas-region")!;
  const stage = element.closest<HTMLElement>(".page-stage")!;
  const px = (name: string) => Number.parseFloat(stage.style.getPropertyValue(name)) || 0;
  const scale = Number(stage.style.getPropertyValue("--page-scale")) || 1;
  const width = px("--page-layout-width") * scale;
  const height = px("--page-layout-height") * scale;
  const insetLeft = px("--page-stage-inset-left");
  const insetRight = px("--page-stage-inset-right");
  const stageWidth = Math.max(canvasBox.width, 900, width + 136 + insetLeft + insetRight);
  const contentWidth = stageWidth - 136 - insetLeft - insetRight;
  return new DOMRect(
    canvasBox.left + 68 + insetLeft + (contentWidth - width) / 2 - canvas.scrollLeft + px("--page-translate-x"),
    canvasBox.top + 60 - canvas.scrollTop + px("--page-translate-y"),
    width,
    height
  );
}

function stageSize(element: HTMLElement): { width: number; height: number } {
  const stage = element.querySelector<HTMLElement>(".page-stage")!;
  const px = (name: string) => Number.parseFloat(stage.style.getPropertyValue(name)) || 0;
  const scale = Number(stage.style.getPropertyValue("--page-scale")) || 1;
  return {
    width: Math.max(canvasBox.width, 900, px("--page-layout-width") * scale + 136 + px("--page-stage-inset-left") + px("--page-stage-inset-right")),
    height: Math.max(canvasBox.height, 1180, px("--page-layout-height") * scale + 120)
  };
}

beforeEach(() => {
  scrollState = new WeakMap();
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.matches("#draw-editor, .canvas-region")) return canvasBox;
    if (this.matches("[data-covers-draw]")) return spectrumBox;
    if (this.matches(".page")) return pageLayout(this);
    return originalRect.call(this);
  });
  for (const [name, axis] of [["clientWidth", "width"], ["clientHeight", "height"]] as const) {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)
      ?? Object.getOwnPropertyDescriptor(Element.prototype, name)!;
    vi.spyOn(HTMLElement.prototype, name, "get").mockImplementation(function (this: HTMLElement) {
      return this.matches(".canvas-region") ? canvasBox[axis] : descriptor.get!.call(this);
    });
  }
  for (const [name, axis] of [["scrollWidth", "width"], ["scrollHeight", "height"]] as const) {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)
      ?? Object.getOwnPropertyDescriptor(Element.prototype, name)!;
    vi.spyOn(HTMLElement.prototype, name, "get").mockImplementation(function (this: HTMLElement) {
      return this.matches(".canvas-region") ? stageSize(this)[axis] : descriptor.get!.call(this);
    });
  }
  for (const [name, axis, range] of [["scrollLeft", "left", "width"], ["scrollTop", "top", "height"]] as const) {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)
      ?? Object.getOwnPropertyDescriptor(Element.prototype, name)!;
    vi.spyOn(HTMLElement.prototype, name, "get").mockImplementation(function (this: HTMLElement) {
      return this.matches(".canvas-region") ? scrollState.get(this)?.[axis] ?? 0 : descriptor.get!.call(this);
    });
    vi.spyOn(HTMLElement.prototype, name, "set").mockImplementation(function (this: HTMLElement, value: number) {
      if (!this.matches(".canvas-region")) {
        descriptor.set!.call(this, value);
        return;
      }
      const state = scrollState.get(this) ?? { left: 0, top: 0 };
      state[axis] = Math.max(0, Math.min(value, stageSize(this)[range] - canvasBox[range]));
      scrollState.set(this, state);
    });
  }
});

const flush = async () => {
  await act(async () => {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  });
};

function clientBox(rect: DOMRect) {
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
}

function expectPageToCoverCanvas(): void {
  const page = document.querySelector<HTMLElement>("#draw-editor .page")!.getBoundingClientRect();
  expect(page.left).toBeLessThanOrEqual(canvasBox.left);
  expect(page.top).toBeLessThanOrEqual(canvasBox.top);
  expect(page.right).toBeGreaterThanOrEqual(canvasBox.right);
  expect(page.bottom).toBeGreaterThanOrEqual(canvasBox.bottom);
}

async function mountPhoneWithPendingCentre() {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 375 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 812 });
  vi.stubGlobal("screen", { width: 375, height: 812 });
  canvasBox = new DOMRect(0, 176, 375, 410);
  spectrumBox = new DOMRect(12, 376, 351, 198);
  const mounted = await mountCanvasGame({ startInFragments: true });
  const editorHost = document.getElementById("draw-editor")!;
  const canvasElement = editorHost.querySelector<HTMLElement>(".canvas-region")!;
  const pageElement = editorHost.querySelector<HTMLElement>(".page")!;
  vi.spyOn(pageElement, "getBoundingClientRect").mockImplementation(() => pageLayout(pageElement));
  return { ...mounted, canvasElement };
}

describe("Draw's pending start centring", () => {
  it.each(CASES.filter(({ width }) => width === 375 || width === 1920))(
    "puts a carry made while the editor loads inside the uncovered canvas at $width x $height",
    async ({ width, height, canvas, spectrum }) => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
      vi.stubGlobal("screen", { width, height });
      canvasBox = new DOMRect(...canvas);
      spectrumBox = new DOMRect(...spectrum);
      // Resolve MainWindow's lazy GameLayout before this mount. Otherwise an async act retries it in a
      // later commit and flushes MainWindow's first effects before the endpoint can publish and carry.
      const warmed = await mountCanvasGame({ startInFragments: true });
      await act(async () => warmed.game.dispose());
      document.body.innerHTML = MARK_BODY_HTML;
      const mounted = await mountCanvasGame({ startInFragments: true, deferredSurface: true });

      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
      expect(mounted.game.assembly.join(
        { fragmentId: 0, portId: "port-0-0" },
        { fragmentId: 3, portId: "port-3-0" }
      )).toBe(true);
      mounted.game.refresh();
      mounted.game.setMode("draw");
      for (let wait = 0; wait < 600 && !mounted.game.surface.ready; wait++) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      expect(mounted.game.surface.ready, "the deferred editor loaded").toBe(true);
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

      expectPageToCoverCanvas();
      const sheet = markEditorBridge.editor!.document.pages[0];
      const [carried] = pageMolecules(markEditorBridge.editor!.document);
      expect(carried, "CH3-C=O was carried").toBeDefined();
      const bounds = measureObjectDepiction(sheet, carried)!.bounds!;
      const page = document.querySelector<HTMLElement>("#draw-editor .page")!.getBoundingClientRect();
      const drawing = {
        left: page.left + bounds.x * page.width / sheet.width,
        top: page.top + bounds.y * page.height / sheet.height,
        right: page.left + (bounds.x + bounds.width) * page.width / sheet.width,
        bottom: page.top + (bounds.y + bounds.height) * page.height / sheet.height
      };
      const visible = uncoveredBox(clientBox(canvasBox), [clientBox(spectrumBox)]);
      expect(drawing.left).toBeGreaterThanOrEqual(visible.left - 0.5);
      expect(drawing.top).toBeGreaterThanOrEqual(visible.top - 0.5);
      expect(drawing.right).toBeLessThanOrEqual(visible.right + 0.5);
      expect(drawing.bottom).toBeLessThanOrEqual(visible.bottom + 0.5);
    }
  );

  it("places the first showing after a zero-sized host becomes visible", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 375 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 812 });
    vi.stubGlobal("screen", { width: 375, height: 812 });
    canvasBox = new DOMRect();
    spectrumBox = new DOMRect();
    const mounted = await mountCanvasGame({ startInFragments: true });
    const pageElement = document.querySelector<HTMLElement>("#draw-editor .page")!;
    vi.spyOn(pageElement, "getBoundingClientRect").mockImplementation(() => pageLayout(pageElement));

    canvasBox = new DOMRect(0, 176, 375, 410);
    spectrumBox = new DOMRect(12, 376, 351, 198);
    await act(async () => mounted.game.setMode("draw"));
    await flush();

    expectPageToCoverCanvas();
    const page = pageElement.getBoundingClientRect();
    const visible = uncoveredBox(clientBox(canvasBox), [clientBox(spectrumBox)]);
    expect(page.left + page.width / 2).toBeCloseTo((visible.left + visible.right) / 2, 6);
    expect(page.top + page.height / 2).toBeCloseTo((visible.top + visible.bottom) / 2, 6);
  });

  it("runs synchronously before an automatic Fragments carry measures the visible centre", async () => {
    const mounted = await mountPhoneWithPendingCentre();
    await act(async () => {
      expect(mounted.game.assembly.join({ fragmentId: 0, portId: "port-0-0" }, { fragmentId: 1, portId: "port-1-0" })).toBe(true);
      mounted.game.refresh();
    });

    await act(async () => mounted.game.setMode("draw"));
    await flush();

    const sheet = markEditorBridge.editor!.document.pages[0];
    const [carried] = pageMolecules(markEditorBridge.editor!.document);
    const xs = carried.atoms.map(atom => atom.x);
    const ys = carried.atoms.map(atom => atom.y);
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(sheet.width / 2, 6);
    expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(sheet.height / 2, 6);
  });

  it("does not move a view the player has zoomed and panned on a later pointer release or frame", async () => {
    const mounted = await mountPhoneWithPendingCentre();
    await act(async () => mounted.game.setMode("draw"));
    const pointer = (type: string) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === "pointerup" ? 0 : 1 });
      Object.defineProperties(event, { pointerId: { value: 31 }, pointerType: { value: "touch" }, isPrimary: { value: true } });
      return event;
    };
    await act(async () => mounted.canvasElement.dispatchEvent(pointer("pointerdown")));
    await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "view.zoomIn" } })));
    const playerZoom = Number(document.querySelector<HTMLElement>(".page-stage")!.style.getPropertyValue("--page-scale"));
    expect(playerZoom).toBeGreaterThan(DRAWING_ZOOM);
    await flush();

    expect(mounted.canvasElement.scrollTop).not.toBe(147);
    mounted.canvasElement.scrollTop = 147;
    await act(async () => mounted.canvasElement.dispatchEvent(new Event("scroll")));
    await act(async () => window.dispatchEvent(pointer("pointerup")));
    await flush();

    expect(mounted.canvasElement.scrollTop).toBe(147);
    expect(Number(document.querySelector<HTMLElement>(".page-stage")!.style.getPropertyValue("--page-scale"))).toBe(playerZoom);
  });
});

describe("Draw's page covers its canvas", () => {
  it.each(CASES)("at $width x $height on first showing and Next Problem, without disturbing play", async ({ width, height, canvas, spectrum }) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
    vi.stubGlobal("screen", { width, height });
    canvasBox = new DOMRect(...canvas);
    spectrumBox = new DOMRect(...spectrum);

    const mounted = await mountCanvasGame({ startInFragments: true });
    const editorHost = document.getElementById("draw-editor")!;
    const canvasElement = editorHost.querySelector<HTMLElement>(".canvas-region")!;
    const pageElement = editorHost.querySelector<HTMLElement>(".page")!;
    vi.spyOn(pageElement, "getBoundingClientRect").mockImplementation(() => pageLayout(pageElement));
    await act(async () => mounted.game.setMode("draw"));
    await flush();

    expect(Number(document.querySelector<HTMLElement>(".page-stage")!.style.getPropertyValue("--page-scale"))).toBe(DRAWING_ZOOM);
    expectPageToCoverCanvas();
    expect(getComputedStyle(canvasElement).scrollbarWidth).toBe("none");
    expect(getComputedStyle(pageElement).contain).toBe("layout");

    const centredScroll = { left: canvasElement.scrollLeft, top: canvasElement.scrollTop };
    canvasElement.scrollLeft += 23;
    canvasElement.scrollTop += 19;
    await act(async () => canvasElement.dispatchEvent(new Event("scroll")));
    await flush();
    const playerScroll = { left: canvasElement.scrollLeft, top: canvasElement.scrollTop };
    expect(playerScroll).toEqual({ left: centredScroll.left + 23, top: centredScroll.top + 19 });

    const document_ = markEditorBridge.editor!.document;
    const sheet = document_.pages[0];
    const molecule = nativeMolecule(document_, "coverage-test", [
      { id: "a", element: "C", x: sheet.width / 2 - 11, y: sheet.height / 2, formalCharge: 0 },
      { id: "b", element: "C", x: sheet.width / 2 + 11, y: sheet.height / 2, formalCharge: 0 }
    ], [{ id: "bond", fromAtomId: "a", toAtomId: "b", order: "single" }]);
    await act(async () => { markEditorBridge.editor!.replaceDrawing!(molecule, "Coverage test"); });
    const drawn = markEditorBridge.editor!.document;
    const drawingClientPoint = () => {
      const page = pageElement.getBoundingClientRect();
      const atom = pageMolecules(markEditorBridge.editor!.document)[0].atoms[0];
      return { x: page.left + atom.x * page.width / sheet.width, y: page.top + atom.y * page.height / sheet.height };
    };
    const drawnPoint = drawingClientPoint();

    await act(async () => mounted.game.setMode("fragments"));
    await act(async () => mounted.game.setMode("draw"));
    await flush();
    expect(canvasElement.scrollLeft).toBe(playerScroll.left);
    expect(canvasElement.scrollTop).toBe(playerScroll.top);
    expect(drawingClientPoint()).toEqual(drawnPoint);
    expect(markEditorBridge.editor!.document).toBe(drawn);

    if (width >= 1024) {
      canvasBox = new DOMRect(canvasBox.left, canvasBox.top, canvasBox.width - 37, canvasBox.height - 29);
      await act(async () => window.dispatchEvent(new Event("resize")));
      await flush();
      expect(canvasElement.scrollLeft).toBe(playerScroll.left);
      expect(canvasElement.scrollTop).toBe(playerScroll.top);
      expect(drawingClientPoint()).toEqual(drawnPoint);
      expect(markEditorBridge.editor!.document).toBe(drawn);
    }

    await act(async () => document.getElementById("btn-next-problem")!.click());
    await flush();
    expect(pageMolecules(markEditorBridge.editor!.document)).toHaveLength(0);
    expect(Number(document.querySelector<HTMLElement>(".page-stage")!.style.getPropertyValue("--page-scale"))).toBe(DRAWING_ZOOM);
    expectPageToCoverCanvas();

    if (width >= 1024) {
      await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "view.zoomIn" } })));
      const playerZoom = Number(document.querySelector<HTMLElement>(".page-stage")!.style.getPropertyValue("--page-scale"));
      expect(playerZoom).toBeGreaterThan(DRAWING_ZOOM);
      await flush();
      canvasElement.scrollLeft = 0;
      canvasElement.scrollTop = 0;
      await act(async () => canvasElement.dispatchEvent(new Event("scroll")));
      canvasBox = new DOMRect(canvasBox.left, canvasBox.top, canvasBox.width - 41, canvasBox.height - 31);
      await act(async () => window.dispatchEvent(new Event("resize")));
      await flush();
      expectPageToCoverCanvas();
      expect(Number(document.querySelector<HTMLElement>(".page-stage")!.style.getPropertyValue("--page-scale"))).toBe(playerZoom);
    }
  });
});
