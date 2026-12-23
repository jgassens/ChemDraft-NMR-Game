/** A viewport-clamped, non-modal explanation, owned by the game page. */
import type { PeakExplanation } from "./peakExplanation";
export function createPeakPopover(doc: Document, onClose: () => void) {
  const win = doc.defaultView!;
  const box = doc.createElement("section");
  box.setAttribute("role", "dialog"); box.setAttribute("aria-labelledby", "peak-explanation-heading"); box.hidden = true;
  Object.assign(box.style, { position: "fixed", zIndex: "90", boxSizing: "border-box", width: "min(340px, calc(100vw - 16px))", maxHeight: "calc(100dvh - 16px)", overflowY: "auto", padding: "14px", borderRadius: "10px", background: "white", color: "#1e293b", boxShadow: "0 4px 24px #0005", fontSize: "14px", lineHeight: "1.4" });
  doc.body.append(box);
  let open = false;
  let returnFocus: HTMLElement | null = null;
  let anchor = { x: 0, y: 0 };
  function position() {
    const rect = box.getBoundingClientRect();
    box.style.left = `${Math.max(8, Math.min(anchor.x, win.innerWidth - (rect.width || Math.min(340, win.innerWidth - 16)) - 8))}px`;
    box.style.top = `${Math.max(8, Math.min(anchor.y, win.innerHeight - rect.height - 8))}px`;
  }
  // Closed by a click outside, focus goes back only from the explanation or from nowhere: never out of what the
  // click gave it to (the options panel the gear opened).
  function close(byClickOutside = false) {
    if (!open) return;
    const active = doc.activeElement;
    const focusTaken = byClickOutside && !!active && active !== doc.body && !box.contains(active);
    open = false; box.hidden = true; onClose();
    if (!focusTaken) returnFocus?.focus();
    returnFocus = null;
  }
  function show(explanation: PeakExplanation, x: number, y: number, keyboard = false) {
    if (!open) returnFocus = keyboard && doc.activeElement instanceof win.HTMLElement ? doc.activeElement : null;
    box.replaceChildren();
    const button = doc.createElement("button"); button.textContent = "Close"; button.type = "button"; button.addEventListener("click", () => close()); box.append(button);
    for (const [index, text] of Object.values(explanation).entries()) { if (!text) continue; const p = doc.createElement(index === 0 ? "h2" : "p"); p.textContent = text; if (index === 0) p.id = "peak-explanation-heading"; p.style.margin = "8px 0 0"; box.append(p); }
    box.hidden = false; open = true;
    if (keyboard) button.focus();
    anchor = { x, y };
    position();
  }
  const outside = (event: MouseEvent) => { if (open && !box.contains(event.target as Node)) close(true); };
  const key = (event: KeyboardEvent) => { if (open && event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); } };
  doc.addEventListener("click", outside); win.addEventListener("keydown", key, true); win.addEventListener("resize", position);
  return { show, close: () => close(), dispose() { close(); doc.removeEventListener("click", outside); win.removeEventListener("keydown", key, true); win.removeEventListener("resize", position); box.remove(); } };
}
