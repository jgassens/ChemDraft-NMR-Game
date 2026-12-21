/**
 * The Problem Setter's own scroll indicators: a thin track and thumb that stay in sight, so it is clear there is
 * more of Step 1's canvas, Step 2's enlarged cut view and the page to see.
 *
 * builder.css styles ::-webkit-scrollbar (and scrollbar-width in Firefox) so that desktop Chromium and Safari show
 * classic scrollbars that never fade. Where the browser still overlays its scrollbars (iOS Safari, which ignores
 * the pseudo-elements' sizing and painting; Firefox with overlay scrollbars; Android Chrome) the scrollbar takes no
 * space and fades once scrolling stops. There, and only there, these indicators draw a track along the right edge
 * (and the bottom edge when the area also scrolls sideways) whose thumb follows the scroll position. Where a
 * classic scrollbar takes space, nothing is drawn.
 *
 * The indicators are decorative: aria-hidden, pointer-events none (they never take a touch, a click or a drawing
 * gesture), outside the editor's DOM (so no export or canvas read sees them) and hidden in print. Every listener is
 * passive, and dispose() removes the elements, listeners and observers.
 */

export const SCROLL_INDICATOR_CLASS = "b-scroll-indicator";
/** How thick a track is, and how far it sits from the area's edge. */
export const INDICATOR_THICKNESS_PX = 6;
export const INDICATOR_INSET_PX = 2;
/** A thumb never shrinks below this (or the track's length, if shorter), so it stays visible on a long area. */
export const MIN_THUMB_PX = 24;

const TRACK_COLOR = "rgba(226, 232, 240, 0.92)";
const THUMB_COLOR = "#64748b";

export interface ScrollIndicator {
  /** The indicator's own element (hidden while it draws nothing). */
  readonly element: HTMLElement;
  /** Read the area again and redraw (a step shown, a dialog opened). */
  update(): void;
  dispose(): void;
}

interface AxisReading {
  /** The visible length, the content's length and how far it is scrolled, all in CSS pixels. */
  client: number;
  scroll: number;
  offset: number;
}

interface Reading {
  /** The area's visible box in the indicator's containing block. */
  box: { left: number; top: number; width: number; height: number };
  vertical?: AxisReading;
  horizontal?: AxisReading;
}

const px = (value: number) => `${Math.round(value * 100) / 100}px`;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/** Overflow larger than this counts (sub-pixel layouts round scrollHeight up). */
const OVERFLOW_SLACK_PX = 1;
/**
 * A scrollbar this narrow or narrower takes no space: the browser overlays it. Fractional borders at some browser
 * zoom levels leave up to about 0.67px between offset and client sizes, so the cutoff is a whole CSS pixel.
 */
const NO_SPACE_PX = 1;

function scrollsOn(value: string): boolean {
  return value === "auto" || value === "scroll" || value === "overlay";
}

function viewOf(element: Element): Window & typeof globalThis {
  return (element.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
}

function resizeObserverOf(win: Window): typeof ResizeObserver | undefined {
  return (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
}

/** The track and thumb for one axis. */
function makeAxis(doc: Document, axis: "x" | "y") {
  const track = doc.createElement("div");
  track.className = `b-scroll-track b-scroll-track-${axis}`;
  Object.assign(track.style, {
    position: "absolute",
    borderRadius: "9999px",
    background: TRACK_COLOR,
    boxShadow: "0 0 0 1px rgba(255, 255, 255, 0.7)"
  });
  const thumb = doc.createElement("div");
  thumb.className = "b-scroll-thumb";
  Object.assign(thumb.style, { position: "absolute", left: "0", top: "0", borderRadius: "9999px", background: THUMB_COLOR });
  track.append(thumb);
  return { track, thumb };
}

/** Draw one axis's thumb along a track of the given length; the track hides when the axis does not scroll or is too short. */
function drawAxis(parts: { track: HTMLElement; thumb: HTMLElement }, axis: "x" | "y", reading: AxisReading | undefined, trackLength: number): void {
  if (!reading || trackLength < INDICATOR_THICKNESS_PX * 2) {
    parts.track.hidden = true;
    return;
  }
  parts.track.hidden = false;
  const length = clamp(trackLength * (reading.client / reading.scroll), Math.min(MIN_THUMB_PX, trackLength), trackLength);
  const range = reading.scroll - reading.client;
  const travel = (trackLength - length) * clamp(range > 0 ? reading.offset / range : 0, 0, 1);
  const { track, thumb } = parts;
  if (axis === "y") {
    Object.assign(track.style, { right: px(INDICATOR_INSET_PX), top: px(INDICATOR_INSET_PX), width: px(INDICATOR_THICKNESS_PX), height: px(trackLength) });
    Object.assign(thumb.style, { width: "100%", height: px(length), transform: `translateY(${px(travel)})` });
  } else {
    Object.assign(track.style, { left: px(INDICATOR_INSET_PX), bottom: px(INDICATOR_INSET_PX), height: px(INDICATOR_THICKNESS_PX), width: px(trackLength) });
    Object.assign(thumb.style, { height: "100%", width: px(length), transform: `translateX(${px(travel)})` });
  }
}

/** The shared part: the elements, drawing a reading, and teardown. */
function createIndicator(
  layer: HTMLElement,
  position: "absolute" | "fixed",
  read: () => Reading | undefined,
  subscribe: (update: () => void) => (() => void)[]
): ScrollIndicator {
  const doc = layer.ownerDocument;
  const element = doc.createElement("div");
  element.className = SCROLL_INDICATOR_CLASS;
  element.setAttribute("aria-hidden", "true");
  element.hidden = true;
  Object.assign(element.style, { position, pointerEvents: "none", userSelect: "none", zIndex: position === "fixed" ? "40" : "1" });
  const y = makeAxis(doc, "y");
  const x = makeAxis(doc, "x");
  element.append(y.track, x.track);
  layer.append(element);

  let disposed = false;
  const update = () => {
    if (disposed) return;
    const reading = read();
    if (!reading || (!reading.vertical && !reading.horizontal)) {
      element.hidden = true;
      return;
    }
    const { box, vertical, horizontal } = reading;
    Object.assign(element.style, { left: px(box.left), top: px(box.top), width: px(box.width), height: px(box.height) });
    // Where both axes scroll, each track stops short of the other's, as classic scrollbars leave a corner.
    const corner = INDICATOR_THICKNESS_PX + INDICATOR_INSET_PX;
    drawAxis(y, "y", vertical, box.height - 2 * INDICATOR_INSET_PX - (horizontal ? corner : 0));
    drawAxis(x, "x", horizontal, box.width - 2 * INDICATOR_INSET_PX - (vertical ? corner : 0));
    element.hidden = y.track.hidden && x.track.hidden;
  };
  const removers = subscribe(update);
  update();
  return {
    element,
    update,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const remove of removers.splice(0)) remove();
      element.remove();
    }
  };
}

