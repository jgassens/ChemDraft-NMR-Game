/**
 * Dragging problems between and within levels with pointer events, telling a scroll from a drag:
 * - with a mouse or pen, the tile's handle (.b-grip) drags once the pointer has moved a few pixels;
 * - on touch, a press held still for LONG_PRESS_MS on the handle or the tile's head starts the drag; a finger
 *   that moves first is a scroll and nothing is dragged. Once dragging, touch scrolling is held off.
 * While dragging, the window scrolls when the pointer nears its top or bottom edge, so a problem can be carried
 * across levels that are off screen. The drop place is shown by marking the tile it goes before (or the empty
 * level, or the end of a level) without moving anything; Escape or a cancelled pointer drops nothing.
 * The tiles' up, down and to-level buttons do the same by keyboard and on any phone.
 */
export const LONG_PRESS_MS = 400;
/** A touch that moves this far before the long press is a scroll. */
export const SCROLL_SLOP_PX = 8;
/** A mouse drag starts after this much movement (a click on the handle is not a drag). */
export const DRAG_START_PX = 4;
/** Autoscroll zone at the window's top and bottom, CSS pixels. */
export const AUTOSCROLL_EDGE_PX = 56;

export interface DragTarget {
  level: number;
  index: number;
}

export interface DraggableLevelsOptions {
  move(problemId: string, level: number, index: number): void;
}

const MARK_CLASSES = ["b-drop-before", "b-drop-after", "b-drop-into"];

/** Where a point drops among the levels in `host` (`.b-level` sections, `.b-tile` tiles), leaving out `dragged`. */
export function dropTarget(host: HTMLElement, x: number, y: number, dragged: HTMLElement): DragTarget | undefined {
  const levels = [...host.querySelectorAll<HTMLElement>(".b-level")];
  if (!levels.length) return undefined;
  let level = 0;
  let best = Infinity;
  levels.forEach((section, index) => {
    const rect = section.getBoundingClientRect();
    const distance = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
    if (distance < best) {
      best = distance;
      level = index;
    }
  });
  const tiles = [...levels[level]!.querySelectorAll<HTMLElement>(".b-tile")].filter(tile => tile !== dragged);
  // Tiles run in rows: a tile is before the point when it ends above it, or shares its row and is left of it.
  const index = tiles.filter(tile => {
    const rect = tile.getBoundingClientRect();
    if (rect.bottom <= y) return true;
    if (rect.top > y) return false;
    return (rect.left + rect.right) / 2 < x;
  }).length;
  return { level, index };
}

export class DraggableLevels {
  private readonly win: Window;
  private readonly doc: Document;
  private press: { pointerId: number; tile: HTMLElement; x: number; y: number; touch: boolean; timer?: ReturnType<typeof setTimeout> } | undefined;
  private drag: { pointerId: number; tile: HTMLElement; x: number; y: number; target?: DragTarget; frame?: number } | undefined;
  private readonly removers: (() => void)[] = [];

  constructor(private readonly host: HTMLElement, private readonly options: DraggableLevelsOptions) {
    this.doc = host.ownerDocument;
    this.win = this.doc.defaultView ?? window;
    const on = <E extends Event>(target: EventTarget, type: string, handler: (event: E) => void, opts?: AddEventListenerOptions) => {
      target.addEventListener(type, handler as EventListener, opts);
      this.removers.push(() => target.removeEventListener(type, handler as EventListener, opts));
    };
    on<PointerEvent>(host, "pointerdown", event => this.pointerDown(event));
    on<PointerEvent>(this.win, "pointermove", event => this.pointerMove(event));
    on<PointerEvent>(this.win, "pointerup", event => this.pointerUp(event));
    on<PointerEvent>(this.win, "pointercancel", event => this.cancel(event.pointerId));
    on<KeyboardEvent>(this.win, "keydown", event => {
      if (event.key === "Escape" && this.drag) {
        event.preventDefault();
        this.cancel(this.drag.pointerId);
      }
    });
    // Touch scrolling is held off only while a drag is under way.
    on<TouchEvent>(this.doc, "touchmove", event => { if (this.drag) event.preventDefault(); }, { passive: false });
    on<Event>(host, "contextmenu", event => { if (this.drag || this.press?.touch) event.preventDefault(); });
  }

  /** Whether a drag is under way (tests). */
  get dragging(): boolean {
    return !!this.drag;
  }

