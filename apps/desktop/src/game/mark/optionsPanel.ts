/**
 * The options gear and its panel (#btn-options, #options-panel in markup.ts): a small non-modal dialog with the
 * magnet field strength and the build area switch (options.ts holds and stores the choices). Opening it moves
 * focus into it; Escape or the gear closes it and gives focus back to the gear, and a press outside closes it.
 * While focus is in it, no game shortcut sees a key. It is placed clear of the spectrum: under the gear on a
 * computer or tablet, full width under the header on an upright phone, over the board on a sideways phone, and
 * scrolls inside itself when the window is short.
 */
import { BUILD_AREA_READY, isFieldMhz, type BuildAreaOffer } from "./options";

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
/** The least height it is given: its title and a scrolling strip, should the spectrum leave less. */
export const OPTIONS_PANEL_MIN_HEIGHT = 64;

/** Where the panel goes (viewport CSS px), above whatever is under it but never over the spectrum's box. */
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
  let bottom = viewport.height - EDGE;
  const spectrumBelow = spectrum && spectrum.right > spectrum.left && spectrum.bottom > spectrum.top &&
    spectrum.left < left + width && spectrum.right > left && spectrum.bottom > top;
  if (spectrumBelow) bottom = Math.min(bottom, spectrum.top - GAP);
  return { left, top, width, maxHeight: Math.max(OPTIONS_PANEL_MIN_HEIGHT, bottom - top) };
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
  /** Whether the build area row may show (BUILD_AREA_READY by default). */
  ready?: boolean;
}

export interface OptionsPanel {
  readonly isOpen: boolean;
  open(): void;
  /** Close it; `restoreFocus` gives focus back to the gear (Escape, the gear), a press outside leaves it where it went. */
  close(restoreFocus?: boolean): void;
  /** Show the choices and the build area's offer as they are now, and place the panel again if it is open (a resize). */
  refresh(): void;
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
  const ready = hooks.ready ?? BUILD_AREA_READY;
  let isOpen = false;

  const showField = (fieldMhz: number) => {
    slider.value = String(fieldMhz);
    slider.setAttribute("aria-valuetext", fieldText(fieldMhz));
    fieldValue.textContent = fieldText(fieldMhz);
  };
  const showBuildArea = () => {
    const offer = hooks.buildAreaOffer();
    buildRow.hidden = !ready || offer === "hidden";
    buildSwitch.disabled = offer !== "offered";
    buildSwitch.setAttribute("aria-checked", String(hooks.buildArea()));
    buildNote.hidden = offer !== "needs-wider-window";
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
    if (isOpen) return;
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
  // Registered before the game's key listeners (app.ts creates the panel first): a key whose target is in the
  // panel reaches none of them. Its default action (moving the slider, pressing a button) still happens.
  const onKeydown = (event: KeyboardEvent) => {
    if (!isOpen) return;
    const target = event.target as Node | null;
    const inPanel = !!target && panel.contains(target);
    if (event.key === "Escape" && (inPanel || target === gear)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      close(true);
      return;
    }
    if (inPanel) event.stopImmediatePropagation();
  };
  const onPointerDown = (event: PointerEvent) => {
    const target = event.target as Node | null;
    if (isOpen && target && !panel.contains(target) && !gear.contains(target)) close(false);
  };

  gear.addEventListener("click", onGear);
  slider.addEventListener("input", onSlider);
  slider.addEventListener("change", onSlider);
  buildSwitch.addEventListener("click", onSwitch);
  win.addEventListener("keydown", onKeydown, true);
  doc.addEventListener("pointerdown", onPointerDown, true);
  refresh();

  return {
    get isOpen() { return isOpen; },
    open,
    close,
    refresh,
    dispose() {
      gear.removeEventListener("click", onGear);
      slider.removeEventListener("input", onSlider);
      slider.removeEventListener("change", onSlider);
      buildSwitch.removeEventListener("click", onSwitch);
      win.removeEventListener("keydown", onKeydown, true);
      doc.removeEventListener("pointerdown", onPointerDown, true);
    }
  };
}
