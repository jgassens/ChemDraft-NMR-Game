import { describe, expect, it } from "vitest";
import { SPECTROMETER_MHZ } from "./multiplets";
import {
  BUILD_AREA_NARROW_REASON, BUILD_AREA_STORAGE_KEY, buildAreaOffer, DEFAULT_FIELD_MHZ, FIELD_STORAGE_KEY, isFieldMhz, loadBuildArea,
  loadFieldMhz, saveBuildArea, saveFieldMhz
} from "./options";

function storageWindow(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  const localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); }
  };
  return { win: { localStorage } as unknown as Window, store };
}

const throwingWindow = {
  get localStorage(): Storage { throw new Error("denied"); }
} as unknown as Window;

const brokenStorage = {
  localStorage: { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("quota"); } }
} as unknown as Window;

describe("the field strength's storage", () => {
  it("defaults to 100 MHz and keeps a stored multiple of 50 from 100 to 1000, 400 included", () => {
    expect(DEFAULT_FIELD_MHZ).toBe(100);
    // The line shape is still defined at 400 MHz.
    expect(SPECTROMETER_MHZ).toBe(400);
    expect(loadFieldMhz(storageWindow().win)).toBe(100);
    for (const field of [100, 150, 400, 600, 950, 1000]) {
      const { win, store } = storageWindow();
      saveFieldMhz(win, field);
      expect(store.get(FIELD_STORAGE_KEY)).toBe(String(field));
      expect(loadFieldMhz(win)).toBe(field);
    }
  });

  it("counts junk as absent", () => {
    for (const junk of ["", "50", "1050", "425", "400.0", " 400", "4e2", "0400", "abc", "NaN", "Infinity", "-400", "1000000"]) {
      expect(loadFieldMhz(storageWindow({ [FIELD_STORAGE_KEY]: junk }).win), JSON.stringify(junk)).toBe(100);
    }
  });

  it("never throws when storage does, and never stores a field the slider cannot set", () => {
    expect(loadFieldMhz(throwingWindow)).toBe(100);
    expect(loadFieldMhz(brokenStorage)).toBe(100);
    expect(() => saveFieldMhz(throwingWindow, 600)).not.toThrow();
    expect(() => saveFieldMhz(brokenStorage, 600)).not.toThrow();
    const { win, store } = storageWindow();
    saveFieldMhz(win, 425);
    saveFieldMhz(win, Number.NaN);
    expect(store.has(FIELD_STORAGE_KEY)).toBe(false);
    expect([100, 1000, 450].every(isFieldMhz)).toBe(true);
    expect([99, 1001, 425, 400.5, "400", null].some(isFieldMhz)).toBe(false);
  });
});

describe("the build area's storage", () => {
  it("is off by default and remembers on and off", () => {
    const { win, store } = storageWindow();
    expect(loadBuildArea(win)).toBe(false);
    saveBuildArea(win, true);
    expect(store.get(BUILD_AREA_STORAGE_KEY)).toBe("on");
    expect(loadBuildArea(win)).toBe(true);
    saveBuildArea(win, false);
    expect(loadBuildArea(win)).toBe(false);
  });

  it("reads junk and broken storage as off", () => {
    for (const junk of ["", "true", "1", "ON", "yes"]) expect(loadBuildArea(storageWindow({ [BUILD_AREA_STORAGE_KEY]: junk }).win)).toBe(false);
    expect(loadBuildArea(throwingWindow)).toBe(false);
    expect(loadBuildArea(brokenStorage)).toBe(false);
    expect(() => saveBuildArea(brokenStorage, true)).not.toThrow();
  });

  it("says why it is disabled in a narrower window", () => {
    expect(BUILD_AREA_NARROW_REASON).toBe("Needs a window at least 1200 px wide");
  });
});

describe("where the build area is offered", () => {
  const device = (innerWidth: number, { coarse = false, platform = "MacIntel", maxTouchPoints = 0 } = {}) => ({
    innerWidth,
    matchMedia: (query: string) => ({ matches: coarse && query === "(pointer: coarse)" }) as MediaQueryList,
    navigator: { platform, maxTouchPoints } as Navigator
  });

  it("is offered on a computer whose window is at least 1200 px wide", () => {
    expect(buildAreaOffer(device(1200))).toBe("offered");
    expect(buildAreaOffer(device(1920, { platform: "Win32" }))).toBe("offered");
    // A Windows laptop with a touch screen and a mouse as its primary pointer is a computer.
    expect(buildAreaOffer(device(1440, { platform: "Win32", maxTouchPoints: 10 }))).toBe("offered");
  });

  it("asks for a wider window on a computer below 1200 px", () => {
    expect(buildAreaOffer(device(1199))).toBe("needs-wider-window");
    expect(buildAreaOffer(device(800, { platform: "Linux x86_64" }))).toBe("needs-wider-window");
  });

  it("is hidden on phones and tablets, however wide", () => {
    expect(buildAreaOffer(device(1366, { coarse: true, platform: "Linux armv8l" }))).toBe("hidden");
    // An iPad says it is a Mac, with touch points.
    expect(buildAreaOffer(device(1366, { platform: "MacIntel", maxTouchPoints: 5 }))).toBe("hidden");
    expect(buildAreaOffer(device(1366, { platform: "iPad" }))).toBe("hidden");
    expect(buildAreaOffer(device(390, { coarse: true, platform: "iPhone" }))).toBe("hidden");
  });

  it("treats a page whose media queries throw as a fine pointer", () => {
    const win = { ...device(1300), matchMedia: () => { throw new Error("no"); } };
    expect(buildAreaOffer(win)).toBe("offered");
  });
});
