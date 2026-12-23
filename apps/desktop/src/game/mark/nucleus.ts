/**
 * The page's ¹H | ¹³C toggle (Mark Elliott: "how easy would it be to have a 'toggle' to switch this to
 * 13C NMR?"): which nucleus both spectra show, remembered in localStorage, the ppm axis and line shape of
 * each nucleus, and the page texts that name the nucleus. The predictor, the solve check and the scoring
 * are the same for both nuclei: only what is predicted and drawn changes. The options menu's field strength
 * (options.ts) changes only how the spectra are drawn: ¹H line widths are widths in Hz, and the texts name the field.
 */
import type { Nucleus } from "@nmr-game/core";
import { fieldScaledPpm, SPECTROMETER_MHZ } from "./multiplets";
import type { SpectrumWindow } from "./spectrumWindow";

export type { Nucleus };

export const NUCLEUS_STORAGE_KEY = "spectrumMatch.nucleus.v1";
export const DEFAULT_NUCLEUS: Nucleus = "1H";

/** The nucleus the player chose last time, or ¹H. Storage that throws or holds junk never breaks the page. */
export function loadNucleus(win: Window): Nucleus {
  try {
    const stored = win.localStorage.getItem(NUCLEUS_STORAGE_KEY);
    return stored === "13C" || stored === "1H" ? stored : DEFAULT_NUCLEUS;
  } catch {
    return DEFAULT_NUCLEUS;
  }
}

export function saveNucleus(win: Window, nucleus: Nucleus): void {
  try {
    win.localStorage.setItem(NUCLEUS_STORAGE_KEY, nucleus);
  } catch {
    /* Storage may be unavailable (private mode, quota): the choice then lasts for this page only. */
  }
}

/** How one nucleus's spectrum is drawn: its ppm axis and its Lorentzian lines. */
export interface SpectrumAxis {
  ppmMax: number;
  ppmMin: number;
  /** A grid line every `gridStep` ppm, every other one darker; labels on every 1st..maxLabelEvery-th line. */
  gridStep: number;
  maxLabelEvery: number;
  /** Lorentzian half-width (ppm) of an ordinary line and of an exchangeable proton's broad line. */
  gamma: number;
  broadGamma: number;
  /** Sticks farther than this from a sample add nothing to it (ppm). */
  window: number;
  /** Once solved, the pointer picks the nearest assigned target peak within this many ppm. */
  hoverTolerance: number;
}

/**
 * ¹H: Mark's 12-0 ppm axis and line widths, unchanged. ¹³C: 220-0 ppm with a line every 10 ppm. A ¹³C line
 * is 0.12 ppm wide: the trace samples 4,800 points, about 0.046 ppm apart over 220 ppm, so a line at least
 * that wide peaks within a few per cent of its true height wherever it falls, and the line heights still
 * read as carbon counts (a 2C line twice a 1C line). At phone widths a pixel is about 0.7 ppm, so it still
 * draws as a single stick.
 */
export const SPECTRUM_AXES: Readonly<Record<Nucleus, SpectrumAxis>> = {
  "1H": { ppmMax: 12, ppmMin: 0, gridStep: 1, maxLabelEvery: 4, gamma: 0.0028, broadGamma: 0.018, window: 0.35, hoverTolerance: 0.22 },
  "13C": { ppmMax: 220, ppmMin: 0, gridStep: 10, maxLabelEvery: 4, gamma: 0.12, broadGamma: 0.12, window: 8, hoverTolerance: 4 }
};

const fieldAxes = new Map<number, SpectrumAxis>();

/**
 * One nucleus's axis at `fieldMhz`. ¹H half-widths are widths in Hz (they scale by 400 / field), and below 400
 * MHz so does the cut-off window, so a line keeps its shape in Hz; at 400 MHz it is SPECTRUM_AXES' own object.
 * ¹³C lines keep their drawn width at every field. One object per field, so the renderer's caches hold.
 */
export function spectrumAxis(nucleus: Nucleus | undefined, fieldMhz = SPECTROMETER_MHZ): SpectrumAxis {
  const axis = SPECTRUM_AXES[nucleus ?? DEFAULT_NUCLEUS];
  if (nucleus === "13C" || fieldMhz === SPECTROMETER_MHZ) return axis;
  let scaled = fieldAxes.get(fieldMhz);
  if (!scaled) {
    fieldAxes.set(fieldMhz, scaled = {
      ...axis, gamma: fieldScaledPpm(axis.gamma, fieldMhz), broadGamma: fieldScaledPpm(axis.broadGamma, fieldMhz),
      window: fieldMhz < SPECTROMETER_MHZ ? fieldScaledPpm(axis.window, fieldMhz) : axis.window
    });
  }
  return scaled;
}

/** The nucleus as the page writes it. */
export function nucleusLabel(nucleus: Nucleus): string {
  return nucleus === "13C" ? "¹³C" : "¹H";
}

