import { detectShortcutPlatform, type ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { defaultHoverHotkeyCommand } from "../../keybindingScheme";
import { MARK_TOOL_KEYS } from "./drawSurface";
import { createTutorialDemo, createTutorialDemoToggle, type TutorialDemoId } from "./tutorialDemos";
import { hasCoarsePrimaryPointer, isPhoneSize } from "./phoneLayout";

export const TUTORIAL_SEEN_KEY = "spectrumMatch.tutorialSeen.v1";

export type TutorialMode = "draw" | "fragments";

/**
 * The steps that point at one mode's toolbar show that mode's page (app.ts). Only shown: the game's mode, its
 * drawing, its Fragments structure and its score stay as they are, and `preview(null)` shows the game's own
 * mode again. A mode the student picks while the guide is open becomes the game's mode, so it is what stays.
 */
export interface TutorialModeHook {
  preview(mode: TutorialMode | null): void;
  /** Whether the Fragments board on screen has the build area (read after the step's preview is set up). */
  buildArea?(): boolean;
}

/** The Fragments step on today's board, and on a board with the build area. */
export const FRAGMENTS_STEP_TEXT = "In Fragments, any piece joins any other: click a red circled bond end, then a red circled bond end on the piece you want to attach (or another one on the same piece to close a ring). The highlighted piece is a good place to start, but any two pieces can be joined. Dragging only moves a piece. The green spectrum shows the piece you last joined, broke, dragged or tapped. Click Break a Bond, then a joined bond, to split a piece in two; Undo and Reset are next to it.";
export const BUILD_AREA_STEP_TEXT = "In Fragments, you build in the build area: click a red circled bond end on the piece in the build area, then one on a fragment to add it (or two on the build piece to close a ring). Dragging only moves a piece. The green spectrum always shows the piece in the build area. Click Break a Bond, then a joined bond, to split it: the part without the starting piece goes back to the fragments. Undo and Reset are next to it.";

export function createTutorial(
  doc: Document, onChange: (open: boolean) => void, platform: ShortcutPlatform = detectShortcutPlatform(), modes?: TutorialModeHook
) {
  const win = doc.defaultView!;
  const coarse = () => hasCoarsePrimaryPointer(win);
  // A touch player taps; the words "click" and "Click" become "tap" and "Tap".
  const touchWords = (text: string) => coarse() ? text.replace(/\bClick\b/g, "Tap").replace(/\bclick\b/g, "tap") : text;
  const get = <T extends HTMLElement>(id: string) => doc.getElementById(id) as T;
  const overlay = get<HTMLElement>("tutorial-overlay");
  const dialog = get<HTMLElement>("tutorial-dialog");
  const content = get<HTMLElement>("tutorial-content");
  const ring = get<HTMLElement>("tutorial-ring");
  const back = get<HTMLButtonElement>("tutorial-back");
  const next = get<HTMLButtonElement>("tutorial-next");
  const skip = get<HTMLButtonElement>("tutorial-skip");
  const openButton = get<HTMLButtonElement>("btn-how-to-play");
  // The options gear: How to play is in its panel, which is closed while the guide is open.
  const gear = get<HTMLButtonElement>("btn-options");
  // `mode`: the step points at an element only that mode shows, so the game shows that mode's page for the step.
  const steps: { text: string | (() => string); target: string; demo?: TutorialDemoId; mode?: TutorialMode }[] = [
    { text: () => `${isPhoneSize(win.innerWidth, win.innerHeight)
      ? "The blue target and green prediction share one spectrum axis; the prediction updates as you build."
      : "The blue spectrum on top is the target; the green spectrum below updates as you build."
    } Use the formula and Atoms remaining box to build a matching molecule. Carbons and other atoms get hydrogens automatically, and Atoms remaining counts them too: ‘Used too much H (+2)’ means your structure has more H than the formula, usually because it has too few bonds or rings (for example, a missing double bond).`, target: "spectrum-panel" },
    { text: "Choose Draw or Fragments using the toggle at the top of the canvas. Switching from Fragments to an empty Draw canvas brings your Fragments structure along; otherwise each mode keeps its own work.", target: "mode-switch" },
    { text: () => coarse()
      ? "Tap empty canvas to draw a C-C bond; tap an atom to add a bonded carbon. Select the single bond tool first. To add an oxygen, tap an atom to add a carbon, then pick O in the toolbar and tap the new end atom. An element changes the atom you tap; it does not add one. With the single bond tool, tap a bond itself to cycle single → double → triple, making C=O or C=C."
      : "Click empty canvas to draw a C-C bond; click an atom to add a bonded carbon. In Draw, select the single bond tool first. To add an oxygen, first click an atom to add a carbon, then point at the new end atom and press lowercase o to change it to O. A letter changes the atom you point at; it does not add one. With the single bond tool, click a bond itself to cycle single → double → triple, making C=O or C=C.", target: "draw-toolbar", demo: "draw", mode: "draw" },
    { text: () => coarse()
      ? "To make the ketone C-C(=O)-C, select the single bond tool and tap empty canvas. Tap the right carbon to add another, then tap the middle carbon to add a branch. Pick O and tap the branch end, then pick the single bond tool and tap the C-O bond to make it double."
      : "To make the ketone C-C(=O)-C, select the single bond tool and click empty canvas. Click the right carbon to add another, then click the middle carbon to add a branch. Point at the branch end and press o, then click the C-O bond to make it double.", target: "draw-toolbar", demo: "ketone", mode: "draw" },
    { text: () => coarse()
      ? "Pick N, Cl, F or Br and tap an atom to change it; the element stays selected until you pick another tool or press Clear. The hexagon places benzene, the eraser removes an atom or bond, and the curved arrow undoes."
      : `Point at an atom and press n, l (Cl), f or b (Br) to change it; toolbar elements relabel the atom you click and stay selected until you pick another tool, press Clear, or press Escape. The hexagon places benzene, the eraser (or e) removes an atom or bond, and ${platform === "macos" ? "Cmd+Z" : "Ctrl+Z"} undoes.`, target: "draw-toolbar", demo: "elements", mode: "draw" },
    { text: () => touchWords(modes?.buildArea?.() ? BUILD_AREA_STEP_TEXT : FRAGMENTS_STEP_TEXT), target: "fragment-toolbar", demo: "fragments", mode: "fragments" },
    { text: () => touchWords("When your structure matches, a Congratulations card appears with points and peak assignments. Click a lettered peak to see why it appears there."), target: "spectrum-panel" },
    { text: "The header checkbox turns the timer on or off. Before time runs out, a solve earns 500 base points plus a speed bonus of up to 500, proportional to time left. During Grace, after Time's Up, or with the timer off, a solve earns 500 points; each problem scores once per session.", target: "timer-pill" },
    { text: "Use the < and > arrows next to Problem to skip puzzles. The level menu changes level. The ¹H | ¹³C toggle in the spectrum header switches both spectra between ¹H and proton-decoupled ¹³C NMR. To reopen this guide, open Options (the gear) and choose How to play.", target: "problem-counter" }
  ];
  // The mini-demo for cards 3-6 lives in a container of its own after the card text. It is a
  // picture only (see tutorialDemos.ts); the card text stays the accessible description. An
  // animated demo has a small Pause/Play button beside it.
  const demoBox = doc.createElement("div");
  demoBox.id = "tutorial-demo";
  demoBox.style.cssText = "display:flex;align-items:flex-start;gap:6px;margin:12px 0 0;max-height:min(130px,22vh);overflow:hidden;";
  let demoKey = "";
  let demoToggle: HTMLButtonElement | undefined;
  // A press of Pause holds for later demos too, until the player presses Play.
  let demoPaused = false;
  const MOTION_QUERY = "(prefers-reduced-motion: reduce)";
  const reducedMotion = () => {
    try { return !!win.matchMedia?.(MOTION_QUERY).matches; } catch { return false; }
  };
  // While a demo is shown, follow live changes to the reduced-motion setting.
  let motionQuery: MediaQueryList | undefined;
  const motionChanged = () => { if (opened && steps[step].demo) renderDemo(); };
  function watchMotion() {
    unwatchMotion();
    try { motionQuery = win.matchMedia?.(MOTION_QUERY); } catch { motionQuery = undefined; }
    if (!motionQuery) return;
    if (typeof motionQuery.addEventListener === "function") motionQuery.addEventListener("change", motionChanged);
    else motionQuery.addListener?.(motionChanged);
  }
  function unwatchMotion() {
    const query = motionQuery;
    motionQuery = undefined;
    if (!query) return;
    if (typeof query.removeEventListener === "function") query.removeEventListener("change", motionChanged);
    else query.removeListener?.(motionChanged);
  }
  function clearDemo() {
    unwatchMotion();
    demoBox.replaceChildren();
    demoBox.remove();
    demoKey = "";
    demoToggle = undefined;
  }
  function renderDemo() {
    const id = steps[step].demo;
    if (!id) { clearDemo(); return; }
    const reduced = reducedMotion();
    const key = `${step}:${reduced}:${coarse()}`;
    // A resize re-renders the card; keep the running demo rather than restarting its loop.
    if (key === demoKey && demoBox.isConnected) return;
    const stepChanged = !demoKey.startsWith(`${step}:`) || !demoBox.isConnected;
    const hadFocus = demoBox.contains(doc.activeElement);
    demoKey = key;
    const svg = createTutorialDemo(doc, id, { platform, reducedMotion: reduced, coarsePointer: coarse() });
    svg.style.flex = "1 1 0";
    svg.style.minWidth = "0";
    demoToggle = reduced ? undefined : createTutorialDemoToggle(doc, svg, demoPaused, paused => { demoPaused = paused; });
    demoBox.replaceChildren(svg, ...(demoToggle ? [demoToggle] : []));
    if (!demoBox.isConnected) content.after(demoBox);
    if (stepChanged) watchMotion();
    // A live switch to reduced motion removes the button; keep focus inside the dialog.
    if (hadFocus) (demoToggle ?? dialog).focus();
  }
  let step = 0;
  let opened = false;
  // The step whose mode was last shown: a re-render of the same step (a resize) never shows it again, so a mode
  // the student picked on this step stays shown.
  let modeStep = -1;
  function showStepMode() {
    if (modeStep === step) return;
    modeStep = step;
    modes?.preview(steps[step].mode ?? null);
  }
  function endModePreview() {
    if (modeStep === -1) return;
    modeStep = -1;
    modes?.preview(null);
  }
  function render() {
    showStepMode();
    get("tutorial-counter").textContent = `Step ${step + 1} of ${steps.length}`;
    const stepText = steps[step].text;
    content.textContent = typeof stepText === "function" ? stepText() : stepText;
    renderDemo();
    back.disabled = step === 0;
    next.textContent = step === steps.length - 1 ? "Start playing" : "Next";
    ring.hidden = true;
    const target = doc.getElementById(steps[step].target);
    if (!target || target.closest(".hidden")) return;
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || rect.right <= 0 || rect.bottom <= 0 || rect.left >= win.innerWidth || rect.top >= win.innerHeight) return;
    Object.assign(ring.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    ring.hidden = false;
  }
  function open() {
    if (opened) return;
    opened = true;
    step = 0;
    overlay.hidden = false;
    dialog.hidden = false;
    onChange(true);
    render();
    dialog.focus();
  }
  function close() {
    if (!opened) return;
    opened = false;
    overlay.hidden = true;
    dialog.hidden = true;
    clearDemo();
    endModePreview();
    try { win.localStorage.setItem(TUTORIAL_SEEN_KEY, "1"); } catch { /* Storage may be unavailable. */ }
    onChange(false);
    gear.focus();
  }
  function showFirstRun() {
    let seen = false;
    try { seen = !!win.localStorage.getItem(TUTORIAL_SEEN_KEY); } catch { /* Show the guide if storage is unavailable. */ }
    if (!seen) open();
  }
  const previous = () => { if (step > 0) { step--; render(); } };
  const advance = () => { if (step === steps.length - 1) close(); else { step++; render(); } };
  const keydown = (event: KeyboardEvent) => {
    if (!opened) return;
    const modified = event.ctrlKey || event.metaKey || event.altKey;
    const history = (event.ctrlKey || event.metaKey) && !event.altKey && ["z", "y"].includes(event.key.toLowerCase());
    const drawingKey = !modified && (Object.hasOwn(MARK_TOOL_KEYS, event.key) ||
      !!defaultHoverHotkeyCommand("atom", event.key) || !!defaultHoverHotkeyCommand("bond", event.key) ||
      event.key === "Delete" || event.key === "Backspace");
    if (history || drawingKey || event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    if (event.key === "Escape") { close(); return; }
    if (event.key === "Tab") {
      const buttons = [demoToggle, back, skip, next].filter((button): button is HTMLButtonElement => !!button && button.isConnected && !button.disabled);
      const index = buttons.indexOf(doc.activeElement as HTMLButtonElement);
      if (index === -1 || (event.shiftKey && index === 0) || (!event.shiftKey && index === buttons.length - 1)) {
        event.preventDefault();
        buttons[event.shiftKey ? buttons.length - 1 : 0].focus();
      }
    }
  };
  openButton.addEventListener("click", open);
  back.addEventListener("click", previous);
  next.addEventListener("click", advance);
  skip.addEventListener("click", close);
  win.addEventListener("keydown", keydown, true);
  const resize = () => { if (opened) render(); };
  win.addEventListener("resize", resize);
  // The page changed what a step describes (the Fragments board switched): the open step is shown again.
  const refresh = () => { if (opened) render(); };
  return { showFirstRun, refresh, dispose() {
    openButton.removeEventListener("click", open);
    back.removeEventListener("click", previous);
    next.removeEventListener("click", advance);
    skip.removeEventListener("click", close);
    win.removeEventListener("keydown", keydown, true);
    win.removeEventListener("resize", resize);
    clearDemo();
  } };
}
