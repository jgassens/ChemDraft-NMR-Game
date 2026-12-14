// @vitest-environment jsdom
/**
 * Draw mode on ChemDraft's canvas, as far as Mark's page is concerned: it reads and scores committed edits
 * only, his toolbar shows the editor's real tool, each problem starts a fresh history, Clear is offered only
 * with something to clear, no hidden ChemDraft control takes focus, double bonds keep their default line,
 * the page calls preventDefault on the browser's tab, window and reload chords, and the clipboard never
 * reaches the page's hidden parts.
 */
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TUTORIAL_SEEN_KEY } from "./tutorial";
import * as OCL from "openchemlib";
import type { MoleculeObject } from "@chemdraft/chem-core";
import { renderedDoubleBondSide } from "@chemdraft/layout-engine";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { markEditorBridge } from "./editorBridge";
import { readDrawing, type Point } from "./molecule";
import {
  activeTool, click, drag, hover, key, molecules, mountCanvasGame, text, toolbar, typeKeys, typeLabel, useCanvasTestEnvironment
} from "./testCanvas";

vi.hoisted(() => vi.stubEnv("CHEMDRAFT_TOOLBAR_PROFILE", "molecule-drawing"));
vi.mock("@scena/react-ruler", () => ({ default: () => null }));

useCanvasTestEnvironment();
beforeEach(() => window.localStorage.setItem(TUTORIAL_SEEN_KEY, "1"));