/** The closest zoom, ppm: ¹H 0.5 ppm, narrowed by 400 / field above 400 MHz so the splitting can still be read. */
export function spectrumMinimumSpan(nucleus: Nucleus, fieldMhz = SPECTROMETER_MHZ): number {
  if (nucleus === "13C") return 10;
  return fieldMhz > SPECTROMETER_MHZ ? fieldScaledPpm(0.5, fieldMhz) : 0.5;
}

/** The spectrometer frequency of `nucleus` at a ¹H field of `fieldMhz`, MHz: ¹³C is the field times 0.25145, rounded (400 gives 101). */
export function nucleusFrequencyMhz(nucleus: Nucleus, fieldMhz = SPECTROMETER_MHZ): number {
  return nucleus === "13C" ? Math.round(fieldMhz * 0.25145) : fieldMhz;
}

/** The spectrum header's conditions line. A ¹³C spectrum here is proton-decoupled: every peak a singlet. */
export function spectrumConditions(nucleus: Nucleus, visible?: SpectrumWindow, fieldMhz = SPECTROMETER_MHZ): string {
  const axis = spectrumAxis(nucleus);
  const conditions = nucleus === "13C"
    ? `${nucleusFrequencyMhz(nucleus, fieldMhz)} MHz • CDCl₃ • ¹H-decoupled`
    : `${nucleusFrequencyMhz(nucleus, fieldMhz)} MHz • CDCl₃`;
  if (!visible || (visible.ppmMin === axis.ppmMin && visible.ppmMax === axis.ppmMax)) {
    return nucleus === "13C" ? `${conditions} • 220 → 0 ppm` : `${conditions} • 12.0 → 0.0 ppm`;
  }
  const span = visible.ppmMax - visible.ppmMin;
  const decimals = nucleus === "13C" ? (span < 20 ? 1 : 0) : (span < 2 ? 2 : 1);
  return `${conditions} • ${visible.ppmMax.toFixed(decimals)} → ${visible.ppmMin.toFixed(decimals)} ppm`;
}

const PRESSED = "nucleus-btn px-1.5 py-0.5 rounded text-[10px] font-semibold transition active:scale-95 bg-blue-600 text-white border border-blue-600 shadow-sm";
const UNPRESSED = "nucleus-btn px-1.5 py-0.5 rounded text-[10px] font-semibold transition active:scale-95 text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-transparent";

/** Show `nucleus` on the page: the toggle's pressed button and every text that names the nucleus or the field. */
export function renderNucleusTexts(doc: Document, nucleus: Nucleus, fieldMhz = SPECTROMETER_MHZ): void {
  for (const button of doc.querySelectorAll<HTMLButtonElement>(".nucleus-btn")) {
    const pressed = button.dataset.nucleus === nucleus;
    button.setAttribute("aria-pressed", String(pressed));
    button.className = pressed ? PRESSED : UNPRESSED;
  }
  for (const element of doc.querySelectorAll<HTMLElement>("[data-nucleus-label]")) element.textContent = nucleusLabel(nucleus);
  const conditions = doc.getElementById("spectrum-conditions");
  if (conditions) conditions.textContent = spectrumConditions(nucleus, undefined, fieldMhz);
  // The splash screen's magnet is named by its ¹H frequency, whichever nucleus is shown.
  for (const element of doc.querySelectorAll<HTMLElement>("[data-field-mhz]")) element.textContent = String(fieldMhz);
}

/** Wire the toggle's buttons: a click on the other nucleus calls `onChange` with it. Returns the cleanup. */
export function bindNucleusToggle(doc: Document, current: () => Nucleus, onChange: (nucleus: Nucleus) => void): () => void {
  const buttons = [...doc.querySelectorAll<HTMLButtonElement>(".nucleus-btn")];
  const handlers = buttons.map(button => {
    const handler = () => {
      const next = button.dataset.nucleus;
      if ((next === "1H" || next === "13C") && next !== current()) onChange(next);
    };
    button.addEventListener("click", handler);
    return handler;
  });
  return () => buttons.forEach((button, index) => button.removeEventListener("click", handlers[index]));
}

/**
 * A spectrum track's text when its prediction came back with no peaks of `nucleus`: a structure with no
 * carbons (water) has no ¹³C peaks and one with no hydrogens (CCl₄) no ¹H peaks, which is said as such,
 * never taken for an empty canvas or a prediction still loading. `counts` are the structure's element
 * counts, hydrogens included (molecule.ts elementCounts); `whose` names it ("the target", "your drawing").
 */
export function noPeaksText(nucleus: Nucleus, counts: Readonly<Record<string, number>>, whose: string): string {
  const element = nucleus === "13C" ? "C" : "H";
  if (!(counts[element] > 0)) return `No ${nucleus === "13C" ? "carbons" : "hydrogens"} in ${whose}, so no ${nucleusLabel(nucleus)} peaks`;
  return `No ${nucleusLabel(nucleus)} peaks predicted for ${whose}`;
}
