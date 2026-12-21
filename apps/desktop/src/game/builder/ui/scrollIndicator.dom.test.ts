// @vitest-environment jsdom
/**
 * The Problem Setter's scroll indicators (scrollIndicator.ts). jsdom lays nothing out, so each scroll area's sizes
 * are set by hand: an overlay scrollbar takes no space (offsetWidth === clientWidth), a classic one does.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  attachPageScrollIndicator, attachScrollIndicator, INDICATOR_INSET_PX, INDICATOR_THICKNESS_PX, installBuilderScrollIndicators,
  SCROLL_INDICATOR_CLASS, watchScrollArea, type ScrollIndicator
} from "./scrollIndicator";

interface Sizes {
  clientWidth: number;
  clientHeight: number;
  offsetWidth: number;
  offsetHeight: number;
  scrollWidth: number;
  scrollHeight: number;
  scrollTop: number;
  scrollLeft: number;
}

/** Give an element fixed (and changeable) layout sizes. */
function size(element: HTMLElement, initial: Partial<Sizes>): Sizes {
  const sizes: Sizes = { clientWidth: 0, clientHeight: 0, offsetWidth: 0, offsetHeight: 0, scrollWidth: 0, scrollHeight: 0, scrollTop: 0, scrollLeft: 0, ...initial };
  for (const key of Object.keys(sizes) as (keyof Sizes)[]) {
    Object.defineProperty(element, key, { configurable: true, get: () => sizes[key], set: (value: number) => { sizes[key] = value; } });
  }
  return sizes;
}

/** Both longhands (jsdom does not expand the overflow shorthand). */
const overflow = (element: HTMLElement, value: string) => Object.assign(element.style, { overflowX: value, overflowY: value });

/** A scroller inside a positioned layer, 300 × 200 with overlay scrollbars (they take no space). */
function area(content: Partial<Sizes> = {}) {
  const layer = document.createElement("section");
  const scroller = document.createElement("div");
  overflow(scroller, "auto");
  scroller.append(document.createElement("div"));
  layer.append(scroller);
  document.body.append(layer);
  const sizes = size(scroller, { clientWidth: 300, offsetWidth: 300, clientHeight: 200, offsetHeight: 200, scrollWidth: 300, scrollHeight: 200, ...content });
  return { layer, scroller, sizes };
}

const px = (value: string) => Number.parseFloat(value);
const track = (indicator: ScrollIndicator, axis: "x" | "y") => indicator.element.querySelector<HTMLElement>(`.b-scroll-track-${axis}`)!;
const thumb = (indicator: ScrollIndicator, axis: "x" | "y") => track(indicator, axis).querySelector<HTMLElement>(".b-scroll-thumb")!;
const translation = (element: HTMLElement) => Number(/translate[XY]\((-?[\d.]+)px\)/.exec(element.style.transform)?.[1] ?? NaN);
/** Drawn: the indicator and the axis's track are both shown. */
const drawn = (indicator: ScrollIndicator, axis: "x" | "y") => !indicator.element.hidden && !track(indicator, axis).hidden;

const open: { dispose(): void }[] = [];
const keep = <T extends { dispose(): void }>(indicator: T) => {
  open.push(indicator);
  return indicator;
};

