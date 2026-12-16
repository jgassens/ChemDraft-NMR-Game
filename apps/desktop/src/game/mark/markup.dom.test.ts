// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";

it("sizes the body to the dynamic viewport height, with the static viewport height as fallback", () => {
  document.body.className = MARK_BODY_CLASS;
  document.body.innerHTML = MARK_BODY_HTML;
  const css = document.body.querySelector("style")!.textContent!;
  const rule = /body\.h-screen[^{]*\{([^}]*)\}/.exec(css)?.[1];
  expect(rule).toBeDefined();
  const heights = [...rule!.matchAll(/(?<![-\w])height:\s*([^;]+);/g)].map(match => match[1]);
  expect(heights).toEqual(["100vh", "100dvh"]);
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
