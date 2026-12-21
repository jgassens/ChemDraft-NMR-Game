/**
 * The one bracket detector for the Problem Setter (the problem-set builder at /builder/). A problem set never
 * holds a bracket: a bracket, a bracket group or a repeat count changes what a drawing means (a repeat unit, a
 * multiple group), and neither the game's reader nor its fragments carry one. Every route that brings a drawing
 * toward a problem set asks this function: an import (builder/core/importStructures.ts), the editor's append
 * endpoint, and the reading of the canvas into tiles (builder/core/readMolecule.ts, readCanvas), which is the
 * authoritative gate, so a bracket drawn by hand on the canvas never reaches a tile or the file.
 *
 * It walks every page object, whatever its type, and everything inside it: raw, unknown, compatibility and
 * embedded data included (a bracket group kept inside an unknown `embeddedobject`, a repeat count kept in a
 * molecule's compatibility bag, raw CDXML text kept as a string), and the document's preserved native
 * extensions. It finds:
 * - a bracket object (`type: "bracket"`);
 * - any key containing "bracket" or "repeat" (bracketKind, bracketUsage, repeatCount, repeatUnit,
 *   cdxmlBracketMembers, BracketUsage, RepeatCount, ...);
 * - any type or name containing "bracket" or "repeat": the string value of a key that names a kind (`type`,
 *   `sourceObjectType`, `name`, `kind`, `tag`, `GraphicType`, ...), such as `{ name: "bracketedgroup" }`;
 * - in a string that holds markup (raw CDXML or XML kept as text), an element or attribute whose name
 *   contains "bracket" or "repeat", or a kind attribute (`GraphicType="Bracket"`) whose value does.
 * Text a person wrote (a caption, a label) is not read as a bracket: only keys, kind values and markup names
 * are. Nesting deeper than MAX_DEPTH is taken as a bracket (refused), so the walk is bounded.
 *
 * Reader warnings are not objects: an import judges them itself (importStructures.ts). Base64 or binary
 * payloads are not decoded.
 */
import type { ChemDraftDocument } from "@chemdraft/chem-core";

/** The one plain message for a refused bracket, wherever it is found (import, append, or the canvas at Next). */
export const BRACKETS_REFUSAL = "Brackets and repeat units are not supported in problem sets; remove them and try again.";

/** Nesting deeper than this is taken as a bracket: the walk refuses rather than guesses. */
export const MAX_DEPTH = 64;

const WORD = /bracket|repeat/i;

/** Keys whose string value names a thing's kind: an object type, an unknown object's source type, an element or graphic type. */
const KIND_KEYS = new Set([
  "type", "sourcetype", "sourceobjecttype", "objecttype", "name", "kind", "tag", "tagname", "nodename", "element",
  "graphictype", "brackettype", "subtype", "class", "classname"
]);

/** In markup: an element (`<bracketedgroup`), an attribute (`RepeatCount="7"`), or a kind attribute's value (`GraphicType="Bracket"`). */
const MARKUP_ELEMENT = /<\s*\/?\s*[\w:.-]*(?:bracket|repeat)/i;
const MARKUP_ATTRIBUTE = /[\s"'][\w:.-]*(?:bracket|repeat)[\w:.-]*\s*=/i;
const MARKUP_KIND_VALUE = /\b(?:type|graphictype|objecttype|name|kind)\s*=\s*["'][^"']*(?:bracket|repeat)/i;

function markupBracket(text: string): boolean {
  if (!text.includes("<")) return false;
  return MARKUP_ELEMENT.test(text) || MARKUP_ATTRIBUTE.test(text) || MARKUP_KIND_VALUE.test(text);
}

/** What was found, in plain words, or undefined. `path` names where, for the description. */
function walk(value: unknown, path: string, depth: number): string | undefined {
  if (depth > MAX_DEPTH) return `data nested too deeply to check for brackets (${path})`;
  if (typeof value === "string") return markupBracket(value) ? `bracket markup kept as text (${path})` : undefined;
  if (value === null || typeof value !== "object") return undefined;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      const found = walk(value[index], `${path}[${index}]`, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (WORD.test(key)) return `a bracket or repeat field "${key}" (${path})`;
    if (KIND_KEYS.has(key.toLowerCase()) && typeof entry === "string" && WORD.test(entry)) return `a ${entry} (${path})`;
    const found = walk(entry, `${path}.${key}`, depth + 1);
    if (found) return found;
  }
  return undefined;
}

/**
 * A plain description of the first bracket in a document (see the module comment), or undefined when there is
 * none. Walks every page and every object on it, nested data included, then the document's preserved native
 * extensions. Never throws.
 */
export function findBracket(document: ChemDraftDocument): string | undefined {
  try {
    const pages = Array.isArray(document.pages) ? document.pages : [];
    for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
      const page = pages[pageIndex] as { objects?: unknown } & Record<string, unknown>;
      const objects = Array.isArray(page.objects) ? page.objects : [];
      for (const object of objects) {
        const id = typeof (object as { id?: unknown })?.id === "string" ? (object as { id: string }).id : "?";
        if ((object as { type?: unknown })?.type === "bracket") return `a bracket (object ${id}, page ${pageIndex + 1})`;
        const found = walk(object, `object ${id}, page ${pageIndex + 1}`, 0);
        if (found) return found;
      }
      // The page itself, apart from its objects (a page-level field from another version).
      const { objects: _objects, ...rest } = page;
      const found = walk(rest, `page ${pageIndex + 1}`, 0);
      if (found) return found;
    }
    const extensions = (document.compatibility as { nativeExtensions?: unknown } | undefined)?.nativeExtensions;
    return extensions === undefined ? undefined : walk(extensions, "the document's preserved fields", 0);
  } catch {
    return "data that cannot be checked for brackets";
  }
}
