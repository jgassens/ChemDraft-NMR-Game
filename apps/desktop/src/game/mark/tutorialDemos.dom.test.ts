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
  // A fake prefers-reduced-motion setting whose value can change while the tutorial is open.
  const motion = { reduce: false, listeners: new Set<() => void>() };
  const setReducedMotion = (reduce: boolean) => {
    motion.reduce = reduce;
    Object.defineProperty(window, "matchMedia", {
      configurable: true, writable: true,
      value: (query: string) => ({
        get matches() { return motion.reduce && query.includes("prefers-reduced-motion: reduce"); },
        media: query,
        addEventListener: (type: string, listener: () => void) => { if (type === "change") motion.listeners.add(listener); },
        removeEventListener: (type: string, listener: () => void) => { if (type === "change") motion.listeners.delete(listener); }
      })
    });
  };
  const changeReducedMotion = (reduce: boolean) => {
    motion.reduce = reduce;
    for (const listener of [...motion.listeners]) listener();
  };
  const toggle = () => document.querySelector<HTMLButtonElement>("#tutorial-demo [data-tutorial-demo-toggle]");
  beforeEach(() => {
    motion.reduce = false;
    motion.listeners.clear();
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
    expect(demos()).toHaveLength(1);
    expect(demos()[0]).toBe(shown);
    expect(shown.isConnected).toBe(true);
  });

  it("removes the demo on close and on dispose", () => {
    open();
    goTo(5);
    element("tutorial-skip").click();
    expect(document.getElementById("tutorial-demo")).toBeNull();
    // The game enables this button once it is ready; do the same so the click really reopens.
    const opener = element("btn-how-to-play") as HTMLButtonElement;
    opener.disabled = false;
    opener.click();
    expect(element("tutorial-overlay").hidden).toBe(false);
    expect(element("tutorial-counter").textContent).toBe("Step 1 of 9");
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
    const css = svg.querySelector("style")!.textContent!;
    const keyframes = (node: Element) => {
      const name = node.getAttribute("class")!;
      return new RegExp(`@keyframes ${name}\\{(.*?\\})\\}`).exec(css)![1];
    };
    const line = (x1: number, y1: number, x2: number, y2: number) =>
      svg.querySelector(`:scope > line[x1="${x1}"][y1="${y1}"][x2="${x2}"][y2="${y2}"]`);
    // The bond that joins the pieces (the old open ends) is hidden at first and stays at the end.
    const joining = line(117, 78, 143, 63)!;
    expect(joining).not.toBeNull();
    expect(keyframes(joining)).toMatch(/^0%\{opacity:0\}.*100%\{opacity:1\}$/);
    // The open ends are gone by the end of the loop.
    for (const end of svg.querySelectorAll("[data-open-end]")) expect(keyframes(end)).toMatch(/100%\{opacity:0\}$/);
  });

  it("ends the fragments card on one joined piece, C-C-C(=O)-C", () => {
    const svg = createTutorialDemo(document, "fragments", { platform: "windows", reducedMotion: true });
    expect(svg.querySelector("[data-open-end]")).toBeNull();
    // One piece card (the outer panel aside), plain like every card: no piece is special.
    const cards = [...svg.querySelectorAll(":scope > rect")].slice(1);
    expect(cards).toHaveLength(1);
    expect(cards[0].getAttribute("fill")).toBe("#ffffff");
    // The single bonds form one chain j0-j1-j2-j3, with the C=O on j2.
    const singles = [...svg.querySelectorAll(":scope > line")].map(node =>
      ["x1", "y1", "x2", "y2"].map(name => node.getAttribute(name)).join(","));
    expect(singles).toEqual(["91,63,117,78", "117,78,143,63", "143,63,169,78"]);
    const double = [...svg.querySelectorAll(":scope > g")].filter(node => node.querySelectorAll("line").length === 2);
    expect(double).toHaveLength(1);
    expect([...svg.querySelectorAll("[data-atom-label]")].map(node => node.textContent)).toEqual(["O"]);
  });

  it("holds the card 5 cursor on each target through its click and visible response", () => {
    const svg = createTutorialDemo(document, "elements", { platform: "windows", reducedMotion: false });
    const css = svg.querySelector("style")!.textContent!;
    const cursorFrames = /@keyframes smtd-elements-cursor\{(.*?)\}\}/.exec(css)![1];
    const path = [...cursorFrames.matchAll(/([\d.]+)%\{transform:translate\(([\d.]+)px,([\d.]+)px\)/g)]
      .map(([, pct, x, y]) => ({ t: Number(pct) / 100 * 7.5, x: Number(x), y: Number(y) }));
    // The cursor rests at a target when the waypoints on both sides of the moment are that target.
    const restsAt = (t: number, x: number, y: number) => {
      const before = [...path].reverse().find(point => point.t <= t)!;
      const after = path.find(point => point.t >= t)!;
      for (const point of [before, after]) {
        expect(point.x).toBeCloseTo(x, 1);
        expect(point.y).toBeCloseTo(y, 1);
      }
    };
    // Benzene centre, and the midpoint of the ring bond the eraser removes (ring atoms at -30° and 30°).
    const center = [180, 62] as const;
    const erasedMid = [180 + 24 * Math.cos(Math.PI / 6), 62] as const;
    const hexLit = svg.querySelector<SVGRectElement>(":scope > rect[x=\"10\"][y=\"26\"]")!;
    const eraserLit = svg.querySelector<SVGRectElement>(":scope > rect[x=\"10\"][y=\"56\"]")!;
    const appears = (node: Element) => Number(/([\d.]+)%\{opacity:1\}/.exec(new RegExp(`@keyframes ${node.getAttribute("class")}\\{(.*?)\\}\\}`).exec(css)![1])![1]) / 100 * 7.5;
    // Hexagon button: clicked, then lit, with the cursor on it the whole time.
    const hexOn = appears(hexLit);
    for (const t of [hexOn - 0.1, hexOn, hexOn + 0.1]) restsAt(t, 21, 37);
    // Eraser button likewise.
    const eraserOn = appears(eraserLit);
    for (const t of [eraserOn - 0.1, eraserOn, eraserOn + 0.1]) restsAt(t, 21, 67);
    // Benzene placed on the canvas, and the erased bond, with the cursor still there.
    for (const t of [3.5, 3.6]) restsAt(t, center[0], center[1]);
    for (const t of [5.35, 5.45]) restsAt(t, erasedMid[0], erasedMid[1]);
  });

  it("pauses and plays an animated demo with a labelled, keyboard-reachable button", () => {
    open();
    goTo(3);
    const svg = demos()[0];
    const button = toggle()!;
    expect(button).not.toBeNull();
    expect(button.tagName).toBe("BUTTON");
    expect(button.type).toBe("button");
    expect(button.closest("#tutorial-dialog")).not.toBeNull();
    expect(button.previousElementSibling).toBe(svg);
    expect(button.getAttribute("aria-label")).toBe("Pause animation");
    expect(svg.hasAttribute("data-paused")).toBe(false);
    const css = svg.querySelector("style")!.textContent!;
    expect(css).toContain('[data-tutorial-demo="draw"][data-paused] [class^="smtd-draw-"]{animation-play-state:paused}');

    button.click();
    expect(svg.hasAttribute("data-paused")).toBe(true);
    expect(button.getAttribute("aria-label")).toBe("Play animation");
    button.click();
    expect(svg.hasAttribute("data-paused")).toBe(false);
    expect(button.getAttribute("aria-label")).toBe("Pause animation");

    // Tab from the last dialog button wraps to the demo button first.
    element("tutorial-next").focus();
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    element("tutorial-next").dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(button);

    // A pause carries to the next demo until Play is pressed.
    button.click();
    element("tutorial-next").click();
    expect(demos()[0].hasAttribute("data-paused")).toBe(true);
    expect(toggle()!.getAttribute("aria-label")).toBe("Play animation");
  });

  it("follows a live change to reduced motion and stops listening when the demo goes", () => {
    setReducedMotion(false);
    open();
    expect(motion.listeners.size).toBe(0);
    goTo(3);
    expect(motion.listeners.size).toBe(1);
    expect(demos()[0].getAttribute("data-motion")).toBe("animated");
    toggle()!.focus();

    changeReducedMotion(true);
    expect(demos()).toHaveLength(1);
    expect(demos()[0].getAttribute("data-motion")).toBe("static");
    expect(demos()[0].querySelector("style")).toBeNull();
    expect(toggle()).toBeNull();
    expect(document.activeElement).toBe(element("tutorial-dialog"));

    changeReducedMotion(false);
    expect(demos()[0].getAttribute("data-motion")).toBe("animated");
    expect(toggle()).not.toBeNull();

    // Step changes swap the listener rather than adding another; a card with no demo drops it.
    element("tutorial-next").click();
    expect(motion.listeners.size).toBe(1);
    goTo(7);
    expect(motion.listeners.size).toBe(0);
    goTo(6);
    expect(motion.listeners.size).toBe(1);
    element("tutorial-skip").click();
    expect(motion.listeners.size).toBe(0);
    (element("btn-how-to-play") as HTMLButtonElement).disabled = false;
    element("btn-how-to-play").click();
    goTo(5);
    expect(motion.listeners.size).toBe(1);
    tutorial!.dispose();
    tutorial = undefined;
    expect(motion.listeners.size).toBe(0);
    changeReducedMotion(true);
    expect(document.querySelector("svg[data-tutorial-demo]")).toBeNull();
  });
});
