// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { LEVELS } from "./levels";
import { MARK_BODY_HTML } from "./markup";
import { LANDSCAPE_PHONE_MAX_WIDTH, LANDSCAPE_PHONE_MEDIA_QUERY, UPRIGHT_PHONE_MAX_WIDTH } from "./phoneLayout";

/**
 * jsdom cannot measure layout, so these pin the structure the header's no-horizontal-scroll behaviour relies on:
 * the bar and its groups wrap below 1024px and stay one row from it, the items that give way keep their ids, and the
 * stylesheet that hides them is the one in the markup. The room each group has on the one row is worked out from the
 * fonts' own advances. The status group is fixed from 1180px and its match pill capped at 9.5rem from 1180 to
 * 1599px, which cuts only a timed-out text ("Time's Up (Solve for 500 pts)").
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
    expect([...header.children].map(element => element.id || element.className.split(" ")[0])).toEqual(["hdr-brand", "hdr-problem", "hdr-status", "btn-options"]);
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

  it("gives the problem hint a 220px floor from 1024px, and mirrors its text in a title", () => {
    const desktop = media(1024);
    expect(desktop).toMatch(/#problem-hint-label \{ min-width: 220px; \}/);
    expect(desktop).toMatch(/\.hdr-problem-info \{ min-width: calc\(220px \+ 1rem\); \}/);
    // With the help controls in the options panel, no width range needs rules of its own for the gear's room.
    expect(block("(min-width: 1024px) and (max-width: 1179.98px)")).toBe("");
    const beforeLandscapePhone = style().split("@media (orientation: landscape)")[0];
    expect(beforeLandscapePhone.replace(desktop, "")).not.toMatch(/#problem-hint-label \{[^}]*min-width/);
    const hint = byId("problem-hint-label");
    expect(hint.getAttribute("title")).toBe(hint.textContent!.trim());
  });

  it("caps the level select only from 1024px to 1179px", () => {
    const css = style();
    expect(media(1024)).toMatch(/\.hdr-level \{ max-width: 9rem; \}/);
    expect(media(1180)).toMatch(/\.hdr-level \{ max-width: none; \}/);
    // The base rule and the other breakpoints set no cap of their own that would hold it narrow outside that range.
    expect(css.replace(media(1024), "").replace(media(1180), "")).not.toMatch(/\.hdr-level \{[^}]*max-width: \d+(?:\.\d+)?(?:px|rem)/);
  });

  it("fixes the status group from 1180px, caps its match pill up to 1599px, and the Drawn pill waits for 1440px", () => {
    // Below 1180px the base rule's flex: 0 1 auto holds: nothing from 1024px fixes the status group's width.
    expect(style()).toMatch(/\.hdr-status \{ flex: 0 1 auto;/);
    expect(media(1024)).not.toMatch(/\.hdr-status \{[^}]*flex-shrink/);
    expect(media(1280)).toBe("");
    expect(media(1180)).toMatch(/^ \.hdr-status \{ flex-shrink: 0; \} \.hdr-problem \.hdr-level/);
    expect(block("(min-width: 1180px) and (max-width: 1599.98px)")).toMatch(/^ \.hdr-status > #match-pill \{ max-width: 9\.5rem; \} $/);
    expect(media(1536)).toBe("");
    expect(media(1600)).toBe("");
    expect(media(1180) + block("(min-width: 1180px) and (max-width: 1599.98px)")).not.toContain("!important");
    expect(style()).toMatch(/\.hdr-status > #match-pill \{[^}]*flex-shrink: 1; min-width: 5rem/);
    expect(media(1440)).toMatch(/^ \.hdr-bar \.hdr-drawn \{ display: flex; \} $/);
    expect(media(1180)).not.toMatch(/\.hdr-drawn/);
  });

  it("hides the lower-priority items by breakpoint, not by removing them", () => {
    const css = style();
    expect(css).toMatch(/@media \(min-width: 1024px\)[^@]*\.hdr-drawn \{ display: none; \}/);
    expect(css).toMatch(/@media \(min-width: 1440px\) \{ \.hdr-bar \.hdr-drawn \{ display: flex; \} \}/);
    expect(css).toMatch(/@media \(min-width: 1800px\) \{ \.hdr-brand \.hdr-badge \{ display: inline-flex; \} \}/);
    // Neither shows earlier.
    expect(css).not.toMatch(/@media \(min-width: 1180px\)[^@]*\.hdr-drawn/);
    expect(css).not.toMatch(/@media \(min-width: 1440px\)[^@]*\.hdr-badge/);
    expect(byId("drawn-formula-pill").classList.contains("hdr-drawn")).toBe(true);
    expect(document.querySelector(".hdr-badge")).not.toBeNull();
  });

  /** The body of the first `@media <condition> {` block, found by balancing braces. */
  const block = (condition: string, css = style()): string => {
    const at = css.indexOf(`@media ${condition} {`);
    if (at < 0) return "";
    const open = css.indexOf("{", at);
    let depth = 0;
    for (let i = open; i < css.length; i++) {
      if (css[i] === "{") depth++;
      else if (css[i] === "}" && --depth === 0) return css.slice(open + 1, i);
    }
    return "";
  };

  /**
   * What the one-row header leaves the level menu, CSS px. Text widths are the fonts' advances (styles/fonts): Inter
   * in em at the weight used, JetBrains Mono 0.6em. The bar: 20px padding, 8px gaps, the gear (32px). The brand: its
   * 32px mark, a 10px gap and its name. The status group: 12px gaps between the timer pill (the grace time and a five
   * digit score), the Drawn pill if shown and the match pill. The problem group beside the menu: its padding and
   * border (18px), 8px gaps, the divider (5px), two 28px arrows and the hint at its 220px floor.
   */
  const levelRoom = (width: number, matchEm: number, drawn: boolean) => {
    const mono = (characters: number) => characters * 0.6 * 12;
    const timer = 22 + 13 + 8 + (14 + 4 + mono("Grace 7s".length)) + 8 + 1 + 8 + (37 + 4 + mono("12,500".length));
    const match = 22 + 8 + 6 + matchEm * 12;
    const status = timer + 12 + (width < 1600 && width >= 1180 ? Math.min(152, match) : match) + (drawn ? 12 + 26 + 5.542 * 12 + 8 + mono("C10H12O2".length) : 0);
    return width - 40 - 24 - 32 - (32 + 10 + 5.677 * 16) - status - (18 + 32 + 5 + 56 + 236);
  };
  const MATCHED_EM = 9.421; // "Spectrum Matched!"
  const TIME_UP_EM = 14.086; // "Time's Up (Solve for 500 pts)"
  const IN_PROGRESS_EM = 5.444; // "In Progress"

  it("has room on one row for a solved or timed-out problem, the whole level title from 1280px, the Drawn pill from 1440px", () => {
    // The widest built-in title with the menu's padding, border and arrow (the next widest is 22.504em).
    expect(LEVELS.map(level => `${level.title} (${level.problems.length})`)).toContain("Level 5: Polyfunctional & Advanced Mastery (12)");
    const wholeTitle = 23.363 * 12 + 36;
    const least = 4.5 * 16;
    // From 1024px the match pill gives way (to 5rem at the least) before the menu is under its 4.5rem.
    const pillGives = (em: number) => 22 + 8 + 6 + em * 12 - 80;
    expect(levelRoom(1440, IN_PROGRESS_EM, true)).toBeGreaterThanOrEqual(wholeTitle);
    for (const em of [MATCHED_EM, TIME_UP_EM]) {
      expect(levelRoom(1024, em, false) + pillGives(em)).toBeGreaterThanOrEqual(least);
      expect(levelRoom(1180, em, false)).toBeGreaterThanOrEqual(least);
      for (const width of [1280, 1439]) expect(levelRoom(width, em, false), `${width}px`).toBeGreaterThanOrEqual(wholeTitle);
      // At 1440px the longest time and score with the Drawn pill take the last letter of that title, no more.
      expect(levelRoom(1440, em, true)).toBeGreaterThanOrEqual(wholeTitle - 10);
      for (const width of [1536, 1600]) expect(levelRoom(width, em, true), `${width}px`).toBeGreaterThanOrEqual(wholeTitle);
    }
  });

  it("puts the gear at the right end of the first row from 640 to 1023px", () => {
    const wrapping = block("(min-width: 640px) and (max-width: 1023.98px)");
    const notSideways = block(`not all and ${LANDSCAPE_PHONE_MEDIA_QUERY}`, `@media (min-width: 640px) and (max-width: 1023.98px) {${wrapping}}`);
    expect(notSideways).not.toBe("");
    // An upright phone is narrower than 640px; a sideways phone (up to 950px) keeps its one-row header.
    expect(UPRIGHT_PHONE_MAX_WIDTH).toBeLessThan(640);
    expect(LANDSCAPE_PHONE_MAX_WIDTH).toBeGreaterThanOrEqual(640);
    expect(notSideways).toContain('.hdr-bar::after { content: ""; order: 1; flex: 0 0 100%; height: 0; }');
    expect(notSideways).toContain(".hdr-bar .hdr-options { margin-left: auto; }");
    expect(notSideways).toContain(".hdr-problem, .hdr-status { order: 2; margin-top: 6px; }");
    expect(notSideways).toContain(".hdr-bar { row-gap: 0; }");
    // The order drawn: the header's children by their order (stable), the row's end (order 1) after the gear.
    const orderOf = (element: Element) => (element.matches(".hdr-problem, .hdr-status") ? 2 : 0);
    const drawn = [...document.querySelector("header")!.children].map((element, index) => ({ element, index }))
      .sort((a, b) => orderOf(a.element) - orderOf(b.element) || a.index - b.index).map(({ element }) => element);
    expect(drawn.map(element => element.id || element.className.split(" ")[0])).toEqual(["hdr-brand", "btn-options", "hdr-problem", "hdr-status"]);
  });

  it("keeps every header id the game and the tutorial use", () => {
    for (const id of [
      "btn-options", "level-select", "btn-prev-problem", "btn-next-problem", "problem-counter", "target-formula-badge",
      "problem-hint-label", "timer-toggle-checkbox", "timer-pill", "timer-display", "score-display",
      "drawn-formula-label", "drawn-formula", "match-pill", "match-dot", "match-text"
    ]) expect(document.querySelector(`header #${id}`), id).not.toBeNull();
    // How to play, the Problem Setter and Debug are in the options panel, not here.
    for (const id of ["btn-how-to-play", "options-setter-link", "options-debug"]) {
      expect(document.querySelector(`#options-panel #${id}`), id).not.toBeNull();
      expect(document.querySelector(`header #${id}`), id).toBeNull();
    }
  });
});
