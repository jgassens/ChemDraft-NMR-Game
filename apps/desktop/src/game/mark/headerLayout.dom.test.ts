// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { LEVELS } from "./levels";
import { MARK_BODY_HTML } from "./markup";
import { cascaded, cascadedPx, mediaMatches, pageRules, type StyleRule, type Viewport } from "./testCascade";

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

  /** Each kind of header at a viewport, by the cascade: whether the bar wraps, and where the gear is drawn. */
  const headerAt = (viewport: Viewport, rules: StyleRule[]) => {
    const header = document.querySelector("header")!;
    const orderOf = (element: Element) => Number(cascaded(element, "order", viewport, rules) ?? 0);
    const rowEnd = rules.find(rule => rule.selectors.includes(".hdr-bar::after"))!;
    return {
      wraps: cascaded(header, "flex-wrap", viewport, rules) === "wrap",
      endsRow: mediaMatches(rowEnd.media!, viewport),
      gearMargin: cascaded(byId("btn-options"), "margin-left", viewport, rules),
      drawn: [...header.children].map((element, index) => ({ element, index }))
        .sort((x, y) => orderOf(x.element) - orderOf(y.element) || x.index - y.index).map(({ element }) => element.id || element.className.split(" ")[0])
    };
  };

  it("puts the gear at the right end of the first row wherever the header wraps, with no gap between the ranges", () => {
    const rules = pageRules();
    const rowEnd = rules.filter(rule => rule.selectors.includes(".hdr-bar::after"));
    expect(rowEnd).toHaveLength(1);
    expect(rowEnd[0].declarations.map(({ property, value }) => `${property}: ${value}`)).toEqual(['content: ""', "order: 1", "flex: 0 0 100%", "height: 0"]);
    const wrapped = [
      [600.5, 800], [601, 800], [620, 800], [639, 800], [639.5, 800], [640, 800], [768, 1024], [1023, 700], [1023.98, 700], [1023.99, 700],
      // Wider than high, so no upright phone, and too high for a sideways one.
      [590, 520], [600, 500.5], [950.5, 480], [951, 480]
    ];
    for (const [width, height] of wrapped) {
      const at = headerAt({ width, height }, rules);
      expect(at, `${width} x ${height}`).toEqual({
        wraps: true, endsRow: true, gearMargin: "auto", drawn: ["hdr-brand", "btn-options", "hdr-problem", "hdr-status"]
      });
    }
    // One row: the gear is last as it stands in the markup.
    for (const [width, height] of [[375, 667], [600, 800], [568, 320], [667, 375], [950, 500], [1024, 700], [1440, 900]]) {
      const at = headerAt({ width, height }, rules);
      expect(at, `${width} x ${height}`).toEqual({
        wraps: false, endsRow: false, gearMargin: undefined, drawn: ["hdr-brand", "hdr-problem", "hdr-status", "btn-options"]
      });
    }
  });

  describe("on a sideways phone, at the longest texts", () => {
    const rules = pageRules();
    const mono = (text: string, size = 12) => text.length * 0.6 * size;
    /** The widths of the header's items at a viewport, by the page's rules and the fonts' advances (Inter in em, "SCORE" with room for any system font). */
    const layOut = (width: number, height: number) => {
      const viewport = { width, height };
      const of = (element: Element, property: string) => cascadedPx(element, property, viewport, rules);
      const side = (element: Element) => 2 * parseFloat(cascaded(element, "padding", viewport, rules)!.split(/\s+/)[1]);
      const header = document.querySelector("header")!;
      const problem = document.querySelector(".hdr-problem")!;
      const info = document.querySelector(".hdr-problem-info")!;
      const timer = document.querySelector(".hdr-status > div")!;
      const score = byId("score-display").previousElementSibling!;
      const scoreShown = cascaded(score, "display", viewport, rules) !== "none";
      const timerGap = of(timer, "gap");
      const timerWidth = side(timer) + 2 + 13 + timerGap + (14 + 4 + mono("Grace 10s")) + timerGap + 1 + timerGap + (scoreShown ? 38 + 4 : 0) + mono("12,500");
      const counter = 8.045 * 11 + "PROBLEM 12 / 12".length * 0.05 * 11;
      const formula = 12 + 2 + mono("C10H12O2");
      const level = byId("level-select");
      const fixed = side(problem) + 2 + 3 * of(problem, "gap") + of(byId("btn-prev-problem"), "width") + of(byId("btn-next-problem"), "width") + side(info) + 6 + formula;
      // The status group is no box of its own: the bar's items are the problem group, its two pills and the gear.
      let short = fixed + of(level, "width") + counter + timerWidth + of(byId("match-pill"), "min-width") -
        (width - side(header) - 3 * of(header, "gap") - of(byId("btn-options"), "width"));
      const matchText = Math.max(0, -short);
      const levelWidth = of(level, "width") - Math.min(Math.max(0, short), of(level, "width") - of(level, "min-width"));
      short -= of(level, "width") - levelWidth;
      return { scoreShown, matchText, levelWidth, counterLeft: counter - Math.max(0, short), counter };
    };

    it("gives way in order: the match pill's text, SCORE, the level menu, the problem's number; the formula never", () => {
      // Nothing is left over once each has given what it may, so nothing overlaps.
      for (const width of [568, 576, 590, 620, 636, 640, 667, 689, 690, 720, 750, 844, 950]) {
        const at = layOut(width, Math.min(500, Math.round(width * 0.5)));
        expect(at.counterLeft, `${width}px`).toBeGreaterThan(at.counter * 0.75);
        if (at.levelWidth < 112) expect([at.matchText, at.scoreShown], `${width}px`).toEqual([0, false]);
        if (at.counterLeft < at.counter) expect(at.levelWidth, `${width}px`).toBe(52);
      }
      expect(layOut(568, 320).scoreShown).toBe(false);
      expect(layOut(667, 375)).toMatchObject({ scoreShown: false, levelWidth: 112 });
      expect(layOut(667, 375).counterLeft).toBe(layOut(667, 375).counter);
      expect(layOut(690, 375)).toMatchObject({ scoreShown: true, levelWidth: 112 });
      expect(layOut(844, 390).matchText).toBeGreaterThan(65);
    });

    it("cuts what gives way inside its own box and keeps the arrows, the gear, the clock and the formula", () => {
      const viewport = { width: 568, height: 320 };
      const of = (element: Element, property: string) => cascaded(element, property, viewport, rules);
      const timer = document.querySelector(".hdr-status > div")!;
      const row = byId("problem-counter").parentElement!;
      expect(of(document.querySelector(".hdr-status")!, "display")).toBe("contents");
      expect(of(document.querySelector(".hdr-problem")!, "flex")).toBe("1 1 auto");
      // Far above the 1 of the item that gives way next, so that takes under a hundredth of a pixel meanwhile.
      for (const id of ["match-pill", "level-select"]) expect(Number(of(byId(id), "flex-shrink")), id).toBeGreaterThanOrEqual(100_000);
      for (const element of [timer, byId("btn-prev-problem"), byId("btn-next-problem"), byId("target-formula-badge"), byId("match-dot")]) {
        expect(of(element, "flex-shrink"), element.id).toBe("0");
      }
      expect(of(byId("btn-options"), "flex")).toBe("0 0 auto");
      for (const id of ["btn-prev-problem", "btn-next-problem", "btn-options"]) expect(of(byId(id), "width"), id).toBe("40px");
      expect(of(row.parentElement!, "min-width")).toBe("0");
      expect(of(row.parentElement!.firstElementChild!, "overflow")).toBe("hidden");
      for (const id of ["problem-counter", "match-text"]) {
        expect([of(byId(id), "min-width"), of(byId(id), "overflow"), of(byId(id), "text-overflow"), of(byId(id), "white-space")], id).toEqual(["0", "hidden", "ellipsis", "nowrap"]);
      }
    });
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
