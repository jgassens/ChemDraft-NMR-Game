/**
 * The Problem Setter's canvas draws with one finger only. Without this guard a pinch drew a stray bond, which
 * became an extra problem in Step 2 (iPhone, iOS Safari).
 *
 * Every touch is counted, wherever on the page it lands, by window listeners that are passive and never stop or
 * prevent anything, so the page keeps all of its own touch events. A touch gesture on the canvas starts with the
 * first canvas touch while no other touch is down; the drawing and its whole history are captured then, before
 * the editor sees the press. When a second touch lands anywhere before every finger has lifted, or the browser
 * cancels the canvas touch itself (iOS sends a pointercancel when it takes a pinch over), the gesture is rolled
 * back: the editor's gesture is ended the way the browser ends one it takes over (one pointercancel where the
 * press began, which also ends any preview; the browser's own cancel is not passed on as well), and the drawing
 * and history are put back exactly as captured, with no undo entry and the redo entries as they were. Some tools
 * commit on the press itself (Double Bond on a bond, a ring on a molecule, the eraser), so the cancel alone would
 * leave their edit. From then on the editor sees no canvas touch until every finger has lifted.
 *
 * A capture is put back only while it is still current: while the only changes to the drawing and its history
 * since it was taken are the touch's own, made while the editor handled that touch's own events. Any other write
 * or history step while a capture is held (an import committing, a paste, an undo or redo, a timer) first
 * resolves the gesture instead: the editor's gesture is cancelled and the capture dropped, not put back, so that
 * write is never erased and the touch's press, if it made an edit, stays as an ordinary undoable edit. A mouse
 * or pen press while a capture is held (the finger's release was missed) resolves it the same way.
 *
 * A touch gesture that is interrupted (the window loses focus, or a new touch gesture begins whose previous
 * fingers' releases never came) is ended and rolled back as for a pinch, before the guard forgets it. Mouse and
 * pen input are never withheld. The canvas's own pinch zoom (Safari's gesture events) and the page's pinch zoom
 * do not use pointer events and keep working.
 */

/** How the guard reads and puts back the editor's drawing and history (opaque to it). */
export interface GuardedDrawing<Snapshot> {
  /** The drawing and its history now, or undefined when the editor cannot say (still loading). */
  capture(): Snapshot | undefined;
  /** Back to `snapshot` exactly: no undo entry, the redo entries as captured. */
  restore(snapshot: Snapshot): void;
  /**
   * Run `listener` before every write to the drawing and every step through its history (undo and redo included)
   * until the returned function is called; undefined when the editor cannot, and then no capture is held.
   */
  watch(listener: () => void): (() => void) | undefined;
}

/** The canvas touch the editor is handling: the only one it ever sees at a time. */
interface LiveTouch<Snapshot> {
  pointerId: number;
  target: EventTarget;
  isPrimary: boolean;
  clientX: number;
  clientY: number;
  /** The drawing and history before its press, while still current. */
  snapshot: Snapshot | undefined;
  /** Stops watching the editor's writes for this touch. */
  unwatch: (() => void) | undefined;
}

const TOUCH_EVENTS = ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const;
/** `Event.NONE`: an event no longer being dispatched. */
const NOT_DISPATCHING = 0;

/**
 * Guard `host` (the editor's mount point); returns the function that removes the guard. `drawing` captures and
 * restores the editor's drawing; without it a pinch only cancels the editor's gesture.
 */
