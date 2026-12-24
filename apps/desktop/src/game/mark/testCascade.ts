/**
 * Test helper (imported by tests only): the CSS cascade worked out by hand, since jsdom applies no media
 * queries and its CSSOM drops values it cannot parse (min(), for one). The page's style sheets are parsed here
 * from their text: top-level rules and those in @media blocks whose query holds at the given viewport, each
 * selector matched against the element (Element.matches), and the winner for a property chosen as a browser
 * does: !important first, then inline style, then the highest specificity, then the latest in source order.
 * Shorthands are not expanded: ask for the property as the rules write it.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MARK_BODY_HTML } from "./markup";

export interface Viewport { width: number; height: number }

export interface Declaration { property: string; value: string; important: boolean }

export interface StyleRule {
  /** The selector list, split at its top-level commas. */
  selectors: string[];
  declarations: Declaration[];
  /** The @media query the rule sits in, if any; those of nested blocks, outermost first, are joined with " && ". */
  media?: string;
  /** Position in the page's sheets, in source order. */
  order: number;
}

/** Text up to the matching close of the bracket opened at `open`. */
function closing(text: string, open: number): number {
  let depth = 0;
  for (let index = open; index < text.length; index++) {
    if (text[index] === "{") depth++;
    else if (text[index] === "}" && --depth === 0) return index;
  }
  throw new Error("Unclosed block in CSS");
}

/** Split at top-level occurrences of `separator` (outside parentheses, brackets and quotes). */
function splitTop(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quote) {
      if (char === "\\") index++;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "\\") { index++; continue; }
    if (char === "\"" || char === "'") quote = char;
    else if (char === "(" || char === "[") depth++;
    else if (char === ")" || char === "]") depth--;
    else if (char === separator && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map(part => part.trim()).filter(Boolean);
}

export function parseDeclarations(text: string): Declaration[] {
  return splitTop(text, ";").flatMap(part => {
    const colon = part.indexOf(":");
    if (colon < 0) return [];
    let value = part.slice(colon + 1).trim();
    const important = /!\s*important$/i.test(value);
    if (important) value = value.replace(/!\s*important$/i, "").trim();
    return [{ property: part.slice(0, colon).trim().toLowerCase(), value, important }];
  });
}

/** The style rules of a sheet's text, in source order, numbered from `firstOrder`. */
export function parseSheet(css: string, firstOrder = 0, media?: string): StyleRule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: StyleRule[] = [];
  let index = 0;
  while (index < text.length) {
    const open = text.indexOf("{", index);
    if (open < 0) break;
    const prelude = text.slice(index, open).trim();
    const close = closing(text, open);
    const body = text.slice(open + 1, close);
    if (prelude.startsWith("@media")) {
      const query = prelude.slice("@media".length).trim();
      const inner = parseSheet(body, firstOrder + rules.length, media ? `${media} && ${query}` : query);
      rules.push(...inner);
    } else if (!prelude.startsWith("@") && prelude) {
      rules.push({ selectors: splitTop(prelude, ","), declarations: parseDeclarations(body), media, order: firstOrder + rules.length });
    }
    index = close + 1;
  }
  return rules;
}

/** Whether a media query list, or every one of nested lists, holds at the viewport (width, height, orientation; any other feature fails). */
export function mediaMatches(query: string, viewport: Viewport): boolean {
  if (query.includes(" && ")) return query.split(" && ").every(nested => mediaMatches(nested, viewport));
  return splitTop(query, ",").some(single => {
    const negated = /^not\s+(all\b.*)$/i.exec(single);
    if (negated) return !mediaMatches(negated[1], viewport);
    const parts = single.split(/\s+and\s+/i).map(part => part.trim());
    return parts.every(part => {
      if (/^(all|screen)$/i.test(part)) return true;
      const feature = /^\(\s*([a-z-]+)\s*:\s*([^)]+?)\s*\)$/i.exec(part);
      if (!feature) return false;
      const [, name, raw] = feature;
      const px = parseFloat(raw);
      switch (name.toLowerCase()) {
        case "min-width": return viewport.width >= px;
        case "max-width": return viewport.width <= px;
        case "min-height": return viewport.height >= px;
        case "max-height": return viewport.height <= px;
        case "orientation": return raw === (viewport.height >= viewport.width ? "portrait" : "landscape");
        default: return false;
      }
    });
  });
}

/** [ids, classes/attributes/pseudo-classes, types/pseudo-elements] of one complex selector. */
export function specificity(selector: string): [number, number, number] {
  const total: [number, number, number] = [0, 0, 0];
  const add = (other: [number, number, number]) => { total[0] += other[0]; total[1] += other[1]; total[2] += other[2]; };
  const greatest = (list: string) => splitTop(list, ",").map(specificity)
    .reduce((best, next) => compareSpecificity(next, best) > 0 ? next : best, [0, 0, 0] as [number, number, number]);
  let index = 0;
  const s = selector;
  const ident = () => {
    const start = index;
    while (index < s.length && (/[\w-]/.test(s[index]) || s[index] === "\\")) index += s[index] === "\\" ? 2 : 1;
    return s.slice(start, index);
  };
  const group = () => {
    const open = index;
    let depth = 0;
    for (; index < s.length; index++) {
      if (s[index] === "(") depth++;
      else if (s[index] === ")" && --depth === 0) { index++; break; }
    }
    return s.slice(open + 1, index - 1);
  };
  while (index < s.length) {
    const char = s[index];
    if (char === "#") { index++; ident(); total[0]++; }
    else if (char === ".") { index++; ident(); total[1]++; }
    else if (char === "[") { while (index < s.length && s[index] !== "]") index++; index++; total[1]++; }
    else if (char === ":" && s[index + 1] === ":") { index += 2; ident(); if (s[index] === "(") group(); total[2]++; }
    else if (char === ":") {
      index++;
      const name = ident().toLowerCase();
      if (s[index] === "(") {
        const argument = group();
        if (name === "where") continue;
        if (name === "is" || name === "not" || name === "has" || name === "matches") add(greatest(argument));
        else total[1]++;
      } else total[1]++;
    } else if (char === "*") index++;
    else if (/[a-z]/i.test(char)) { ident(); total[2]++; }
    else index++;
  }
  return total;
}

