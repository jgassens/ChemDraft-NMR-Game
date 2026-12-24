// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, createServer, type Rollup } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { markGamePage, START_GUARD_URL } from "../../../gameVite";

const GUARD = readFileSync(new URL("./startGuard.js", import.meta.url), "utf8");
const OTHER_PAGE = `<!doctype html><html><head><title>Other</title></head><body><script type="module" src="./other.ts"></script></body></html>`;
let root = "";

// A small stand-in for the game: the entry (at the real page's path) imports a split chunk and a stylesheet.
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "start-guard-")));
  mkdirSync(join(root, "src/game/mark"), { recursive: true });
  mkdirSync(join(root, "other"));
  writeFileSync(join(root, "index.html"), "<!doctype html><title>replaced by markGamePage</title>");
  writeFileSync(join(root, "src/game/mark/main.ts"), `import "./page.css";\nimport { dep } from "./dep";\nconsole.log(dep);\n`);
  writeFileSync(join(root, "src/game/mark/dep.ts"), `export const dep = "dep";\n`);
  writeFileSync(join(root, "src/game/mark/page.css"), `body { color: red; }\n`);
  writeFileSync(join(root, "other/index.html"), OTHER_PAGE);
  writeFileSync(join(root, "other/other.ts"), `console.log("other");\n`);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const plugin = () => markGamePage(join(root, "index.html"));

it("emits the guard at the root of dist and loads it before the entry, its preloads and stylesheets", async () => {
  const output = await build({
    root, configFile: false, logLevel: "silent", css: { postcss: {} },
    plugins: [plugin()],
    build: {
      write: false,
      rollupOptions: {
        input: { main: join(root, "index.html"), other: join(root, "other/index.html") },
        output: { manualChunks: id => id.endsWith("/dep.ts") ? "dep" : undefined }
      }
    }
  }) as Rollup.RollupOutput;
  const file = (name: string) => output.output.find(item => item.fileName === name) as Rollup.OutputAsset | undefined;

  expect(START_GUARD_URL).toBe("/start-guard.js");
  expect(String(file("start-guard.js")?.source)).toBe(GUARD);

  const html = String(file("index.html")!.source);
  const head = html.slice(0, html.indexOf("</head>"));
  const guard = head.indexOf(`<script src="/start-guard.js"></script>`);
  const entry = head.indexOf(`<script type="module"`);
  const preload = head.indexOf(`rel="modulepreload"`);
  const stylesheet = head.indexOf(`rel="stylesheet"`);
  expect(guard).toBeGreaterThan(head.indexOf("</title>"));
  for (const later of [entry, preload, stylesheet]) expect(later).toBeGreaterThan(guard);
  expect(html.split("start-guard.js")).toHaveLength(2);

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
    expect(await server.transformIndexHtml("/other/index.html", OTHER_PAGE, "/other/")).not.toContain("start-guard");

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
