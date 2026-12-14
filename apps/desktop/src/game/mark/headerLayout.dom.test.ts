// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { MARK_BODY_HTML } from "./markup";

/**
 * jsdom cannot measure layout, so these pin the structure the header's no-horizontal-scroll behaviour relies on
 * (measured in Chrome at 1440, 1280, 1024, 768 and 375 px): the bar and its groups wrap below 1024px and stay one
 * row from it, the items that give way keep their ids, and the stylesheet that hides them is the one in the markup.
 */
describe("header layout", () => {
  const byId = (id: string) => document.getElementById(id)!;
  const style = () => document.querySelector("style")!.textContent!;
  beforeEach(() => { document.body.innerHTML = MARK_BODY_HTML; });

  it("marks the bar and its three groups so that they can wrap and shrink", () => {
    const header = document.querySelector("header")!;
    expect(header.classList.contains("hdr-bar")).toBe(true);
    expect(header.querySelector(".hdr-brand")).not.toBeNull();
    expect(byId("level-select").closest(".hdr-problem")).not.toBeNull();
    expect(byId("problem-counter").closest(".hdr-problem-info")).not.toBeNull();
    expect(byId("timer-pill").closest(".hdr-status")).not.toBeNull();
    expect(byId("match-pill").closest(".hdr-status")).not.toBeNull();
    expect(byId("debug-mode-checkbox").closest(".hdr-status")).not.toBeNull();
    expect(byId("level-select").classList.contains("hdr-level")).toBe(true);
  });

  it("wraps below 1024px and is one row from 1024px", () => {
    const css = style();
    expect(css).toMatch(/\.hdr-bar \{[^}]*flex-wrap: wrap/);
    expect(css).toMatch(/\.hdr-bar > \* \{[^}]*min-width: 0/);
    expect(css).toMatch(/\.hdr-problem \{[^}]*min-width: 0[^}]*flex-wrap: wrap/);
    expect(css).toMatch(/\.hdr-status \{[^}]*min-width: 0[^}]*flex-wrap: wrap/);
    const desktop = /@media \(min-width: 1024px\) \{([^@]*?)\n    \}/.exec(css)?.[1] ?? "";
    expect(desktop).toMatch(/\.hdr-bar \{ flex-wrap: nowrap; \}/);
    expect(desktop).toMatch(/\.hdr-problem, \.hdr-status \{ flex-wrap: nowrap; \}/);
  });

  it("lets the level select and the hint shrink first, and never shrinks the controls", () => {
    const css = style();
    expect(css).toMatch(/\.hdr-level \{[^}]*flex: 0 1 auto[^}]*min-width: 4\.5rem[^}]*max-width: 9rem[^}]*text-overflow: ellipsis/);
    expect(css).toMatch(/#problem-hint-label \{[^}]*contain: inline-size/);
    expect(css).toMatch(/\.hdr-problem > button[^{]*\{ flex-shrink: 0; \}/);
    expect(css).toMatch(/\.hdr-status > \* \{[^}]*flex-shrink: 0/);
    expect(css).not.toMatch(/\.hdr-[^{]*\{[^}]*font-size/);
  });

  it("hides the lower-priority items by breakpoint, not by removing them", () => {
    const css = style();
    expect(css).toMatch(/@media \(min-width: 1024px\)[^@]*\.hdr-drawn \{ display: none; \}[^@]*\.how-label \{ display: none; \}/);
    expect(css).toMatch(/@media \(min-width: 1280px\)[^@]*\.hdr-drawn \{ display: flex; \}[^@]*\.how-label \{ display: inline; \}/);
    expect(css).toMatch(/@media \(min-width: 1536px\)[^@]*\.hdr-badge \{ display: inline-flex; \}/);
    expect(byId("drawn-formula-pill").classList.contains("hdr-drawn")).toBe(true);
    expect(document.querySelector(".hdr-badge")).not.toBeNull();
    expect(document.querySelector("#btn-how-to-play .how-label")).not.toBeNull();
  });

  it("keeps every header id the game and the tutorial use", () => {
    for (const id of [
      "btn-how-to-play", "level-select", "btn-prev-problem", "btn-next-problem", "problem-counter", "target-formula-badge",
      "problem-hint-label", "timer-toggle-checkbox", "timer-pill", "timer-display", "score-display", "debug-mode-checkbox",
      "drawn-formula-label", "drawn-formula", "match-pill", "match-dot", "match-text"
    ]) expect(document.querySelector(`header #${id}`), id).not.toBeNull();
  });
});
