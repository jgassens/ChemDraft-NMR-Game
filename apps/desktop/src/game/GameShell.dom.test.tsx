// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { MainWindow } from "../MainWindow";
import { createNativeSavePayload, createPhase4Document, insertNativeSingleBondMolecule } from "../documentWorkflow";
import { MemoryStorage } from "../testSupport/memoryStorage";
import { DOM_COMMAND_EVENT } from "../window-manager";

vi.hoisted(() => vi.stubEnv("CHEMDRAFT_TOOLBAR_PROFILE", "molecule-drawing"));
vi.mock("@scena/react-ruler", () => ({ default: () => null }));
// A test can hold a SMILES paste in its first verification step until it releases the gate. The
// depiction and identity checks run in workers this file does not provide, so while the gate is set
// the depiction is a ready-made ethane and the checks pass.
const pasteGate = vi.hoisted(() => ({ wait: undefined as Promise<void> | undefined, entered: 0 }));
vi.mock("../smilesPasteIdentity", async original => {
  const actual = await original<typeof import("../smilesPasteIdentity")>();
  return {
    ...actual,
    verifySmilesPasteInput: async (...args: Parameters<typeof actual.verifySmilesPasteInput>) => {
      if (!pasteGate.wait) return actual.verifySmilesPasteInput(...args);
      pasteGate.entered++;
      await pasteGate.wait;
    },
    verifySmilesPaste: async (...args: Parameters<typeof actual.verifySmilesPaste>) => {
      if (!pasteGate.wait) return actual.verifySmilesPaste(...args);
    }
  };
});
const ETHANE_MOLFILE = vi.hoisted(() => [
  "", "  test", "",
  "  2  1  0  0  0  0  0  0  0  0999 V2000",
  "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    1.5000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "  1  2  1  0  0  0  0",
  "M  END"
].join("\n"));
vi.mock("../smilesListPaste", async original => {
  const actual = await original<typeof import("../smilesListPaste")>();
  return {
    ...actual,
    depictSmilesForPaste: async (...args: Parameters<typeof actual.depictSmilesForPaste>) => {
      if (!pasteGate.wait) return actual.depictSmilesForPaste(...args);
      const { pastedStructureDepictionFromMolfile } = await import("../documentWorkflow");
      return { depiction: pastedStructureDepictionFromMolfile(ETHANE_MOLFILE), stereoCount: 0 };
    }
  };
});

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

async function mount(mode: "game" | "test", options: { initialDocument?: ChemDraftDocument; tool?: string } = {}) {
  vi.stubEnv("MODE", mode);
  if (mode === "game") await import("./ui/GameLayout");
  await act(async () => root.render(
    <Suspense><MainWindow nativePalette={false} shortcutPlatform="macos" tourMode="suppress"
      initialDocument={options.initialDocument} initialActiveToolCommandId={options.tool} /></Suspense>
  ));
  // The loading card is modal until the first puzzle opens, and opening it awaits an asynchronous
  // decode whose length varies by machine. The controller saves progress as it opens the puzzle,
  // so wait for that inside act; act then flushes the puzzle and the dismissed loading card.
  if (mode === "game") await act(async () => {
    await vi.waitFor(() => expect(savedStarterIndex()).toBeTypeOf("number"));
  });
}

