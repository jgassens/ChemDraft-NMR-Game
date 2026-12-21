/**
 * The Problem Setter's canvas draws with one finger only. Without this guard a pinch drew a stray bond, which
 * became an extra problem in Step 2 (iPhone, iOS Safari).
 *
 * Every touch is counted, wherever on the page it lands, by window listeners that are passive and never stop or
 * prevent anything, so the page keeps all of its own touch events. A touch gesture on the canvas starts with the
 * first canvas touch while no other touch is down. It is interrupted when a second touch lands anywhere before
 * every finger has lifted, when the browser cancels the canvas touch itself (iOS sends a pointercancel when it
 * takes a pinch over), when the window loses focus, or when a release was missed (a new gesture's first touch, or
 * a mouse or pen press, arrives while the touch is still counted). Then the editor gets exactly one pointercancel
 * for the gesture in progress, so a bond being dragged is never committed and any preview ends; the touch's
 * remaining events are withheld from the editor, and no canvas gesture starts until every finger has lifted.
 *
 * Nothing is put back. Some tools commit on the press itself (Double Bond on a bond, a ring on a molecule, the
 * eraser): that edit stays, an ordinary edit that Undo removes. Mouse and pen input are never withheld. The
 * canvas's own pinch zoom (Safari's gesture events) and the page's pinch zoom do not use pointer events and keep
 * working.
 */

/** The canvas touch the editor is handling: the only one it ever sees at a time. */
interface LiveTouch {
  pointerId: number;
  target: EventTarget;
  isPrimary: boolean;
  clientX: number;
  clientY: number;
}

const TOUCH_EVENTS = ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const;

/** Guard `host` (the editor's mount point); returns the function that removes the guard. */
export function installMultiTouchGuard(host: HTMLElement): () => void {
  const win = host.ownerDocument.defaultView ?? window;
  /** Every touch pointer down anywhere in the window, and whether it went down on the canvas. */
  const down = new Map<number, { onCanvas: boolean }>();
  let live: LiveTouch | undefined;
  /** The gesture was interrupted: the canvas's touch events stop here until every finger has lifted. */
  let blocked = false;
  /** The guard's own pointercancel is on its way to the editor. */
  let cancelling = false;
  /** Canvas touch events the counting listener has decided the editor must not see. */
  const withheld = new WeakSet<Event>();

  const onCanvas = (target: EventTarget | null) => target instanceof win.Node && host.contains(target);

  /** End the editor's gesture for the live touch as the browser would: one pointercancel where its press began. */
  const cancelLive = () => {
    const touch = live;
    live = undefined;
    if (!touch) return;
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

  /** Interrupt the gesture: cancel the editor's, and withhold the canvas's touches until every finger has lifted. */
  const interrupt = () => {
    cancelLive();
    blocked = down.size > 0;
  };

  /** Forget every touch (their releases may never come), cancelling the editor's gesture first. */
  const reset = () => {
    cancelLive();
    down.clear();
    blocked = false;
  };

  /** Passive and first: counts every touch on the page, and decides what the editor may see of the canvas's. */
  const count = (event: PointerEvent) => {
    if (cancelling) return;
    if (event.pointerType !== "touch") {
      // A mouse or pen press while a touch gesture is live: that finger's release was missed.
      if (event.type === "pointerdown" && live) interrupt();
      return;
    }
    if (event.type === "pointerdown") {
      // The browser's primary touch starts a new gesture: any touch still counted lifted unseen.
      if (event.isPrimary && down.size) reset();
      const canvas = onCanvas(event.target);
      down.set(event.pointerId, { onCanvas: canvas });
      if (down.size >= 2 && !blocked) interrupt();
      if (!canvas) return;
      if (blocked) {
        withheld.add(event);
        return;
      }
      live = {
        pointerId: event.pointerId, target: event.target!, isPrimary: event.isPrimary,
        clientX: event.clientX, clientY: event.clientY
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
      if (live?.pointerId === event.pointerId) {
        // A release ends the gesture as usual. The browser's own cancel is the one cancel the editor gets, and it
        // interrupts the gesture: any other finger still down draws nothing until all have lifted.
        live = undefined;
        if (event.type === "pointercancel") blocked = down.size > 0;
        return;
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
    live = undefined;
    down.clear();
    blocked = false;
  };
}
