// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MARK_BODY_HTML } from "./markup";
import { createTutorial } from "./tutorial";
import { createTutorialDemo } from "./tutorialDemos";

const FORBIDDEN = /press o|press n|press l|Ctrl|Cmd|Escape|click|Click|point at|Point at/;

describe("How to play on a touch screen", () => {
  let tutorial: ReturnType<typeof createTutorial> | undefined;
  const element = (id: string) => document.getElementById(id)!;
  const setPointer = (coarse: boolean) => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true, writable: true,
      value: (query: string) => ({ matches: coarse && query.includes("pointer: coarse"), media: query, addEventListener() {}, removeEventListener() {} })
    });
  };
  const cards = (coarse: boolean, platform: "macos" | "windows" = "windows") => {
    setPointer(coarse);
    tutorial = createTutorial(document, () => {}, platform);
    tutorial.showFirstRun();
    const texts: string[] = [];
    for (let i = 1; i <= 9; i++) {
      texts.push(element("tutorial-content").textContent ?? "");
      if (i < 9) element("tutorial-next").click();
    }
    tutorial.dispose();
    tutorial = undefined;
    localStorage.clear();
    return texts;
  };
  beforeEach(() => { localStorage.clear(); document.body.innerHTML = MARK_BODY_HTML; });
  afterEach(() => {
    tutorial?.dispose();
    tutorial = undefined;
    delete (window as { matchMedia?: unknown }).matchMedia;
    document.body.innerHTML = "";
  });

  it("gives touch wording on every card, with no keyboard or mouse instruction", () => {
    const touch = cards(true);
    expect(touch).toHaveLength(9);
    for (const text of touch) expect(text).not.toMatch(FORBIDDEN);
    expect(touch[2]).toBe("Tap empty canvas to draw a C-C bond; tap an atom to add a bonded carbon. Select the single bond tool first. To add an oxygen, tap an atom to add a carbon, then pick O in the toolbar and tap the new end atom. An element changes the atom you tap; it does not add one. With the single bond tool, tap a bond itself to cycle single → double → triple, making C=O or C=C.");
    expect(touch[3]).toBe("To make the ketone C-C(=O)-C, select the single bond tool and tap empty canvas. Tap the right carbon to add another, then tap the middle carbon to add a branch. Pick O and tap the branch end, then pick the single bond tool and tap the C-O bond to make it double.");
    expect(touch[4]).toBe("Pick N, Cl, F or Br and tap an atom to change it; the element stays selected until you pick another tool or press Clear. The hexagon places benzene, the eraser removes an atom or bond, and the curved arrow undoes.");
    expect(touch[5]).toContain("tap a red circled bond end");
    expect(touch[5]).toContain("Tap Break a Bond");
    expect(touch[6]).toContain("Tap a lettered peak");
  });

  it("leaves the desktop text exactly as it was", () => {
    const desktop = cards(false);
    expect(desktop[2]).toBe("Click empty canvas to draw a C-C bond; click an atom to add a bonded carbon. In Draw, select the single bond tool first. To add an oxygen, first click an atom to add a carbon, then point at the new end atom and press lowercase o to change it to O. A letter changes the atom you point at; it does not add one. With the single bond tool, click a bond itself to cycle single → double → triple, making C=O or C=C.");
    expect(desktop[3]).toBe("To make the ketone C-C(=O)-C, select the single bond tool and click empty canvas. Click the right carbon to add another, then click the middle carbon to add a branch. Point at the branch end and press o, then click the C-O bond to make it double.");
    expect(desktop[4]).toBe("Point at an atom and press n, l (Cl), f or b (Br) to change it; toolbar elements relabel the atom you click and stay selected until you pick another tool, press Clear, or press Escape. The hexagon places benzene, the eraser (or e) removes an atom or bond, and Ctrl+Z undoes.");
    expect(cards(false, "macos")[4]).toContain("Cmd+Z undoes.");
    expect(desktop[5]).toContain("click a red circled bond end");
    expect(desktop[6]).toContain("Click a lettered peak");
  });

  it("draws no key cap in a touch demo, and keeps them on desktop", () => {
    for (const id of ["draw", "ketone", "elements"] as const) {
      for (const reducedMotion of [false, true]) {
        const touch = createTutorialDemo(document, id, { platform: "windows", reducedMotion, coarsePointer: true });
        expect(touch.querySelector("[data-keycap]")).toBeNull();
        expect(touch.getAttribute("aria-label")).not.toMatch(FORBIDDEN);
        expect(touch.querySelector("[data-atom-label]")).not.toBeNull();
      }
      const desktop = createTutorialDemo(document, id, { platform: "windows", reducedMotion: false });
      expect(desktop.querySelector("[data-keycap]")).not.toBeNull();
    }
    const fragments = createTutorialDemo(document, "fragments", { platform: "windows", reducedMotion: false, coarsePointer: true });
    expect(fragments.getAttribute("aria-label")).not.toMatch(FORBIDDEN);
  });

  it("uses the touch demo inside the card on a coarse pointer", () => {
    setPointer(true);
    tutorial = createTutorial(document, () => {});
    tutorial.showFirstRun();
    for (let i = 0; i < 4; i++) element("tutorial-next").click();
    expect(document.querySelector("#tutorial-demo [data-keycap]")).toBeNull();
  });
});
