// @vitest-environment node
/**
 * The builder page in the game build: a third build input, an index.html with no inline script (the deployed
 * CSP allows scripts from the site only), /builder/ revalidated like the other pages, and, once `pnpm
 * build:game` has run, the built page and its name index in dist/. The page's CSS keeps every control at least
 * 24 px and puts nothing behind hover.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gameBuildInputs } from "../../../../gameVite";

const desktop = new URL("../../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, desktop), "utf8");
const inlineScripts = (html: string) => [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(([, attributes, body]) => !/\bsrc=/.test(attributes!) || body!.trim() !== "");

describe("the builder page in the game build", () => {
  it("is the game build's third input", () => {
    const inputs = gameBuildInputs();
    expect(Object.keys(inputs)).toEqual(["main", "classic", "builder"]);
    expect(inputs.builder).toBe(fileURLToPath(new URL("builder/index.html", desktop)));
  });

  it("has no inline script and loads its module from the build", () => {
    const html = read("builder/index.html");
    expect(inlineScripts(html)).toEqual([]);
    expect(html).toContain('<script type="module" src="/src/game/builder/ui/main.ts"></script>');
    expect(html).not.toMatch(/\son[a-z]+=/i);
  });

  it("is revalidated on every load, as the other pages are", () => {
    const headers = read("public/_headers");
    for (const path of ["/builder/", "/builder/index.html", "/builder/name-index.json"]) {
      expect(headers).toMatch(new RegExp(`^${path.replaceAll(".", "\\.")}\\n  Cache-Control: no-cache$`, "m"));
    }
  });

  it.runIf(existsSync(new URL("dist/builder/index.html", desktop)))("is built with no inline script, beside its name index", () => {
    const html = read("dist/builder/index.html");
    expect(inlineScripts(html)).toEqual([]);
    expect(html).toMatch(/<script type="module" crossorigin src="\/assets\/builder-[^"]+\.js"><\/script>/);
    expect(existsSync(new URL("dist/builder/name-index.json", desktop))).toBe(true);
  });
});

describe("the builder page's CSS", () => {
  const css = read("src/game/builder/ui/builder.css");
  const rule = (selector: string) => {
    const match = new RegExp(`(?:^|\\n|\\}\\s*)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`).exec(css);
    expect(match, selector).not.toBeNull();
    return match![1]!;
  };
  const px = (declarations: string, property: string) => Number(new RegExp(`(?:^|[;{\\s])${property}: (\\d+)px`).exec(declarations)?.[1] ?? NaN);

  it("keeps every control at least 24 px, also on a phone", () => {
    expect(px(rule(".b-tool"), "width")).toBeGreaterThanOrEqual(24);
    expect(px(rule(".b-tool"), "height")).toBeGreaterThanOrEqual(24);
    expect(px(rule(".b-move"), "width")).toBeGreaterThanOrEqual(24);
    expect(px(rule(".b-grip"), "height")).toBeGreaterThanOrEqual(24);
    expect(px(rule(".b-button"), "min-height")).toBeGreaterThanOrEqual(24);
    const phone = css.slice(css.indexOf("@media (max-width: 480px)"));
    expect(Number(/\.b-tool \{ width: (\d+)px; height: (\d+)px; \}/.exec(phone)?.[1])).toBeGreaterThanOrEqual(24);
    expect(rule(".b-structure .b-bond-hit")).toContain("vector-effect: non-scaling-stroke");
  });

  it("lets the page scroll although the editor's App.css hides the body's overflow", () => {
    const appCss = read("src/App.css");
    expect(appCss).toMatch(/body \{\s*overflow: hidden;/);
    expect(rule("body.builder-body")).toMatch(/height: auto;[^}]*overflow: visible;/);
    expect(rule("html:root")).toContain("height: auto");
  });

  it("puts nothing behind hover and lets nothing overflow sideways", () => {
    expect(css).not.toContain(":hover");
    expect(rule("#builder-root")).toContain("overflow-x: hidden");
    expect(rule(".b-level-list")).toContain("minmax(min(100%, 300px), 1fr)");
    expect(rule(".b-structure")).toContain("max-width: 100%");
    expect(css).toContain("@media (orientation: landscape) and (max-height: 500px)");
  });
});