const sameAs = (smiles: string) => readDrawing(markEditorBridge.editor!.document).molecule.getIDCode() === OCL.Molecule.fromSmiles(smiles).getIDCode();
const pressed = () => [...document.querySelectorAll<HTMLElement>("#draw-toolbar .tool-btn[aria-pressed='true']")].map(button => button.dataset.tool);
const score = () => Number(text("score-display")?.replace(/,/g, ""));
const atom = (molecule: MoleculeObject, id: string) => molecule.atoms.find(candidate => candidate.id === id)!;
const midpoint = (molecule: MoleculeObject, a: string, b: string): Point => {
  const from = atom(molecule, a);
  const to = atom(molecule, b);
  return { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
};
const bondBetween = (molecule: MoleculeObject, a: string, b: string) =>
  molecule.bonds.find(bond => [bond.fromAtomId, bond.toAtomId].sort().join() === [a, b].sort().join())!;

/** 2-methylbut-1-ene drawn with the bond tool and Mark's double bond button: its CH2= is the terminal atom returned. */
async function methylbutene(): Promise<{ centre: string; terminal: string }> {
  await click({ x: 250, y: 250 });
  const ids = () => molecules()[0].atoms.map(candidate => candidate.id);
  const [a0, a1] = ids();
  await click(atom(molecules()[0], a1), molecules()[0].id);
  const a2 = ids().find(id => id !== a0 && id !== a1)!;
  await click(atom(molecules()[0], a1), molecules()[0].id);
  const a3 = ids().find(id => ![a0, a1, a2].includes(id))!;
  await click(atom(molecules()[0], a2), molecules()[0].id);
  expect(molecules()[0].atoms).toHaveLength(5);
  await toolbar("bond-2");
  await click(midpoint(molecules()[0], a1, a3), molecules()[0].id);
  expect(sameAs("CCC(C)=C")).toBe(true);
  await toolbar("bond-1");
  return { centre: a1, terminal: a3 };
}

describe("Mark's page reads committed edits only", () => {
  it("never scores a label being typed: O typed on 2-Butanone's alkene, then Escape, gives no points and no match", async () => {
    const { game } = await mountCanvasGame();
    await act(async () => game.loadProblem(2, 0));
    expect(text("problem-hint-label")).toBe("Target: Simple Ketone (IHD = 1)");
    const { centre, terminal } = await methylbutene();
    const [before] = molecules();
    const bondBefore = bondBetween(before, centre, terminal);
    expect(bondBefore.display?.doubleBondSide).toMatch(/^(left|right)$/);

    await hover({ x: 600, y: 600 });
    await key("t");
    expect(activeTool()).toBe("tool.text");
    await click(atom(before, terminal), before.id);
    expect(document.activeElement?.getAttribute("data-atom-label-editor")).toBe("true");
    await typeKeys("O");
    // The label is being typed (the editor's own document holds the draft, 2-butanone); the page has not read it.
    expect((document.activeElement as HTMLInputElement).value).toBe("O");
    expect(text("match-text")).not.toBe("Matched!");
    expect(score()).toBe(0);
    expect(text("drawn-formula")).toBe("C5H10");
    expect(atom(molecules()[0], terminal).element).toBe("C");

    await key("Escape");
    const [after] = molecules();
    expect(atom(after, terminal).element).toBe("C");
    // Escape puts the bond back exactly, its drawn side included.
    expect(bondBetween(after, centre, terminal)).toEqual(bondBefore);
    expect(text("match-text")).not.toBe("Matched!");
    expect(score()).toBe(0);
    expect(document.getElementById("congrats-overlay")!.classList.contains("hidden")).toBe(true);

    // Committed, the same label solves the puzzle, and the ketone's C=O is drawn centred.
    await click(atom(after, terminal), after.id);
    await typeLabel("O");
    expect(sameAs("CCC(C)=O")).toBe(true);
    expect(text("match-text")).toBe("Matched!");
    expect(score()).toBeGreaterThan(0);
    const [ketone] = molecules();
    expect(renderedDoubleBondSide(ketone, bondBetween(ketone, centre, terminal))).toBe("center");
  });

  it("never publishes the last preview of a closing draft: O typed on 2-Butanone's alkene, deleted, then Enter", async () => {
    const { game } = await mountCanvasGame();
    await act(async () => game.loadProblem(2, 0));
    const { terminal } = await methylbutene();
    const [before] = molecules();
    // Every document the page is handed from here on, as the page would read it.
    const ketone = OCL.Molecule.fromSmiles("CCC(C)=O").getIDCode();
    const seen: string[] = [];
    const unsubscribe = markEditorBridge.subscribe(() => {
      const published = markEditorBridge.editor?.document;
      if (published) seen.push(readDrawing(published).molecule.getIDCode());
    });
    try {
      await hover({ x: 600, y: 600 });
      await key("t");
      await click(atom(before, terminal), before.id);
      await typeKeys("O");
      // Backspace: the field is emptied as a keyboard would empty it.
      const field = document.activeElement as HTMLInputElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "");
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await key("Enter");
    } finally {
      unsubscribe();
    }
    expect(atom(molecules()[0], terminal).element).toBe("C");
    expect(sameAs("CCC(C)=C")).toBe(true);
    expect(seen).not.toContain(ketone);
    expect(text("match-text")).not.toBe("Matched!");
    expect(score()).toBe(0);
    expect(document.getElementById("congrats-overlay")!.classList.contains("hidden")).toBe(true);
  });

  it("never moves a double bond's second line: no side preview, and 2, the double bond button and a drag across it leave it as drawn", async () => {
    await mountCanvasGame();
    const { centre, terminal } = await methylbutene();
    let [molecule] = molecules();
    const drawn = bondBetween(molecule, centre, terminal);
    expect(drawn.display?.doubleBondSide).toMatch(/^(left|right)$/);
    const point = midpoint(molecule, centre, terminal);
    const unchanged = (label: string) => {
      expect(sameAs("CCC(C)=C"), label).toBe(true);
      expect(bondBetween(molecules()[0], centre, terminal), label).toEqual(drawn);
    };
    // The bond tool's hover shows no side the line could be moved to.
    await hover(point, molecule.id);
    expect(document.querySelector("#draw-editor [data-double-bond-preview-bond-id]")).toBeNull();
    // Over the bond, 2 is Mark's Double Bond key here (it selects the tool and edits nothing).
    for (let press = 0; press < 3; press++) {
      await toolbar("bond-1");
      await hover(point, molecule.id);
      await key("2");
      expect(activeTool()).toBe("tool.doubleBond");
      unchanged(`2 key, press ${press + 1}`);
    }
    await toolbar("bond-2");
    for (let press = 0; press < 3; press++) {
      await click(point, molecule.id);
      unchanged(`double bond button, click ${press + 1}`);
    }
    await toolbar("bond-1");
    [molecule] = molecules();
    const from = atom(molecule, centre), to = atom(molecule, terminal);
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const across = { x: point.x - (to.y - from.y) / length * 20, y: point.y + (to.x - from.x) / length * 20 };
    await drag(point, across, { from: molecule.id });
    unchanged("drag across the bond");
  });

  it("draws the ketone's C=O centred from the C=C drawn first, through undo and redo", async () => {
    await mountCanvasGame();
    const { centre, terminal } = await methylbutene();
    const sideNow = () => {
      const [molecule] = molecules();
      return renderedDoubleBondSide(molecule, bondBetween(molecule, centre, terminal));
    };
    const alkeneSide = sideNow();
    expect(alkeneSide).toMatch(/^(left|right)$/);
    await hover(atom(molecules()[0], terminal), molecules()[0].id);
    await key("o");
    expect(sameAs("CCC(C)=O")).toBe(true);
    expect(sideNow()).toBe("center");
    await hover({ x: 600, y: 600 });
    await key("z", { metaKey: true });
    expect(sameAs("CCC(C)=C")).toBe(true);
    expect(sideNow()).toBe(alkeneSide);
    await key("z", { metaKey: true, shiftKey: true });
    expect(sameAs("CCC(C)=O")).toBe(true);
    expect(sideNow()).toBe("center");
  });
});

