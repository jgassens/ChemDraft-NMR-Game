// @vitest-environment jsdom
import { expect, it } from "vitest";
import { MARK_BODY_CLASS, MARK_BODY_HTML } from "./markup";

it("sizes the body to the dynamic viewport height, with the static viewport height as fallback", () => {
  document.body.className = MARK_BODY_CLASS;
  document.body.innerHTML = MARK_BODY_HTML;
  const css = document.body.querySelector("style")!.textContent!;
  const rule = /body\.h-screen\s*\{([^}]*)\}/.exec(css)?.[1];
  expect(rule).toBeDefined();
  const heights = [...rule!.matchAll(/height:\s*([^;]+);/g)].map(match => match[1]);
  expect(heights).toEqual(["100vh", "100dvh"]);
});
