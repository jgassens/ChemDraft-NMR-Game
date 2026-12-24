// @vitest-environment jsdom
/**
 * jsdom cannot measure layout, so these pin what keeps the options gear in view at every size: the header's
 * last item, never shrunk and never hidden, painted over anything the groups before it let overflow, and in the
 * one-row phone headers (overflow: hidden) those groups shrink to make its room, which what cannot shrink leaves
 * at the narrowest phone.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { MARK_BODY_HTML } from "./markup";
import { LANDSCAPE_PHONE_MEDIA_QUERY, UPRIGHT_PHONE_MEDIA_QUERY } from "./phoneLayout";

const style = () => document.querySelector("style")!.textContent!;

/** The body of the first `@media <query> {` block, by balancing braces. */
function media(query: string): string {
  const css = style();
  const at = css.indexOf(`@media ${query} {`);
  if (at < 0) return "";
  const open = css.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return css.slice(open + 1, i);
  }
  return "";
}

/** The declarations of the first rule for exactly `selector` in `css`. */
function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[\\s}])${escaped} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
}
const px = (declarations: string, property: string) => Number(new RegExp(`(?:^|[\\s;])${property}: (\\d+)px`).exec(declarations)?.[1] ?? NaN);

describe("the options gear in the header", () => {
  beforeEach(() => { document.body.innerHTML = MARK_BODY_HTML; });

  it("is the header's last item, a labelled button outside the groups that shrink", () => {
    const header = document.querySelector("header.hdr-bar")!;
    const gear = document.getElementById("btn-options") as HTMLButtonElement;
    expect(header.lastElementChild).toBe(gear);
    expect(gear.parentElement).toBe(header);
    expect(gear.type).toBe("button");
    expect(gear.getAttribute("aria-label")).toBe("Options");
    expect(gear.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
    // The panel is not in the header, so the header's overflow never clips it.
    const panel = document.getElementById("options-panel")!;
    expect(panel.closest("header")).toBeNull();
    expect(header.nextElementSibling).toBe(panel);
  });

  it("is at least 32 px, never shrinks, and paints over what a shrunk group lets overflow", () => {
    const gear = rule(style(), ".hdr-bar .hdr-options");
    expect(gear).toMatch(/flex: 0 0 auto/);
    expect(px(gear, "width")).toBeGreaterThanOrEqual(32);
    expect(px(gear, "min-width")).toBeGreaterThanOrEqual(32);
    expect(px(gear, "height")).toBeGreaterThanOrEqual(32);
    expect(gear).toMatch(/position: relative; z-index: 1;/);
    expect(gear).toMatch(/background: white/);
    // No rule anywhere hides it or lets it shrink.
    expect(style()).not.toMatch(/hdr-options[^{]*\{[^}]*(display: none|visibility: hidden|flex-shrink: 1)/);
  });

  it.each([
    ["upright", UPRIGHT_PHONE_MEDIA_QUERY, 320],
    ["sideways", LANDSCAPE_PHONE_MEDIA_QUERY, 568]
  ])("fits a one-row %s phone header at its narrowest (%s, %i px)", (_, query, narrowest) => {
    const block = media(query);
    const bar = rule(block, ".hdr-bar");
    expect(bar).toMatch(/flex-wrap: nowrap/);
    expect(bar).toMatch(/overflow: hidden/);
    // The two groups before the gear shrink (the base rule's min-width: 0), the gear does not.
    expect(rule(style(), ".hdr-bar > *")).toMatch(/min-width: 0/);
    expect(rule(block, ".hdr-problem")).toMatch(/flex: [01] 1 auto/);
    // Sideways the status group's pills are the bar's own items, and the match pill is the one that shrinks.
    if (query === LANDSCAPE_PHONE_MEDIA_QUERY) {
      expect(rule(block, ".hdr-status")).toMatch(/display: contents/);
      expect(rule(block, ".hdr-status > #match-pill")).toMatch(/flex-shrink: \d+; min-width: 22px/);
    } else expect(rule(block, ".hdr-status")).toMatch(/flex: 0 1 auto/);
    expect(block).toMatch(/\.hdr-brand[^{]*\{ display: none; \}/);
    // What cannot shrink: the bar's padding, the gear and the gaps between the three shown items.
    const padding = Number(/padding: \d+px (\d+)px/.exec(bar)![1]);
    const gap = px(bar, "gap");
    const gearRule = rule(block, ".hdr-bar .hdr-options");
    const gear = Number.isNaN(px(gearRule, "width")) ? px(rule(style(), ".hdr-bar .hdr-options"), "width") : px(gearRule, "width");
    expect(gear).toBeGreaterThanOrEqual(32);
    expect(2 * padding + gear + 2 * gap).toBeLessThanOrEqual(narrowest / 4);
  });

  it("keeps the level menu, the arrows, the longest time and score and the match dot whole at 320 px", () => {
    const block = media(UPRIGHT_PHONE_MEDIA_QUERY);
    const narrow = block.slice(block.indexOf("@media (max-width: 359px)"));
    expect(narrow).toContain(".hdr-status > div:first-child > .w-px { display: none; }");
    // The problem group's floor holds the menu at its least, two 32px arrows, two gaps, its padding and its border.
    const least = (css: string) => px(rule(css, "#level-select"), "min-width") + 2 * px(rule(block, "#btn-prev-problem, #btn-next-problem"), "width") + 2 * 2 + 2 * 2 + 2;
    expect(px(rule(block, ".hdr-problem"), "min-width")).toBe(least(block));
    expect(px(rule(narrow, ".hdr-problem"), "min-width")).toBe(least(narrow));
    // The timer pill: padding, border, its 13px checkbox, two 2px gaps, "Grace 10s" and "12,500" in 12px mono (0.6em).
    const timer = 2 * (4 + 1) + 13 + 2 * 2 + ("Grace 10s".length + "12,500".length) * 0.6 * 12;
    // The match pill at its least: padding, border, dot and gap.
    const match = 2 * (4 + 1) + 8 + 6;
    expect(2 * 4 + least(narrow) + 2 + timer + 2 + match + 2 + 32).toBeLessThanOrEqual(320);
  });

  it("gives a sideways phone's gear the 40 px of the header's arrows", () => {
    const block = media(LANDSCAPE_PHONE_MEDIA_QUERY);
    expect(px(rule(block, ".hdr-bar .hdr-options"), "width")).toBe(px(rule(block, "#btn-prev-problem, #btn-next-problem"), "width"));
    expect(px(rule(block, ".hdr-bar .hdr-options"), "height")).toBe(40);
  });
});

describe("the one-row header from 1024 to 1179 px", () => {
  beforeEach(() => { document.body.innerHTML = MARK_BODY_HTML; });

  it("lets the status group shrink, its match pill giving way", () => {
    // The status group is fixed only from 1180 px, so here a solved problem's longer status group (the match text,
    // the grace time, the score) shrinks instead of being drawn over the problem group.
    expect(rule(style(), ".hdr-status")).toMatch(/flex: 0 1 auto/);
    expect(media("(min-width: 1024px)")).not.toMatch(/\.hdr-status \{[^}]*flex-shrink/);
    expect(media("(min-width: 1180px)")).toContain(".hdr-status { flex-shrink: 0; }");
    expect(media("(min-width: 1180px) and (max-width: 1599.98px)")).toContain(".hdr-status > #match-pill { max-width: 9.5rem; }");
    expect(style()).not.toContain("(min-width: 1440px) { .hdr-status");
    // Only the match pill gives way, down to 5rem, its text cut with an ellipsis (its title keeps it whole).
    expect(rule(style(), ".hdr-status > #match-pill")).toMatch(/flex-shrink: 1; min-width: 5rem/);
    expect(rule(style(), ".hdr-status > *")).toMatch(/flex-shrink: 0/);
    expect(rule(style(), "#match-text")).toMatch(/text-overflow: ellipsis/);
  });
});
