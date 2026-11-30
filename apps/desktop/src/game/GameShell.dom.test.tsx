// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MainWindow } from "../MainWindow";
import { MemoryStorage } from "../testSupport/memoryStorage";
import { DOM_COMMAND_EVENT } from "../window-manager";

vi.hoisted(() => vi.stubEnv("CHEMDRAFT_TOOLBAR_PROFILE", "molecule-drawing"));
vi.mock("@scena/react-ruler", () => ({ default: () => null }));

const gameStyles = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "ui", "game.css"), "utf8");

let root: Root;
let container: HTMLDivElement;
let stylesheet: HTMLStyleElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("localStorage", new MemoryStorage());
  localStorage.setItem("spectrumMatch.intro.v1", "true");
  vi.stubGlobal("Worker", function () {
    const worker = new EventTarget();
    return Object.assign(worker, {
      postMessage(message: { kind: string }) {
        if (message.kind === "loadModel") queueMicrotask(() => worker.dispatchEvent(
          new MessageEvent("message", { data: { kind: "modelState", state: "loaded" } })
        ));
      },
      terminate() {}
    });
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  const dialogPrototype = HTMLDialogElement.prototype;
  if (!dialogPrototype.showModal) dialogPrototype.showModal = function () { this.open = true; };
  if (!dialogPrototype.close) dialogPrototype.close = function () { this.open = false; };
  stylesheet = document.createElement("style");
  stylesheet.textContent = ".page { background-color: white; border: 1px solid black; }\n" + gameStyles;
  document.head.append(stylesheet);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  stylesheet.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function mount(mode: "game" | "test") {
  vi.stubEnv("MODE", mode);
  if (mode === "game") await import("./ui/GameLayout");
  await act(async () => root.render(
    <Suspense><MainWindow nativePalette={false} shortcutPlatform="macos" tourMode="suppress" /></Suspense>
  ));
}

const editorChrome = [
  '[role="menubar"]', ".document-tab-strip", ".document-tab-new", ".ruler-top", ".ruler-left",
  ".ruler-unit-label", "[data-status-row]", "[data-build-stamp]"
];

it("renders the game header and floating tools inside a borderless drawing workspace", async () => {
  await mount("game");
  for (const selector of editorChrome) expect(container.querySelector(selector), selector).toBeNull();
  expect(container.querySelector(".sm-mark")?.textContent).toBe("CD");
  expect(container.querySelector(".sm-brand h1")?.textContent).toBe("Spectrum Match");
  expect(container.querySelector(".sm-legend")?.textContent).toBe("TargetPredicted400 MHz · CDCl₃");
  expect(container.querySelector(".sm-stepper [aria-label='Next problem']")).toBeTruthy();
  expect(container.querySelector(".sm-pane .sm-dock")).toBeTruthy();
  const tools = container.querySelector<HTMLElement>('.sm-pane .web-floating-palette[data-toolset-id="core.main"]')!;
  expect(getComputedStyle(tools).position).toBe("absolute");
  expect(getComputedStyle(tools).borderRadius).toBe("9px");
  expect(tools.querySelector('[data-command-id="edit.undo"]')).toBeTruthy();
  expect(tools.querySelector('[data-command-id="edit.redo"]')).toBeTruthy();
  expect(container.querySelector<HTMLElement>(".page-stage")?.style.getPropertyValue("--page-scale")).toBe("1.2");
  const page = container.querySelector<HTMLElement>(".page")!;
  expect(page.classList.contains("crosshairs-visible")).toBe(false);
  expect(getComputedStyle(page).backgroundColor).toBe("rgba(0, 0, 0, 0)");
  expect(getComputedStyle(page).borderTopColor).toBe("rgba(0, 0, 0, 0)");
});

it("keeps the standard ChemDraft chrome in the ordinary build", async () => {
  await mount("test");
  for (const selector of editorChrome) expect(container.querySelector(selector), selector).toBeTruthy();
  expect(container.querySelector(".sm-header, .sm-pane, .sm-dock")).toBeNull();
  expect(getComputedStyle(container.querySelector(".page")!).backgroundColor).toBe("rgb(255, 255, 255)");
});

it("suppresses hidden game shortcuts and keeps canvas Undo and Redo active", async () => {
  const filePicker = vi.spyOn(HTMLInputElement.prototype, "click");
  await mount("game");
  const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
  for (const key of ["n", "t", "o", "p", ","]) {
    const shortcut = new KeyboardEvent("keydown", { key, metaKey: true, bubbles: true, cancelable: true });
    await act(async () => canvas.dispatchEvent(shortcut));
    expect(shortcut.defaultPrevented, `Cmd+${key}`).toBe(true);
  }
  expect(filePicker).not.toHaveBeenCalled();
  await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "plugins.manage" } })));
  expect(container.textContent).not.toContain("Add or Remove Plugins");

  // Insert a real bond through the drawing surface, then exercise both normal history shortcuts.
  const page = container.querySelector<HTMLElement>(".page")!;
  vi.spyOn(page, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 980, 1260));
  for (const type of ["pointerdown", "pointerup"]) {
    await act(async () => page.dispatchEvent(new PointerEvent(type, {
      pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0,
      buttons: type === "pointerdown" ? 1 : 0, clientX: 230, clientY: 200, bubbles: true, cancelable: true
    })));
  }
  expect(container.querySelector(".game-shell")?.getAttribute("data-can-undo")).toBe("true");
  const historyKey = async (shiftKey: boolean) => {
    await act(async () => canvas.dispatchEvent(new KeyboardEvent("keydown", {
      key: "z", metaKey: true, shiftKey, bubbles: true, cancelable: true
    })));
  };
  await historyKey(false);
  expect(container.querySelector(".game-shell")?.getAttribute("data-can-redo")).toBe("true");
  await historyKey(true);
  expect(container.querySelector(".game-shell")?.getAttribute("data-can-undo")).toBe("true");
});

