// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("revalidates every path so a deploy-time 404 cannot be cached for a year", () => {
  const headers = readFileSync(new URL("../../public/_headers", import.meta.url), "utf8");
  const rules = headers.split("\n").filter(line => line.includes("Cache-Control:"));

  expect(rules.length).toBeGreaterThan(0);
  for (const rule of rules) {
    expect(rule, rule).not.toMatch(/\bimmutable\b/i);
    const maxAge = rule.match(/\bmax-age=(\d+)/i);
    expect(maxAge === null || Number(maxAge[1]) <= 0, rule).toBe(true);
  }
});

it("revalidates the game page's start guard, whose name has no hash", () => {
  const headers = readFileSync(new URL("../../public/_headers", import.meta.url), "utf8");
  expect(headers).toMatch(/^\/start-guard\.js\n {2}Cache-Control: no-cache$/m);
});
