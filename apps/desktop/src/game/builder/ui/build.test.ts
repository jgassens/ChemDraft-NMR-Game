// @vitest-environment node
/**
 * The Problem Setter page in the game build: a third build input, an index.html with no inline script (the
 * deployed CSP allows scripts from the site only), /builder/ revalidated like the other pages. The built page
 * itself is checked after the game build by scripts/check-builder-dist.mjs (`pnpm check:builder-dist`, run in CI
 * right after `pnpm build:game`), which fails when there is no build rather than skipping; this suite tests
 * that script on made-up builds. The page's CSS keeps every control at least 24 px and puts nothing behind hover.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { gameBuildInputs } from "../../../../gameVite";

const desktop = new URL("../../../../", import.meta.url);
const repo = new URL("../../", desktop);
const read = (path: string) => readFileSync(new URL(path, desktop), "utf8");
const inlineScripts = (html: string) => [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(([, attributes, body]) => !/\bsrc=/.test(attributes!) || body!.trim() !== "");

describe("the Problem Setter page in the game build", () => {
  it("is the game build's third input", () => {
    const inputs = gameBuildInputs();
    expect(Object.keys(inputs)).toEqual(["main", "classic", "builder"]);
    expect(inputs.builder).toBe(fileURLToPath(new URL("builder/index.html", desktop)));
  });

  it("is titled Problem Setter, has no inline script and loads its module from the build", () => {
    const html = read("builder/index.html");
    expect(html).toContain("<title>Problem Setter — NMR Match</title>");
    expect(html).toContain("Loading the Problem Setter…");
    expect(html).toContain("<noscript><p>The Problem Setter needs JavaScript.</p></noscript>");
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

});

describe("the built page, checked after the game build (scripts/check-builder-dist.mjs)", () => {
  const script = fileURLToPath(new URL("scripts/check-builder-dist.mjs", repo));
  const dirs: string[] = [];
  afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
  const run = (dist: string) => spawnSync(process.execPath, [script, "--dist", dist], { encoding: "utf8" });
  const goodHeaders = "/builder/\n  Cache-Control: no-cache\n/builder/index.html\n  Cache-Control: no-cache\n/builder/name-index.json\n  Cache-Control: no-cache\n";
  const guardTag = '<script src="/start-guard.js" data-page="builder"></script>';
  const goodPage = `<!doctype html><html><head><title>Problem Setter — NMR Match</title>${guardTag}<script type="module" crossorigin src="/assets/builder-abc.js"></script><link rel="modulepreload" crossorigin href="/assets/dep-d1.js"><link rel="stylesheet" crossorigin href="/assets/builder-c2.css"></head><body></body></html>`;
  const made = (page = goodPage, headers = goodHeaders, index = '{"format":"chemdraft-builder-name-index.v1","entries":{"x":"ethanol"}}', guard = true) => {
    const dist = mkdtempSync(join(tmpdir(), "builder-dist-"));
    dirs.push(dist);
    mkdirSync(join(dist, "builder"));
    mkdirSync(join(dist, "assets"));
    writeFileSync(join(dist, "builder", "index.html"), page);
    writeFileSync(join(dist, "builder", "name-index.json"), index);
    writeFileSync(join(dist, "assets", "builder-abc.js"), "export {};");
    writeFileSync(join(dist, "_headers"), headers);
    if (guard) writeFileSync(join(dist, "start-guard.js"), "(function () {})();\n");
    return dist;
  };

  it("runs in CI right after the game build, as `pnpm check:builder-dist`", () => {
    const scripts = (JSON.parse(readFileSync(new URL("package.json", repo), "utf8")) as { scripts: Record<string, string> }).scripts;
    expect(scripts["check:builder-dist"]).toBe("node scripts/check-builder-dist.mjs");
    const workflow = readFileSync(new URL(".github/workflows/ci.yml", repo), "utf8");
    const build = workflow.indexOf("- run: pnpm build:game");
    const check = workflow.indexOf("- run: pnpm check:builder-dist");
    expect(build).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(build);
  });

  it("fails loudly when there is no build, rather than skipping", () => {
    const result = run(join(tmpdir(), "no-such-builder-dist-folder"));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Run `pnpm build:game` first; this check never skips.");
  });

  it("passes a build as deployed, and fails one with an inline script, no name index or no revalidation", () => {
    expect(run(made()).status).toBe(0);
    const inline = run(made(goodPage.replace("</body>", "<script>alert(1)</script></body>")));
    expect(inline.status).toBe(1);
    expect(inline.stderr).toContain("inline script");
    const noNames = run(made(goodPage, goodHeaders, '{"format":"chemdraft-builder-name-index.v1","entries":{}}'));
    expect(noNames.stderr).toContain("has no names");
    const cached = run(made(goodPage, "/builder/\n  Cache-Control: max-age=3600\n"));
    expect(cached.status).toBe(1);
    expect(cached.stderr).toContain("does not revalidate /builder/ ");
  });

  it("fails a build whose page does not load the start guard first in its head, or that has no start-guard.js", () => {
    const missing = run(made(goodPage.replace(guardTag, "")));
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("does not load the start guard in its head");
    const unmarked = run(made(goodPage.replace(guardTag, '<script src="/start-guard.js"></script>')));
    expect(unmarked.status).toBe(1);
    expect(unmarked.stderr).toContain("does not load the start guard in its head");
    const inBody = run(made(goodPage.replace(guardTag, "").replace("<body>", `<body>${guardTag}`)));
    expect(inBody.status).toBe(1);
    expect(inBody.stderr).toContain("does not load the start guard in its head");
    // The guard just after one start file: after the module, the modulepreload or the stylesheet.
    for (const startFile of ["</script>", 'dep-d1.js">', 'builder-c2.css">']) {
      const at = goodPage.indexOf(startFile, goodPage.indexOf(guardTag) + guardTag.length) + startFile.length;
      const late = run(made(goodPage.slice(0, at).replace(guardTag, "") + guardTag + goodPage.slice(at)));
      expect(late.status, startFile).toBe(1);
      expect(late.stderr).toContain("loads the start guard after its module, a modulepreload or a stylesheet");
    }
    const noFile = run(made(goodPage, goodHeaders, undefined, false));
    expect(noFile.status).toBe(1);
    expect(noFile.stderr).toContain("The start guard is missing from the build");
  });
});

describe("the Problem Setter page's CSS", () => {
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
    expect(rule(".b-structure .b-atom-hit")).toContain("vector-effect: non-scaling-stroke");
  });

  it("lets the page scroll although the editor's App.css hides the body's overflow", () => {
    const appCss = read("src/App.css");
    expect(appCss).toMatch(/body \{\s*overflow: hidden;/);
    expect(rule("body.builder-body")).toMatch(/height: auto;[^}]*overflow: visible;/);
    expect(rule("html:root")).toContain("height: auto");
  });

  it("gives atom targets a solid, clearly visible keyboard focus ring", () => {
    const focus = rule(".b-structure .b-atom-hit:focus-visible");
    expect(focus).toContain("stroke: #2563eb");
    expect(px(focus, "stroke-width")).toBeGreaterThanOrEqual(2);
    expect(focus).not.toContain("rgba");
  });

  it("shows one focus ring on a structure's tap targets: its own, never App.css's outline as well", () => {
    // App.css loads after this file, and its [tabindex]:focus-visible outline is as specific as `.b-structure .b-bond-hit`.
    expect(read("src/App.css")).toMatch(/\[tabindex\]:focus-visible \{\s*outline: 2px solid/);
    for (const selector of [".b-structure .b-bond-hit:focus-visible", ".b-structure .b-atom-hit:focus-visible"]) {
      expect(rule(selector)).toMatch(/(?:^|;)\s*outline: none;/);
      expect(rule(selector)).toMatch(/(?:^|;)\s*stroke: /);
    }
  });

  it("leaves the atom markers unfilled, so the Start here highlight shows through; the chosen marker keeps its fill", () => {
    expect(rule(".b-structure .b-atom-target")).toMatch(/(?:^|;)\s*fill: none;/);
    expect(rule(".b-structure .b-atom-target-chosen")).toMatch(/(?:^|;)\s*fill: #[0-9a-f]{6};/);
    expect(rule(".b-structure .b-start-halo line")).toMatch(/stroke: #[0-9a-f]{6};/);
    expect(rule(".b-structure .b-start-halo circle")).toMatch(/fill: #[0-9a-f]{6};/);
  });

  it("shows the upload's keyboard focus on its label, which follows the file input", () => {
    expect(rule('.b-upload input[type="file"]:focus-visible + label')).toContain("outline: 3px solid");
    const markup = read("src/game/builder/ui/markup.ts");
    expect(markup.indexOf('<input type="file" id="b-file"')).toBeLessThan(markup.indexOf('<label for="b-file"'));
  });

  it("lets the enlarged cut view scroll, its drawing never shrunk to fit", () => {
    expect(rule(".b-zoom-view")).toContain("overflow: auto");
    expect(rule(".b-structure.b-zoom-structure")).toContain("max-width: none");
    expect(rule(".b-zoom")).toContain("position: fixed");
  });

  it("shows always-visible scrollbars on the page, the Step 1 canvas and the cut view, scoped to this page", () => {
    const scrollers = ["html:root", ".builder-body .b-editor .canvas-region", ".builder-body .b-zoom-view"];
    const ruleFor = (pseudo: string) => {
      const prelude = scrollers.map(selector => `${selector}${pseudo}`).join(", ");
      return rule(prelude);
    };
    // Classic (non-overlay) scrollbars in WebKit, iOS Safari included, and Chromium.
    const bar = ruleFor("::-webkit-scrollbar");
    expect(px(bar, "width")).toBeGreaterThanOrEqual(8);
    expect(px(bar, "height")).toBeGreaterThanOrEqual(8);
    expect(ruleFor("::-webkit-scrollbar-track")).toMatch(/background: #[0-9a-f]+/);
    expect(ruleFor("::-webkit-scrollbar-thumb")).toMatch(/background: #[0-9a-f]+/);
    // Firefox: the standard properties, only where the pseudo-elements do not exist (a set scrollbar-color makes
    // WebKit and Chromium ignore them).
    const firefox = css.slice(css.indexOf("@supports not selector(::-webkit-scrollbar) {"));
    expect(firefox.startsWith("@supports not selector(::-webkit-scrollbar) {")).toBe(true);
    const standard = new RegExp(`\\{\\s*${scrollers.join(", ").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`).exec(firefox)?.[1] ?? "";
    expect(standard).toContain("scrollbar-width: auto");
    expect(standard).toMatch(/scrollbar-color: #[0-9a-f]+ #[0-9a-f]+/);
    expect(css).not.toContain("scrollbar-width: none");
    // Every scrollbar rule is this page's: no bare ::-webkit-scrollbar that would reach elsewhere.
    expect(css.replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(/(?:^|[,}\s])::-webkit-scrollbar/);
    // The canvas really scrolls: the editor's .canvas-region is its scroll container, and the zoom view scrolls.
    expect(read("src/App.css")).toMatch(/\.canvas-region \{[^}]*overflow: auto;/);
    expect(rule(".b-zoom-view")).toContain("overflow: auto");
  });

  it("gives the Step 1 canvas back scrollbar-width: auto in every browser, the only standard scrollbar property outside Firefox's block", () => {
    // The game's CSS sets none on the canvas, and current Chromium and Safari then ignore every ::-webkit-scrollbar style.
    expect(read("src/game/ui/game.css")).toMatch(/\.game-shell \.canvas-region \{[^}]*scrollbar-width: none;/);
    const selector = ".builder-body .b-editor .canvas-region";
    expect(rule(selector).trim()).toBe("scrollbar-width: auto;");
    // Unconditional: at the top level of the file, inside no @supports or @media block.
    const uncommented = css.replace(/\/\*[\s\S]*?\*\//g, comment => " ".repeat(comment.length));
    const at = uncommented.indexOf(`\n${selector} {`);
    expect(at).toBeGreaterThan(0);
    const before = uncommented.slice(0, at);
    expect(before.split("{").length - before.split("}").length).toBe(0);
    // A scrollbar-color outside Firefox's block would switch the pseudo-elements off in Chromium.
    const firefoxBlock = /@supports not selector\(::-webkit-scrollbar\) \{[^{}]*\{[^}]*\}\s*\}/.exec(uncommented)![0];
    expect(uncommented.replace(firefoxBlock, "")).not.toContain("scrollbar-color");
  });

  it("keeps the page's own scroll indicators decorative and out of print", () => {
    expect(rule(".b-scroll-indicator")).toContain("pointer-events: none");
    const print = css.slice(css.indexOf("@media print {"));
    expect(print).toMatch(/^@media print \{ \.b-scroll-indicator \{ display: none !important; \} \}/);
    // Each indicator is drawn in a positioned layer: Step 1 (the canvas) and the cut view's card.
    expect(rule(".b-step")).toContain("position: relative");
    expect(rule(".b-step.b-away")).toContain("position: absolute");
    expect(rule(".b-zoom-card")).toContain("position: relative");
  });

  it("puts nothing behind hover and lets nothing overflow sideways", () => {
    expect(css).not.toContain(":hover");
    expect(rule("#builder-root")).toContain("overflow-x: hidden");
    expect(rule(".b-level-list")).toContain("minmax(min(100%, 300px), 1fr)");
    expect(rule(".b-structure")).toContain("max-width: 100%");
    expect(css).toContain("@media (orientation: landscape) and (max-height: 500px)");
  });
});
