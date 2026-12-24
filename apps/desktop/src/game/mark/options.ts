/**
 * The options menu's two choices (optionsPanel.ts), remembered in localStorage as nucleus.ts remembers the
 * nucleus: the magnet's field strength, which changes only how the spectra are drawn (multiplets.ts,
 * nucleus.ts, spectrumRenderer.ts), and the build area of Fragments mode, and where the build area is offered.
 * Storage that throws or holds junk never breaks the page.
 */
import { hasCoarsePrimaryPointer } from "./phoneLayout";
import { SPECTROMETER_MHZ } from "./multiplets";

export const FIELD_STORAGE_KEY = "spectrumMatch.fieldMhz.v1";
export const BUILD_AREA_STORAGE_KEY = "spectrumMatch.buildArea.v1";

/** The slider: 100 to 1000 MHz in steps of 50; the default is the spectrometer the game always drew. */
export const FIELD_MIN_MHZ = 100;
export const FIELD_MAX_MHZ = 1000;
export const FIELD_STEP_MHZ = 50;
export const DEFAULT_FIELD_MHZ = SPECTROMETER_MHZ;

/** The build area is offered from this window width, CSS px. */
export const BUILD_AREA_MIN_WIDTH = 1200;
/** Why the switch is disabled on a computer with a narrower window (optionsPanel.ts shows it). */
export const BUILD_AREA_NARROW_REASON = `Needs a window at least ${BUILD_AREA_MIN_WIDTH} px wide`;

/** A field the slider can set: a multiple of 50 from 100 to 1000 MHz. */
export function isFieldMhz(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= FIELD_MIN_MHZ && value <= FIELD_MAX_MHZ &&
    value % FIELD_STEP_MHZ === 0;
}

/** The field the player chose last time, or 400 MHz. Anything but a field the slider can set counts as absent. */
export function loadFieldMhz(win: Window): number {
  try {
    const stored = win.localStorage.getItem(FIELD_STORAGE_KEY);
    const value = stored !== null && /^[1-9]\d{2,3}$/.test(stored) ? Number(stored) : NaN;
    return isFieldMhz(value) ? value : DEFAULT_FIELD_MHZ;
  } catch {
    return DEFAULT_FIELD_MHZ;
  }
}

export function saveFieldMhz(win: Window, fieldMhz: number): void {
  if (!isFieldMhz(fieldMhz)) return;
  try {
    win.localStorage.setItem(FIELD_STORAGE_KEY, String(fieldMhz));
  } catch {
    /* Storage may be unavailable (private mode, quota): the choice then lasts for this page only. */
  }
}

/** Whether the player chose the build area; off unless "on" was stored. */
export function loadBuildArea(win: Window): boolean {
  try {
    return win.localStorage.getItem(BUILD_AREA_STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

export function saveBuildArea(win: Window, on: boolean): void {
  try {
    win.localStorage.setItem(BUILD_AREA_STORAGE_KEY, on ? "on" : "off");
  } catch {
    /* As saveFieldMhz. */
  }
}

/**
 * Where the build area is offered: "hidden" on phones and tablets (a coarse primary pointer, or an iPad, which
 * says it is a Mac with more than one touch point), "needs-wider-window" on a computer whose window is under
 * BUILD_AREA_MIN_WIDTH, otherwise "offered". The saved choice is kept in every case.
 */
export type BuildAreaOffer = "hidden" | "needs-wider-window" | "offered";

export function buildAreaOffer(win: Pick<Window, "matchMedia" | "navigator" | "innerWidth">): BuildAreaOffer {
  if (hasCoarsePrimaryPointer(win) || isTabletOrPhone(win.navigator)) return "hidden";
  return win.innerWidth >= BUILD_AREA_MIN_WIDTH ? "offered" : "needs-wider-window";
}

function isTabletOrPhone(navigator: Navigator | undefined): boolean {
  if (!navigator) return false;
  const platform = navigator.platform ?? "";
  if (/^(iPad|iPhone|iPod)/.test(platform)) return true;
  return /^Mac/.test(platform) && (navigator.maxTouchPoints ?? 0) > 1;
}
