// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";
import { LANDSCAPE_PHONE_MEDIA_QUERY, UPRIGHT_PHONE_MEDIA_QUERY } from "./phoneLayout";

it("sizes the body to the dynamic viewport height, with the static viewport height as fallback", () => {
  document.body.className = MARK_BODY_CLASS;
  document.body.innerHTML = MARK_BODY_HTML;
  const css = document.body.querySelector("style")!.textContent!;
  const rule = /body\.h-screen[^{]*\{([^}]*)\}/.exec(css)?.[1];
  expect(rule).toBeDefined();
  const heights = [...rule!.matchAll(/(?<![-\w])height:\s*([^;]+);/g)].map(match => match[1]);
  expect(heights).toEqual(["100vh", "100dvh"]);
});

describe("the sideways-phone layout", () => {
  const query = `@media ${LANDSCAPE_PHONE_MEDIA_QUERY}`;
  const css = () => {
    document.body.innerHTML = MARK_BODY_HTML;
    return document.body.querySelector("style")!.textContent!;
  };
  const compactBlock = () => {
    const text = css();
    const at = text.indexOf(query);
    const open = text.indexOf("{", at);
    let depth = 0;
    for (let i = open; i < text.length; i++) {
      if (text[i] === "{") depth++;
      else if (text[i] === "}" && --depth === 0) return text.slice(open + 1, i);
    }
    return "";
  };

  it("puts every compact rule under the exact landscape and 500px-height query", () => {
    const text = css();
    const compact = compactBlock();
    expect(compact).not.toBe("");
    expect(text.split(query)).toHaveLength(2);
    for (const rule of [
      ".hdr-bar { box-sizing: border-box; height: 44px", "#spectrum-panel { left: calc(55% + 3px)",
      "#draw-surface { top: 66px; right: auto; bottom: 8px; left: 84px; width: calc(55% - 89px); height: calc(100% - 74px); }", "#fragment-toolbar { box-sizing: border-box; left: 4px",
      ".tutorial-card #tutorial-content { flex: 1 1 auto; min-height: 32px; overflow-y: auto; }"
    ]) expect(compact).toContain(rule);
    const outside = text.replace(compact, "");
    expect(outside).not.toContain("height: 44px");
    expect(outside).not.toContain("left: calc(55% + 3px)");
    expect(outside).not.toContain("width: calc(55% - 89px)");
  });

  it("keeps the essential controls in the page and makes the tutorial's buttons independently reachable", () => {
    const compact = compactBlock();
    for (const id of ["level-select", "btn-prev-problem", "btn-next-problem", "timer-display", "score-display", "match-pill", "btn-how-to-play"])
      expect(document.getElementById(id), id).not.toBeNull();
    expect(document.querySelectorAll(".mode-btn")).toHaveLength(2);
    expect(compact).toContain(".hdr-brand, .hdr-status > label[for=\"debug-mode-checkbox\"]");
    expect(compact).toContain(".tutorial-actions { flex-shrink: 0");
    expect(compact).toContain(".tutorial-card { display: flex; flex-direction: column; max-height: calc(100dvh - 16px); overflow: hidden");
  });
});

describe("icon-only tools at every size", () => {
  it("keeps the old accessible names and tooltips on circular buttons", () => {
    document.body.innerHTML = MARK_BODY_HTML;
    for (const [id, label] of [
      ["btn-break-bond", "Break a Bond"], ["btn-frag-undo", "Undo"], ["btn-frag-reset", "Reset"], ["btn-load-structures", "Load structures.js"]
    ] as const) {
      const button = document.getElementById(id)!;
      expect(button.getAttribute("aria-label"), id).toBe(label);
      expect(button.getAttribute("title"), id).toContain(label);
      expect(getComputedStyle(button).borderRadius, id).toBe("50%");
      expect(getComputedStyle(button.querySelector("span")!).display, id).toBe("none");
    }
    for (const tool of ["bond-1", "bond-2", "atom-C", "atom-O", "atom-N", "atom-Cl", "atom-Br", "atom-F"]) {
      const button = document.querySelector<HTMLElement>(`[data-tool="${tool}"]`)!;
      expect(button.getAttribute("aria-label"), tool).not.toBe("");
      expect(getComputedStyle(button).borderRadius, tool).toBe("50%");
    }
    expect(getComputedStyle(document.getElementById("draw-toolbar")!).flexDirection).toBe("row");
    expect(getComputedStyle(document.getElementById("fragment-toolbar")!).flexDirection).toBe("row");
  });
});

