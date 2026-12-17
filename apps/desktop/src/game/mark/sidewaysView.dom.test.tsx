// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DOM_COMMAND_EVENT } from "../../window-manager";
import { createChemDraftSurface } from "./chemdraftSurface";
import { markEditorBridge } from "./editorBridge";
import { nativeMolecule, pageMolecules } from "./molecule";
import { LANDSCAPE_PHONE_MEDIA_QUERY, UPRIGHT_PHONE_MEDIA_QUERY, isLandscapePhoneSize, isUprightPhoneSize } from "./phoneLayout";
import { mountCanvasGame, useCanvasTestEnvironment } from "./testCanvas";
import { TUTORIAL_SEEN_KEY } from "./tutorial";

vi.hoisted(() => vi.stubEnv("CHEMDRAFT_TOOLBAR_PROFILE", "molecule-drawing"));
vi.mock("@scena/react-ruler", () => ({ default: () => null }));

useCanvasTestEnvironment();

interface ObserverRecord {
  callback: ResizeObserverCallback;
  elements: Set<Element>;
}
let observers: ObserverRecord[] = [];

beforeEach(() => {
  window.localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
  observers = [];
  vi.stubGlobal("ResizeObserver", class {
    private readonly record: ObserverRecord;
    constructor(callback: ResizeObserverCallback) {
      this.record = { callback, elements: new Set() };
      observers.push(this.record);
    }
    observe(element: Element) { this.record.elements.add(element); }
    unobserve(element: Element) { this.record.elements.delete(element); }
    disconnect() { this.record.elements.clear(); }
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({
      matches: query === LANDSCAPE_PHONE_MEDIA_QUERY
        ? isLandscapePhoneSize(window.innerWidth, window.innerHeight)
        : query === UPRIGHT_PHONE_MEDIA_QUERY
          ? isUprightPhoneSize(window.innerWidth, window.innerHeight)
          : false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined
    })
  });
});

const size = (width: number, height: number) => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
};
const scale = () => Number(document.querySelector<HTMLElement>("#draw-editor .page-stage")!.style.getPropertyValue("--page-scale"));
const host = () => document.getElementById("draw-editor")!;
const canvas = () => host().querySelector<HTMLElement>(".canvas-region")!;
const flush = async () => {
  await act(async () => {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  });
};
const notifyHostResize = () => {
  const element = host();
  for (const observer of observers) {
    if (observer.elements.has(element)) observer.callback([], {} as ResizeObserver);
  }
  window.dispatchEvent(new Event("resize"));
};
const resizeHost = async () => {
  await act(async () => { notifyHostResize(); });
  await flush();
};
const manualAnimationFrames = () => {
  let nextId = 0;
  const frames = new Map<number, FrameRequestCallback>();
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => {
    frames.set(++nextId, callback);
    return nextId;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(id => { frames.delete(id); });
  return {
    run() {
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback(0);
    }
  };
};
const addMolecule = async (atoms: Array<{ x: number; y: number }>, oxygen = true) => {
  const document_ = markEditorBridge.editor!.document;
  const molecule = nativeMolecule(document_, "sideways-test", atoms.map((point, index) => ({
    id: `a${index}`, element: oxygen && index === 1 ? "O" : "C", ...point, formalCharge: 0
  })), atoms.slice(1).map((_, index) => ({
    id: `b${index}`, fromAtomId: `a${index}`, toAtomId: `a${index + 1}`, order: "single" as const
  })));
  await act(async () => { markEditorBridge.editor!.replaceDrawing!(molecule, "Sideways test"); });
  return molecule;
};
const drawingBox = () => {
  const objects = pageMolecules(markEditorBridge.editor!.document);
  const page = markEditorBridge.editor!.document.pages[0];
  const rect = document.querySelector<HTMLElement>("#draw-editor .page")!.getBoundingClientRect();
  const left = Math.min(...objects.map(object => object.x));
  const top = Math.min(...objects.map(object => object.y));
  const right = Math.max(...objects.map(object => object.x + object.width));
  const bottom = Math.max(...objects.map(object => object.y + object.height));
  return new DOMRect(rect.left + left * rect.width / page.width, rect.top + top * rect.height / page.height,
    (right - left) * rect.width / page.width, (bottom - top) * rect.height / page.height);
};
const pointer = async (target: EventTarget, type: string, point: { x: number; y: number }) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: point.x, clientY: point.y });
  Object.defineProperties(event, { pointerId: { value: 17 }, pointerType: { value: "touch" }, isPrimary: { value: true } });
  await act(async () => target.dispatchEvent(event));
};