/**
 * An indicator for a scrolling element, drawn in `layer`: a positioned ancestor of the scroller that does not
 * scroll itself, so the indicator moves with the page without being repositioned on every page scroll.
 */
export function attachScrollIndicator(scroller: HTMLElement, layer: HTMLElement): ScrollIndicator {
  const win = viewOf(scroller);
  const read = (): Reading | undefined => {
    if (!scroller.isConnected) return undefined;
    const style = win.getComputedStyle(scroller);
    const border = (side: "top" | "right" | "bottom" | "left") => Number.parseFloat(style.getPropertyValue(`border-${side}-width`)) || 0;
    // The space the browser's own scrollbars take: none where it overlays them.
    const verticalBar = scroller.offsetWidth - scroller.clientWidth - border("left") - border("right");
    const horizontalBar = scroller.offsetHeight - scroller.clientHeight - border("top") - border("bottom");
    const overflowY = style.overflowY;
    const overflowX = style.overflowX;
    const vertical = scrollsOn(overflowY) && scroller.clientHeight > 0 && scroller.scrollHeight - scroller.clientHeight > OVERFLOW_SLACK_PX && verticalBar <= NO_SPACE_PX
      ? { client: scroller.clientHeight, scroll: scroller.scrollHeight, offset: scroller.scrollTop }
      : undefined;
    const horizontal = scrollsOn(overflowX) && scroller.clientWidth > 0 && scroller.scrollWidth - scroller.clientWidth > OVERFLOW_SLACK_PX && horizontalBar <= NO_SPACE_PX
      ? { client: scroller.clientWidth, scroll: scroller.scrollWidth, offset: scroller.scrollLeft }
      : undefined;
    if (!vertical && !horizontal) return { box: { left: 0, top: 0, width: 0, height: 0 } };
    const area = scroller.getBoundingClientRect();
    const frame = layer.getBoundingClientRect();
    return {
      box: {
        left: area.left - frame.left - layer.clientLeft + layer.scrollLeft + border("left"),
        top: area.top - frame.top - layer.clientTop + layer.scrollTop + border("top"),
        width: scroller.clientWidth,
        height: scroller.clientHeight
      },
      vertical,
      horizontal
    };
  };
  return createIndicator(layer, "absolute", read, update => {
    const removers: (() => void)[] = [];
    const on = (target: EventTarget, type: string) => {
      target.addEventListener(type, update, { passive: true });
      removers.push(() => target.removeEventListener(type, update));
    };
    on(scroller, "scroll");
    on(win, "resize");
    // Size changes of the area, of what it holds (the editor's zoom, a new drawing) and of the layer it sits in.
    const Observer = resizeObserverOf(win);
    if (Observer) {
      const sizes = new Observer(update);
      const observeAll = () => {
        sizes.disconnect();
        sizes.observe(scroller);
        sizes.observe(layer);
        for (const child of scroller.children) sizes.observe(child);
      };
      observeAll();
      const children = new win.MutationObserver(() => {
        observeAll();
        update();
      });
      children.observe(scroller, { childList: true });
      removers.push(() => children.disconnect(), () => sizes.disconnect());
    }
    return removers;
  });
}