describe("Mark's toolbar follows ChemDraft", () => {
  it("shows the editor's tool, not a stale element: Oxygen armed, then T for Text", async () => {
    await mountCanvasGame();
    await toolbar("atom-O");
    expect(pressed()).toEqual(["atom-O"]);
    await hover({ x: 600, y: 600 });
    await key("t");
    expect(activeTool()).toBe("tool.text");
    expect(pressed()).toEqual([]);
    // The element stays armed in the editor; back on a bond tool (ChemDraft's own key) it shows again.
    expect(markEditorBridge.elementBar!.element).toBe("O");
    await hover({ x: 600, y: 600 });
    await key("x");
    expect(activeTool()).toBe("tool.bond");
    expect(pressed()).toEqual(["atom-O"]);
    // Mark's bond button: the bond tool, the element disarmed.
    await toolbar("bond-1");
    expect(pressed()).toEqual(["bond-1"]);
    expect(markEditorBridge.elementBar!.element).toBeNull();
  });

  it("offers Clear only with a drawing to clear", async () => {
    await mountCanvasGame();
    const clear = document.getElementById("btn-clear") as HTMLButtonElement;
    expect(clear.disabled).toBe(true);
    await click({ x: 250, y: 250 });
    expect(clear.disabled).toBe(false);
    await toolbar("btn-clear");
    expect(molecules()).toHaveLength(0);
    expect(clear.disabled).toBe(true);
    await toolbar("btn-undo");
    expect(molecules()).toHaveLength(1);
    expect(clear.disabled).toBe(false);
  });

  it("starts each problem on a fresh history: Undo never brings back the previous problem's drawing", async () => {
    const { game } = await mountCanvasGame();
    await click({ x: 250, y: 250 });
    await click(molecules()[0].atoms[1], molecules()[0].id);
    expect(molecules()).toHaveLength(1);
    await act(async () => document.getElementById("btn-next-problem")!.click());
    expect(text("problem-counter")).toBe("Problem 2 / 12");
    expect(molecules()).toHaveLength(0);
    await toolbar("btn-undo");
    expect(molecules()).toHaveLength(0);
    await key("z", { metaKey: true });
    expect(molecules()).toHaveLength(0);
    expect(document.querySelector("#draw-editor main")!.getAttribute("data-can-undo")).toBe("false");
    // Edits on the new problem undo as usual.
    await click({ x: 250, y: 250 });
    await toolbar("btn-undo");
    expect(molecules()).toHaveLength(0);
    await act(async () => game.loadProblem(0, 0));
    await toolbar("btn-undo");
    expect(molecules()).toHaveLength(0);
  });
});

/** Elements Tab reaches, in order: focusable, enabled, shown (no display:none, visibility:hidden or .hidden), not inert. */
function tabOrder(): HTMLElement[] {
  const selector = "a[href], button, input, select, textarea, iframe, summary, [tabindex], [contenteditable='true']";
  const reachable = [...document.querySelectorAll<HTMLElement>(selector)].filter(element => {
    if (element.tabIndex < 0 || (element as HTMLButtonElement).disabled || (element as HTMLInputElement).type === "hidden") return false;
    if (element.closest("[inert]")) return false;
    for (let node: HTMLElement | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || node.classList.contains("hidden")) return false;
    }
    return true;
  });
  const positive = reachable.filter(element => element.tabIndex > 0).sort((a, b) => a.tabIndex - b.tabIndex);
  return [...positive, ...reachable.filter(element => element.tabIndex === 0)];
}