/** Stub the browser boxes while keeping their relationship to the editor's real scroll and zoom state. */
async function mountWithBoxes() {
  size(375, 667);
  const mounted = await mountCanvasGame();
  let hostBox = new DOMRect(0, 110, 375, 295);
  let switchBox = new DOMRect(hostBox.left, hostBox.top - 54, 110, 50);
  vi.spyOn(host(), "getBoundingClientRect").mockImplementation(() => hostBox);
  vi.spyOn(document.getElementById("spectrum-panel")!, "getBoundingClientRect")
    .mockImplementation(() => new DOMRect(hostBox.right + 8, hostBox.top, 200, hostBox.height));
  vi.spyOn(document.getElementById("mode-switch")!, "getBoundingClientRect").mockImplementation(() => switchBox);
  const pageElement = document.querySelector<HTMLElement>("#draw-editor .page")!;
  const stage = document.querySelector<HTMLElement>("#draw-editor .page-stage")!;
  const page = markEditorBridge.editor!.document.pages[0];
  const scroller = canvas();
  let scrollLeft = scroller.scrollLeft;
  let scrollTop = scroller.scrollTop;
  const committedScale = () => Number(stage.style.getPropertyValue("--page-scale"));
  const committedTranslate = (axis: "x" | "y") => Number.parseFloat(stage.style.getPropertyValue(`--page-translate-${axis}`)) || 0;
  const stageWidth = () => Math.max(900, page.width * committedScale() + 136);
  const stageHeight = () => Math.max(1180, page.height * committedScale() + 120);
  Object.defineProperties(scroller, {
    clientWidth: { configurable: true, get: () => hostBox.width },
    clientHeight: { configurable: true, get: () => hostBox.height },
    scrollWidth: { configurable: true, get: stageWidth },
    scrollHeight: { configurable: true, get: stageHeight },
    scrollLeft: {
      configurable: true,
      get: () => scrollLeft,
      set: (value: number) => { scrollLeft = Math.max(0, Math.min(value, stageWidth() - hostBox.width)); }
    },
    scrollTop: {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => { scrollTop = Math.max(0, Math.min(value, stageHeight() - hostBox.height)); }
    }
  });
  vi.spyOn(pageElement, "getBoundingClientRect").mockImplementation(() => {
    const width = page.width * committedScale();
    const height = page.height * committedScale();
    return new DOMRect(hostBox.left + (stageWidth() - width) / 2 - scroller.scrollLeft + committedTranslate("x"),
      hostBox.top + 44 - scroller.scrollTop + committedTranslate("y"), width, height);
  });
  await resizeHost();
  return {
    ...mounted,
    setHost(box: DOMRect) { hostBox = box; },
    setSwitch(box: DOMRect) { switchBox = box; },
    pageElement
  };
}

