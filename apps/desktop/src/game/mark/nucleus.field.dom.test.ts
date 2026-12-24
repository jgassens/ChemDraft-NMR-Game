// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { MARK_BODY_HTML } from "./markup";
import { DEFAULT_FIELD_MHZ } from "./options";
import {
  nucleusFrequencyMhz, renderNucleusTexts, SPECTRUM_AXES, spectrumAxis, spectrumConditions, spectrumMinimumSpan
} from "./nucleus";

describe("line widths and texts at a field strength", () => {
  it.each([
    [100, 0.0112, 0.072, 1.4],
    [400, 0.0028, 0.018, 0.35],
    [1000, 0.00112, 0.0072, 0.35]
  ])("draws ¹H lines of the same width in Hz at %i MHz", (field, gamma, broadGamma, window) => {
    const axis = spectrumAxis("1H", field);
    expect(axis.gamma).toBeCloseTo(gamma, 15);
    expect(axis.broadGamma).toBeCloseTo(broadGamma, 15);
    expect(axis.window).toBeCloseTo(window, 15);
    expect(axis.gamma * field).toBeCloseTo(0.0028 * 400, 12);
    expect([axis.ppmMax, axis.ppmMin, axis.gridStep, axis.hoverTolerance]).toEqual([12, 0, 1, 0.22]);
    // One object per field, the default's own at 400 MHz.
    expect(spectrumAxis("1H", field)).toBe(axis);
  });

  it("keeps the default axis object at 400 MHz and ¹³C's at every field", () => {
    expect(spectrumAxis("1H", 400)).toBe(SPECTRUM_AXES["1H"]);
    expect(spectrumAxis(undefined)).toBe(SPECTRUM_AXES["1H"]);
    for (const field of [100, 400, 1000]) expect(spectrumAxis("13C", field)).toBe(SPECTRUM_AXES["13C"]);
  });

  it("narrows the closest ¹H zoom above 400 MHz only", () => {
    expect(spectrumMinimumSpan("1H")).toBe(0.5);
    expect(spectrumMinimumSpan("1H", 100)).toBe(0.5);
    expect(spectrumMinimumSpan("1H", 400)).toBe(0.5);
    expect(spectrumMinimumSpan("1H", 1000)).toBeCloseTo(0.2, 15);
    expect(spectrumMinimumSpan("13C", 1000)).toBe(10);
  });

  it("names the field on both nuclei: ¹³C at the field times 0.25145, rounded", () => {
    expect([100, 400, 1000].map(field => nucleusFrequencyMhz("13C", field))).toEqual([25, 101, 251]);
    expect(spectrumConditions("1H")).toBe("400 MHz • CDCl₃ • 12.0 → 0.0 ppm");
    expect(spectrumConditions("13C")).toBe("101 MHz • CDCl₃ • ¹H-decoupled • 220 → 0 ppm");
    expect(spectrumConditions("1H", undefined, 100)).toBe("100 MHz • CDCl₃ • 12.0 → 0.0 ppm");
    expect(spectrumConditions("1H", { ppmMin: 1, ppmMax: 1.5 }, 1000)).toBe("1000 MHz • CDCl₃ • 1.50 → 1.00 ppm");
    expect(spectrumConditions("13C", undefined, 1000)).toBe("251 MHz • CDCl₃ • ¹H-decoupled • 220 → 0 ppm");
    expect(spectrumConditions("13C", { ppmMin: 20, ppmMax: 30 }, 100)).toBe("25 MHz • CDCl₃ • ¹H-decoupled • 30.0 → 20.0 ppm");
  });

  it("writes the field into the conditions line and the splash screen", () => {
    document.body.innerHTML = MARK_BODY_HTML;
    const splash = () => document.getElementById("splash-screen")!.textContent!.replace(/\s+/g, " ");
    // The page's own text, before any script: a new player's field.
    expect(splash()).toContain(`Calibrating ${DEFAULT_FIELD_MHZ} MHz magnet...`);
    expect(document.getElementById("spectrum-conditions")!.textContent).toBe(spectrumConditions("1H", undefined, DEFAULT_FIELD_MHZ));
    renderNucleusTexts(document, "1H", 600);
    expect(splash()).toContain("Calibrating 600 MHz magnet...");
    expect(document.getElementById("spectrum-conditions")!.textContent).toBe("600 MHz • CDCl₃ • 12.0 → 0.0 ppm");
    // The magnet is named by its ¹H frequency whichever nucleus is shown.
    renderNucleusTexts(document, "13C", 600);
    expect(splash()).toContain("Calibrating 600 MHz magnet...");
    expect(document.getElementById("spectrum-conditions")!.textContent).toBe("151 MHz • CDCl₃ • ¹H-decoupled • 220 → 0 ppm");
    renderNucleusTexts(document, "1H");
    expect(splash()).toContain("Calibrating 400 MHz magnet...");
  });

  it("never suggests anything but first-order patterns", () => {
    document.body.innerHTML = MARK_BODY_HTML;
    expect(document.body.textContent).not.toMatch(/second[- ]order|strong coupling|roof/i);
  });
});