/** Walk the page with Tab: focus lands on each reachable element in turn; none is a hidden ChemDraft control. */
function tabWalk(): string[] {
  const visited: string[] = [];
  for (const element of tabOrder()) {
    element.focus();
    expect(document.activeElement).toBe(element);
    const label = `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""} ${element.getAttribute("aria-label") ?? element.getAttribute("title") ?? ""}`.trim();
    expect(element.closest("#draw-editor"), `Tab reached ${label} inside ChemDraft's editor`).toBeNull();
    visited.push(label);
  }
  return visited;
}

describe("ChemDraft's hidden controls are out of reach", () => {
  it("Tab never lands on the editor's file inputs or any other hidden ChemDraft control, in either mode", async () => {
    const { game } = await mountCanvasGame();
    expect(document.querySelectorAll("#draw-editor input[type='file']")).toHaveLength(0);
    const drawMode = tabWalk();
    expect(drawMode.some(label => label.includes("Single Bond"))).toBe(true);
    await act(async () => game.setMode("fragments"));
    expect(document.getElementById("draw-editor")!.hasAttribute("inert")).toBe(true);
    tabWalk();
    await act(async () => game.setMode("draw"));
    expect(document.getElementById("draw-editor")!.hasAttribute("inert")).toBe(false);
  });
});

const CHORDS: Record<"macos" | "windows", KeyboardEventInit[]> = {
  macos: [
    { key: "w", metaKey: true }, { key: "W", metaKey: true, shiftKey: true },
    { key: "r", metaKey: true }, { key: "R", metaKey: true, shiftKey: true }
  ],
  windows: [
    { key: "w", ctrlKey: true }, { key: "W", ctrlKey: true, shiftKey: true }, { key: "F4", ctrlKey: true },
    { key: "r", ctrlKey: true }, { key: "R", ctrlKey: true, shiftKey: true }, { key: "F5" }
  ]
};

describe.each(["macos", "windows"] as const)("the game's browser guard (%s)", platform => {
  // preventDefault on the close chords is all a page can do; browsers close anyway (mark/app.ts then asks
  // first through beforeunload, tested in app.dom.test.ts). Reload is really cancelled.
  it("calls preventDefault on the close-tab, close-window and reload chords, in Draw and Fragments mode, and keeps the drawing", async () => {
    const { game } = await mountCanvasGame({ shortcutPlatform: platform as ShortcutPlatform });
    await click({ x: 250, y: 250 });
    for (const mode of ["draw", "fragments"] as const) {
      await act(async () => game.setMode(mode));
      for (const chord of CHORDS[platform]) {
        const event = await key(chord.key!, chord);
        expect(event.defaultPrevented, `${mode} ${JSON.stringify(chord)}`).toBe(true);
      }
    }
    await act(async () => game.setMode("draw"));
    expect(molecules()).toHaveLength(1);
    // Ordinary editing keys still reach ChemDraft: undo with the platform's own modifier.
    await key("z", platform === "macos" ? { metaKey: true } : { ctrlKey: true });
    expect(molecules()).toHaveLength(0);
  });
});

function clipboardEvent(type: "copy" | "cut" | "paste", text = "CCO"): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { types: ["text/plain"], getData: (format: string) => (format === "text/plain" ? text : ""), setData: () => undefined }
  });
  return event;
}

describe("the clipboard in Fragments mode", () => {
  it("never reaches the hidden editor: copy, cut and paste stop at the page, and the drawing is unchanged", async () => {
    const { game } = await mountCanvasGame();
    await click({ x: 250, y: 250 });
    const reached = vi.fn();
    for (const type of ["copy", "cut", "paste"]) window.addEventListener(type, reached);
    try {
      await act(async () => game.setMode("fragments"));
      const before = markEditorBridge.editor!.document;
      for (const type of ["copy", "cut", "paste"] as const) {
        await act(async () => { document.body.dispatchEvent(clipboardEvent(type)); });
        await act(async () => { await Promise.resolve(); });
      }
      expect(reached).not.toHaveBeenCalled();
      expect(markEditorBridge.editor!.document).toBe(before);
      // In Draw mode the same events are ChemDraft's again.
      await act(async () => game.setMode("draw"));
      await act(async () => { document.body.dispatchEvent(clipboardEvent("paste")); });
      expect(reached).toHaveBeenCalled();
    } finally {
      for (const type of ["copy", "cut", "paste"]) window.removeEventListener(type, reached);
    }
  });
});