/**
 * The page's own indicator: fixed along the right edge of what is on screen, drawn in `layer`. With
 * window.visualViewport it is sized and placed by the visual viewport, so a pinch zoom or an open keyboard on iOS
 * Safari does not push it off the visible edge; without, by the layout viewport.
 */
export function attachPageScrollIndicator(doc: Document, layer: HTMLElement): ScrollIndicator {
  const win = doc.defaultView ?? window;
  const read = (): Reading | undefined => {
    const html = doc.documentElement;
    const scrolling = doc.scrollingElement ?? html;
    const style = win.getComputedStyle(html);
    const bodyStyle = doc.body ? win.getComputedStyle(doc.body) : undefined;
    // The page does not scroll at all when the viewport hides its overflow: html's, or body's while html's is visible.
    const htmlY = style.overflowY;
    const viewportY = htmlY === "" || htmlY === "visible" ? bodyStyle?.overflowY : htmlY;
    if (viewportY === "hidden" || viewportY === "clip") return undefined;
    const scroll = scrolling.scrollHeight;
    // The window's scrollbar is outside html's client box: innerWidth counts it, clientWidth does not.
    const bar = win.innerWidth - html.clientWidth;
    // Where the browser reports the visual viewport (what is actually on screen after a pinch zoom, above an open
    // on-screen keyboard), the track follows it; otherwise the layout viewport.
    const visual = win.visualViewport;
    const box = visual
      ? { left: visual.offsetLeft, top: visual.offsetTop, width: visual.width, height: visual.height }
      : { left: 0, top: 0, width: html.clientWidth, height: html.clientHeight };
    const client = box.height;
    const offset = visual ? visual.pageTop : scrolling.scrollTop;
    const vertical = client > 0 && scroll - client > OVERFLOW_SLACK_PX && bar <= NO_SPACE_PX
      ? { client, scroll, offset }
      : undefined;
    return { box, vertical };
  };
  return createIndicator(layer, "fixed", read, update => {
    const removers: (() => void)[] = [];
    const on = (target: EventTarget, type: string) => {
      target.addEventListener(type, update, { passive: true });
      removers.push(() => target.removeEventListener(type, update));
    };
    on(win, "scroll");
    on(win, "resize");
    // A pinch zoom, a pan while zoomed and the on-screen keyboard move the visual viewport without a window event.
    if (win.visualViewport) {
      on(win.visualViewport, "resize");
      on(win.visualViewport, "scroll");
    }
    // The page's length changes with its content (Step 2's tiles, a report, the other step).
    const Observer = resizeObserverOf(win);
    if (Observer) {
      const sizes = new Observer(update);
      sizes.observe(doc.documentElement);
      if (doc.body) sizes.observe(doc.body);
      removers.push(() => sizes.disconnect());
    }
    return removers;
  });
}

/**
 * An indicator for the first `selector` inside `container`, which another part of the page renders and may
 * replace (the editor's .canvas-region appears once the editor has loaded): attached when it appears, moved to a
 * replacement, removed when it goes.
 */
export function watchScrollArea(container: HTMLElement, selector: string, layer: HTMLElement): Pick<ScrollIndicator, "update" | "dispose"> {
  const win = viewOf(container);
  let scroller: HTMLElement | undefined;
  let indicator: ScrollIndicator | undefined;
  let disposed = false;
  const find = () => {
    if (disposed || (scroller?.isConnected && container.contains(scroller))) return;
    indicator?.dispose();
    indicator = undefined;
    scroller = container.querySelector<HTMLElement>(selector) ?? undefined;
    if (scroller) indicator = attachScrollIndicator(scroller, layer);
  };
  // The check is an identity test until the area is replaced, so the editor's frequent redraws cost next to nothing.
  const watcher = new win.MutationObserver(find);
  watcher.observe(container, { childList: true, subtree: true });
  find();
  return {
    update() {
      find();
      indicator?.update();
    },
    dispose() {
      disposed = true;
      watcher.disconnect();
      indicator?.dispose();
      indicator = undefined;
      scroller = undefined;
    }
  };
}

/** The Problem Setter's three scroll areas: Step 1's canvas, Step 2's enlarged cut view and the page. */
export function installBuilderScrollIndicators(parts: {
  root: HTMLElement;
  editorHost: HTMLElement;
  canvasLayer: HTMLElement;
  zoomView: HTMLElement;
  zoomLayer: HTMLElement;
}): Pick<ScrollIndicator, "update" | "dispose"> {
  const canvas = watchScrollArea(parts.editorHost, ".canvas-region", parts.canvasLayer);
  const zoom = attachScrollIndicator(parts.zoomView, parts.zoomLayer);
  const page = attachPageScrollIndicator(parts.root.ownerDocument, parts.root);
  const all = [canvas, zoom, page];
  return {
    update() {
      for (const indicator of all) indicator.update();
    },
    dispose() {
      for (const indicator of all) indicator.dispose();
    }
  };
}