export function installMultiTouchGuard<Snapshot>(host: HTMLElement, drawing?: GuardedDrawing<Snapshot>): () => void {
  const win = host.ownerDocument.defaultView ?? window;
  /** Every touch pointer down anywhere in the window, and whether it went down on the canvas. */
  const down = new Map<number, { onCanvas: boolean }>();
  let live: LiveTouch<Snapshot> | undefined;
  /** The live touch's latest event passed to the editor: writes made while it is being dispatched are the touch's own. */
  let dispatching: Event | undefined;
  /** A multi-touch gesture is on: the canvas's touch events stop here until every finger has lifted. */
  let blocked = false;
  /** The guard's own pointercancel is on its way to the editor. */
  let cancelling = false;
  /** Canvas touch events the counting listener has decided the editor must not see. */
  const withheld = new WeakSet<Event>();

  const onCanvas = (target: EventTarget | null) => target instanceof win.Node && host.contains(target);

  /** Forget the live touch (its capture and its watch); returns it. */
  const takeLive = () => {
    const touch = live;
    live = undefined;
    dispatching = undefined;
    touch?.unwatch?.();
    return touch;
  };

  /** End the editor's gesture for `touch` as the browser would: a pointercancel where its press began. */
  const cancelEditorGesture = (touch: LiveTouch<Snapshot>) => {
    const PointerEventClass = (win as Window & { PointerEvent?: typeof PointerEvent }).PointerEvent;
    if (!PointerEventClass) return;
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
  };

  /** Roll the live touch back: end the editor's gesture, then put the drawing and history back as they were
   *  before its press (its capture is current: anything else that wrote would have resolved it first). */
  const rollBackLive = () => {
    const touch = takeLive();
    if (!touch) return;
    cancelEditorGesture(touch);
    if (touch.snapshot !== undefined) drawing?.restore(touch.snapshot);
  };

  /** Resolve the live touch without rolling it back: end the editor's gesture and drop the capture. Whatever the
   *  touch did stays; its fingers still down are withheld from the editor until every finger has lifted. */
  const resolveLive = () => {
    const touch = takeLive();
    if (!touch) return;
    blocked = down.size > 0;
    cancelEditorGesture(touch);
  };

  /** Before every write to the drawing or step through its history: unless the live touch made it, resolve. */
  const onDrawingWrite = () => {
    if (!live || cancelling) return;
    if (dispatching && dispatching.eventPhase !== NOT_DISPATCHING) return;
    resolveLive();
  };

  /** Forget every touch, rolling back the one the editor was handling first. */
  const reset = () => {
    if (!blocked) rollBackLive();
    takeLive();
    down.clear();
    blocked = false;
  };

  /** Passive and first: counts every touch on the page, and decides what the editor may see of the canvas's. */
  const count = (event: PointerEvent) => {
    if (cancelling) return;
    if (event.pointerType !== "touch") {
      // A mouse or pen press while a touch is held: that finger's release was missed.
      if (event.type === "pointerdown") resolveLive();
      return;
    }
    if (event.type === "pointerdown") {
      // The browser's primary touch starts a new gesture: any touch still counted lifted unseen.
      if (event.isPrimary && down.size) reset();
      const canvas = onCanvas(event.target);
      down.set(event.pointerId, { onCanvas: canvas });
      if (down.size >= 2 && !blocked) {
        blocked = true;
        rollBackLive();
      }
      if (!canvas) return;
      if (blocked) {
        withheld.add(event);
        return;
      }
      let snapshot = drawing?.capture();
      const unwatch = snapshot === undefined ? undefined : drawing?.watch(onDrawingWrite);
      // A capture that cannot be kept current is never held.
      if (!unwatch) snapshot = undefined;
      live = {
        pointerId: event.pointerId, target: event.target!, isPrimary: event.isPrimary,
        clientX: event.clientX, clientY: event.clientY, snapshot, unwatch
      };
      dispatching = event;
      return;
    }
    const touch = down.get(event.pointerId);
    if (!touch) return;
    if (event.type === "pointermove") {
      if (live?.pointerId === event.pointerId) {
        live.clientX = event.clientX;
        live.clientY = event.clientY;
        dispatching = event;
      }
    } else {
      down.delete(event.pointerId);
      if (live?.pointerId === event.pointerId) {
        if (event.type === "pointercancel") {
          // The browser took the touch over: roll back as for a second finger. The editor gets one cancel, the
          // guard's, so the browser's own is withheld.
          withheld.add(event);
          rollBackLive();
        } else {
          // The gesture ends normally: what its release does is an ordinary edit.
          takeLive();
        }
      }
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
    takeLive();
    down.clear();
    blocked = false;
  };
}