  private pointerDown(event: PointerEvent) {
    if (this.drag || this.press || (event.pointerType !== "touch" && event.button !== 0)) return;
    const target = event.target as Element;
    const tile = target.closest?.<HTMLElement>(".b-tile");
    if (!tile || !this.host.contains(tile)) return;
    const onGrip = !!target.closest(".b-grip");
    const touch = event.pointerType === "touch";
    // On touch the head (not its buttons) also takes a long press; with a mouse only the handle drags.
    const onHead = !!target.closest(".b-tile-head") && !target.closest("button:not(.b-grip), select, input");
    if (!(onGrip || (touch && onHead))) return;
    if (!touch) event.preventDefault();
    this.press = { pointerId: event.pointerId, tile, x: event.clientX, y: event.clientY, touch };
    if (touch) this.press.timer = setTimeout(() => this.begin(), LONG_PRESS_MS);
  }

  private pointerMove(event: PointerEvent) {
    const press = this.press;
    if (press && event.pointerId === press.pointerId) {
      const moved = Math.hypot(event.clientX - press.x, event.clientY - press.y);
      if (press.touch) {
        if (moved > SCROLL_SLOP_PX) this.clearPress();
      } else if (moved > DRAG_START_PX) {
        this.begin();
      }
    }
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.preventDefault();
    drag.x = event.clientX;
    drag.y = event.clientY;
    this.mark();
    this.autoscroll();
  }

  private pointerUp(event: PointerEvent) {
    if (this.press && event.pointerId === this.press.pointerId) this.clearPress();
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const target = dropTarget(this.host, drag.x, drag.y, drag.tile);
    const problemId = drag.tile.dataset.problemId;
    this.finish();
    if (target && problemId) this.options.move(problemId, target.level, target.index);
  }

  private begin() {
    const press = this.press;
    if (!press) return;
    this.clearPress();
    this.drag = { pointerId: press.pointerId, tile: press.tile, x: press.x, y: press.y };
    press.tile.classList.add("b-dragging");
    this.host.classList.add("b-drag-active");
    try {
      press.tile.setPointerCapture?.(press.pointerId);
    } catch { /* The pointer is already gone; pointerup on the window still ends the drag. */ }
    this.mark();
  }

  private clearPress() {
    if (this.press?.timer !== undefined) clearTimeout(this.press.timer);
    this.press = undefined;
  }

  private mark() {
    const drag = this.drag;
    if (!drag) return;
    for (const marked of this.host.querySelectorAll(`.${MARK_CLASSES.join(", .")}`)) marked.classList.remove(...MARK_CLASSES);
    const target = dropTarget(this.host, drag.x, drag.y, drag.tile);
    drag.target = target;
    if (!target) return;
    const level = this.host.querySelectorAll<HTMLElement>(".b-level")[target.level];
    const tiles = [...level?.querySelectorAll<HTMLElement>(".b-tile") ?? []].filter(tile => tile !== drag.tile);
    if (tiles[target.index]) tiles[target.index]!.classList.add("b-drop-before");
    else if (tiles.length) tiles[tiles.length - 1]!.classList.add("b-drop-after");
    else level?.querySelector(".b-level-list")?.classList.add("b-drop-into");
  }

  private autoscroll() {
    const drag = this.drag;
    if (!drag || drag.frame !== undefined) return;
    const step = () => {
      const current = this.drag;
      if (!current) return;
      current.frame = undefined;
      const height = this.win.innerHeight;
      const speed = current.y < AUTOSCROLL_EDGE_PX ? -(AUTOSCROLL_EDGE_PX - current.y) / 3
        : current.y > height - AUTOSCROLL_EDGE_PX ? (current.y - (height - AUTOSCROLL_EDGE_PX)) / 3 : 0;
      if (speed === 0) return;
      this.win.scrollBy?.(0, Math.round(speed));
      this.mark();
      current.frame = this.win.requestAnimationFrame(step);
    };
    step();
  }

  private finish() {
    const drag = this.drag;
    if (!drag) return;
    if (drag.frame !== undefined) this.win.cancelAnimationFrame(drag.frame);
    drag.tile.classList.remove("b-dragging");
    this.host.classList.remove("b-drag-active");
    for (const marked of this.host.querySelectorAll(`.${MARK_CLASSES.join(", .")}`)) marked.classList.remove(...MARK_CLASSES);
    this.drag = undefined;
  }

  private cancel(pointerId: number) {
    if (this.press?.pointerId === pointerId) this.clearPress();
    if (this.drag?.pointerId === pointerId) this.finish();
  }

  dispose() {
    this.clearPress();
    this.finish();
    for (const remove of this.removers.splice(0)) remove();
  }
}
