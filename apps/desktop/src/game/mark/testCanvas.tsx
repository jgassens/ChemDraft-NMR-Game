/**
 * Test helper (imported by tests only): NMR Match's page with ChemDraft's real editor as Draw mode's
 * canvas (createChemDraftSurface: MainWindow in the game configuration), driven through real DOM events:
 * Mark's toolbar buttons, pointer events on the editor's page and molecules, and key events. Positions
 * are ChemDraft page points; the editor's page is pinned at the window's origin (or where placePage puts
 * it), so a page point's client point is that origin plus the point at the editor's zoom. jsdom lays nothing
 * out and hit-tests nothing: each event goes to the element the test names (a molecule or the page).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act } from "react";
import { afterEach, beforeEach, expect, vi } from "vitest";
import type { MoleculeObject } from "@chemdraft/chem-core";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { MemoryStorage } from "../../testSupport/memoryStorage";
import { mountMarkGame, type MarkGame } from "./app";
import { createChemDraftSurface } from "./chemdraftSurface";
import { createDeferredDrawSurface } from "./deferredSurface";
import { markEditorBridge } from "./editorBridge";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import { pageMolecules, type Point } from "./molecule";
import type { MarkPredictor } from "./predictor";

const here = dirname(fileURLToPath(import.meta.url));
/** The page's styles that decide what of the editor shows: the classic game's and Draw mode's. */
export const EDITOR_STYLES = [join(here, "..", "ui", "game.css"), join(here, "styles", "editor.css")]
  .map(path => readFileSync(path, "utf8")).join("\n");

/** A predictor that never answers: these tests are about drawing, not spectra. */
const silentPredictor: MarkPredictor = { predict: () => new Promise(() => undefined), close: () => undefined };

export interface CanvasHarness {
  readonly game: MarkGame;
  /** The editor's zoom: client pixels per page unit. */
  readonly scale: number;
}

let harness: { game?: MarkGame; scale: number; origin: Point; stylesheet?: HTMLStyleElement } = { scale: 1, origin: { x: 0, y: 0 } };

/** beforeEach/afterEach for a file of canvas tests (call at the top level of the file). */
export function useCanvasTestEnvironment(): void {
  // Mounting the editor takes seconds when the whole suite runs at once; a test that timed out mid-mount
  // would leave its editor to the next one.
  vi.setConfig({ testTimeout: 120_000 });
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubEnv("MODE", "game");
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    Element.prototype.setPointerCapture ??= () => {};
    Element.prototype.releasePointerCapture ??= () => {};
    Element.prototype.hasPointerCapture ??= () => false;
    const stylesheet = document.createElement("style");
    stylesheet.textContent = EDITOR_STYLES;
    document.head.append(stylesheet);
    harness = { scale: 1, origin: { x: 0, y: 0 }, stylesheet };
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
  });

  afterEach(async () => {
    const { game, stylesheet } = harness;
    await act(async () => game?.dispose());
    stylesheet?.remove();
    harness = { scale: 1, origin: { x: 0, y: 0 } };
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
}

/**
 * Mount the page and wait until ChemDraft's editor has loaded and published its document and element bar.
 * The editor's keyboard platform is macOS unless one is given.
 */
export async function mountCanvasGame(options: { shortcutPlatform?: ShortcutPlatform; startInFragments?: boolean; deferredSurface?: boolean } = {}): Promise<CanvasHarness> {
  await act(async () => {
    harness.game = mountMarkGame(document, {
      createDrawSurface: host => {
        const factory = (editorHost: HTMLElement) => createChemDraftSurface(editorHost, {
          mainWindowProps: { shortcutPlatform: options.shortcutPlatform ?? "macos", tourMode: "suppress" }
        });
        return options.deferredSurface
          ? createDeferredDrawSurface(host, async () => factory, {
            whenPainted: start => { const timer = setTimeout(start, 0); return () => clearTimeout(timer); }
          })
          : factory(host);
      },
      createPredictor: () => silentPredictor, debounceMs: 0, autoDismissSplash: false,
      shortcutPlatform: options.shortcutPlatform ?? "macos"
    });
    // The game starts in Fragments mode; most canvas tests begin in Draw.
    if (!options.startInFragments) harness.game.setMode("draw");
  });
  if (options.deferredSurface && options.startInFragments) return { game: harness.game!, scale: 1 };
  // The editor loads lazily: let React render between waits until MainWindow has published.
  for (let wait = 0; wait < 600 && !(markEditorBridge.editor && markEditorBridge.elementBar); wait++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  }
  expect(markEditorBridge.editor && markEditorBridge.elementBar, "ChemDraft's editor published to the page").toBeTruthy();
  const stage = document.querySelector<HTMLElement>("#draw-editor .page-stage")!;
  harness.scale = Number(stage.style.getPropertyValue("--page-scale") || 1);
  const document_ = markEditorBridge.editor!.document;
  const page = document_.pages.find(candidate => candidate.id === document_.selection.pageId) ?? document_.pages[0];
  const pageElement = document.querySelector<HTMLElement>("#draw-editor .page")!;
  vi.spyOn(pageElement, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, page.width * harness.scale, page.height * harness.scale));
  return { game: harness.game!, scale: harness.scale };
}