/** The saved progress record; a storage or parse failure fails the test with the original error. */
function savedProgress(): { starterIndex?: number; orders?: Record<number, number[]> } {
  try {
    return JSON.parse(localStorage.getItem("spectrumMatch.progress.v1") ?? "{}") as { starterIndex?: number; orders?: Record<number, number[]> };
  } catch (error) {
    throw new Error(`Could not read the saved progress: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

function savedStarterIndex(): number | undefined {
  return savedProgress().starterIndex;
}

/**
 * Click Next problem and wait inside one act scope until the controller has opened the new puzzle.
 * Opening a starter awaits an asynchronous decode before it clears the page, so the click alone
 * returns first; how long the decode takes varies by machine. The controller clears the drawing and
 * saves the new progress in one synchronous step before publishing, so the saved starter index
 * changing means the whole switch has run and act then flushes every update it made.
 */
async function clickNextProblem() {
  const next = container.querySelector<HTMLButtonElement>(".sm-stepper [aria-label='Next problem']")!;
  await vi.waitFor(() => expect(next.disabled).toBe(false));
  const before = savedStarterIndex();
  expect(before).toBeTypeOf("number");
  await act(async () => {
    next.click();
    await vi.waitFor(() => expect(savedStarterIndex()).not.toBe(before));
  });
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

/**
 * With `lateFrames`, the animation frames that anchor a zoom are held until after Next problem, as
 * on a slow machine where they fire late; without it they run whenever the environment fires them.
 * Either way the view must end up where the new puzzle's starting view puts it.
 */
async function clearsAndRestoresStartingView(lateFrames: boolean) {
  await mount("game");
  const heldFrames: FrameRequestCallback[] = [];
  if (lateFrames) {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => heldFrames.push(callback));
  }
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

  await clickNextProblem();
  if (lateFrames) {
    expect(heldFrames.length).toBeGreaterThan(0);
    await act(async () => { for (const frame of heldFrames.splice(0)) frame(0); });
  }
  expect(objects()).toEqual([]);
  expect(scale()).toBe("1.2");
  expect(canvas.scrollLeft).toBe(190);
  expect(canvas.scrollTop).toBe(330);
  expect(container.querySelector(".sm-moves")?.textContent).toBe("0 moves");

  await command("edit.undo");
  expect(objects()).toEqual(before);
  await command("edit.redo");
  expect(objects()).toEqual([]);
}

it("clears the page in one undoable step and restores the starting view on Next problem",
  () => clearsAndRestoresStartingView(false));

it("restores the starting view even when an earlier zoom's anchoring frame fires after Next problem",
  () => clearsAndRestoresStartingView(true));

it("shows the editor's refusals in a notice while its status row stays hidden", async () => {
  await mount("game");
  const notice = () => container.querySelector(".sm-pane .sm-workspace-hint .sm-editor-notice");
  expect(notice()?.getAttribute("role")).toBe("status");
  expect(notice()?.getAttribute("aria-live")).toBe("polite");
  expect(notice()?.textContent).toBe("");
  const command = (commandId: string) => act(async () => {
    window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } }));
  });
  // Ordinary narration (a tool's help text) stays out of the game.
  await command("tool.select");
  expect(notice()?.textContent).toBe("");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await command("edit.undo");
    expect(notice()?.textContent).toBe("Nothing to undo");
    expect(container.querySelector("[data-status-row]")).toBeNull();
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(notice()?.textContent).toBe("");
  } finally {
    vi.useRealTimers();
  }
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
  const saved = savedProgress();
  expect(saved.starterIndex).toBeTypeOf("number");
  expect(saved.orders?.[2]?.[0]).toBe(saved.starterIndex);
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

describe("element bar and Clear on the tool card", () => {
  const toolCard = () => container.querySelector<HTMLElement>('.sm-pane .web-floating-palette[data-toolset-id="core.main"]')!;
  const elementButton = (symbol: string) => toolCard().querySelector<HTMLButtonElement>(`.sm-element[data-element="${symbol}"]`)!;
  const clearButton = () => toolCard().querySelector<HTMLButtonElement>(".sm-clear")!;
  const molecules = () => window.__CHEMDRAFT_AGENT__!.snapshot().document.pages[0].objects
    .filter(object => object.type === "molecule");
  const atoms = () => molecules().flatMap(molecule => molecule.type === "molecule" ? molecule.atoms : []);
  const command = (commandId: string) => act(async () => {
    window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } }));
  });

  beforeEach(() => window.history.replaceState(null, "", "/?agentBridge=1"));
  afterEach(() => {
    delete window.__CHEMDRAFT_AGENT__;
    window.history.replaceState(null, "", "/");
  });

  function ethane() {
    return insertNativeSingleBondMolecule(createPhase4Document("Element bar"), { x: 300, y: 300 });
  }

  /** Mount the game and map page points to client points through the page's mocked rectangle. */
  async function mountGame(tool?: string) {
    await mount("game", { initialDocument: ethane(), tool });
    const page = container.querySelector<HTMLElement>(".page")!;
    vi.spyOn(page, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 980, 1260));
  }

  async function clickAtom(atomId: string) {
    const scale = Number(container.querySelector<HTMLElement>(".page-stage")?.style.getPropertyValue("--page-scale") || 1);
    const atom = atoms().find(candidate => candidate.id === atomId)!;
    const target = container.querySelector(`[data-hit-target="atom"][data-atom-id="${atomId}"]`)!;
    for (const type of ["pointerdown", "pointerup"]) {
      await act(async () => target.dispatchEvent(new PointerEvent(type, {
        pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons: type === "pointerdown" ? 1 : 0,
        clientX: atom.x * scale, clientY: atom.y * scale, bubbles: true, cancelable: true
      })));
    }
  }

  it("shows the eight element buttons and Clear in the game build only", async () => {
    await mount("game");
    const buttons = Array.from(toolCard().querySelectorAll<HTMLButtonElement>(".sm-element"));
    expect(buttons.map(button => button.textContent)).toEqual(["C", "O", "N", "Cl", "Br", "F", "S", "H"]);
    // No element is armed until the student picks one.
    expect(buttons.map(button => button.getAttribute("aria-pressed"))).toEqual(Array(8).fill("false"));
    expect(elementButton("O").title).toBe("Oxygen (O)");
    expect(elementButton("O").getAttribute("aria-label")).toBe("Oxygen (O)");
    expect(elementButton("Cl").title).toBe("Chlorine (Cl)");
    expect(clearButton().title).toBe("Clear the drawing");
    expect(clearButton().textContent).toBe("Clear");
    // An empty page has nothing to clear.
    expect(clearButton().disabled).toBe(true);
    expect(toolCard().querySelector('[data-command-id="edit.undo"]')).toBeTruthy();
  });

  it("keeps the element bar out of the ordinary build", async () => {
    await mount("test");
    expect(container.querySelector(".sm-element-bar, .sm-element, .sm-clear")).toBeNull();
  });

  const pressed = () => Array.from(toolCard().querySelectorAll<HTMLButtonElement>(".sm-element"))
    .filter(button => button.getAttribute("aria-pressed") === "true").map(button => button.dataset.element);
  const pressKey = (key: string) => act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });

  /** Arm O, turn the first atom into oxygen, then disarm with Escape. */
  async function makeFirstAtomOxygen() {
    const [first] = atoms();
    await act(async () => elementButton("O").click());
    await clickAtom(first.id);
    expect(atoms()[0].element).toBe("O");
    await pressKey("Escape");
    expect(pressed()).toEqual([]);
    return first;
  }

  it.each(["tool.bond", "tool.select"])("turns a clicked carbon into the armed element in one undo step (%s)", async tool => {
    await mountGame(tool);
    const [first, second] = atoms();
    expect([first.element, second.element]).toEqual(["C", "C"]);
    await act(async () => elementButton("O").click());
    expect(pressed()).toEqual(["O"]);
    expect(elementButton("O").title).toBe("Click atoms to make them oxygen (Esc to stop)");
    expect(elementButton("C").title).toBe("Carbon (C)");

    await clickAtom(first.id);
    expect(atoms().map(atom => [atom.id, atom.element])).toEqual([[first.id, "O"], [second.id, "C"]]);
    expect(molecules()).toHaveLength(1);
    const bonds = molecules()[0].type === "molecule" ? molecules()[0].bonds : [];
    expect(bonds).toHaveLength(1);

    await command("edit.undo");
    expect(atoms().map(atom => atom.element)).toEqual(["C", "C"]);
    await command("edit.redo");
    expect(atoms().map(atom => atom.element)).toEqual(["O", "C"]);

    // The element stays armed: the next click makes the other end oxygen too.
    expect(pressed()).toEqual(["O"]);
    await clickAtom(second.id);
    expect(atoms().map(atom => atom.element)).toEqual(["O", "O"]);
    await command("edit.undo");
    expect(atoms().map(atom => atom.element)).toEqual(["O", "C"]);

    // Armed C changes a heteroatom back to carbon.
    await act(async () => elementButton("C").click());
    expect(pressed()).toEqual(["C"]);
    await clickAtom(first.id);
    expect(atoms().map(atom => atom.element)).toEqual(["C", "C"]);
    await command("edit.undo");
    expect(atoms().map(atom => atom.element)).toEqual(["O", "C"]);
  });

  it("leaves the eraser for the bond tool when an element is armed, so a click changes the atom", async () => {
    await mountGame("tool.eraser");
    expect(window.__CHEMDRAFT_AGENT__!.snapshot().activeToolCommandId).toBe("tool.eraser");
    const [first, second] = atoms();
    await act(async () => elementButton("O").click());
    expect(pressed()).toEqual(["O"]);
    expect(window.__CHEMDRAFT_AGENT__!.snapshot().activeToolCommandId).toBe("tool.bond");
    await clickAtom(first.id);
    expect(atoms().map(atom => [atom.id, atom.element])).toEqual([[first.id, "O"], [second.id, "C"]]);
  });

  it("sprouts a bond from a clicked oxygen while no element is armed", async () => {
    await mountGame("tool.bond");
    const oxygen = await makeFirstAtomOxygen();
    // Escape stops the element and leaves the bond tool in place.
    expect(window.__CHEMDRAFT_AGENT__!.snapshot().activeToolCommandId).toBe("tool.bond");
    await clickAtom(oxygen.id);
    expect(atoms()).toHaveLength(3);
    expect(atoms().find(atom => atom.id === oxygen.id)?.element).toBe("O");
  });

  it("sprouts a bond from a carbon by default", async () => {
    await mountGame("tool.bond");
    const [first, second] = atoms();
    await clickAtom(first.id);
    expect(atoms()).toHaveLength(3);
    await clickAtom(second.id);
    expect(atoms()).toHaveLength(4);
    expect(atoms().every(atom => atom.element === "C")).toBe(true);
  });

  it("keeps ordinary bond drawing on an atom that already has the armed element", async () => {
    await mountGame("tool.bond");
    await act(async () => elementButton("C").click());
    const [first] = atoms();
    await clickAtom(first.id);
    expect(atoms()).toHaveLength(3);
    expect(atoms().every(atom => atom.element === "C")).toBe(true);
  });

  it("disarms when the armed button is clicked again", async () => {
    await mountGame("tool.bond");
    await act(async () => elementButton("N").click());
    expect(pressed()).toEqual(["N"]);
    await act(async () => elementButton("N").click());
    expect(pressed()).toEqual([]);
    expect(elementButton("N").title).toBe("Nitrogen (N)");
    const [first] = atoms();
    await clickAtom(first.id);
    expect(atoms()).toHaveLength(3);
    expect(atoms().every(atom => atom.element === "C")).toBe(true);
  });

  it("disarms when a ChemDraft tool is chosen on the card", async () => {
    await mountGame("tool.bond");
    await act(async () => elementButton("O").click());
    const tool = toolCard().querySelector<HTMLButtonElement>('[data-command-id="tool.bond"]')!;
    expect(tool).toBeTruthy();
    await act(async () => tool.click());
    expect(pressed()).toEqual([]);
    const [first] = atoms();
    await clickAtom(first.id);
    expect(atoms()).toHaveLength(3);
    expect(atoms().every(atom => atom.element === "C")).toBe(true);
  });

  it("disarms on Clear and on a new puzzle", async () => {
    await mountGame("tool.bond");
    await act(async () => elementButton("O").click());
    await act(async () => clearButton().click());
    expect(pressed()).toEqual([]);

    await act(async () => elementButton("O").click());
    expect(pressed()).toEqual(["O"]);
    await clickNextProblem();
    expect(pressed()).toEqual([]);
  });

  it("refuses a dropped document instead of hiding the drawing behind a new tab", async () => {
    await mountGame("tool.bond");
    const before = molecules().map(molecule => molecule.id);
    const contents = createNativeSavePayload(createPhase4Document("Dropped")).contents;
    const bytes = new TextEncoder().encode(contents);
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: { files: [{ name: "butanone.chemdraft", size: bytes.length, arrayBuffer: async () => bytes.buffer }] }
    });
    await act(async () => container.querySelector(".canvas-region")!.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(molecules().map(molecule => molecule.id)).toEqual(before);
    expect(container.querySelector(".sm-editor-notice")?.textContent)
      .toBe("Couldn't open butanone.chemdraft: Spectrum Match keeps one drawing, so it opens no documents.");
  });

  it("drops a SMILES paste still being prepared when Next problem clears the drawing", async () => {
    await mountGame("tool.bond");
    let release!: () => void;
    pasteGate.wait = new Promise<void>(resolve => { release = resolve; });
    pasteGate.entered = 0;
    try {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", {
        value: { types: ["text/plain"], getData: (type: string) => type === "text/plain" ? "CC" : "" }
      });
      await act(async () => window.dispatchEvent(event));
      expect(event.defaultPrevented).toBe(true);
      await vi.waitFor(() => expect(pasteGate.entered).toBe(1));

      await clickNextProblem();
      expect(molecules()).toEqual([]);
      // Let the paste finish, with time for its depiction, verification and commit to run.
      await act(async () => {
        release();
        await new Promise(resolve => setTimeout(resolve, 1000));
      });
      expect(window.__CHEMDRAFT_AGENT__!.snapshot().document.pages[0].objects).toEqual([]);
    } finally {
      pasteGate.wait = undefined;
      release();
    }
  });

  it("clears the page in one undoable step without changing the puzzle", async () => {
    await mountGame();
    const position = () => container.querySelector(".sm-stepper-position")?.textContent;
    await vi.waitFor(() => expect(position()).toBe("Level 1 · 1 / 8"));
    const before = molecules();
    expect(before).toHaveLength(1);
    expect(clearButton().disabled).toBe(false);

    await act(async () => clearButton().click());
    expect(molecules()).toEqual([]);
    expect(clearButton().disabled).toBe(true);
    expect(position()).toBe("Level 1 · 1 / 8");

    await command("edit.undo");
    expect(molecules().map(molecule => molecule.id)).toEqual(before.map(molecule => molecule.id));
    expect(atoms()).toHaveLength(2);
    await command("edit.redo");
    expect(molecules()).toEqual([]);
  });
});
