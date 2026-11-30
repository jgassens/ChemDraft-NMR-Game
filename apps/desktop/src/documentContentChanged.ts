import type { ChemDraftDocument } from "@chemdraft/chem-core";

function sameElements(previous: readonly unknown[], next: readonly unknown[]): boolean {
  return previous.length === next.length && next.every((value, index) => value === previous[index]);
}

/** Identity first; small shell values (page margins, layout, styles) may be re-parsed into equal copies. */
function sameValue(previous: unknown, next: unknown): boolean {
  return previous === next || JSON.stringify(previous) === JSON.stringify(next);
}

function changedFields(
  previous: Record<string, unknown>,
  next: Record<string, unknown>,
  ignored: ReadonlySet<string>,
  byElement: ReadonlySet<string>
): boolean {
  for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
    if (ignored.has(key)) continue;
    const a = previous[key];
    const b = next[key];
    if (byElement.has(key) && Array.isArray(a) && Array.isArray(b) ? !sameElements(a, b) : !sameValue(a, b)) return true;
  }
  return false;
}

const DOCUMENT_IGNORED = new Set(["selection", "pages", "updatedAt"]);
const PAGE_ARRAYS = new Set(["objects"]);
const NOTHING = new Set<string>();

/**
 * Whether `next` differs from `previous` in anything but its selection.
 *
 * Document patches share every object they did not touch (chem-core `applyPatches`) but always
 * rebuild the page and object arrays, re-parse each page's shell (margins, layout, crossing
 * overrides) and stamp `updatedAt`, even for a selection-only `setSelection`. So page `objects` are
 * compared element by element by identity (an edit replaces at least one element, cheaply); every
 * other field, `crossings` included, by identity and then by value, since the re-parse makes equal
 * copies; and `selection` and `updatedAt` not at all. Viewport state is
 * not part of the document. A false positive only costs one extra re-run.
 */
export function documentContentChanged(previous: ChemDraftDocument | undefined, next: ChemDraftDocument): boolean {
  if (previous === next) return false;
  if (!previous || previous.pages.length !== next.pages.length) return true;
  if (changedFields(previous as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>, DOCUMENT_IGNORED, NOTHING)) {
    return true;
  }
  return next.pages.some((page, index) => {
    const before = previous.pages[index]!;
    return before !== page &&
      changedFields(before as unknown as Record<string, unknown>, page as unknown as Record<string, unknown>, NOTHING, PAGE_ARRAYS);
  });
}