/** The molecules on the editor's active page. */
export const molecules = (): MoleculeObject[] => pageMolecules(markEditorBridge.editor!.document);
export const activeTool = () => document.querySelector("#draw-editor main")?.getAttribute("data-active-tool");
const wrapper = (objectId: string) => document.querySelector(`#draw-editor .native-molecule-object[data-object-id="${objectId}"]`)!;
const pageElement = () => document.querySelector("#draw-editor .page")!;
/** Where a pointer at a page point lands: the molecule drawn there, or the empty page. */
const targetAt = (objectId?: string) => (objectId ? wrapper(objectId) : pageElement());

export async function pointer(type: string, point: Point, options: { objectId?: string; buttons?: number; pointerType?: string } = {}) {
  const buttons = options.buttons ?? (type === "pointerup" || type === "pointermove" ? 0 : 1);
  const event = new MouseEvent(type, {
    bubbles: true, cancelable: true, button: 0, buttons,
    clientX: harness.origin.x + point.x * harness.scale, clientY: harness.origin.y + point.y * harness.scale, detail: 1
  });
  Object.defineProperties(event, {
    pointerId: { value: 1 }, pointerType: { value: options.pointerType ?? "mouse" }, isPrimary: { value: true }
  });
  await act(async () => targetAt(options.objectId).dispatchEvent(event));
}

/** Hover a point (the editor's hover target follows the pointer). */
export const hover = (point: Point, objectId?: string) => pointer("pointermove", point, { objectId });

/** A click at a page point, on the molecule there or on the empty page. */
export async function click(point: Point, objectId?: string, pointerType?: string) {
  await pointer("pointermove", point, { objectId, pointerType });
  await pointer("pointerdown", point, { objectId, pointerType });
  await pointer("pointerup", point, { objectId, pointerType });
}

/** A press, a drag through the midpoint, and a release. */
export async function drag(from: Point, to: Point, options: { from?: string; to?: string; pointerType?: string } = {}) {
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  await pointer("pointermove", from, { objectId: options.from, pointerType: options.pointerType });
  await pointer("pointerdown", from, { objectId: options.from, pointerType: options.pointerType });
  await pointer("pointermove", middle, { objectId: options.from, buttons: 1, pointerType: options.pointerType });
  await pointer("pointermove", to, { objectId: options.to ?? options.from, buttons: 1, pointerType: options.pointerType });
  await pointer("pointerup", to, { objectId: options.to ?? options.from, pointerType: options.pointerType });
}

/** A key press where the focus is (the page's body unless an editor field has it). */
export async function key(name: string, init: KeyboardEventInit = {}): Promise<KeyboardEvent> {
  const target = document.activeElement ?? document.body;
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init });
  await act(async () => target.dispatchEvent(event));
  await act(async () => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keyup", { key: name, bubbles: true, ...init })));
  return event;
}

/** Type into the focused label editor as a keyboard would (jsdom has no text-editing default), then Enter. */
export async function typeLabel(text: string) {
  await typeKeys(text);
  await key("Enter");
}

/** Type into the focused label editor as a keyboard would, without closing it. */
export async function typeKeys(text: string) {
  for (const letter of text) {
    const target = document.activeElement;
    const event = new KeyboardEvent("keydown", { key: letter, bubbles: true, cancelable: true });
    await act(async () => target?.dispatchEvent(event));
    if (!event.defaultPrevented && target instanceof HTMLInputElement) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(target, target.value + letter);
        target.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
  }
}

/** Click one of Mark's toolbar buttons (data-tool, or an id such as btn-undo). */
export async function toolbar(tool: string) {
  const button = document.querySelector<HTMLButtonElement>(`#draw-toolbar [data-tool="${tool}"]`) ?? document.getElementById(tool) as HTMLButtonElement;
  await act(async () => button.click());
}

export const text = (id: string) => document.getElementById(id)?.textContent?.trim();

/**
 * Put the editor's page at a client origin (its bounding rectangle there, as below a page header), so the
 * pointer events of click, drag and hover carry client coordinates that the editor maps back to page points
 * through that rectangle. Only the rectangle is set: nothing is laid out and no event is routed by position.
 */
