// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MARK_BODY_HTML } from "./markup";
import { createTutorial } from "./tutorial";
import { createTutorialDemo, type TutorialDemoId } from "./tutorialDemos";

const DEMO_STEPS: Record<number, TutorialDemoId> = { 3: "draw", 4: "ketone", 5: "elements", 6: "fragments" };

describe("How to play mini-demos", () => {
  let tutorial: ReturnType<typeof createTutorial> | undefined;
  const element = (id: string) => document.getElementById(id)!;
  const demos = () => [...element("tutorial-dialog").querySelectorAll<SVGSVGElement>("svg[role='img']")];
  const open = (platform: "macos" | "windows" = "windows") => {
    tutorial = createTutorial(document, () => {}, platform);
    tutorial.showFirstRun();
  };
  const goTo = (step: number) => {
    const current = () => Number(/Step (\d+)/.exec(element("tutorial-counter").textContent ?? "")![1]);
    for (let guard = 0; current() !== step; guard++) {
      if (guard > 9) throw new Error(`cannot reach step ${step}`);
      element(current() < step ? "tutorial-next" : "tutorial-back").click();
    }
  };
  const setReducedMotion = (reduce: boolean) => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true, writable: true,
      value: (query: string) => ({ matches: reduce && query.includes("prefers-reduced-motion: reduce"), media: query })
    });
  };
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = MARK_BODY_HTML;
  });
  afterEach(() => {
    tutorial?.dispose();
    tutorial = undefined;
    delete (window as { matchMedia?: unknown }).matchMedia;
    document.body.innerHTML = "";
  });

  it("shows exactly one labelled demo on cards 3-6 and none on the others", () => {
    open();
    for (let step = 1; step <= 9; step++) {
      goTo(step);
      const shown = demos();
      if (DEMO_STEPS[step]) {
        expect(shown).toHaveLength(1);
        expect(shown[0].getAttribute("data-tutorial-demo")).toBe(DEMO_STEPS[step]);
        expect(shown[0].getAttribute("aria-label")?.trim()).toBeTruthy();
        expect(shown[0].closest("#tutorial-demo")?.previousElementSibling).toBe(element("tutorial-content"));
        expect(element("tutorial-content").querySelector("svg")).toBeNull();
      } else {
        expect(shown).toHaveLength(0);
        expect(document.getElementById("tutorial-demo")).toBeNull();
      }
    }
  });

  it("replaces the demo when the step changes instead of accumulating", () => {
    open();
    goTo(3);
    const first = demos()[0];
    element("tutorial-next").click();
    expect(demos()).toHaveLength(1);
    expect(demos()[0]).not.toBe(first);
    expect(first.isConnected).toBe(false);
    element("tutorial-next").click();
    element("tutorial-back").click();
    element("tutorial-back").click();
    expect(demos()).toHaveLength(1);
    expect(demos()[0].getAttribute("data-tutorial-demo")).toBe("draw");
    expect(document.querySelectorAll("#tutorial-demo")).toHaveLength(1);
  });

  it("keeps the running demo across a resize", () => {
    open();
    goTo(4);
    const shown = demos()[0];
    window.dispatchEvent(new Event("resize"));
    expect(demos()).toEqual([shown]);
  });

  it("removes the demo on close and on dispose", () => {
    open();
    goTo(5);
    element("tutorial-skip").click();
    expect(document.getElementById("tutorial-demo")).toBeNull();
    element("btn-how-to-play").click();
    goTo(6);
    expect(demos()).toHaveLength(1);
    tutorial!.dispose();
    tutorial = undefined;
    expect(document.getElementById("tutorial-demo")).toBeNull();
    expect(document.querySelector("svg[data-tutorial-demo]")).toBeNull();
  });

  it("animates with prefixed keyframes inside the SVG", () => {
    open();
    goTo(3);
    const svg = demos()[0];
    expect(svg.getAttribute("data-motion")).toBe("animated");
    const css = svg.querySelector("style")?.textContent ?? "";
    expect(css).toContain("@keyframes smtd-draw-");
    expect(css).toContain("infinite");
    const classes = [...svg.querySelectorAll("[class]")].map(node => node.getAttribute("class")!);
    expect(classes.length).toBeGreaterThan(0);
    for (const name of classes) expect(name).toMatch(/^smtd-draw-/);
    expect(svg.querySelector("[data-cursor]")).not.toBeNull();
  });

  it("shows a static final frame when reduced motion is requested", () => {
    setReducedMotion(true);
    open();
    for (const step of [3, 4, 5, 6]) {
      goTo(step);
      const svg = demos()[0];
      expect(svg.getAttribute("data-motion")).toBe("static");
      expect(svg.querySelector("style")).toBeNull();
      expect(svg.querySelector("[class]")).toBeNull();
      expect(svg.querySelector("[data-cursor]")).toBeNull();
      expect(svg.outerHTML).not.toMatch(/animation|@keyframes/);
    }
    goTo(4);
    const ketone = demos()[0];
    expect([...ketone.querySelectorAll("[data-atom-label]")].map(node => node.textContent)).toEqual(["O"]);
    goTo(5);
    const elements = demos()[0];
    expect([...elements.querySelectorAll("[data-atom-label]")].map(node => node.textContent)).toEqual(["Cl"]);
    goTo(6);
    expect(demos()[0].querySelector("[data-open-end]")).toBeNull();
  });

  it.each([["macos", "Cmd+Z", "Ctrl+Z"], ["windows", "Ctrl+Z", "Cmd+Z"]] as const)("shows the %s undo key cap", (platform, shown, hidden) => {
    open(platform);
    goTo(5);
    const caps = [...demos()[0].querySelectorAll("[data-keycap]")].map(node => node.getAttribute("data-keycap"));
    expect(caps).toContain(shown);
    expect(caps).not.toContain(hidden);
    expect(demos()[0].getAttribute("aria-label")).toContain(shown);
  });

  it("builds detached pictures that leave the document alone", () => {
    const before = document.body.innerHTML;
    for (const id of ["draw", "ketone", "elements", "fragments"] as const) {
      for (const reducedMotion of [false, true]) {
        const svg = createTutorialDemo(document, id, { platform: "windows", reducedMotion });
        expect(svg.isConnected).toBe(false);
        expect(svg.getAttribute("role")).toBe("img");
        expect(svg.getAttribute("viewBox")).toBe("0 0 260 120");
      }
    }
    expect(document.body.innerHTML).toBe(before);
  });

  it("draws the fragments card with red open bond ends that join into one piece", () => {
    const svg = createTutorialDemo(document, "fragments", { platform: "windows", reducedMotion: false });
    expect(svg.querySelectorAll("[data-open-end]")).toHaveLength(2);
    expect(svg.getAttribute("aria-label")).toMatch(/joins the two pieces into one/);
  });
});
