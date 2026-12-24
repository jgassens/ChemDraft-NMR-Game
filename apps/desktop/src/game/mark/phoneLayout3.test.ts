import { describe, expect, it } from "vitest";
import { FRAGMENT_TOOLBAR_SIZE, fragmentPageLayout, MIN_VIEW_HEIGHT, type FragmentPageInput } from "./fragmentLayout";
import {
  DESKTOP_DRAW_TOOLBAR_RIGHT, drawToolbarOwnLine, isPhoneSize, UPRIGHT_PHONE_SPECTRUM_HEIGHT
} from "./phoneLayout";

const overlap = (a: { minX: number; maxX: number; minY: number; maxY: number }, b: typeof a) =>
  a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;

function uprightInput(width: number, height: number, solved = false): FragmentPageInput {
  return {
    width, height: height - 56, uprightPhone: true,
    toolbar: FRAGMENT_TOOLBAR_SIZE.uprightPhone, modeSwitch: { width: 142, height: 50 }, hud: { width: 0, height: 0 },
    spectrumHeight: 290,
    ...(solved ? { congrats: { width: width - 24, height: 48 } } : {})
  };
}

function landscapeInput(width: number, height: number, solved = false): FragmentPageInput {
  return {
    width, height: height - 44, landscapePhone: true,
    toolbar: FRAGMENT_TOOLBAR_SIZE.landscapePhone, modeSwitch: { width: 142, height: 50 }, hud: { width: 0, height: 0 },
    spectrumHeight: 315,
    ...(solved ? { congrats: { width: 320, height: 48 } } : {})
  };
}

describe.each([[390, 699], [375, 548]] as const)("the upright phone at %i x %i", (width, height) => {
  it("uses the full width under one tool/mode strip and gives the spectrum exactly 210px", () => {
    const layout = fragmentPageLayout(uprightInput(width, height));
    expect(layout.spectrum.maxY - layout.spectrum.minY).toBe(UPRIGHT_PHONE_SPECTRUM_HEIGHT);
    expect(layout.viewport.minX).toBe(8);
    expect(layout.viewport.maxX).toBe(width - 8);
    expect(layout.viewport.minY).toBeGreaterThan(layout.toolbar.maxY);
    expect(layout.modeSwitch.minY).toBe(layout.toolbar.minY);
    expect(overlap(layout.toolbar, layout.modeSwitch)).toBe(false);
    expect(overlap(layout.viewport, layout.spectrum)).toBe(false);
    expect(layout.viewport.maxY - layout.viewport.minY).toBeGreaterThanOrEqual(200);
  });

  it("reserves a 48px solved bar without covering the board, tools, switch or spectrum", () => {
    const layout = fragmentPageLayout(uprightInput(width, height, true));
    expect(layout.congrats!.maxY - layout.congrats!.minY).toBe(48);
    for (const other of [layout.viewport, layout.toolbar, layout.modeSwitch, layout.spectrum]) {
      expect(overlap(layout.congratsExtent!, other)).toBe(false);
    }
    expect(layout.viewport.minX).toBe(8);
    expect(layout.viewport.maxX).toBe(width - 8);
    expect(layout.viewport.maxY - layout.viewport.minY).toBeGreaterThanOrEqual(MIN_VIEW_HEIGHT);
  });
});

describe.each([[750, 326], [750, 280]] as const)("the sideways phone at %i x %i", (width, height) => {
  it("clears the timer bar and reserves the compact solved bar", () => {
    const layout = fragmentPageLayout(landscapeInput(width, height, true));
    expect(layout.toolbar.minY).toBe(12);
    expect(layout.modeSwitch.minY).toBe(12);
    expect(layout.spectrum.minY).toBe(12);
    expect(layout.congrats!.maxY - layout.congrats!.minY).toBe(48);
    expect(overlap(layout.toolbar, layout.modeSwitch)).toBe(false);
    for (const other of [layout.viewport, layout.modeSwitch, layout.spectrum]) {
      expect(overlap(layout.congratsExtent!, other)).toBe(false);
    }
  });
});

describe("short upright windows", () => {
  it("shrinks the spectrum before reducing the board below its minimum", () => {
    const input = uprightInput(375, 450);
    const layout = fragmentPageLayout(input);
    expect(layout.spectrum.maxY - layout.spectrum.minY).toBeLessThan(UPRIGHT_PHONE_SPECTRUM_HEIGHT);
    expect(layout.viewport.maxY - layout.viewport.minY).toBe(MIN_VIEW_HEIGHT);
    expect(layout.viewport.minX).toBe(8);
    expect(layout.viewport.maxX).toBe(375 - 8);
  });
});

describe.each([[1024, 480], [1024, 768]] as const)("the desktop at %i x %i", (width, height) => {
  it("puts Draw's toolbar on its own line", () => {
    expect(drawToolbarOwnLine(width, height)).toBe(true);
  });
});

describe("Draw's toolbar and centred switch at every desktop width", () => {
  it("never overlap from 600px upwards", () => {
    for (let width = 600; width <= 1400; width++) {
      if (isPhoneSize(width, 900)) continue;
      const ownLine = drawToolbarOwnLine(width, 900);
      const toolbar = { minX: 12, maxX: DESKTOP_DRAW_TOOLBAR_RIGHT, minY: ownLine ? 60 : 16, maxY: (ownLine ? 60 : 16) + 44 };
      const modeSwitch = { minX: (width - 142) / 2, maxX: (width + 142) / 2, minY: 16, maxY: 46 };
      expect(overlap(toolbar, modeSwitch), `${width}px`).toBe(false);
    }
  });
});
