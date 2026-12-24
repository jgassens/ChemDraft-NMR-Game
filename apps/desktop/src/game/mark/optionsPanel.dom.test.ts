// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MARK_BODY_HTML } from "./markup";
import type { BuildAreaOffer } from "./options";
import {
  createOptionsPanel, OPTIONS_PANEL_MIN_HEIGHT, optionsPanelPlacement, type OptionsPanel, type OptionsPanelHooks, type PanelRect
} from "./optionsPanel";

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const gear = () => byId<HTMLButtonElement>("btn-options");
const panelElement = () => byId("options-panel");
const slider = () => byId<HTMLInputElement>("options-field");
const buildSwitch = () => byId<HTMLButtonElement>("options-build");
const key = (target: EventTarget, keyName: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key: keyName, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};
const press = (target: EventTarget) => target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerId: 1 }));

describe("the options panel", () => {
  let panel: OptionsPanel;
  let field: number;
  let buildArea: boolean;
  let offer: BuildAreaOffer;
  let onField: ReturnType<typeof vi.fn>;
  let onBuildArea: ReturnType<typeof vi.fn>;
  /** A game shortcut registered after the panel, as app.ts registers its own. */
  let shortcut: ReturnType<typeof vi.fn>;

  const mount = (overrides: Partial<OptionsPanelHooks> = {}) => {
    panel?.dispose();
    panel = createOptionsPanel(document, {
      fieldMhz: () => field,
      onField: value => { field = value; onField(value); },
      buildArea: () => buildArea,
      onBuildArea: on => { buildArea = on; onBuildArea(on); },
      buildAreaOffer: () => offer,
      layout: () => "desktop",
      spectrum: () => byId("spectrum-panel"),
      ...overrides
    });
  };

  beforeEach(() => {
    document.body.innerHTML = MARK_BODY_HTML;
    field = 400;
    buildArea = false;
    offer = "offered";
    onField = vi.fn();
    onBuildArea = vi.fn();
    mount();
    shortcut = vi.fn();
    window.addEventListener("keydown", shortcut as EventListener);
  });

  afterEach(() => {
    window.removeEventListener("keydown", shortcut as EventListener);
    panel.dispose();
    document.body.innerHTML = "";
  });

  it("is a labelled non-modal dialog the gear opens and closes, focus moving in and back", () => {
    expect(gear().getAttribute("aria-label")).toBe("Options");
    expect(gear().getAttribute("aria-haspopup")).toBe("dialog");
    expect(gear().getAttribute("aria-controls")).toBe("options-panel");
    expect(panelElement().getAttribute("role")).toBe("dialog");
    expect(panelElement().hasAttribute("aria-modal")).toBe(false);
    expect(byId(panelElement().getAttribute("aria-labelledby")!).textContent).toBe("Options");
    expect(panelElement().hidden).toBe(true);
    expect(gear().getAttribute("aria-expanded")).toBe("false");

    gear().click();
    expect(panel.isOpen).toBe(true);
    expect(panelElement().hidden).toBe(false);
    expect(gear().getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(panelElement());

    gear().click();
    expect(panel.isOpen).toBe(false);
    expect(panelElement().hidden).toBe(true);
    expect(gear().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(gear());
  });

  it("closes on Escape from inside it and gives focus back to the gear, the Escape reaching no game shortcut", () => {
    gear().click();
    slider().focus();
    const event = key(slider(), "Escape");
    expect(panel.isOpen).toBe(false);
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(gear());
    expect(shortcut).not.toHaveBeenCalled();
    // Closed, Escape is the game's again.
    key(document.body, "Escape");
    expect(shortcut).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape wherever focus is, before any game shortcut sees it, leaving focus there", () => {
    gear().click();
    const level = byId<HTMLSelectElement>("level-select");
    level.focus();
    const event = key(level, "Escape");
    expect(panel.isOpen).toBe(false);
    expect(event.defaultPrevented).toBe(true);
    expect(shortcut).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(level);
    gear().click();
    key(document.body, "Escape");
    expect(panel.isOpen).toBe(false);
    expect(shortcut).not.toHaveBeenCalled();
  });

  it("leaves an Escape a dialog above it has already taken to that dialog", () => {
    const above = (event: KeyboardEvent) => { if (event.key === "Escape") event.preventDefault(); };
    window.addEventListener("keydown", above, true);
    try {
      mount();
      gear().click();
      key(document.body, "Escape");
      expect(panel.isOpen).toBe(true);
    } finally {
      window.removeEventListener("keydown", above, true);
    }
  });

  it("does not open while it may not (the splash screen or the tutorial up)", () => {
    let may = false;
    mount({ canOpen: () => may });
    gear().click();
    expect(panel.isOpen).toBe(false);
    expect(panelElement().hidden).toBe(true);
    expect(gear().getAttribute("aria-expanded")).toBe("false");
    may = true;
    gear().click();
    expect(panel.isOpen).toBe(true);
  });

  it("keeps copy, cut and paste aimed at it from the drawing's window listeners, their default actions left alone", () => {
    const drawing = vi.fn();
    const types = ["copy", "cut", "paste"];
    for (const type of types) window.addEventListener(type, drawing);
    const clip = (target: EventTarget, type: string) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event;
    };
    try {
      gear().click();
      for (const type of types) {
        // Aimed at it, or at the body (no selection) while focus is in it.
        expect(clip(panelElement(), type).defaultPrevented, type).toBe(false);
        clip(byId("options-field-help"), type);
        slider().focus();
        clip(document.body, type);
      }
      expect(drawing).not.toHaveBeenCalled();
      // Focus and target outside it, or it closed: the drawing's again.
      byId<HTMLSelectElement>("level-select").focus();
      for (const type of types) clip(document.body, type);
      expect(drawing).toHaveBeenCalledTimes(3);
      gear().click();
      panel.close();
      for (const type of types) clip(document.body, type);
      expect(drawing).toHaveBeenCalledTimes(6);
    } finally {
      for (const type of types) window.removeEventListener(type, drawing);
    }
  });

  it("keeps keypress in it from the game, and lets keyup through so a key held in the drawing is let go there", () => {
    const pressed = vi.fn();
    const released = vi.fn();
    window.addEventListener("keypress", pressed);
    window.addEventListener("keyup", released);
    try {
      gear().click();
      slider().dispatchEvent(new KeyboardEvent("keypress", { key: "e", bubbles: true }));
      expect(pressed).not.toHaveBeenCalled();
      document.body.dispatchEvent(new KeyboardEvent("keypress", { key: "e", bubbles: true }));
      expect(pressed).toHaveBeenCalledTimes(1);
      // Shift went down in the drawing, the gear was clicked, and Shift comes up with focus in the panel.
      panelElement().dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", bubbles: true }));
      slider().dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", bubbles: true }));
      expect(released).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener("keypress", pressed);
      window.removeEventListener("keyup", released);
    }
  });

  it("closes on Escape with focus on the gear", () => {
    gear().click();
    gear().focus();
    key(gear(), "Escape");
    expect(panel.isOpen).toBe(false);
    expect(document.activeElement).toBe(gear());
  });

  it("keeps every key in it from the game's shortcuts while it is open", () => {
    gear().click();
    for (const target of [panelElement(), slider(), buildSwitch()]) {
      for (const [name, init] of [["1", {}], ["e", {}], ["z", { ctrlKey: true }], ["z", { metaKey: true }], ["ArrowRight", {}], [" ", {}]] as const) {
        const event = key(target, name, init);
        // Its own default action (moving the slider, pressing the switch) is left alone.
        expect(event.defaultPrevented, `${name} on ${target.id}`).toBe(false);
      }
    }
    expect(shortcut).not.toHaveBeenCalled();
    // Outside it, the game's shortcuts work while it is open.
    key(document.body, "1");
    expect(shortcut).toHaveBeenCalledTimes(1);
  });

  it("closes on a press outside, leaving focus where the press put it, and stays open for a press inside", () => {
    gear().click();
    press(slider());
    press(panelElement());
    expect(panel.isOpen).toBe(true);
    const level = byId<HTMLSelectElement>("level-select");
    level.focus();
    press(byId("nmr-canvas"));
    expect(panel.isOpen).toBe(false);
    expect(document.activeElement).toBe(level);
  });

  it("does not let a press on the gear close it before the gear's click toggles it", () => {
    gear().click();
    press(gear());
    expect(panel.isOpen).toBe(true);
    gear().click();
    expect(panel.isOpen).toBe(false);
  });

  it("closes when told (the tutorial opening), without taking focus", () => {
    gear().click();
    const how = byId<HTMLButtonElement>("btn-how-to-play");
    how.disabled = false;
    how.focus();
    panel.close();
    expect(panel.isOpen).toBe(false);
    expect(document.activeElement).toBe(how);
  });

  it("follows the slider, 100 to 1000 MHz in steps of 50, with its value beside it", () => {
    expect([slider().min, slider().max, slider().step, slider().value]).toEqual(["100", "1000", "50", "400"]);
    expect(byId("options-field-value").textContent).toBe("400 MHz");
    expect(byId("options-field-help").textContent).toBe("A lower field spreads the splitting out. A higher field pulls it in.");
    expect(slider().getAttribute("aria-describedby")).toBe("options-field-help");
    expect(slider().labels?.[0]?.textContent).toBe("Magnet field strength");
    gear().click();
    for (const value of ["450", "1000", "100"]) {
      slider().value = value;
      slider().dispatchEvent(new Event("input", { bubbles: true }));
      expect(onField).toHaveBeenLastCalledWith(Number(value));
      expect(byId("options-field-value").textContent).toBe(`${value} MHz`);
      expect(slider().getAttribute("aria-valuetext")).toBe(`${value} MHz`);
    }
  });

  it("shows the stored field when it opens", () => {
    field = 750;
    mount();
    expect(slider().value).toBe("750");
    expect(byId("options-field-value").textContent).toBe("750 MHz");
  });

  describe("the build area row", () => {
    const row = () => byId("options-build-row");
    const note = () => byId("options-build-note");

    it("switches the build area where it is offered", () => {
      mount();
      gear().click();
      expect(row().hidden).toBe(false);
      expect(buildSwitch().getAttribute("role")).toBe("switch");
      expect(byId(buildSwitch().getAttribute("aria-labelledby")!).textContent).toBe("Build area");
      expect(byId("options-build-help").textContent).toBe("Build in a space of its own, from the starting fragment.");
      expect(buildSwitch().disabled).toBe(false);
      expect(note().hidden).toBe(true);
      // The hidden note is not part of the description.
      expect(buildSwitch().getAttribute("aria-describedby")).toBe("options-build-help");
      expect(buildSwitch().getAttribute("aria-checked")).toBe("false");
      buildSwitch().click();
      expect(buildSwitch().getAttribute("aria-checked")).toBe("true");
      expect(onBuildArea).toHaveBeenLastCalledWith(true);
      buildSwitch().click();
      expect(buildSwitch().getAttribute("aria-checked")).toBe("false");
      expect(onBuildArea).toHaveBeenLastCalledWith(false);
    });

    it("is shown disabled, the choice kept, on a computer whose window is too narrow, and follows the window", () => {
      buildArea = true;
      offer = "needs-wider-window";
      mount();
      gear().click();
      expect(row().hidden).toBe(false);
      expect(buildSwitch().disabled).toBe(true);
      expect(buildSwitch().getAttribute("aria-checked")).toBe("true");
      expect(note().hidden).toBe(false);
      expect(note().textContent).toBe("Needs a window at least 1200 px wide");
      expect(buildSwitch().getAttribute("aria-describedby")).toBe("options-build-help options-build-note");
      buildSwitch().click();
      expect(onBuildArea).not.toHaveBeenCalled();
      offer = "offered";
      panel.refresh();
      expect(buildSwitch().disabled).toBe(false);
      expect(note().hidden).toBe(true);
      expect(buildSwitch().getAttribute("aria-describedby")).toBe("options-build-help");
      expect(buildSwitch().getAttribute("aria-checked")).toBe("true");
    });

    it("is not shown at all on phones and tablets", () => {
      offer = "hidden";
      mount();
      gear().click();
      expect(row().hidden).toBe(true);
    });
  });

  it("is placed by optionsPanelPlacement for the layout, clear of the spectrum", () => {
    const rect = (left: number, top: number, right: number, bottom: number) =>
      ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    vi.spyOn(document.querySelector("header")!, "getBoundingClientRect").mockReturnValue(rect(0, 0, 1280, 52));
    vi.spyOn(gear(), "getBoundingClientRect").mockReturnValue(rect(1236, 10, 1268, 42));
    vi.spyOn(byId("spectrum-panel"), "getBoundingClientRect").mockReturnValue(rect(12, 400, 1268, 715));
    Object.assign(window, { innerWidth: 1280, innerHeight: 727 });
    gear().click();
    const style = panelElement().style;
    expect([style.left, style.top, style.width, style.maxHeight]).toEqual(["968px", "56px", "300px", "340px"]);
    // The spectrum grows (the solve animation): placed again when told, and not while closed.
    vi.spyOn(byId("spectrum-panel"), "getBoundingClientRect").mockReturnValue(rect(12, 300, 1268, 715));
    panel.reposition();
    expect(style.maxHeight).toBe("240px");
    panel.close();
    vi.spyOn(byId("spectrum-panel"), "getBoundingClientRect").mockReturnValue(rect(12, 500, 1268, 715));
    panel.reposition();
    expect(style.maxHeight).toBe("240px");
  });
});

describe("where the options panel goes", () => {
  const box = (left: number, top: number, right: number, bottom: number): PanelRect => ({ left, top, right, bottom });

  it("hangs under the gear on a computer or tablet, right-aligned with it, and stops above the spectrum", () => {
    const placed = optionsPanelPlacement("desktop", { width: 1440, height: 900 }, box(0, 0, 1440, 52), box(1396, 10, 1428, 42), box(12, 573, 1428, 888));
    expect(placed).toEqual({ left: 1128, top: 56, width: 300, maxHeight: 573 - 4 - 56 });
    // An iPad upright, the gear on the header's second row.
    const ipad = optionsPanelPlacement("desktop", { width: 820, height: 1180 }, box(0, 0, 820, 96), box(776, 56, 808, 88), box(12, 853, 808, 1168));
    expect(ipad).toEqual({ left: 508, top: 100, width: 300, maxHeight: 853 - 4 - 100 });
  });

  it("spans the width under the header on an upright phone, above the spectrum", () => {
    for (const width of [320, 375, 390]) {
      const placed = optionsPanelPlacement("upright-phone", { width, height: 667 }, box(0, 0, width, 56), box(width - 36, 12, width - 4, 44), box(8, 449, width - 8, 659));
      expect(placed).toEqual({ left: 8, top: 60, width: width - 16, maxHeight: 449 - 4 - 60 });
    }
  });

  it("lies over the board on a sideways phone, left of the spectrum, and scrolls to the window's foot", () => {
    const placed = optionsPanelPlacement("sideways-phone", { width: 667, height: 375 }, box(0, 0, 667, 44), box(621, 2, 661, 42), box(370, 56, 659, 367));
    expect(placed).toEqual({ left: 8, top: 48, width: 320, maxHeight: 375 - 8 - 48 });
    expect(placed.left + placed.width).toBeLessThanOrEqual(370);
    // A narrower board narrows it.
    const narrow = optionsPanelPlacement("sideways-phone", { width: 568, height: 320 }, box(0, 0, 568, 44), box(522, 2, 562, 42), box(315, 56, 560, 312));
    expect(narrow.left + narrow.width).toBeLessThanOrEqual(315 - 8);
  });

  it("keeps inside the window, and takes 120 px over the spectrum's top when staying clear would leave it less", () => {
    expect(OPTIONS_PANEL_MIN_HEIGHT).toBe(120);
    const placed = optionsPanelPlacement("desktop", { width: 280, height: 300 }, box(0, 0, 280, 52), box(240, 10, 272, 42), box(12, 80, 268, 290));
    expect(placed.left).toBe(8);
    expect(placed.width).toBe(264);
    expect(placed.maxHeight).toBe(120);
    const header = box(0, 0, 1280, 52);
    const gearBox = box(1236, 10, 1268, 42);
    const spectrumAt = (top: number) => box(12, top, 1268, top + 315);
    // Clear of the spectrum while that leaves 120 px (its top 56 + 120 + 4 = 180): exactly, and with room to spare.
    expect(optionsPanelPlacement("desktop", { width: 1280, height: 600 }, header, gearBox, spectrumAt(180)).maxHeight).toBe(120);
    expect(optionsPanelPlacement("desktop", { width: 1280, height: 600 }, header, gearBox, spectrumAt(250)).maxHeight).toBe(190);
    // A pixel less, and it takes 120 px, over the top of the spectrum.
    expect(optionsPanelPlacement("desktop", { width: 1280, height: 600 }, header, gearBox, spectrumAt(179)).maxHeight).toBe(120);
    // Never past the window's foot: a window 150 px high leaves 150 - 8 - 56.
    expect(optionsPanelPlacement("desktop", { width: 1280, height: 150 }, header, gearBox, spectrumAt(80)).maxHeight).toBe(86);
    expect(optionsPanelPlacement("desktop", { width: 1280, height: 150 }, header, gearBox, null).maxHeight).toBe(86);
    expect(optionsPanelPlacement("desktop", { width: 1280, height: 40 }, header, gearBox, null).maxHeight).toBe(0);
    // Without a spectrum it reaches the window's foot.
    expect(optionsPanelPlacement("desktop", { width: 1280, height: 720 }, box(0, 0, 1280, 52), box(1236, 10, 1268, 42), null).maxHeight).toBe(720 - 8 - 56);
  });
});