describe("the upright-phone Draw layout", () => {
  it("reserves separate strips for the controls, editor and shorter spectrum", () => {
    document.body.innerHTML = MARK_BODY_HTML;
    const css = document.body.querySelector("style")!.textContent!;
    expect(css).toContain(`@media ${UPRIGHT_PHONE_MEDIA_QUERY}`);
    for (const rule of [
      "#draw-surface { top: 120px; right: 0; bottom: 226px; left: 0; width: 100%; height: calc(100% - 346px); }",
      "#draw-toolbar { box-sizing: border-box; left: 8px; right: 8px; top: 66px;",
      "#remaining-formula-card { box-sizing: border-box; flex: 0 1 auto; min-width: 24px; max-width: 104px; height: 32px;",
      "#draw-hint, #debug-panel { display: none !important; }",
      "#workspace-container:has(#draw-toolbar:not(.hidden)) #hud-right > :is(#bank-notice, #carry-notice):not(.hidden)",
      "#spectrum-panel { left: 8px; right: 8px; bottom: 8px; height: 210px; }"
    ]) expect(css).toContain(rule);
    // Nothing shown during Draw moves the drawing surface (phoneLayout6.dom.test.ts checks the cascade).
    expect(css).not.toMatch(/:has\([^{]*#(stereo-badge|bank-notice|carry-notice)[^{]*\)[^{,]*#draw-surface/);
  });

  it("keeps every canvas's CSS size independent of its pixel buffer", () => {
    document.body.innerHTML = MARK_BODY_HTML;
    const css = document.body.querySelector("style")!.textContent!;
    const canvasRules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(match => match[1].includes("canvas"));
    expect(canvasRules.length).toBeGreaterThan(0);
    for (const [, selector, declarations] of canvasRules) {
      expect(declarations, selector).not.toMatch(/(?:width|height)\s*:\s*auto\b/);
    }
    expect(document.getElementById("draw-canvas")!.parentElement!.id).toBe("draw-surface");
    expect(css).toContain("#draw-canvas, #draw-editor { width: 100%; height: 100%; }");
    expect(css).toContain("#draw-surface { width: 100%; height: 100%; }");
  });

  it("keeps sideways phone tools tappable and the solved bar fully visible", () => {
    document.body.innerHTML = MARK_BODY_HTML;
    const css = document.body.querySelector("style")!.textContent!;
    const phoneRules = css.slice(css.indexOf(`@media ${LANDSCAPE_PHONE_MEDIA_QUERY}`));
    expect(phoneRules).toContain("#draw-toolbar button { box-sizing: border-box; width: 32px; min-width: 32px; height: 32px; min-height: 32px;");
    expect(phoneRules).toContain("height: 48px; max-height: none; overflow: hidden;");
    expect(phoneRules).toContain("#btn-congrats-next { box-sizing: border-box; min-width: 40px; max-width: 100%; min-height: 40px;");
    expect(phoneRules).toContain("#congrats-overlay.header-solved { box-sizing: border-box; left: 0; top: 0; right: 0; bottom: 0; width: 100%; height: 100%;");
    expect(phoneRules).not.toContain("#congrats-overlay > div { max-height: 64px");
  });
});

describe("Draw's App.css page sizing", () => {
  const appCss = `html, body, #root {
    width: 100%;
    min-width: 320px;
    height: 100%;
    min-height: 100vh;
    margin: 0;
  }`;

  it.each(["game first", "App.css first"])("keeps the visible minimum height with %s", order => {
    document.body.className = MARK_BODY_CLASS;
    document.body.innerHTML = MARK_BODY_HTML;
    const gameStyle = document.createElement("style");
    gameStyle.textContent = document.body.querySelector("style")!.textContent;
    const appStyle = document.createElement("style");
    appStyle.textContent = appCss;
    document.head.append(gameStyle);
    if (order === "game first") document.head.append(appStyle);
    else document.head.insertBefore(appStyle, gameStyle);

    expect(getComputedStyle(document.documentElement).minHeight).toBe("0px");
    expect(getComputedStyle(document.body).minHeight).toBe("0px");
  });
});

describe("the links to the Problem Setter", () => {
  /** From 1024px the header is one row; up to 1179px the link makes the gear's room (markup.optionsGear.dom.test.ts). */
  const NARROW_ONE_ROW_QUERY = "(min-width: 1024px) and (max-width: 1179.98px)";
  /** Every @media block of the stylesheet, with its query. */
  const mediaBlocks = (css: string) => {
    const blocks: { query: string; body: string }[] = [];
    for (let at = css.indexOf("@media"); at !== -1; at = css.indexOf("@media", at + 1)) {
      const open = css.indexOf("{", at);
      let depth = 0;
      let end = open;
      for (; end < css.length; end++) {
        if (css[end] === "{") depth++;
        else if (css[end] === "}" && --depth === 0) break;
      }
      blocks.push({ query: css.slice(at + 6, open).trim(), body: css.slice(open + 1, end) });
    }
    return blocks;
  };

  it("offers the Problem Setter on the splash screen", () => {
    document.body.innerHTML = MARK_BODY_HTML;
    const splash = document.getElementById("splash-builder-link") as HTMLAnchorElement;
    expect(splash.getAttribute("href")).toBe("/builder/");
    expect(splash.textContent).toBe("Teaching? Try the Problem Setter");
    expect(splash.closest("#splash-screen")).not.toBeNull();
  });

  it("keeps a header link reachable, by keyboard too, once the splash has gone, at laptop widths", () => {
    document.body.innerHTML = MARK_BODY_HTML;
    const css = document.body.querySelector("style")!.textContent!;
    // Dismissed as app.ts dismisses it.
    const splash = document.getElementById("splash-screen")!;
    splash.dataset.dismissed = "true";
    splash.classList.add("opacity-0", "pointer-events-none", "hidden");
    const link = document.getElementById("hdr-setter-link") as HTMLAnchorElement;
    expect(link.closest("#splash-screen")).toBeNull();
    expect(link.closest("header.hdr-bar")).not.toBeNull();
    expect(link.getAttribute("href")).toBe("/builder/");
    expect(link.getAttribute("aria-label")).toBe("Problem Setter");
    expect(link.querySelector(".setter-label")!.textContent).toBe("Problem Setter");
    // Beside How to play, outside the groups the phone layouts hide (the brand, the problem info).
    expect(link.parentElement).toBe(document.getElementById("btn-how-to-play")!.parentElement);
    expect(link.closest(".hdr-brand, .hdr-problem-info, .hdr-status, [hidden], [inert], [aria-hidden=\"true\"]")).toBeNull();
    // In the tab order: a link with an href, nothing taking it out.
    expect(link.tabIndex).toBe(0);
    expect(link.hasAttribute("tabindex")).toBe(false);
    link.focus();
    expect(document.activeElement).toBe(link);
    // Shown by the base rules (every width) and hidden by no width's rules: phones, laptops and wide screens.
    expect(getComputedStyle(link).display).toBe("inline-flex");
    expect(css).toMatch(/\.hdr-bar \.hdr-setter-link \{[^}]*min-width: 32px; min-height: 32px;/);
    // Hidden by no width's rules but the two phone blocks' and the narrowest one-row header's (the next test).
    const phoneQueries = [LANDSCAPE_PHONE_MEDIA_QUERY, UPRIGHT_PHONE_MEDIA_QUERY];
    for (const { query, body } of mediaBlocks(css)) {
      if (![...phoneQueries, NARROW_ONE_ROW_QUERY].includes(query)) expect(body, query).not.toMatch(/(hdr-setter-link|hdr-help|#hdr-setter-link)[^{]*\{[^}]*display: none/);
      expect(body, query).not.toMatch(/(hdr-help|#hdr-setter-link)[^{]*\{[^}]*display: none/);
      expect(body, query).not.toMatch(/(^|[\s,}])header[^{]*\{[^}]*display: none/);
    }
    for (const query of phoneQueries) expect(css).toContain(`@media ${query}`);
    // Its words show from 1536px; below that the icon carries the same accessible name.
    expect(css).toContain("@media (min-width: 1536px) { .hdr-setter-link .setter-label { display: inline; } }");
    expect(document.querySelector(".hdr-builder-link")).toBeNull();
  });
  it("moves it on phones and from 1024 to 1179px to a row at the foot of the options panel, where the gear takes its place in the header", () => {
    document.body.innerHTML = MARK_BODY_HTML;
    const css = document.body.querySelector("style")!.textContent!;
    const row = document.getElementById("options-setter-link") as HTMLAnchorElement;
    expect(row.getAttribute("href")).toBe("/builder/");
    expect(row.textContent).toBe("Problem Setter");
    expect(row.parentElement).toBe(document.getElementById("options-panel"));
    expect(row.parentElement!.lastElementChild).toBe(row);
    // Off by default (computers and tablets keep the header link); on in both phone blocks and the 1024-1179px one,
    // which hide the header link.
    expect(getComputedStyle(row).display).toBe("none");
    expect(css).toMatch(/\.options-panel \.options-setter-row \{ display: none;/);
    const blocks = mediaBlocks(css);
    const moved = [LANDSCAPE_PHONE_MEDIA_QUERY, UPRIGHT_PHONE_MEDIA_QUERY, NARROW_ONE_ROW_QUERY];
    for (const query of moved) {
      const body = blocks.find(block => block.query === query)!.body;
      expect(body, query).toContain(".hdr-bar .hdr-setter-link { display: none; }");
      expect(body, query).toContain(".options-panel .options-setter-row { display: flex; }");
    }
    for (const { query, body } of blocks) {
      if (!moved.includes(query)) expect(body, query).not.toContain("options-setter-row");
    }
  });
});
