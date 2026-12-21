/**
 * The Problem Setter's canvas draws with one finger only. Without this guard a pinch drew a stray bond, which
 * became an extra problem in Step 2 (iPhone, iOS Safari).
 *
 * Every touch is counted, wherever on the page it lands, by window listeners that are passive and never stop or
 * prevent anything, so the page keeps all of its own touch events. A touch gesture on the canvas starts with the
 * first canvas touch while no other touch is down; the drawing and its whole history are captured then, before
 * the editor sees the press. When a second touch lands anywhere before every finger has lifted, the gesture is
 * a pinch: the editor's gesture is ended the way the browser ends one it takes over (a pointercancel where the
 * press began, which also ends any preview), and the drawing and history are put back exactly as captured, with
 * no undo entry and the redo entries as they were. Some tools commit on the press itself (Double Bond on a bond,
 * a ring on a molecule, the eraser), so the cancel alone would leave their edit. From then on the editor sees no
 * canvas touch until every finger has lifted.
 *
 * A touch gesture that is interrupted (the window loses focus, or a new gesture begins whose previous fingers'
 * releases never came) is ended and put back the same way, before the guard forgets it, so nothing of it
 * survives into the next stroke. Mouse and pen input are never touched. The canvas's own pinch zoom (Safari's
 * gesture events) and the page's pinch zoom do not use pointer events and keep working.
 */

/** How the guard reads and puts back the editor's drawing and history (opaque to it). */
export interface GuardedDrawing<Snapshot> {
  /** The drawing and its history now, or undefined when the editor cannot say (still loading). */
  capture(): Snapshot | undefined;
  /** Back to `snapshot` exactly: no undo entry, the redo entries as captured. */
  restore(snapshot: Snapshot): void;
}

/** The canvas touch the editor is handling: the only one it ever sees at a time. */
interface LiveTouch<Snapshot> {
  pointerId: number;
  target: EventTarget;
  isPrimary: boolean;
  clientX: number;
  clientY: number;
  /** The drawing and history before its press. */
  snapshot: Snapshot | undefined;
}

const TOUCH_EVENTS = ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const;

/**
 * Guard `host` (the editor's mount point); returns the function that removes the guard. `drawing` captures and
 * restores the editor's drawing; without it a pinch only cancels the editor's gesture.
 */
export function installMultiTouchGuard<Snapshot>(host: HTMLElement, drawing?: GuardedDrawing<Snapshot>): () => void {
  const win = host.ownerDocument.defaultView ?? window;
  /** Every touch pointer down anywhere in the window, and whether it went down on the canvas. */
  const down = new Map<number, { onCanvas: boolean }>();
  let live: LiveTouch<Snapshot> | undefined;
  /** A multi-touch gesture is on: the canvas's touch events stop here until every finger has lifted. */
  let blocked = false;
  /** The guard's own pointercancel is on its way to the editor. */
  let cancelling = false;
  /** Canvas touch events the counting listener has decided the editor must not see. */
  const withheld = new WeakSet<Event>();

  const onCanvas = (target: EventTarget | null) => target instanceof win.Node && host.contains(target);

  /** End the editor's gesture for the live touch as the browser would (a pointercancel where its press began),
   *  then put the drawing and history back as they were before the press. */
  const endLive = () => {
    const touch = live;
    live = undefined;
    if (!touch) return;
    const PointerEventClass = (win as Window & { PointerEvent?: typeof PointerEvent }).PointerEvent;
    if (PointerEventClass) {
      const target = onCanvas(touch.target) ? touch.target : host.querySelector(".page") ?? host;
      cancelling = true;
      try {
        target.dispatchEvent(new PointerEventClass("pointercancel", {
          bubbles: true, cancelable: false, composed: true, pointerId: touch.pointerId, pointerType: "touch",
          isPrimary: touch.isPrimary, clientX: touch.clientX, clientY: touch.clientY, button: -1, buttons: 0
        }));
      } finally {
        cancelling = false;
      }
    }
    if (touch.snapshot !== undefined) drawing?.restore(touch.snapshot);
  };

  /** Forget every touch, ending (and putting back) the one the editor was handling first. */
  const reset = () => {
    if (!blocked) endLive();
    live = undefined;
    down.clear();
    blocked = false;
  };

  /** Passive and first: counts every touch on the page, and decides what the editor may see of the canvas's. */
  const count = (event: PointerEvent) => {
    if (cancelling || event.pointerType !== "touch") return;
    if (event.type === "pointerdown") {
      // The browser's primary touch starts a new gesture: any touch still counted lifted unseen.
      if (event.isPrimary && down.size) reset();
      const canvas = onCanvas(event.target);
      down.set(event.pointerId, { onCanvas: canvas });
      if (down.size >= 2 && !blocked) {
        blocked = true;
        endLive();
      }
      if (!canvas) return;
      if (blocked) {
        withheld.add(event);
        return;
      }
      live = {
        pointerId: event.pointerId, target: event.target!, isPrimary: event.isPrimary,
        clientX: event.clientX, clientY: event.clientY, snapshot: drawing?.capture()
      };
      return;
    }
    const touch = down.get(event.pointerId);
    if (!touch) return;
    if (event.type === "pointermove") {
      if (live?.pointerId === event.pointerId) {
        live.clientX = event.clientX;
        live.clientY = event.clientY;
      }
    } else {
      down.delete(event.pointerId);
      if (live?.pointerId === event.pointerId) live = undefined;
    }
    if (blocked && touch.onCanvas) withheld.add(event);
    if (!down.size) blocked = false;
  };

  /** Stops the canvas touch events `count` withheld, ahead of the editor (React listens on the host). */
  const guard = (event: PointerEvent) => {
    if (!withheld.has(event)) return;
    event.stopImmediatePropagation();
    if (event.cancelable) event.preventDefault();
  };

  const countOptions: AddEventListenerOptions = { capture: true, passive: true };
  // Registered in this order, so the count runs first on each event.
  for (const type of TOUCH_EVENTS) win.addEventListener(type, count, countOptions);
  for (const type of TOUCH_EVENTS) win.addEventListener(type, guard, true);
  win.addEventListener("blur", reset);
  return () => {
    for (const type of TOUCH_EVENTS) {
      win.removeEventListener(type, count, countOptions);
      win.removeEventListener(type, guard, true);
    }
    win.removeEventListener("blur", reset);
    live = undefined;
    down.clear();
    blocked = false;
  };
}
