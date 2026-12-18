// @vitest-environment jsdom
/**
 * Dragging problems: a mouse drags by the handle, a touch drags only after a long press held still (a finger
 * that moves first is a scroll), the drop place is computed from the tiles' boxes, and Escape cancels.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { DraggableLevels, dropTarget, LONG_PRESS_MS } from "./drag";

type Box = { left: number; top: number; width: number; height: number };
const boxed = (element: HTMLElement, box: Box) => {
  element.getBoundingClientRect = () => ({ ...box, right: box.left + box.width, bottom: box.top + box.height, x: box.left, y: box.top, toJSON: () => ({}) });
};

/** Two levels: the first with tiles a, b, c in one row (100 px wide each), the second empty, below it. */
function levels() {
  const host = document.createElement("div");
  host.innerHTML = `
    <section class="b-level"><div class="b-level-list">
      ${["a", "b", "c"].map(id => `<article class="b-tile" data-problem-id="${id}"><div class="b-tile-head"><button class="b-grip"></button><button class="b-move">↑</button></div></article>`).join("")}
    </div></section>
    <section class="b-level"><div class="b-level-list"></div></section>`;
  document.body.append(host);
  const [first, second] = host.querySelectorAll<HTMLElement>(".b-level");
  boxed(first!, { left: 0, top: 0, width: 400, height: 120 });
  boxed(second!, { left: 0, top: 140, width: 400, height: 80 });
  host.querySelectorAll<HTMLElement>(".b-tile").forEach((tile, index) => boxed(tile, { left: 10 + index * 110, top: 10, width: 100, height: 100 }));
  return host;
}

function pointer(target: EventTarget, type: string, x: number, y: number, pointerType = "mouse") {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperty(event, "pointerId", { value: 1 });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  target.dispatchEvent(event);
  return event;
}

let drag: DraggableLevels | undefined;
afterEach(() => {
  drag?.dispose();
  drag = undefined;
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("drop places", () => {
  it("counts the tiles before the point, row by row, leaving out the dragged one", () => {
    const host = levels();
    const a = host.querySelector<HTMLElement>('[data-problem-id="a"]')!;
    expect(dropTarget(host, 5, 50, a)).toEqual({ level: 0, index: 0 });
    expect(dropTarget(host, 200, 50, a)).toEqual({ level: 0, index: 1 });
    expect(dropTarget(host, 390, 50, a)).toEqual({ level: 0, index: 2 });
    expect(dropTarget(host, 100, 180, a)).toEqual({ level: 1, index: 0 });
    expect(dropTarget(host, 100, 400, a)).toEqual({ level: 1, index: 0 });
  });
});

describe("dragging", () => {
  it("moves a problem with the mouse by its handle, into another level", () => {
    const host = levels();
    const moves: [string, number, number][] = [];
    drag = new DraggableLevels(host, { move: (...args) => moves.push(args) });
    const grip = host.querySelector('[data-problem-id="a"] .b-grip')!;
    pointer(grip, "pointerdown", 50, 50);
    pointer(window, "pointermove", 52, 51);
    expect(drag.dragging).toBe(false);
    pointer(window, "pointermove", 100, 180);
    expect(drag.dragging).toBe(true);
    expect(host.querySelector(".b-drop-into")).not.toBeNull();
    pointer(window, "pointerup", 100, 180);
    expect(moves).toEqual([["a", 1, 0]]);
    expect(host.querySelector(".b-dragging, .b-drop-into")).toBeNull();
  });

  it("does not drag from a tile's other buttons with the mouse, and Escape cancels", () => {
    const host = levels();
    const moves: unknown[] = [];
    drag = new DraggableLevels(host, { move: (...args) => moves.push(args) });
    pointer(host.querySelector('[data-problem-id="a"] .b-move')!, "pointerdown", 50, 50);
    pointer(window, "pointermove", 300, 50);
    expect(drag.dragging).toBe(false);
    pointer(window, "pointerup", 300, 50);
    pointer(host.querySelector('[data-problem-id="a"] .b-grip')!, "pointerdown", 50, 50);
    pointer(window, "pointermove", 300, 50);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    pointer(window, "pointerup", 300, 50);
    expect(moves).toEqual([]);
  });

  it("on touch, drags after a long press held still, and treats a moving finger as a scroll", () => {
    vi.useFakeTimers();
    const host = levels();
    const moves: [string, number, number][] = [];
    drag = new DraggableLevels(host, { move: (...args) => moves.push(args) });
    const head = host.querySelector('[data-problem-id="c"] .b-tile-head')!;
    // A scroll: the finger moves before the long press.
    pointer(head, "pointerdown", 250, 50, "touch");
    pointer(window, "pointermove", 250, 80, "touch");
    vi.advanceTimersByTime(LONG_PRESS_MS + 50);
    expect(drag.dragging).toBe(false);
    pointer(window, "pointerup", 250, 80, "touch");
    // A long press, then a drag to the front.
    pointer(head, "pointerdown", 250, 50, "touch");
    vi.advanceTimersByTime(LONG_PRESS_MS + 10);
    expect(drag.dragging).toBe(true);
    const touchmove = new Event("touchmove", { cancelable: true });
    document.dispatchEvent(touchmove);
    expect(touchmove.defaultPrevented).toBe(true);
    pointer(window, "pointermove", 5, 50, "touch");
    pointer(window, "pointerup", 5, 50, "touch");
    expect(moves).toEqual([["c", 0, 0]]);
    const after = new Event("touchmove", { cancelable: true });
    document.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });
});