afterEach(() => {
  for (const indicator of open.splice(0)) indicator.dispose();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("a scroll area whose scrollbars overlay (iOS Safari, Firefox overlay scrollbars)", () => {
  it("shows a thumb sized by the visible share of the content, and moves it as the area scrolls", () => {
    const { layer, scroller, sizes } = area({ scrollHeight: 800 });
    const indicator = keep(attachScrollIndicator(scroller, layer));
    expect(drawn(indicator, "y")).toBe(true);
    expect(drawn(indicator, "x")).toBe(false);
    const length = px(track(indicator, "y").style.height);
    expect(length).toBe(200 - 2 * INDICATOR_INSET_PX);
    expect(px(track(indicator, "y").style.width)).toBe(INDICATOR_THICKNESS_PX);
    expect(px(thumb(indicator, "y").style.height)).toBeCloseTo(length * (200 / 800), 2);
    expect(translation(thumb(indicator, "y"))).toBe(0);

    sizes.scrollTop = 300; // half of the 600 px it can scroll
    scroller.dispatchEvent(new Event("scroll"));
    expect(translation(thumb(indicator, "y"))).toBeCloseTo((length - length / 4) / 2, 1);
    sizes.scrollTop = 600;
    scroller.dispatchEvent(new Event("scroll"));
    expect(translation(thumb(indicator, "y"))).toBeCloseTo(length - length / 4, 1);
    // An overscroll bounce past either end keeps the thumb on its track.
    sizes.scrollTop = -40;
    scroller.dispatchEvent(new Event("scroll"));
    expect(translation(thumb(indicator, "y"))).toBe(0);
  });

  it("draws a bottom track too when the area also scrolls sideways, each stopping short of the corner", () => {
    const { layer, scroller, sizes } = area({ scrollHeight: 400, scrollWidth: 1200 });
    const indicator = keep(attachScrollIndicator(scroller, layer));
    expect(drawn(indicator, "y")).toBe(true);
    expect(drawn(indicator, "x")).toBe(true);
    const corner = INDICATOR_THICKNESS_PX + INDICATOR_INSET_PX;
    const across = px(track(indicator, "x").style.width);
    expect(across).toBe(300 - 2 * INDICATOR_INSET_PX - corner);
    expect(px(track(indicator, "y").style.height)).toBe(200 - 2 * INDICATOR_INSET_PX - corner);
    expect(px(thumb(indicator, "x").style.width)).toBeCloseTo(across * (300 / 1200), 2);
    sizes.scrollLeft = 900;
    scroller.dispatchEvent(new Event("scroll"));
    expect(translation(thumb(indicator, "x"))).toBeCloseTo(across - across / 4, 1);
  });

  it("keeps a thumb long enough to see on a very long area", () => {
    const { layer, scroller } = area({ scrollHeight: 200_000 });
    const indicator = keep(attachScrollIndicator(scroller, layer));
    expect(px(thumb(indicator, "y").style.height)).toBe(24);
  });

  it("follows size and content changes the ResizeObserver reports, and stops observing on dispose", () => {
    const observers: { callback: ResizeObserverCallback; observed: Set<Element>; disconnected: boolean }[] = [];
    vi.stubGlobal("ResizeObserver", class {
      entry: (typeof observers)[number];
      constructor(callback: ResizeObserverCallback) {
        this.entry = { callback, observed: new Set(), disconnected: false };
        observers.push(this.entry);
      }
      observe(element: Element) { this.entry.observed.add(element); this.entry.disconnected = false; }
      unobserve(element: Element) { this.entry.observed.delete(element); }
      disconnect() { this.entry.observed.clear(); this.entry.disconnected = true; }
    });
    const { layer, scroller, sizes } = area();
    const indicator = attachScrollIndicator(scroller, layer);
    expect(indicator.element.hidden).toBe(true);
    const [observer] = observers;
    expect(observer!.observed.has(scroller)).toBe(true);
    expect(observer!.observed.has(scroller.firstElementChild!)).toBe(true);
    // The drawing grows past the visible box.
    sizes.scrollHeight = 600;
    observer!.callback([], {} as ResizeObserver);
    expect(drawn(indicator, "y")).toBe(true);
    expect(px(thumb(indicator, "y").style.height)).toBeCloseTo(px(track(indicator, "y").style.height) / 3, 2);
    indicator.dispose();
    expect(observer!.disconnected).toBe(true);
  });
});

describe("a scroll area the indicator leaves alone", () => {
  it("draws nothing where classic scrollbars take space (the CSS bars show there)", () => {
    const { layer, scroller } = area({ scrollHeight: 800, scrollWidth: 900, offsetWidth: 312, offsetHeight: 212 });
    const indicator = keep(attachScrollIndicator(scroller, layer));
    expect(indicator.element.hidden).toBe(true);
  });

  it("does not count the area's borders as a scrollbar", () => {
    const { layer, scroller } = area({ scrollHeight: 800, offsetWidth: 302, offsetHeight: 202 });
    scroller.style.border = "1px solid black";
    const indicator = keep(attachScrollIndicator(scroller, layer));
    expect(drawn(indicator, "y")).toBe(true);
  });

  it("still draws where fractional borders at a browser zoom level leave under a pixel between offset and client sizes", () => {
    // 0.67px borders: offsetWidth rounds to 302 against a 300 client width, leaving 0.66px that is no scrollbar.
    const { layer, scroller } = area({ scrollHeight: 800, offsetWidth: 302, offsetHeight: 202 });
    scroller.style.border = "0.67px solid black";
    const indicator = keep(attachScrollIndicator(scroller, layer));
    expect(drawn(indicator, "y")).toBe(true);
  });

  it("draws nothing when nothing overflows, or the area is not laid out", () => {
    const { layer, scroller, sizes } = area();
    const indicator = keep(attachScrollIndicator(scroller, layer));
    expect(indicator.element.hidden).toBe(true);
    sizes.scrollHeight = 201; // sub-pixel rounding is not overflow
    indicator.update();
    expect(indicator.element.hidden).toBe(true);
    Object.assign(sizes, { clientWidth: 0, clientHeight: 0, offsetWidth: 0, offsetHeight: 0, scrollHeight: 0, scrollWidth: 0 });
    indicator.update();
    expect(indicator.element.hidden).toBe(true);
  });

  it("draws nothing on an axis the area does not scroll", () => {
    const { layer, scroller } = area({ scrollHeight: 800 });
    overflow(scroller, "hidden");
    const indicator = keep(attachScrollIndicator(scroller, layer));
    expect(indicator.element.hidden).toBe(true);
  });
});

describe("the indicator is decorative", () => {
  it("takes no pointer events, is hidden from assistive technology and sits outside the scroll area", () => {
    const { layer, scroller } = area({ scrollHeight: 800 });
    const indicator = keep(attachScrollIndicator(scroller, layer));
    expect(indicator.element.classList.contains(SCROLL_INDICATOR_CLASS)).toBe(true);
    expect(indicator.element.style.pointerEvents).toBe("none");
    expect(indicator.element.getAttribute("aria-hidden")).toBe("true");
    expect(indicator.element.parentElement).toBe(layer);
    expect(scroller.contains(indicator.element)).toBe(false);
    expect(indicator.element.querySelector("button, a, input, [tabindex]")).toBeNull();
    expect(indicator.element.style.position).toBe("absolute");
  });

  it("is removed, with its listeners, on dispose", () => {
    const { layer, scroller, sizes } = area({ scrollHeight: 800 });
    const removed = vi.spyOn(scroller, "removeEventListener");
    const indicator = attachScrollIndicator(scroller, layer);
    const element = indicator.element;
    expect(translation(thumb(indicator, "y"))).toBe(0);
    indicator.dispose();
    expect(element.isConnected).toBe(false);
    expect(layer.querySelector(`.${SCROLL_INDICATOR_CLASS}`)).toBeNull();
    expect(removed).toHaveBeenCalledWith("scroll", expect.any(Function));
    sizes.scrollTop = 300;
    scroller.dispatchEvent(new Event("scroll"));
    expect(translation(thumb(indicator, "y"))).toBe(0);
    indicator.dispose();
  });

  it("listens passively", () => {
    const { layer, scroller } = area({ scrollHeight: 800 });
    const added = vi.spyOn(scroller, "addEventListener");
    keep(attachScrollIndicator(scroller, layer));
    expect(added).toHaveBeenCalledWith("scroll", expect.any(Function), { passive: true });
  });
});

describe("the page's own indicator", () => {
  function page(sizes: Partial<Sizes>, innerWidth: number) {
    vi.stubGlobal("innerWidth", innerWidth);
    const html = document.documentElement;
    return size(html, { clientWidth: 1024, clientHeight: 600, scrollWidth: 1024, scrollHeight: 600, ...sizes });
  }
  const restore = () => {
    for (const key of ["clientWidth", "clientHeight", "offsetWidth", "offsetHeight", "scrollWidth", "scrollHeight", "scrollTop", "scrollLeft"]) {
      delete (document.documentElement as unknown as Record<string, unknown>)[key];
    }
  };
  afterEach(restore);

  it("is a fixed track on the window's right edge whose thumb follows the page's scroll", () => {
    const sizes = page({ scrollHeight: 2400 }, 1024);
    const root = document.body.appendChild(document.createElement("main"));
    const indicator = keep(attachPageScrollIndicator(document, root));
    expect(indicator.element.style.position).toBe("fixed");
    expect(indicator.element.style.pointerEvents).toBe("none");
    expect(indicator.element.getAttribute("aria-hidden")).toBe("true");
    expect(drawn(indicator, "y")).toBe(true);
    expect(drawn(indicator, "x")).toBe(false);
    expect(track(indicator, "y").style.right).toBe(`${INDICATOR_INSET_PX}px`);
    const length = px(track(indicator, "y").style.height);
    expect(length).toBe(600 - 2 * INDICATOR_INSET_PX);
    expect(px(thumb(indicator, "y").style.height)).toBeCloseTo(length / 4, 2);
    sizes.scrollTop = 900; // half of 1800
    window.dispatchEvent(new Event("scroll"));
    expect(translation(thumb(indicator, "y"))).toBeCloseTo((length - length / 4) / 2, 1);
  });

  it("draws nothing where the window's classic scrollbar takes space, or the page fits", () => {
    page({ scrollHeight: 2400, clientWidth: 1009 }, 1024);
    const root = document.body.appendChild(document.createElement("main"));
    const classic = keep(attachPageScrollIndicator(document, root));
    expect(classic.element.hidden).toBe(true);
    restore();
    page({ scrollHeight: 600 }, 1024);
    const fits = keep(attachPageScrollIndicator(document, root));
    expect(fits.element.hidden).toBe(true);
  });

  /** A stand-in for window.visualViewport: changeable geometry plus the events it fires. */
  function visualViewport(initial: { width: number; height: number; offsetLeft: number; offsetTop: number; pageTop: number }) {
    const target = new EventTarget();
    const viewport = Object.assign(target, { ...initial, pageLeft: 0, scale: 1, onresize: null, onscroll: null, onscrollend: null });
    vi.stubGlobal("visualViewport", viewport);
    return viewport;
  }

  it("follows the visual viewport where there is one (a pinch zoom, an open keyboard), updating on its events", () => {
    page({ scrollHeight: 2400 }, 1024);
    const viewport = visualViewport({ width: 512, height: 300, offsetLeft: 400, offsetTop: 150, pageTop: 150 });
    const added = vi.spyOn(viewport, "addEventListener");
    const removed = vi.spyOn(viewport, "removeEventListener");
    const root = document.body.appendChild(document.createElement("main"));
    const indicator = attachPageScrollIndicator(document, root);
    expect(added).toHaveBeenCalledWith("resize", expect.any(Function), { passive: true });
    expect(added).toHaveBeenCalledWith("scroll", expect.any(Function), { passive: true });
    expect(drawn(indicator, "y")).toBe(true);
    // Placed over the zoomed-in visible region, not the layout viewport.
    expect(px(indicator.element.style.left)).toBe(400);
    expect(px(indicator.element.style.top)).toBe(150);
    expect(px(indicator.element.style.width)).toBe(512);
    expect(px(indicator.element.style.height)).toBe(300);
    const length = px(track(indicator, "y").style.height);
    expect(length).toBe(300 - 2 * INDICATOR_INSET_PX);
    expect(px(thumb(indicator, "y").style.height)).toBeCloseTo(length * (300 / 2400), 2);
    // pageTop 150 of the 2100 the visible region can travel.
    expect(translation(thumb(indicator, "y"))).toBeCloseTo((length - length * (300 / 2400)) * (150 / 2100), 1);

    // The keyboard opens: the visible region shrinks, and the visual viewport reports it.
    Object.assign(viewport, { height: 200, pageTop: 1050, offsetTop: 0 });
    viewport.dispatchEvent(new Event("resize"));
    expect(px(indicator.element.style.height)).toBe(200);
    expect(px(indicator.element.style.top)).toBe(0);
    const shorter = px(track(indicator, "y").style.height);
    expect(shorter).toBe(200 - 2 * INDICATOR_INSET_PX);
    // A pan while zoomed fires only the visual viewport's scroll.
    Object.assign(viewport, { offsetLeft: 0, pageTop: 2200 });
    viewport.dispatchEvent(new Event("scroll"));
    expect(px(indicator.element.style.left)).toBe(0);
    expect(translation(thumb(indicator, "y"))).toBeCloseTo(shorter - px(thumb(indicator, "y").style.height), 1);

    indicator.dispose();
    expect(removed).toHaveBeenCalledWith("resize", expect.any(Function));
    expect(removed).toHaveBeenCalledWith("scroll", expect.any(Function));
  });

  it("uses the layout viewport where there is no visual viewport", () => {
    page({ scrollHeight: 2400 }, 1024);
    vi.stubGlobal("visualViewport", undefined);
    const root = document.body.appendChild(document.createElement("main"));
    const indicator = keep(attachPageScrollIndicator(document, root));
    expect(px(indicator.element.style.left)).toBe(0);
    expect(px(indicator.element.style.top)).toBe(0);
    expect(px(indicator.element.style.width)).toBe(1024);
    expect(px(indicator.element.style.height)).toBe(600);
  });

  it("stops following the page once disposed", () => {
    const sizes = page({ scrollHeight: 2400 }, 1024);
    const root = document.body.appendChild(document.createElement("main"));
    const removed = vi.spyOn(window, "removeEventListener");
    const indicator = attachPageScrollIndicator(document, root);
    indicator.dispose();
    expect(indicator.element.isConnected).toBe(false);
    expect(removed).toHaveBeenCalledWith("scroll", expect.any(Function));
    expect(removed).toHaveBeenCalledWith("resize", expect.any(Function));
    sizes.scrollTop = 900;
    window.dispatchEvent(new Event("scroll"));
    expect(translation(thumb(indicator, "y"))).toBe(0);
  });
});

describe("an area another part of the page renders (the editor's .canvas-region)", () => {
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  const region = () => {
    const element = document.createElement("div");
    element.className = "canvas-region";
    overflow(element, "auto");
    size(element, { clientWidth: 300, offsetWidth: 300, clientHeight: 200, offsetHeight: 200, scrollWidth: 300, scrollHeight: 800 });
    return element;
  };

  it("is found when it appears, followed when it is replaced, and let go on dispose", async () => {
    const layer = document.body.appendChild(document.createElement("section"));
    const host = layer.appendChild(document.createElement("div"));
    const watcher = watchScrollArea(host, ".canvas-region", layer);
    expect(layer.querySelectorAll(`.${SCROLL_INDICATOR_CLASS}`)).toHaveLength(0);
    // The editor loads and renders its canvas.
    const shell = host.appendChild(document.createElement("main"));
    const first = region();
    shell.append(first);
    await tick();
    expect(layer.querySelectorAll(`.${SCROLL_INDICATOR_CLASS}`)).toHaveLength(1);
    expect(layer.querySelector<HTMLElement>(`.${SCROLL_INDICATOR_CLASS}`)!.hidden).toBe(false);
    // Re-rendered: one indicator still, now for the new canvas.
    const second = region();
    first.replaceWith(second);
    await tick();
    expect(layer.querySelectorAll(`.${SCROLL_INDICATOR_CLASS}`)).toHaveLength(1);
    // Removed: no indicator.
    second.remove();
    await tick();
    expect(layer.querySelectorAll(`.${SCROLL_INDICATOR_CLASS}`)).toHaveLength(0);
    shell.append(region());
    await tick();
    expect(layer.querySelectorAll(`.${SCROLL_INDICATOR_CLASS}`)).toHaveLength(1);
    watcher.dispose();
    expect(layer.querySelectorAll(`.${SCROLL_INDICATOR_CLASS}`)).toHaveLength(0);
    shell.replaceChildren(region());
    await tick();
    expect(layer.querySelectorAll(`.${SCROLL_INDICATOR_CLASS}`)).toHaveLength(0);
  });

  it("puts all three of the page's indicators up and takes them all down", async () => {
    const root = document.body.appendChild(document.createElement("main"));
    const canvasLayer = root.appendChild(document.createElement("section"));
    const editorHost = canvasLayer.appendChild(document.createElement("div"));
    editorHost.append(region());
    const zoomLayer = root.appendChild(document.createElement("div"));
    const zoomView = zoomLayer.appendChild(document.createElement("div"));
    const indicators = installBuilderScrollIndicators({ root, editorHost, canvasLayer, zoomView, zoomLayer });
    expect(canvasLayer.querySelectorAll(`:scope > .${SCROLL_INDICATOR_CLASS}`)).toHaveLength(1);
    expect(zoomLayer.querySelectorAll(`:scope > .${SCROLL_INDICATOR_CLASS}`)).toHaveLength(1);
    expect(root.querySelectorAll(`:scope > .${SCROLL_INDICATOR_CLASS}`)).toHaveLength(1);
    expect(editorHost.querySelector(`.${SCROLL_INDICATOR_CLASS}`)).toBeNull();
    indicators.dispose();
    expect(document.querySelectorAll(`.${SCROLL_INDICATOR_CLASS}`)).toHaveLength(0);
  });
});
