/**
 * The options gear and its panel (#btn-options, #options-panel in markup.ts): a small non-modal dialog with How to
 * play (tutorial.ts opens the guide), the magnet field strength and the build area switch (options.ts holds and
 * stores the choices), Load structures.js (app.ts reads the file), the Problem Setter's link and the debug panel's
 * switch, which is not stored. Opening it moves
 * focus into it; the gear, or Escape wherever focus is, closes it (focus in it goes back to the gear), and a press
 * outside closes it. While focus is in it, no key press (a keyup does) and no copy, cut or paste reaches the game or
 * the drawing. It is placed clear of the spectrum: under the gear on a computer or tablet, full width under the
 * header on an upright phone, over the board on a sideways phone, and scrolls inside itself when the window is short:
 * a cue at its foot (#options-more) shows while there is more below, and a row reached with the keyboard is
 * scrolled into view, clear of that cue. Should the control that has focus be hidden or disabled while the panel is
 * open (the window changed size), the panel itself takes focus.
 */
import { BUILD_AREA_NARROW_REASON, isFieldMhz, type BuildAreaOffer } from "./options";

export type OptionsPanelLayout = "desktop" | "upright-phone" | "sideways-phone";

export interface PanelRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface OptionsPanelPlacement {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
}

/** The panel's width under the gear and over a sideways phone's board, its distance from the window's edges, and from what it sits under, CSS px. */
export const OPTIONS_PANEL_WIDTH = 300;
export const OPTIONS_PANEL_SIDEWAYS_WIDTH = 320;
const EDGE = 8;
const GAP = 4;
/** The least height it is given (its title and about one row), should the spectrum leave less. */
export const OPTIONS_PANEL_MIN_HEIGHT = 120;
/** The height the cue covers at the panel's foot, CSS px (#options-more and the panel's scroll padding, markup.ts). */
export const OPTIONS_MORE_HEIGHT = 36;

/**
 * Where the panel goes (viewport CSS px), above whatever is under it. It stays clear of the spectrum's box while
 * that leaves it OPTIONS_PANEL_MIN_HEIGHT; with less room it takes that height, or what is left above the
 * window's foot if less, and may then cover the top of the spectrum.
 */
export function optionsPanelPlacement(
  layout: OptionsPanelLayout, viewport: { width: number; height: number }, header: PanelRect, gear: PanelRect, spectrum: PanelRect | null
): OptionsPanelPlacement {
  const top = header.bottom + GAP;
  let left = EDGE;
  let width = Math.max(0, viewport.width - 2 * EDGE);
  if (layout === "desktop") {
    width = Math.min(OPTIONS_PANEL_WIDTH, width);
    left = Math.max(EDGE, Math.min(viewport.width - EDGE - width, gear.right - width));
  } else if (layout === "sideways-phone") {
    width = Math.min(OPTIONS_PANEL_SIDEWAYS_WIDTH, width, Math.max(0, (spectrum ? spectrum.left : viewport.width) - 2 * EDGE));
  }
  const windowRoom = Math.max(0, viewport.height - EDGE - top);
  const spectrumBelow = spectrum && spectrum.right > spectrum.left && spectrum.bottom > spectrum.top &&
    spectrum.left < left + width && spectrum.right > left && spectrum.bottom > top;
  const clearRoom = spectrumBelow ? Math.min(windowRoom, spectrum.top - GAP - top) : windowRoom;
  return { left, top, width, maxHeight: clearRoom >= OPTIONS_PANEL_MIN_HEIGHT ? clearRoom : Math.min(OPTIONS_PANEL_MIN_HEIGHT, windowRoom) };
}

export interface OptionsPanelHooks {
  fieldMhz(): number;
  /** Called as the slider moves, with a field isFieldMhz accepts. */
  onField(fieldMhz: number): void;
  buildArea(): boolean;
  onBuildArea(on: boolean): void;
  buildAreaOffer(): BuildAreaOffer;
  /** The name of the file whose problems are in play, null for the built-in ones. */
  loadedFile(): string | null;
  debug(): boolean;
  onDebug(on: boolean): void;
  layout(): OptionsPanelLayout;
  /** The spectrum panel the options panel keeps clear of. */
  spectrum(): HTMLElement | null;
  /** Whether it may open now: not while the splash screen or the tutorial is up. Always, if absent. */
  canOpen?(): boolean;
}

export interface OptionsPanel {
  readonly isOpen: boolean;
  open(): void;
  /** Close it; `restoreFocus` gives focus back to the gear (Escape, the gear), a press outside leaves it where it went. */
  close(restoreFocus?: boolean): void;
  /** Show the choices, the build area's offer and the loaded file as they are now, and place the panel again if it is open. */
  refresh(): void;
  /** Place the panel again if it is open: the spectrum or the header moved or changed size. */
  reposition(): void;
  dispose(): void;
}

const rectOf = (element: Element): PanelRect => {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  return { left, top, right, bottom };
};

