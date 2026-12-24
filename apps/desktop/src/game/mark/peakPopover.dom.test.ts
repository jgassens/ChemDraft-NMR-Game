// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createPeakPopover } from "./peakPopover";
it.each([375, 1440])("clamps the dialog and closes on click away at %i px", width => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 700 });
  const onClose = vi.fn();
  const popover = createPeakPopover(document, onClose);
  const box = document.querySelector<HTMLElement>('[aria-labelledby="peak-explanation-heading"]')!;
  vi.spyOn(box, "getBoundingClientRect").mockReturnValue({ width: 340, height: 250 } as DOMRect);
  popover.show({ header: "Predicted Ha", protons: "H", shift: "General guidance", splitting: "General guidance" }, width - 1, 690);
  expect(parseFloat(box.style.left)).toBe(width - 348);
  expect(parseFloat(box.style.top)).toBe(442);
  expect(box.querySelector("button")!.tabIndex).toBe(0);
  document.body.click();
  expect(box.hidden).toBe(true);
  expect(onClose).toHaveBeenCalledOnce();
  popover.dispose();
});
it("labels the dialog and returns keyboard focus on close", () => {
  const origin = document.createElement("button"); document.body.append(origin); origin.focus();
  const popover = createPeakPopover(document, () => {});
  popover.show({ header: "Predicted Ha", protons: "H", shift: "shift", splitting: "splitting" }, 10, 10, true);
  const box = document.querySelector<HTMLElement>('[aria-labelledby="peak-explanation-heading"]')!;
  expect(box.querySelector("#peak-explanation-heading")!.textContent).toBe("Predicted Ha");
  expect(box.firstElementChild).toBe(document.activeElement);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  expect(document.activeElement).toBe(origin);
  popover.dispose(); origin.remove();
});
it("leaves focus where the click that closed it put it (the options panel it opened), and returns it from nowhere", () => {
  const origin = document.createElement("button"); document.body.append(origin); origin.focus();
  const other = document.createElement("section"); other.tabIndex = -1; document.body.append(other);
  const opener = document.createElement("button"); document.body.append(opener);
  opener.addEventListener("click", () => other.focus());
  const popover = createPeakPopover(document, () => {});
  const box = () => document.querySelector<HTMLElement>('[aria-labelledby="peak-explanation-heading"]')!;
  popover.show({ header: "Predicted Ha", protons: "H", shift: "shift", splitting: "splitting" }, 10, 10, true);
  opener.click();
  expect(box().hidden).toBe(true);
  expect(document.activeElement).toBe(other);
  // A click on nothing focusable: focus is on the body, and goes back.
  origin.focus();
  popover.show({ header: "Predicted Ha", protons: "H", shift: "shift", splitting: "splitting" }, 10, 10, true);
  (document.activeElement as HTMLElement).blur();
  document.body.click();
  expect(box().hidden).toBe(true);
  expect(document.activeElement).toBe(origin);
  popover.dispose(); origin.remove(); other.remove(); opener.remove();
});
