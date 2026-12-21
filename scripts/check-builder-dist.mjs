#!/usr/bin/env node
/**
 * Checks the built Problem Setter page (/builder/) after `pnpm build:game`: run as `pnpm check:builder-dist`, in CI
 * right after the game build. It fails loudly, never skips:
 * - the game build's dist folder, its builder/index.html and its _headers must exist;
 * - builder/index.html has no inline script and no inline event handler (the deployed Content-Security-Policy
 *   allows scripts from the site only), and loads its one module from /assets/builder-*.js, which exists;
 * - builder/name-index.json (scripts/build-name-index.mjs) exists and is a name index with names in it;
 * - _headers revalidates /builder/, /builder/index.html and /builder/name-index.json on every load.
 *
 * Usage: node scripts/check-builder-dist.mjs [--dist <dir>]   (default: apps/desktop/dist)
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** nameLookup.ts NAME_INDEX_FORMAT. */
const NAME_INDEX_FORMAT = "chemdraft-builder-name-index.v1";

/** Every problem with the built page in `dist`, as plain lines (empty when it passes). */
export function builderDistProblems(dist) {
  const problems = [];
  if (!existsSync(dist) || !statSync(dist).isDirectory()) {
    return [`There is no game build at ${dist}. Run \`pnpm build:game\` first; this check never skips.`];
  }
  const pagePath = join(dist, "builder", "index.html");
  if (!existsSync(pagePath)) {
    problems.push(`The Problem Setter page is missing from the build: ${pagePath}.`);
  } else {
    const html = readFileSync(pagePath, "utf8");
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    const inline = scripts.filter(([, attributes, body]) => !/\bsrc=/.test(attributes) || body.trim() !== "");
    if (inline.length) problems.push(`builder/index.html has ${inline.length} inline script${inline.length === 1 ? "" : "s"}; the CSP allows none.`);
    if (/\son[a-z]+\s*=/i.test(html)) problems.push("builder/index.html has an inline event handler; the CSP allows none.");
    const module = /<script type="module" crossorigin src="(\/assets\/builder-[^"]+\.js)"><\/script>/.exec(html);
    if (!module) problems.push("builder/index.html does not load its module from /assets/builder-*.js.");
    else if (!existsSync(join(dist, module[1]))) problems.push(`builder/index.html loads ${module[1]}, which is not in the build.`);
  }
  const indexPath = join(dist, "builder", "name-index.json");
  if (!existsSync(indexPath)) {
    problems.push(`The name index is missing from the build: ${indexPath} (scripts/build-name-index.mjs runs in \`pnpm build:game\`).`);
  } else {
    try {
      const index = JSON.parse(readFileSync(indexPath, "utf8"));
      const entries = index && typeof index === "object" ? index.entries : undefined;
      if (index?.format !== NAME_INDEX_FORMAT) problems.push(`builder/name-index.json is not a ${NAME_INDEX_FORMAT} index.`);
      else if (!entries || typeof entries !== "object" || Array.isArray(entries) || Object.keys(entries).length === 0) problems.push("builder/name-index.json has no names.");
    } catch (error) {
      problems.push(`builder/name-index.json is not JSON (${error.message}).`);
    }
  }
  const headersPath = join(dist, "_headers");
  if (!existsSync(headersPath)) {
    problems.push(`The build has no _headers file: ${headersPath}.`);
  } else {
    const headers = readFileSync(headersPath, "utf8");
    for (const path of ["/builder/", "/builder/index.html", "/builder/name-index.json"]) {
      const rule = new RegExp(`^${path.replaceAll(".", "\\.")}\\r?\\n  Cache-Control: no-cache\\r?$`, "m");
      if (!rule.test(headers)) problems.push(`_headers does not revalidate ${path} (Cache-Control: no-cache).`);
    }
  }
  return problems;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const at = process.argv.indexOf("--dist");
  const dist = resolve(at !== -1 && process.argv[at + 1] ? process.argv[at + 1] : join(repo, "apps", "desktop", "dist"));
  const problems = builderDistProblems(dist);
  if (problems.length) {
    console.error(`check-builder-dist: FAILED for ${dist}`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log(`check-builder-dist: the Problem Setter page in ${dist} is built as deployed.`);
}
