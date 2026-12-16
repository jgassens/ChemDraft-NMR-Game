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
      ".hdr-bar { height: 44px", "#spectrum-panel { left: calc(55% + 3px)",
      "#draw-canvas, #draw-editor { right: auto; width: calc(55% - 5px)", "#fragment-toolbar { left: 4px",
      ".tutorial-card #tutorial-content { flex: 1 1 auto; min-height: 32px; overflow-y: auto; }"
    ]) expect(compact).toContain(rule);
    const outside = text.replace(compact, "");
    expect(outside).not.toContain("height: 44px");
    expect(outside).not.toContain("left: calc(55% + 3px)");
    expect(outside).not.toContain("width: calc(55% - 5px)");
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
      "#draw-canvas, #draw-editor { top: 84px; right: 0; bottom: 226px; left: 0; width: auto; height: auto; }",
      "#draw-toolbar { left: 8px; right: 8px; top: 42px;",
      "#remaining-formula-card { max-width: 82px;",
      "#draw-hint, #debug-panel { display: none !important; }",
      "#workspace-container:has(#hud-right > :is(#stereo-badge, #bank-notice, #carry-notice):not(.hidden)) :is(#draw-canvas, #draw-editor) { top: 124px; }",
      "#spectrum-panel { left: 8px; right: 8px; bottom: 8px; height: 210px; }"
    ]) expect(css).toContain(rule);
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
