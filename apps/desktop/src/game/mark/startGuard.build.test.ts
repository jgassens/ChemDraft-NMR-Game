// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, createServer, type HtmlTagDescriptor, type IndexHtmlTransformContext, type Plugin, type Rollup } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { markGamePage, START_GUARD_URL } from "../../../gameVite";

const GUARD = readFileSync(new URL("./startGuard.js", import.meta.url), "utf8");
const OTHER_PAGE = `<!doctype html><html><head><title>Other</title></head><body><script type="module" src="./other.ts"></script></body></html>`;
const BUILDER_PAGE = `<!doctype html>\n<html lang="en">\n  <head>\n    <title>Builder</title>\n  </head>\n  <body>\n    <script type="module" src="/builder/main.ts"></script>\n  </body>\n</html>\n`;
const GAME_TAG = `<script src="/start-guard.js"></script>`;
const BUILDER_TAG = `<script src="/start-guard.js" data-page="builder"></script>`;
let root = "";

// A small stand-in for the game: the entry (at the real page's path) imports a split chunk and a stylesheet; the
// Problem Setter's entry does the same.
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "start-guard-")));
  mkdirSync(join(root, "src/game/mark"), { recursive: true });
  mkdirSync(join(root, "other"));
  mkdirSync(join(root, "builder"));
  writeFileSync(join(root, "builder/index.html"), BUILDER_PAGE);
  writeFileSync(join(root, "builder/main.ts"), `import "./builder.css";\nimport { dep } from "../src/game/mark/dep";\nconsole.log("builder", dep);\n`);
  writeFileSync(join(root, "builder/builder.css"), `body { color: blue; }\n`);
  writeFileSync(join(root, "index.html"), "<!doctype html><title>replaced by markGamePage</title>");
  writeFileSync(join(root, "src/game/mark/main.ts"), `import "./page.css";\nimport { dep } from "./dep";\nconsole.log(dep);\n`);
  writeFileSync(join(root, "src/game/mark/dep.ts"), `export const dep = "dep";\n`);
  writeFileSync(join(root, "src/game/mark/page.css"), `body { color: red; }\n`);
  writeFileSync(join(root, "other/index.html"), OTHER_PAGE);
  writeFileSync(join(root, "other/other.ts"), `console.log("other");\n`);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const plugin = () => markGamePage(join(root, "index.html"), join(root, "builder/index.html"));

/** The guard's tag comes after the title and before the head's entry module, modulepreload and stylesheet. */
function expectGuardFirst(html: string, tag: string) {
  const head = html.slice(0, html.indexOf("</head>"));
  const guard = head.indexOf(tag);
  expect(guard).toBeGreaterThan(head.indexOf("</title>"));
  for (const later of [`<script type="module"`, `rel="modulepreload"`, `rel="stylesheet"`]) {
    expect(head.indexOf(later), later).toBeGreaterThan(guard);
  }
  expect(html.split("start-guard.js")).toHaveLength(2);
}

it("emits the guard at the root of dist and loads it before the entry, its preloads and stylesheets", async () => {
  const output = await build({
    root, configFile: false, logLevel: "silent", css: { postcss: {} },
    plugins: [plugin()],
    build: {
      write: false,
      rollupOptions: {
        input: { main: join(root, "index.html"), other: join(root, "other/index.html"), builder: join(root, "builder/index.html") },
        output: { manualChunks: id => id.endsWith("/dep.ts") ? "dep" : undefined }
      }
    }
  }) as Rollup.RollupOutput;
  const file = (name: string) => output.output.find(item => item.fileName === name) as Rollup.OutputAsset | undefined;

  expect(START_GUARD_URL).toBe("/start-guard.js");
  expect(String(file("start-guard.js")?.source)).toBe(GUARD);

  const html = String(file("index.html")!.source);
  expectGuardFirst(html, GAME_TAG);
  expect(html).toContain(`</title>\n  ${GAME_TAG}\n`);
  expect(html).not.toContain("data-page");

  const builderHtml = String(file("builder/index.html")!.source);
  expectGuardFirst(builderHtml, BUILDER_TAG);
  expect(builderHtml).toContain(`    <title>Builder</title>\n    ${BUILDER_TAG}\n`);

  const other = String(file("other/index.html")!.source);
  expect(other).not.toContain("start-guard");
  expect(other).toContain("<title>Other</title>");
});

it("serves the same file at the same URL in the dev server and puts it before the entry module", async () => {
  const server = await createServer({
    root, configFile: false, logLevel: "silent", css: { postcss: {} },
    plugins: [plugin()], server: { middlewareMode: true, watch: null, cors: false }, optimizeDeps: { noDiscovery: true }
  });
  try {
    const html = await server.transformIndexHtml("/index.html", "<!doctype html><title>x</title>", "/");
    const guard = html.indexOf(`<script src="/start-guard.js"></script>`);
    expect(guard).toBeGreaterThan(0);
    expect(html.indexOf(`src="/src/game/mark/main.ts"`)).toBeGreaterThan(guard);
    expect(html).not.toContain("data-page");
    expect(await server.transformIndexHtml("/other/index.html", OTHER_PAGE, "/other/")).not.toContain("start-guard");
    const builderHtml = await server.transformIndexHtml("/builder/index.html", BUILDER_PAGE, "/builder/");
    const builderGuard = builderHtml.indexOf(BUILDER_TAG);
    expect(builderGuard).toBeGreaterThan(builderHtml.indexOf("</title>"));
    expect(builderHtml.indexOf(`src="/builder/main.ts"`)).toBeGreaterThan(builderGuard);
    expect(builderHtml.split("start-guard.js")).toHaveLength(2);

    const headers = new Map<string, string>();
    const served = await new Promise<string>((resolve, reject) => {
      const response = {
        setHeader: (name: string, value: string) => void headers.set(name.toLowerCase(), value),
        writeHead: (status: number) => reject(new Error(`status ${status}`)),
        end: (body: Buffer) => resolve(String(body))
      } as unknown as ServerResponse;
      const request = { url: "/start-guard.js?v=1", method: "GET", headers: { host: "localhost" } } as IncomingMessage;
      server.middlewares.handle(request, response, (error?: unknown) => reject(error ?? new Error("not served")));
    });
    expect(served).toBe(GUARD);
    expect(headers.get("content-type")).toMatch(/^text\/javascript/);
    expect(headers.get("cache-control")).toBe("no-cache");
  } finally {
    await server.close();
  }
});

it("by default tags the real Problem Setter page, first in its head, and leaves /classic/ alone", () => {
  const desktop = new URL("../../../", import.meta.url);
  const post = markGamePage().find(item => item.name === "spectrum-match-start-guard-tag") as Plugin;
  const transform = post.transformIndexHtml as { handler: (html: string, context: IndexHtmlTransformContext) => string | HtmlTagDescriptor[] };
  const run = (path: string) => {
    const filename = fileURLToPath(new URL(path, desktop));
    return transform.handler(readFileSync(filename, "utf8"), { filename, path: `/${path}` } as IndexHtmlTransformContext) as string;
  };
  const builderHtml = run("builder/index.html");
  expect(builderHtml).toContain(`</title>\n    ${BUILDER_TAG}\n  </head>`);
  expect(builderHtml.indexOf("<script")).toBe(builderHtml.indexOf(BUILDER_TAG));
  const classic = readFileSync(new URL("classic/index.html", desktop), "utf8");
  expect(run("classic/index.html")).toBe(classic);
});
