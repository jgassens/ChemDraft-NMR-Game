/**
 * The Problem Setter's canvas draws with one finger only. A second finger on the canvas (a pinch) cancels
 * whatever the first finger had started, so its bond is never committed, and the editor sees no touch at all
 * until every finger has lifted. Without this a pinch drew a stray bond, which became an extra problem in
 * Step 2 (iPhone, iOS Safari).
 *
 * The guard listens on the window in the capture phase, ahead of the editor (React listens on the canvas's
 * host), and stops the touch pointer events of a multi-touch gesture there. The gesture already in progress
 * is ended the way the browser ends one it takes over, with a pointercancel for that pointer, which the editor
 * handles by restoring the drawing as it was before the press. Mouse and pen input are never touched, nor are
 * touches that start off the canvas. The canvas's own pinch zoom (Safari's gesture events) and the page's
 * pinch zoom do not use pointer events and keep working.
 */

interface PressedTouch {
  target: EventTarget;
  isPrimary: boolean;
  clientX: number;
  clientY: number;
}

const TOUCH_EVENTS = ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const;

/** Guard `host` (the editor's mount point); returns the function that removes the guard. */
export function installMultiTouchGuard(host: HTMLElement): () => void {
  const win = host.ownerDocument.defaultView ?? window;
  /** Touch pointers pressed on the canvas and not yet lifted. */
  const pressed = new Map<number, PressedTouch>();
  /** A multi-touch gesture is on: every touch pointer's events stop here until all have lifted. */
  let blocked = false;
  /** The guard's own pointercancel is on its way to the editor. */
  let cancelling = false;

  const swallow = (event: PointerEvent) => {
    event.stopImmediatePropagation();
    if (event.cancelable) event.preventDefault();
  };

  /** End the editor's gesture for `pointerId` as the browser would: a pointercancel where the press began. */
  const cancel = (pointerId: number, touch: PressedTouch) => {
    const PointerEventClass = (win as Window & { PointerEvent?: typeof PointerEvent }).PointerEvent;
    if (!PointerEventClass) return;
    const target = touch.target instanceof win.Node && host.contains(touch.target)
      ? touch.target : host.querySelector(".page") ?? host;
    cancelling = true;
    try {
      target.dispatchEvent(new PointerEventClass("pointercancel", {
        bubbles: true, cancelable: false, composed: true, pointerId, pointerType: "touch",
        isPrimary: touch.isPrimary, clientX: touch.clientX, clientY: touch.clientY, button: -1, buttons: 0
      }));
    } finally {
      cancelling = false;
    }
  };

  const onPointer = (event: PointerEvent) => {
    if (cancelling || event.pointerType !== "touch") return;
    if (event.type === "pointerdown") {
      const onCanvas = event.target instanceof win.Node && host.contains(event.target);
      // The first touch of a new gesture: any touch still recorded lifted where its release was never seen.
      if (event.isPrimary) {
        pressed.clear();
        blocked = false;
      }
      if (!onCanvas) return;
      pressed.set(event.pointerId, {
        target: event.target!, isPrimary: event.isPrimary, clientX: event.clientX, clientY: event.clientY
      });
      if (pressed.size < 2 && !blocked) return;
      swallow(event);
      if (!blocked) {
        blocked = true;
        for (const [pointerId, touch] of pressed) if (pointerId !== event.pointerId) cancel(pointerId, touch);
      }
      return;
    }
    const touch = pressed.get(event.pointerId);
    if (!touch) return;
    if (event.type === "pointermove") {
      touch.clientX = event.clientX;
      touch.clientY = event.clientY;
    } else {
      pressed.delete(event.pointerId);
    }
    if (!blocked) return;
    swallow(event);
    if (!pressed.size) blocked = false;
  };
  const onBlur = () => {
    pressed.clear();
    blocked = false;
  };

  for (const type of TOUCH_EVENTS) win.addEventListener(type, onPointer, true);
  win.addEventListener("blur", onBlur);
  return () => {
    for (const type of TOUCH_EVENTS) win.removeEventListener(type, onPointer, true);
    win.removeEventListener("blur", onBlur);
    pressed.clear();
    blocked = false;
  };
}