describe("phone host resizing on ChemDraft's real editor", () => {
  it("scrolls an occluded drawing into view without an edit, leaves a visible one alone, and preserves pointer mapping", async () => {
    const mounted = await mountWithBoxes();
    const molecule = await addMolecule([{ x: 50, y: 50 }, { x: 100, y: 80 }, { x: 150, y: 120 }]);
    const drawn = markEditorBridge.editor!.document;
    expect(drawingBox().right).toBeLessThan(375);

    // The browser keeps the old scroll while the narrower sideways host and rail take their places.
    canvas().scrollLeft = 180;
    mounted.setHost(new DOMRect(65, 110, 310, 190));
    size(750, 326);
    await resizeHost();
    const fitted = drawingBox();
    expect(fitted.left).toBeGreaterThanOrEqual(65);
    expect(fitted.right).toBeLessThanOrEqual(375);
    expect(fitted.top).toBeGreaterThanOrEqual(110);
    expect(fitted.bottom).toBeLessThanOrEqual(300);
    expect(scale()).toBe(1.75);
    expect(markEditorBridge.editor!.document).toBe(drawn);
    expect(pageMolecules(markEditorBridge.editor!.document)[0]).toEqual(molecule);

    const scroll = { left: canvas().scrollLeft, top: canvas().scrollTop };
    mounted.setHost(new DOMRect(65, 110, 310, 189));
    await resizeHost();
    expect(canvas().scrollLeft).toBe(scroll.left);
    expect(canvas().scrollTop).toBe(scroll.top);

    // A stroke after the move is converted through the new page rectangle, not the old host geometry.
    const pageRect = mounted.pageElement.getBoundingClientRect();
    const client = { x: 220, y: 205 };
    const expected = { x: (client.x - pageRect.left) / scale(), y: (client.y - pageRect.top) / scale() };
    await pointer(mounted.pageElement, "pointerdown", client);
    await pointer(mounted.pageElement, "pointerup", client);
    const latest = pageMolecules(markEditorBridge.editor!.document).at(-1)!;
    expect((latest.atoms[0].x + latest.atoms[1].x) / 2).toBeCloseTo(expected.x, 3);
    expect((latest.atoms[0].y + latest.atoms[1].y) / 2).toBeCloseTo(expected.y, 3);
  });

  it("temporarily zooms out, restores only an untouched player zoom, and waits for gestures and Draw mode", async () => {
    const mounted = await mountWithBoxes();
    await addMolecule([{ x: 50, y: 50 }, { x: 120, y: 90 }, { x: 230, y: 150 }]);
    mounted.setHost(new DOMRect(65, 110, 310, 190));
    size(750, 230);
    await resizeHost();
    expect(scale()).toBeLessThan(1.75);
    expect(scale()).toBeGreaterThanOrEqual(0.75);

    // More room restores the exact zoom the player had before the automatic fit.
    mounted.setHost(new DOMRect(0, 110, 375, 500));
    size(375, 667);
    await resizeHost();
    expect(scale()).toBe(1.75);

    await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "view.zoomIn" } })));
    await flush();
    const playerZoom = scale();
    expect(playerZoom).toBeGreaterThan(1.75);
    mounted.setHost(new DOMRect(0, 110, 800, 400));
    size(800, 500);
    await resizeHost();
    expect(scale()).toBe(playerZoom);

    // A further shrink during a touch does nothing until that touch ends.
    mounted.setHost(new DOMRect(65, 110, 310, 190));
    size(750, 230);
    const before = { left: canvas().scrollLeft, top: canvas().scrollTop, scale: scale() };
    await pointer(host(), "pointerdown", { x: 200, y: 200 });
    await resizeHost();
    expect(canvas().scrollLeft).toBe(before.left);
    expect(canvas().scrollTop).toBe(before.top);
    expect(scale()).toBe(before.scale);
    await pointer(window, "pointerup", { x: 200, y: 200 });
    await flush();
    expect(scale()).toBeLessThanOrEqual(before.scale);

    // A resize hidden in Fragments is checked when Draw is shown again.
    await act(async () => mounted.game.setMode("fragments"));
    mounted.setHost(new DOMRect(65, 110, 310, 170));
    await resizeHost();
    const hidden = { left: canvas().scrollLeft, top: canvas().scrollTop, scale: scale() };
    mounted.setHost(new DOMRect(0, 110, 800, 400));
    size(800, 500);
    await resizeHost();
    expect(canvas().scrollLeft).toBe(hidden.left);
    expect(canvas().scrollTop).toBe(hidden.top);
    expect(scale()).toBe(hidden.scale);
    await act(async () => mounted.game.setMode("draw"));
    await flush();
    expect(scale()).toBe(playerZoom);
  });

  it("fits a tall drawing once across rapid resize events and restores its first zoom upright", async () => {
    const mounted = await mountWithBoxes();
    const molecule = await addMolecule(Array.from({ length: 8 }, (_, index) => ({
      x: 50 + (index % 2) * 20, y: index * 18
    })));
    const frames = manualAnimationFrames();
    mounted.setSwitch(new DOMRect(65, 110, 80, 44));
    mounted.setHost(new DOMRect(65, 110, 310, 190));
    size(750, 326);
    await act(async () => {
      notifyHostResize();
      frames.run();
      mounted.setHost(new DOMRect(65, 110, 310, 189));
      size(750, 325);
      notifyHostResize();
      mounted.setHost(new DOMRect(65, 110, 310, 190));
      size(750, 326);
      frames.run();
    });

    const expectedScale = Math.max(0.75, Math.min(1.75,
      (310 - 16) / molecule.width, (146 - 16) / molecule.height));
    expect(scale()).toBeCloseTo(expectedScale, 8);
    let fitted = drawingBox();
    expect(fitted.left).toBeGreaterThanOrEqual(65 + 8);
    expect(fitted.right).toBeLessThanOrEqual(375 - 8);
    expect(fitted.top).toBeGreaterThanOrEqual(154 + 8);
    expect(fitted.bottom).toBeLessThanOrEqual(300 - 8);
    expect((fitted.left + fitted.right) / 2).toBeCloseTo(220, 6);
    expect((fitted.top + fitted.bottom) / 2).toBeCloseTo(227, 6);

    mounted.setSwitch(new DOMRect(0, 56, 110, 50));
    mounted.setHost(new DOMRect(0, 110, 375, 295));
    size(375, 667);
    await act(async () => {
      notifyHostResize();
      frames.run();
    });
    expect(scale()).toBe(1.75);
    fitted = drawingBox();
    expect(fitted.left).toBeGreaterThanOrEqual(0);
    expect(fitted.right).toBeLessThanOrEqual(375);
    expect(fitted.top).toBeGreaterThanOrEqual(110);
    expect(fitted.bottom).toBeLessThanOrEqual(405);
  });

  it("does not scroll after a touch that starts immediately after an automatic zoom", async () => {
    const mounted = await mountWithBoxes();
    await addMolecule(Array.from({ length: 8 }, (_, index) => ({
      x: 50 + (index % 2) * 20, y: index * 18
    })));
    const frames = manualAnimationFrames();
    mounted.setHost(new DOMRect(65, 110, 310, 190));
    size(750, 326);
    await act(async () => {
      notifyHostResize();
      frames.run();
    });
    expect(scale()).toBeLessThan(1.75);

    await pointer(host(), "pointerdown", { x: 200, y: 200 });
    const before = { left: canvas().scrollLeft, top: canvas().scrollTop };
    await act(async () => frames.run());
    expect(canvas().scrollLeft).toBe(before.left);
    expect(canvas().scrollTop).toBe(before.top);
    await pointer(window, "pointerup", { x: 200, y: 200 });
  });

  it("leaves a visible edge bond still on a five-pixel toolbar-height change", async () => {
    const mounted = await mountWithBoxes();
    const centre = markEditorBridge.editor!.document.pages[0].width / 2;
    await addMolecule([{ x: centre - 11, y: 200 }, { x: centre + 11, y: 200 }], false);
    const pageRect = mounted.pageElement.getBoundingClientRect();
    canvas().scrollTop += pageRect.top + 200 * scale() - (host().getBoundingClientRect().bottom - 10);
    expect(mounted.pageElement.getBoundingClientRect().top + 200 * scale()).toBeLessThanOrEqual(host().getBoundingClientRect().bottom);
    expect(drawingBox().bottom).toBeGreaterThan(host().getBoundingClientRect().bottom);
    const before = { left: canvas().scrollLeft, top: canvas().scrollTop };

    mounted.setHost(new DOMRect(0, 110, 375, 290));
    size(375, 662);
    await resizeHost();
    expect(canvas().scrollLeft).toBe(before.left);
    expect(canvas().scrollTop).toBe(before.top);
    const after = mounted.pageElement.getBoundingClientRect();
    expect(after.top + 200 * scale()).toBeLessThanOrEqual(host().getBoundingClientRect().bottom);
  });

  it("puts an empty canvas at a sensible page position after a turn", async () => {
    const mounted = await mountWithBoxes();
    expect(pageMolecules(markEditorBridge.editor!.document)).toHaveLength(0);
    mounted.setHost(new DOMRect(65, 110, 310, 190));
    size(750, 326);
    await resizeHost();
    expect(canvas().scrollLeft).toBeGreaterThan(0);
    expect(canvas().scrollTop).toBeGreaterThan(0);
    const pageRect = mounted.pageElement.getBoundingClientRect();
    const client = { x: 220, y: 205 };
    const expected = { x: (client.x - pageRect.left) / scale(), y: (client.y - pageRect.top) / scale() };
    await pointer(mounted.pageElement, "pointerdown", client);
    await pointer(mounted.pageElement, "pointerup", client);
    const [drawn] = pageMolecules(markEditorBridge.editor!.document);
    expect((drawn.atoms[0].x + drawn.atoms[1].x) / 2).toBeCloseTo(expected.x, 3);
    expect((drawn.atoms[0].y + drawn.atoms[1].y) / 2).toBeCloseTo(expected.y, 3);
  });
});