export function compareSpecificity(a: readonly number[], b: readonly number[]): number {
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] - b[index];
  return 0;
}

/** The style text of the page's inline <style> in MARK_BODY_HTML (the markup's own rules). */
export function markupCss(): string {
  const match = /<style>([\s\S]*?)<\/style>/.exec(MARK_BODY_HTML);
  if (!match) throw new Error("MARK_BODY_HTML has no <style>");
  return match[1];
}

/**
 * The page's sheets in the order the game build loads them: Tailwind (main.ts imports it before the body's
 * <style>), then the markup's own rules.
 */
export function pageRules(): StyleRule[] {
  // Read from disk: Vitest turns a CSS import, ?raw included, into an empty string.
  const tailwindCss = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "styles", "tailwind.css"), "utf8");
  const first = parseSheet(tailwindCss);
  return [...first, ...parseSheet(markupCss(), first.length)];
}

export interface Winner { value: string; important: boolean; inline: boolean; rule?: StyleRule; selector?: string; specificity?: [number, number, number] }

function matches(element: Element, selector: string): boolean {
  // Pseudo-elements and the interaction states never describe the element at rest.
  if (selector.includes("::") || /:(hover|focus|focus-visible|focus-within|active|visited)\b/.test(selector)) return false;
  try {
    return element.matches(selector);
  } catch (error) {
    // Tailwind's vendor pseudo-classes (:-moz-focusring) are unknown to jsdom; a rule of the page's own
    // (they all name an id) that jsdom cannot match must fail the test rather than drop out of the cascade.
    if (selector.includes("#")) throw error;
    return false;
  }
}

/** Every declaration of `property` that applies to the element at the viewport, best first. */
export function candidates(element: Element, property: string, viewport: Viewport, rules: StyleRule[] = pageRules()): Winner[] {
  const found: Winner[] = [];
  for (const rule of rules) {
    if (rule.media && !mediaMatches(rule.media, viewport)) continue;
    const declarations = rule.declarations.filter(declaration => declaration.property === property);
    if (declarations.length === 0) continue;
    let best: { selector: string; specificity: [number, number, number] } | undefined;
    for (const selector of rule.selectors) {
      if (!matches(element, selector)) continue;
      const value = specificity(selector);
      if (!best || compareSpecificity(value, best.specificity) > 0) best = { selector, specificity: value };
    }
    if (!best) continue;
    const declaration = declarations[declarations.length - 1];
    found.push({ value: declaration.value, important: declaration.important, inline: false, rule, selector: best.selector, specificity: best.specificity });
  }
  const inlineDeclarations = parseDeclarations(element.getAttribute("style") ?? "").filter(declaration => declaration.property === property);
  const inlineDeclaration = inlineDeclarations[inlineDeclarations.length - 1];
  if (inlineDeclaration) found.push({ value: inlineDeclaration.value, important: inlineDeclaration.important, inline: true });
  return found.sort((a, b) => {
    if (a.important !== b.important) return a.important ? -1 : 1;
    if (a.inline !== b.inline) return a.inline ? -1 : 1;
    const bySpecificity = compareSpecificity(b.specificity ?? [0, 0, 0], a.specificity ?? [0, 0, 0]);
    if (bySpecificity !== 0) return bySpecificity;
    return (b.rule?.order ?? 0) - (a.rule?.order ?? 0);
  });
}

/** The cascaded value of `property` on the element at the viewport, or undefined if no rule sets it. */
export function cascaded(element: Element, property: string, viewport: Viewport, rules: StyleRule[] = pageRules()): string | undefined {
  return candidates(element, property, viewport, rules)[0]?.value;
}

/** A cascaded length in px (a plain "Npx" or "0"), or NaN. */
export function cascadedPx(element: Element, property: string, viewport: Viewport, rules: StyleRule[] = pageRules()): number {
  const value = cascaded(element, property, viewport, rules);
  if (value === undefined) return NaN;
  if (value === "0") return 0;
  const match = /^(-?[\d.]+)px$/.exec(value);
  return match ? parseFloat(match[1]) : NaN;
}

/** "repeat(N, Lpx)" or a list of px tracks as numbers. */
export function tracks(value: string | undefined): number[] {
  if (!value) return [];
  const repeat = /^repeat\(\s*(\d+)\s*,\s*([\d.]+)px\s*\)$/.exec(value);
  if (repeat) return Array.from({ length: Number(repeat[1]) }, () => parseFloat(repeat[2]));
  return value.split(/\s+/).map(track => parseFloat(track));
}
