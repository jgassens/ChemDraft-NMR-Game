/**
 * The options gear and its panel (#btn-options, #options-panel in markup.ts): a small non-modal dialog with the
 * magnet field strength and the build area switch (options.ts holds and stores the choices). Opening it moves
 * focus into it; the gear, or Escape wherever focus is, closes it (focus in it goes back to the gear), and a press
 * outside closes it. While focus is in it, no key press (a keyup does) and no copy, cut or paste reaches the game or
 * the drawing. It is placed clear of the spectrum: under the gear on a computer or tablet, full width under the
 * header on an upright phone, over the board on a sideways phone, and scrolls inside itself when the window is short.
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
  /** Show the choices and the build area's offer as they are now, and place the panel again if it is open (a resize). */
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
  const header = gear.closest("header") ?? gear;
  buildNote.textContent = BUILD_AREA_NARROW_REASON;
  let isOpen = false;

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
  const place = () => {
    const spectrum = hooks.spectrum();
    const spectrumRect = spectrum && !spectrum.classList.contains("hidden") ? rectOf(spectrum) : null;
    const where = optionsPanelPlacement(hooks.layout(), { width: win.innerWidth, height: win.innerHeight }, rectOf(header), rectOf(gear), spectrumRect);
    Object.assign(panel.style, {
      left: `${where.left}px`, top: `${where.top}px`, right: "auto", width: `${where.width}px`, maxHeight: `${where.maxHeight}px`
    });
  };
  const refresh = () => {
    showField(hooks.fieldMhz());
    showBuildArea();
    if (isOpen) place();
  };

  function open(): void {
    if (isOpen || hooks.canOpen?.() === false) return;
    isOpen = true;
    refresh();
    panel.hidden = false;
    gear.setAttribute("aria-expanded", "true");
    place();
    panel.focus();
  }

  function close(restoreFocus = false): void {
    if (!isOpen) return;
    isOpen = false;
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
  const onSwitch = () => {
    if (buildSwitch.disabled) return;
    const next = buildSwitch.getAttribute("aria-checked") !== "true";
    buildSwitch.setAttribute("aria-checked", String(next));
    hooks.onBuildArea(next);
  };
  const inPanel = (node: EventTarget | null) => node instanceof win.Node && panel.contains(node);
  // Registered before the game's key listeners (app.ts creates the panel first): a keydown or keypress whose target
  // is in the panel reaches none of them; a keyup does, so a key held down in the drawing (Shift) is let go there.
  // Its default action (moving the slider, pressing a button) still happens. Escape closes it wherever focus is,
  // before the game sees the key, unless a dialog drawn above it (the peak explanation, whose listener runs first)
  // has already taken that Escape.
  const onKeydown = (event: KeyboardEvent) => {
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
    const target = event.target as Node | null;
    if (isOpen && target && !panel.contains(target) && !gear.contains(target)) close(false);
  };

  gear.addEventListener("click", onGear);
  slider.addEventListener("input", onSlider);
  slider.addEventListener("change", onSlider);
  buildSwitch.addEventListener("click", onSwitch);
  win.addEventListener("keydown", onKeydown, true);
  win.addEventListener("keypress", onOtherKey, true);
  for (const type of CLIPBOARD_EVENTS) win.addEventListener(type, onClipboard, true);
  doc.addEventListener("pointerdown", onPointerDown, true);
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
      buildSwitch.removeEventListener("click", onSwitch);
      win.removeEventListener("keydown", onKeydown, true);
      win.removeEventListener("keypress", onOtherKey, true);
      for (const type of CLIPBOARD_EVENTS) win.removeEventListener(type, onClipboard, true);
      doc.removeEventListener("pointerdown", onPointerDown, true);
    }
  };
}