export function placePage(origin: Point): void {
  const page = document.querySelector<HTMLElement>("#draw-editor .page")!;
  const document_ = markEditorBridge.editor!.document;
  const sheet = document_.pages.find(candidate => candidate.id === document_.selection.pageId) ?? document_.pages[0];
  vi.spyOn(page, "getBoundingClientRect").mockReturnValue(new DOMRect(origin.x, origin.y, sheet.width * harness.scale, sheet.height * harness.scale));
  harness.origin = origin;
}

/** A client rectangle as minX/minY/maxX/maxY. */
export interface ClientBox { minX: number; minY: number; maxX: number; maxY: number }

/** Draw mode's page at a viewport size, as his markup's classes give it (markDrawLayout). */
export interface MarkDrawLayout {
  /** The workspace under the header, which ChemDraft's editor (#draw-editor, inset-0) fills. */
  editor: ClientBox;
  spectrum: ClientBox;
  toolbar: ClientBox;
  modeSwitch: ClientBox;
}

/** Tailwind's spacing unit (0.25rem) and sm breakpoint, CSS px. */
const SPACING = 4;
const SM = 640;

/**
 * One positioning class of an element in Mark's markup (MARK_BODY_HTML, the page as shipped), as Tailwind
 * resolves it at `width`: `left-3` is 12 px, `h-[290px]` 290 px, and an `sm:` variant wins from 640 px.
 */
function markupClass(element: Element, property: "left" | "right" | "top" | "bottom" | "h", width: number): number | undefined {
  let value: number | undefined;
  let responsive = false;
  for (const name of element.getAttribute("class")?.split(/\s+/) ?? []) {
    const match = /^(sm:)?(left|right|top|bottom|h)-(?:\[(\d+(?:\.\d+)?)px\]|(\d+(?:\.\d+)?))$/.exec(name);
    if (!match || match[2] !== property) continue;
    const sm = match[1] !== undefined;
    if (sm && width < SM) continue;
    if (!sm && responsive) continue;
    value = match[3] !== undefined ? Number(match[3]) : Number(match[4]) * SPACING;
    responsive ||= sm;
  }
  return value;
}

/**
 * Draw mode's page at `width` x `height`, computed from the positioning classes of Mark's markup as shipped
 * (the header's height; the spectrum panel's insets and height; the toolbar's and mode switch's offsets).
 * This is arithmetic on class names, not a browser's layout: it pins those classes, nothing more. The
 * toolbar and the mode switch are sized by their content, which jsdom cannot measure, so their sizes are
 * hard-coded here (the toolbar's an estimate; app.ts's fallback for the switch).
 */
export function markDrawLayout(
  width: number, height: number,
  natural: { toolbar: { width: number; height: number }; modeSwitch: { width: number; height: number } } = {
    toolbar: { width: 94, height: 308 }, modeSwitch: { width: 142, height: 30 }
  }
): MarkDrawLayout {
  const markup = new DOMParser().parseFromString(`<body>${MARK_BODY_HTML}</body>`, "text/html");
  const required = (element: Element | null, property: Parameters<typeof markupClass>[1]) => {
    const value = element && markupClass(element, property, width);
    if (value === undefined || value === null) throw new Error(`Mark's markup no longer gives ${element?.id || element?.tagName} a ${property}- class`);
    return value;
  };
  const header = required(markup.querySelector("header"), "h");
  const editorElement = markup.getElementById("draw-editor")!;
  if (!editorElement.classList.contains("inset-0")) throw new Error("Draw mode's editor no longer fills the workspace");
  const editor = { minX: 0, minY: header, maxX: width, maxY: height };
  const panel = markup.getElementById("spectrum-panel");
  const spectrumBottom = editor.maxY - required(panel, "bottom");
  const spectrum = {
    minX: editor.minX + required(panel, "left"), maxX: editor.maxX - required(panel, "right"),
    minY: spectrumBottom - required(panel, "h"), maxY: spectrumBottom
  };
  const toolbarElement = markup.getElementById("draw-toolbar");
  const toolbar = {
    minX: required(toolbarElement, "left"), minY: editor.minY + required(toolbarElement, "top"),
    maxX: required(toolbarElement, "left") + natural.toolbar.width,
    maxY: editor.minY + required(toolbarElement, "top") + natural.toolbar.height
  };
  // left-1/2 -translate-x-1/2: centred.
  const switchElement = markup.getElementById("mode-switch");
  const switchLeft = (width - natural.modeSwitch.width) / 2;
  const modeSwitch = {
    minX: switchLeft, maxX: switchLeft + natural.modeSwitch.width,
    minY: editor.minY + required(switchElement, "top"), maxY: editor.minY + required(switchElement, "top") + natural.modeSwitch.height
  };
  return { editor, spectrum, toolbar, modeSwitch };
}

/** Whether a client point is inside a box (edges included). */
export const insideBox = (box: ClientBox, point: Point) =>
  point.x >= box.minX && point.x <= box.maxX && point.y >= box.minY && point.y <= box.maxY;
