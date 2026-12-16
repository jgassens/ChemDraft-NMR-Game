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
    expect(css).toMatch(/\.hdr-level \{[^}]*flex: 0 1 auto[^}]*min-width: 4\.5rem[^}]*max-width: 100%[^}]*text-overflow: ellipsis/);
    expect(css).toMatch(/#problem-hint-label \{[^}]*contain: inline-size/);
    expect(css).toMatch(/\.hdr-problem > button[^{]*\{ flex-shrink: 0; \}/);
    expect(css).toMatch(/\.hdr-status > \* \{[^}]*flex-shrink: 0/);
    expect(css).not.toMatch(/\.hdr-[^{]*\{[^}]*font-size/);
  });

  /** The body of the `@media (min-width: Npx) { ... }` block, found by balancing braces. */
  const media = (min: number): string => {
    const css = style();
    const at = css.indexOf(`@media (min-width: ${min}px) {`);
    if (at < 0) return "";
    const open = css.indexOf("{", at);
    let depth = 0;
    for (let i = open; i < css.length; i++) {
      if (css[i] === "{") depth++;
      else if (css[i] === "}" && --depth === 0) return css.slice(open + 1, i);
    }
    return "";
  };

  it("gives the problem hint a 220px floor from 1024px and mirrors its text in a title", () => {
    const desktop = media(1024);
    expect(desktop).toMatch(/#problem-hint-label \{ min-width: 220px; \}/);
    expect(desktop).toMatch(/\.hdr-problem-info \{ min-width: calc\(220px \+ 1rem\); \}/);
    const beforeLandscapePhone = style().split("@media (orientation: landscape)")[0];
    expect(beforeLandscapePhone.replace(desktop, "")).not.toMatch(/#problem-hint-label \{[^}]*min-width/);
    const hint = byId("problem-hint-label");
    expect(hint.getAttribute("title")).toBe(hint.textContent!.trim());
  });

  it("caps the level select only from 1024px to 1279px", () => {
    const css = style();
    expect(media(1024)).toMatch(/\.hdr-level \{ max-width: 9rem; \}/);
    expect(media(1280)).toMatch(/\.hdr-level \{ max-width: none; \}/);
    // The base rule and the other breakpoints set no cap of their own that would hold it narrow outside that range.
    expect(css.replace(media(1024), "").replace(media(1280), "")).not.toMatch(/\.hdr-level \{[^}]*max-width: \d+(?:\.\d+)?(?:px|rem)/);
  });

  it("keeps the match pill's text: the status group does not shrink from 1024px and the Drawn pill waits for 1440px", () => {
    expect(media(1024)).toMatch(/\.hdr-status \{ flex-shrink: 0; \}/);
    expect(style()).toMatch(/\.hdr-status > #match-pill \{[^}]*flex-shrink: 1/);
    expect(media(1440)).toMatch(/\.hdr-drawn \{ display: flex; \}/);
    expect(media(1280)).not.toMatch(/\.hdr-drawn/);
  });

  it("hides the lower-priority items by breakpoint, not by removing them", () => {
    const css = style();
    expect(css).toMatch(/@media \(min-width: 1024px\)[^@]*\.hdr-drawn \{ display: none; \}[^@]*\.how-label \{ display: none; \}/);
    expect(css).toMatch(/@media \(min-width: 1280px\)[^@]*\.how-label \{ display: inline; \}/);
    expect(css).toMatch(/@media \(min-width: 1440px\) \{ \.hdr-bar \.hdr-drawn \{ display: flex; \} \}/);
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