it("clears the page in one undoable step and restores the starting view on Next problem", async () => {
  await mount("game");
  const page = container.querySelector<HTMLElement>(".page")!;
  const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
  const dock = container.querySelector<HTMLElement>(".sm-dock")!;
  vi.spyOn(canvas, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(canvas, "clientHeight", "get").mockReturnValue(800);
  vi.spyOn(dock, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 600, 1000, 200));
  vi.spyOn(page, "getBoundingClientRect").mockImplementation(() =>
    new DOMRect(200 - canvas.scrollLeft, -canvas.scrollTop, 980, 1260));
  for (const x of [230, 550]) {
    await act(async () => {
      for (const type of ["pointerdown", "pointerup"]) {
        page.dispatchEvent(new PointerEvent(type, {
          pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0,
          buttons: type === "pointerdown" ? 1 : 0, clientX: x, clientY: 200, bubbles: true, cancelable: true
        }));
      }
    });
  }
  const objects = () => Array.from(page.querySelectorAll(".native-molecule-object[data-object-id]"),
    node => node.getAttribute("data-object-id"));
  const before = objects();
  expect(new Set(before).size).toBe(2);
  const command = (commandId: string) => act(async () => {
    window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } }));
  });
  const scale = () => container.querySelector<HTMLElement>(".page-stage")?.style.getPropertyValue("--page-scale");
  await command("view.zoomIn");
  expect(scale()).not.toBe("1.2");
  canvas.scrollLeft = 300;
  canvas.scrollTop = 100;
  await act(async () => canvas.dispatchEvent(new Event("scroll")));

  const next = container.querySelector<HTMLButtonElement>(".sm-stepper [aria-label='Next problem']")!;
  await vi.waitFor(() => expect(next.disabled).toBe(false));
  await act(async () => next.click());
  expect(objects()).toEqual([]);
  expect(scale()).toBe("1.2");
  expect(canvas.scrollLeft).toBe(190);
  expect(canvas.scrollTop).toBe(330);
  expect(container.querySelector(".sm-moves")?.textContent).toBe("0 moves");

  await command("edit.undo");
  expect(objects()).toEqual(before);
  await command("edit.redo");
  expect(objects()).toEqual([]);
});

it("steps through level one in the stepper before reaching level two", async () => {
  await mount("game");
  const position = () => container.querySelector(".sm-stepper-position")?.textContent;
  const previous = container.querySelector<HTMLButtonElement>(".sm-stepper [aria-label='Previous problem']")!;
  const next = container.querySelector<HTMLButtonElement>(".sm-stepper [aria-label='Next problem']")!;
  await vi.waitFor(() => expect(position()).toBe("Level 1 · 1 / 8"));
  expect(previous.disabled).toBe(true);
  for (let step = 2; step <= 9; step++) {
    await act(async () => next.click());
    await vi.waitFor(() => expect(position()).toBe(step <= 8 ? `Level 1 · ${step} / 8` : "Level 2 · 1 / 8"));
  }
  expect(previous.disabled).toBe(false);
  const saved = JSON.parse(localStorage.getItem("spectrumMatch.progress.v1")!);
  expect(saved.orders[2][0]).toBe(saved.starterIndex);
});

it("runs the host modules the game shell depends on in the game CI command", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
  const { scripts } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts: Record<string, string> };
  for (const path of [
    "apps/desktop/src/game", "games/nmr-game", "apps/desktop/src/initialPageView.test.ts",
    "apps/desktop/src/plugins/selectionSnapshot.test.ts", "apps/desktop/src/plugins/livePanelRerun.dom.test.ts"
  ]) expect(scripts["test:game"].split(/\s+/), path).toContain(path);
  expect(readFileSync(join(root, ".github", "workflows", "ci.yml"), "utf8")).toContain("pnpm test:game");
});