export const fieldText = (fieldMhz: number) => `${fieldMhz} MHz`;

export function createOptionsPanel(doc: Document, hooks: OptionsPanelHooks): OptionsPanel {
  const win = doc.defaultView!;
  const get = <T extends HTMLElement>(id: string) => {
    const element = doc.getElementById(id);
    if (!element) throw new Error(`NMR Match page is missing #${id}`);
    return element as T;
  };
  const gear = get<HTMLButtonElement>("btn-options");
  const panel = get<HTMLElement>("options-panel");
  const slider = get<HTMLInputElement>("options-field");
  const fieldValue = get<HTMLElement>("options-field-value");
  const buildRow = get<HTMLElement>("options-build-row");
  const buildSwitch = get<HTMLButtonElement>("options-build");
  const buildNote = get<HTMLElement>("options-build-note");
  const loadedFile = get<HTMLElement>("options-loaded-file");
  const debugSwitch = get<HTMLButtonElement>("options-debug");
  const more = get<HTMLElement>("options-more");
  const header = gear.closest("header") ?? gear;
  buildNote.textContent = BUILD_AREA_NARROW_REASON;
  let isOpen = false;
  /** Whether the last key or press on the page was a key: only then does a focused row scroll into view here. */
  let byKeyboard = false;
  /** What in the panel has focus, or had it when it was last lost to nothing: a browser drops focus from a hidden control. */
  let focused: HTMLElement | null = null;

  const showField = (fieldMhz: number) => {
    slider.value = String(fieldMhz);
    slider.setAttribute("aria-valuetext", fieldText(fieldMhz));
    fieldValue.textContent = fieldText(fieldMhz);
  };
  const showBuildArea = () => {
    const offer = hooks.buildAreaOffer();
    buildRow.hidden = offer === "hidden";
    buildSwitch.disabled = offer !== "offered";
    buildSwitch.setAttribute("aria-checked", String(hooks.buildArea()));
    buildNote.hidden = offer !== "needs-wider-window";
    // The note describes the switch only while it is shown.
    buildSwitch.setAttribute("aria-describedby", buildNote.hidden ? "options-build-help" : "options-build-help options-build-note");
  };
  const showLoadedFile = () => {
    const name = hooks.loadedFile();
    loadedFile.hidden = name === null;
    loadedFile.textContent = name === null ? "" : `Loaded: ${name}`;
    // A long name is cut short with an ellipsis (markup.ts).
    loadedFile.title = name ?? "";
  };
  const showMore = () => {
    // A fraction of a pixel may be left at the end of a zoomed page.
    more.hidden = panel.scrollHeight - panel.clientHeight - panel.scrollTop <= 1;
  };
  /** Whether focus can stay on a control of the panel: neither disabled nor hidden, by an attribute or by a style rule. */
  const focusable = (control: HTMLElement) => {
    if (control.matches(":disabled")) return false;
    for (let element: HTMLElement | null = control; element && element !== panel; element = element.parentElement) {
      if (win.getComputedStyle(element).display === "none") return false;
    }
    return true;
  };
  const keepFocus = () => {
    const active = doc.activeElement;
    if (!focused || (active && active !== doc.body && active !== focused) || focusable(focused)) return;
    panel.focus({ preventScroll: true });
  };
  const place = () => {
    const spectrum = hooks.spectrum();
    const spectrumRect = spectrum && !spectrum.classList.contains("hidden") ? rectOf(spectrum) : null;
    const where = optionsPanelPlacement(hooks.layout(), { width: win.innerWidth, height: win.innerHeight }, rectOf(header), rectOf(gear), spectrumRect);
    Object.assign(panel.style, {
      left: `${where.left}px`, top: `${where.top}px`, right: "auto", width: `${where.width}px`, maxHeight: `${where.maxHeight}px`
    });
    showMore();
    keepFocus();
  };
  const refresh = () => {
    showField(hooks.fieldMhz());
    showBuildArea();
    showLoadedFile();
    debugSwitch.setAttribute("aria-checked", String(hooks.debug()));
    if (isOpen) place();
  };

  function open(): void {
    if (isOpen || hooks.canOpen?.() === false) return;
    isOpen = true;
    refresh();
    panel.hidden = false;
    gear.setAttribute("aria-expanded", "true");
    panel.scrollTop = 0;
    place();
    panel.focus();
  }

  function close(restoreFocus = false): void {
    if (!isOpen) return;
    isOpen = false;
    focused = null;
    panel.hidden = true;
    gear.setAttribute("aria-expanded", "false");
    if (restoreFocus) gear.focus();
  }

  const onGear = () => (isOpen ? close(true) : open());
  const onSlider = () => {
    const value = Number(slider.value);
    if (!isFieldMhz(value)) return;
    showField(value);
    hooks.onField(value);
  };
  const flip = (element: HTMLButtonElement, changed: (on: boolean) => void) => {
    if (element.disabled) return;
    const next = element.getAttribute("aria-checked") !== "true";
    element.setAttribute("aria-checked", String(next));
    changed(next);
  };
  const onBuildSwitch = () => flip(buildSwitch, hooks.onBuildArea);
  const onDebugSwitch = () => flip(debugSwitch, hooks.onDebug);
  // A row reached with the keyboard is shown whole, its help text too, above the cue; a row taller than that room
  // shows the control itself. Not for a press, whose click must land where it was made.
  const onFocusIn = (event: FocusEvent) => {
    const control = event.target as HTMLElement;
    if (!byKeyboard || control === panel) return;
    const view = panel.getBoundingClientRect();
    const room = panel.clientHeight - OPTIONS_MORE_HEIGHT;
    const row = (control.closest(".options-row") ?? control).getBoundingClientRect();
    const shown = row.height <= room ? row : control.getBoundingClientRect();
    if (shown.top < view.top) panel.scrollTop -= view.top - shown.top;
    else if (shown.bottom > view.top + room) panel.scrollTop += shown.bottom - view.top - room;
    showMore();
  };
  const inPanel = (node: EventTarget | null) => node instanceof win.Node && panel.contains(node);
  const onAnyFocusIn = (event: FocusEvent) => {
    focused = isOpen && inPanel(event.target) ? event.target as HTMLElement : null;
  };
  // Registered before the game's key listeners (app.ts creates the panel first): a keydown or keypress whose target
  // is in the panel reaches none of them; a keyup does, so a key held down in the drawing (Shift) is let go there.
  // Its default action (moving the slider, pressing a button) still happens. Escape closes it wherever focus is,
  // before the game sees the key, unless a dialog drawn above it (the peak explanation, whose listener runs first)
  // has already taken that Escape.
  const onKeydown = (event: KeyboardEvent) => {
    byKeyboard = true;
    if (!isOpen) return;
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      event.stopImmediatePropagation();
      close(inPanel(event.target) || event.target === gear);
      return;
    }
    if (inPanel(event.target)) event.stopImmediatePropagation();
  };
  const onOtherKey = (event: KeyboardEvent) => {
    if (isOpen && inPanel(event.target)) event.stopImmediatePropagation();
  };
  // The drawing listens for copy, cut and paste on the window. One aimed at the panel (focus or the selection in
  // it) reaches no other listener; its default action is left alone, so selected text of the panel still copies.
  const onClipboard = (event: Event) => {
    if (isOpen && (inPanel(event.target) || inPanel(doc.activeElement))) event.stopImmediatePropagation();
  };
  const CLIPBOARD_EVENTS = ["copy", "cut", "paste", "beforecopy", "beforecut", "beforepaste"];
  const onPointerDown = (event: PointerEvent) => {
    byKeyboard = false;
    const target = event.target as Node | null;
    if (isOpen && target && !panel.contains(target) && !gear.contains(target)) close(false);
  };

  gear.addEventListener("click", onGear);
  slider.addEventListener("input", onSlider);
  slider.addEventListener("change", onSlider);
  buildSwitch.addEventListener("click", onBuildSwitch);
  debugSwitch.addEventListener("click", onDebugSwitch);
  panel.addEventListener("scroll", showMore, { passive: true });
  panel.addEventListener("focusin", onFocusIn);
  // Text that wraps anew (a font arriving, a text zoom) changes what is below without moving the panel.
  const ResizeObserverClass = (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  const rows = ResizeObserverClass ? new ResizeObserverClass(showMore) : null;
  for (const row of panel.querySelectorAll(".options-row")) rows?.observe(row);
  win.addEventListener("keydown", onKeydown, true);
  win.addEventListener("keypress", onOtherKey, true);
  for (const type of CLIPBOARD_EVENTS) win.addEventListener(type, onClipboard, true);
  doc.addEventListener("pointerdown", onPointerDown, true);
  doc.addEventListener("focusin", onAnyFocusIn, true);
  refresh();

  return {
    get isOpen() { return isOpen; },
    open,
    close,
    refresh,
    reposition() {
      if (isOpen) place();
    },
    dispose() {
      gear.removeEventListener("click", onGear);
      slider.removeEventListener("input", onSlider);
      slider.removeEventListener("change", onSlider);
      buildSwitch.removeEventListener("click", onBuildSwitch);
      debugSwitch.removeEventListener("click", onDebugSwitch);
      panel.removeEventListener("scroll", showMore);
      panel.removeEventListener("focusin", onFocusIn);
      rows?.disconnect();
      win.removeEventListener("keydown", onKeydown, true);
      win.removeEventListener("keypress", onOtherKey, true);
      for (const type of CLIPBOARD_EVENTS) win.removeEventListener(type, onClipboard, true);
      doc.removeEventListener("pointerdown", onPointerDown, true);
      doc.removeEventListener("focusin", onAnyFocusIn, true);
    }
  };
}
