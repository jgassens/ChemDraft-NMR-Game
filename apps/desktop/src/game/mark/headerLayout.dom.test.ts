// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { MARK_BODY_HTML } from "./markup";
import { LANDSCAPE_PHONE_MAX_WIDTH, LANDSCAPE_PHONE_MEDIA_QUERY, UPRIGHT_PHONE_MAX_WIDTH } from "./phoneLayout";

/**
 * jsdom cannot measure layout, so these pin the structure the header's no-horizontal-scroll behaviour relies on
 * (measured in Chrome at 1440, 1280, 1024, 768 and 375 px): the bar and its groups wrap below 1024px and stay one
 * row from it, the items that give way keep their ids, and the stylesheet that hides them is the one in the markup.
 * A solved problem's status group ("Spectrum Matched!", "Grace 7s", a score of 12500) was measured clear of
 * #btn-next-problem from 1024 to 1920px with the status group fixed from 1180px and its match pill capped at 9.5rem
 * from 1180 to 1599px, which cuts only a timed-out text ("Time's Up (Solve for 500 pts)").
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

  it("gives the problem hint a 220px floor from 1180px, none from 1024 to 1179px, and mirrors its text in a title", () => {
    const desktop = media(1024);
    expect(desktop).toMatch(/#problem-hint-label \{ min-width: 220px; \}/);
    expect(desktop).toMatch(/\.hdr-problem-info \{ min-width: calc\(220px \+ 1rem\); \}/);
    // From 1024 to 1179px the problem group gives the solved status group its room: the hint's floor goes, its group keeps 150px.
    const narrowDesktop = block("(min-width: 1024px) and (max-width: 1179.98px)");
    expect(narrowDesktop).toContain(".hdr-problem .hdr-problem-info { min-width: 150px; }");
    expect(narrowDesktop).toContain(".hdr-problem #problem-hint-label { min-width: 0; }");
    const beforeLandscapePhone = style().split("@media (orientation: landscape)")[0];
    expect(beforeLandscapePhone.replace(desktop, "").replace(narrowDesktop, "")).not.toMatch(/#problem-hint-label \{[^}]*min-width/);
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

  it("fixes the status group from 1180px, caps its match pill up to 1599px, and the Drawn pill waits for 1536px", () => {
    // Below 1180px the base rule's flex: 0 1 auto holds: nothing from 1024px fixes the status group's width.
    expect(style()).toMatch(/\.hdr-status \{ flex: 0 1 auto;/);
    expect(media(1024)).not.toMatch(/\.hdr-status \{[^}]*flex-shrink/);
    expect(block("(min-width: 1024px) and (max-width: 1179.98px)")).not.toMatch(/\.hdr-status \{[^}]*flex-shrink/);
    expect(media(1280)).not.toMatch(/\.hdr-status/);
    expect(media(1180)).toMatch(/^ \.hdr-status \{ flex-shrink: 0; \} $/);
    expect(block("(min-width: 1180px) and (max-width: 1599.98px)")).toMatch(/^ \.hdr-status > #match-pill \{ max-width: 9\.5rem; \} $/);
    expect(media(1440)).toBe("");
    expect(media(1600)).toBe("");
    expect(media(1180) + block("(min-width: 1180px) and (max-width: 1599.98px)")).not.toContain("!important");
    expect(style()).toMatch(/\.hdr-status > #match-pill \{[^}]*flex-shrink: 1; min-width: 5rem/);
    expect(media(1536)).toMatch(/\.hdr-drawn \{ display: flex; \}/);
    expect(media(1280)).not.toMatch(/\.hdr-drawn/);
    expect(media(1440)).not.toMatch(/\.hdr-drawn/);
  });

  it("hides the lower-priority items by breakpoint, not by removing them", () => {
    const css = style();
    expect(css).toMatch(/@media \(min-width: 1024px\)[^@]*\.hdr-drawn \{ display: none; \}[^@]*\.how-label \{ display: none; \}/);
    expect(css).toMatch(/@media \(min-width: 1280px\)[^@]*\.how-label \{ display: inline; \}/);
    expect(css).toMatch(/@media \(min-width: 1536px\) \{ \.hdr-bar \.hdr-drawn \{ display: flex; \} \}/);
    expect(css).toMatch(/@media \(min-width: 1800px\) \{ \.hdr-brand \.hdr-badge \{ display: inline-flex; \} \}/);
    // Neither shows earlier.
    expect(css).not.toMatch(/@media \(min-width: 1440px\)[^@]*\.hdr-drawn/);
    expect(css).not.toMatch(/@media \(min-width: 1536px\)[^@]*\.hdr-badge/);
    expect(byId("drawn-formula-pill").classList.contains("hdr-drawn")).toBe(true);
    expect(document.querySelector(".hdr-badge")).not.toBeNull();
    expect(document.querySelector("#btn-how-to-play .how-label")).not.toBeNull();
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
  const px = (declarations: string, property: string) => Number(new RegExp(`(?:^|[\\s;{])${property}: (\\d+)px`).exec(declarations)?.[1] ?? NaN);

  it("makes the gear's room from 1024 to 1179px as phones do, the Problem Setter link moving to the options panel", () => {
    const narrowDesktop = block("(min-width: 1024px) and (max-width: 1179.98px)");
    expect(narrowDesktop).toContain(".hdr-bar .hdr-setter-link { display: none; }");
    expect(narrowDesktop).toContain(".options-panel .options-setter-row { display: flex; }");
    // Measured in a browser at 1024px with the gear and the link: the problem group 360px wide, needing 400.
    const short = 400 - 360;
    const link = px(/\.hdr-bar \.hdr-setter-link \{([^}]*)\}/.exec(style())![1], "min-width");
    const helpGap = px(/\.hdr-help \{([^}]*)\}/.exec(style())![1], "gap");
    const padding = px(narrowDesktop, "padding-left");
    expect(px(narrowDesktop, "padding-right")).toBe(padding);
    // The bar's side padding is Tailwind's sm:px-5 (20px) outside this range.
    expect(document.querySelector("header")!.classList.contains("sm:px-5")).toBe(true);
    const freed = link + helpGap + 2 * (20 - padding);
    expect([link, helpGap, padding, freed]).toEqual([32, 4, 16, 44]);
    expect(freed).toBeGreaterThanOrEqual(short);
    // From 1180px the link is back at 20px padding: 156px more window than at 1024 pays for the 40 and the link's 36.
    expect(1180 - 1024 - short - (link + helpGap)).toBeGreaterThanOrEqual(0);
    // Nothing else is hidden there.
    expect(narrowDesktop.replace(".hdr-bar .hdr-setter-link { display: none; }", "")).not.toMatch(/display: none|visibility/);
  });

  it("shows the panel's Problem Setter row at exactly the widths where the header link is hidden", () => {
    const css = style();
    const hideLink = ".hdr-bar .hdr-setter-link { display: none; }";
    const showRow = ".options-panel .options-setter-row { display: flex; }";
    // Every @media block (nested ones too) that hides the one shows the other, and none shows or hides them otherwise.
    const blocks: { condition: string; body: string }[] = [];
    let outside = css;
    for (let at = css.indexOf("@media"); at !== -1; at = css.indexOf("@media", at + 1)) {
      const condition = css.slice(at + 7, css.indexOf("{", at)).trim();
      const body = block(condition, css.slice(at));
      blocks.push({ condition, body });
      outside = outside.replace(body, "");
    }
    const moving = blocks.filter(({ body }) => body.includes(hideLink) || body.includes(showRow));
    expect(moving.length).toBe(3);
    for (const { condition, body } of moving) {
      expect([body.includes(hideLink), body.includes(showRow)], condition).toEqual([true, true]);
      expect(body.split("hdr-setter-link {").length + body.split("options-setter-row {").length, condition).toBe(4);
    }
    expect(moving.map(({ condition }) => condition)).toContain("(min-width: 1024px) and (max-width: 1179.98px)");
    // Outside every block: the header link shown, the panel's row not.
    expect(outside).toMatch(/\.hdr-bar \.hdr-setter-link \{ display: inline-flex;/);
    expect(outside).toMatch(/\.options-panel \.options-setter-row \{ display: none;/);
    expect(outside.split(/setter-link \{|setter-row \{/).length - 1).toBe(2);
  });

  it("puts the gear at the right end of the first row from 640 to 1023px, after How to play and the Problem Setter link", () => {
    const wrapping = block("(min-width: 640px) and (max-width: 1023.98px)");
    const notSideways = block(`not all and ${LANDSCAPE_PHONE_MEDIA_QUERY}`, `@media (min-width: 640px) and (max-width: 1023.98px) {${wrapping}}`);
    expect(notSideways).not.toBe("");
    // An upright phone is narrower than 640px; a sideways phone (up to 950px) keeps its one-row header.
    expect(UPRIGHT_PHONE_MAX_WIDTH).toBeLessThan(640);
    expect(LANDSCAPE_PHONE_MAX_WIDTH).toBeGreaterThanOrEqual(640);
    expect(notSideways).toContain('.hdr-bar::after { content: ""; order: 1; flex: 0 0 100%; height: 0; }');
    expect(notSideways).toContain(".hdr-help { margin-left: auto; }");
    expect(notSideways).toContain(".hdr-problem, .hdr-status { order: 2; margin-top: 6px; }");
    expect(notSideways).toContain(".hdr-bar { row-gap: 0; }");
    // The order drawn: the header's children by their order (stable), the row's end (order 1) after the gear.
    const orderOf = (element: Element) => (element.matches(".hdr-problem, .hdr-status") ? 2 : 0);
    const drawn = [...document.querySelector("header")!.children].map((element, index) => ({ element, index }))
      .sort((a, b) => orderOf(a.element) - orderOf(b.element) || a.index - b.index).map(({ element }) => element);
    expect(drawn.map(element => element.id || element.className.split(" ")[0])).toEqual(["hdr-brand", "hdr-help", "btn-options", "hdr-problem", "hdr-status"]);
    expect(byId("hdr-setter-link").closest(".hdr-help")).not.toBeNull();
  });

  it("keeps every header id the game and the tutorial use", () => {
    for (const id of [
      "btn-how-to-play", "level-select", "btn-prev-problem", "btn-next-problem", "problem-counter", "target-formula-badge",
      "problem-hint-label", "timer-toggle-checkbox", "timer-pill", "timer-display", "score-display", "debug-mode-checkbox",
      "drawn-formula-label", "drawn-formula", "match-pill", "match-dot", "match-text"
    ]) expect(document.querySelector(`header #${id}`), id).not.toBeNull();
  });
});
