/**
 * The Problem Setter's draft in localStorage: the canvas document (so restoring puts the real drawing back, through
 * the editor's initialDocument) and the tutor's edits to problems and levels. Nothing derived is saved: a
 * restored draft is read from its canvas again, and saved cuts are checked again before they are used. The names
 * typed after pasted SMILES are kept by canvas object id, for the molecules still on the saved canvas only, so a
 * pasted molecule not yet read into a problem (a Step 1 draft) still gets its typed name at Next. A problem named
 * that way is saved marked so (nameTyped), and without the name once its molecule has left the canvas.
 *
 * A draft that cannot be read is discarded, with a message. Storage that is denied or full is reported, so the
 * tutor knows the draft will not survive a reload.
 *
 * Several tabs share the one draft (draftStore). At each save a tab looks at what is stored: an edit is written
 * (the last edit wins), a change the page made by itself only over the text this tab last read or wrote, and a
 * page with nothing in it removes the stored draft only while that is still this tab's text.
 */
import { deserializeDocument, serializeDocument, type ChemDraftDocument } from "@chemdraft/chem-core";
import { limitName } from "../core/limits";
import { emptyState, type BuilderState, type Level, type ProblemEdits, type StereoRemoval } from "./state";

export const DRAFT_KEY = "chemdraft-builder-draft";
export const DRAFT_FORMAT = "chemdraft-builder-draft.v1";
/** The largest draft read back (a 60-problem canvas is far smaller). */
export const MAX_DRAFT_CHARS = 4_000_000;

export const CORRUPT_DRAFT_NOTICE = "The saved draft could not be read, so it was discarded. You are starting with an empty canvas.";
export const STORAGE_DENIED_NOTICE = "This browser is not letting the Problem Setter save a draft, so your work will not survive a reload. Finish and download in one go.";
export const STORAGE_FULL_NOTICE = "The browser's storage is full, so the latest changes are not saved and will not survive a reload.";

export interface Draft {
  step: 1 | 2;
  /** The canvas document, when the editor had one. */
  document?: ChemDraftDocument;
  levels: Level[];
  problems: ProblemEdits[];
  nextId: number;
  /** The name typed after each pasted SMILES, by the canvas object id it became (absent in older drafts). */
  typedNames?: TypedName[];
}

/** A name typed after a pasted SMILES, and the canvas molecule object the paste became. */
export interface TypedName {
  objectId: string;
  name: string;
}

interface SavedDraft {
  format: typeof DRAFT_FORMAT;
  step: 1 | 2;
  document?: string;
  levels: Level[];
  problems: ProblemEdits[];
  nextId: number;
  typedNames?: TypedName[];
}

export function draftText(draft: Draft): string {
  const saved: SavedDraft = {
    format: DRAFT_FORMAT,
    step: draft.step,
    ...(draft.document ? { document: serializeDocument(draft.document) } : {}),
    levels: draft.levels,
    problems: draft.problems,
    nextId: draft.nextId,
    ...(draft.typedNames?.length ? { typedNames: draft.typedNames } : {})
  };
  return JSON.stringify(saved);
}

/**
 * The draft of the page now. Of the typed names, only those whose molecule is on `document` are kept (one whose
 * paste was undone or erased names nothing a restored draft can show), each cut to the Name field's length.
 *
 * A problem's typed name is saved with its provenance (`nameTyped`), so a molecule matched to it later by
 * fingerprint alone never inherits it (reconcile). A problem whose typed-name molecule is no longer on `document`
 * is saved without that name (an empty, unedited name, looked up again when it is matched); its other fields stay.
 */
export function draftOfState(step: 1 | 2, document: ChemDraftDocument | undefined, state: BuilderState, problems: ProblemEdits[],
  typedNames: ReadonlyMap<string, string> = new Map()): Draft {
  const onCanvas = new Set(document?.pages.flatMap(page => page.objects.filter(object => object.type === "molecule").map(object => object.id)) ?? []);
  const typed = [...typedNames].filter(([objectId]) => onCanvas.has(objectId)).map(([objectId, name]) => ({ objectId, name: limitName(name) }));
  const saved = document ? problems.map(problem => problem.nameTyped && !onCanvas.has(problem.objectId) ? withoutTypedName(problem) : problem) : problems;
  return { step, ...(document ? { document } : {}), levels: state.levels, problems: saved, nextId: state.nextId, ...(typed.length ? { typedNames: typed } : {}) };
}

/** A problem without the name typed for its molecule: every other field as it was. */
function withoutTypedName(problem: ProblemEdits): ProblemEdits {
  const { nameTyped: _typed, ...rest } = problem;
  return { ...rest, name: "", nameEdited: false };
}

const isString = (value: unknown): value is string => typeof value === "string";
const isId = (value: unknown): value is string => isString(value) && value.length > 0 && value.length <= 200;
const isCut = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) < 10_000;
const STEREO: readonly StereoRemoval[] = ["E/Z", "stereo"];

function readProblem(value: unknown): ProblemEdits {
  if (typeof value !== "object" || value === null) throw new Error("a problem is not an object");
  const entry = value as Record<string, unknown>;
  if (!isId(entry.id) || !isId(entry.objectId) || !isString(entry.fingerprint)) throw new Error("a problem has no id");
  if (!Array.isArray(entry.cuts) || !entry.cuts.every(isCut)) throw new Error("a problem's cuts are not bond numbers");
  if (!isString(entry.name) || !isString(entry.hint) || !isString(entry.timeLimit) || typeof entry.nameEdited !== "boolean") {
    throw new Error("a problem's fields are not text");
  }
  if (entry.stereoRemoved !== undefined && !STEREO.includes(entry.stereoRemoved as StereoRemoval)) throw new Error("a problem's stereo choice is unknown");
  if (entry.cutsSmiles !== undefined && !isString(entry.cutsSmiles)) throw new Error("a problem's target is not text");
  if (entry.startAtom !== undefined && !isCut(entry.startAtom)) throw new Error("a problem's Start here atom is not an atom number");
  if (entry.nameTyped !== undefined && entry.nameTyped !== true) throw new Error("a problem's typed-name mark is unreadable");
  return {
    id: entry.id, objectId: entry.objectId, fingerprint: entry.fingerprint,
    ...(entry.stereoRemoved ? { stereoRemoved: entry.stereoRemoved as StereoRemoval } : {}),
    ...(entry.cutsSmiles ? { cutsSmiles: entry.cutsSmiles as string } : {}),
    cuts: entry.cuts as number[], ...(entry.startAtom !== undefined ? { startAtom: entry.startAtom as number } : {}),
    name: entry.name, nameEdited: entry.nameEdited, ...(entry.nameTyped ? { nameTyped: true as const } : {}),
    hint: entry.hint, timeLimit: entry.timeLimit
  };
}

function readTypedName(value: unknown): TypedName {
  if (typeof value !== "object" || value === null) throw new Error("a typed name is not an object");
  const entry = value as Record<string, unknown>;
  if (!isId(entry.objectId) || !isString(entry.name) || entry.name === "") throw new Error("a typed name is unreadable");
  return { objectId: entry.objectId, name: limitName(entry.name) };
}

/** A saved draft read back; throws when it is not a complete, consistent draft. */
export function parseDraft(text: string): Draft {
  if (text.length > MAX_DRAFT_CHARS) throw new Error("the draft is too large");
  const data = JSON.parse(text) as Record<string, unknown>;
  if (typeof data !== "object" || data === null || data.format !== DRAFT_FORMAT) throw new Error("the draft is not a builder draft");
  if (data.step !== 1 && data.step !== 2) throw new Error("the draft's step is unknown");
  if (!Number.isInteger(data.nextId) || (data.nextId as number) < 1) throw new Error("the draft's ids are unreadable");
  if (!Array.isArray(data.levels) || data.levels.length === 0) throw new Error("the draft has no levels");
  if (!Array.isArray(data.problems)) throw new Error("the draft has no problems");
  const problems = data.problems.map(readProblem);
  const problemIds = new Set(problems.map(problem => problem.id));
  if (problemIds.size !== problems.length) throw new Error("two problems share an id");
  const placed = new Set<string>();
  const levelIds = new Set<string>();
  const levels: Level[] = data.levels.map((value: unknown) => {
    if (typeof value !== "object" || value === null) throw new Error("a level is not an object");
    const level = value as Record<string, unknown>;
    if (!isId(level.id) || levelIds.has(level.id) || !isString(level.title) || !Array.isArray(level.problemIds)) throw new Error("a level is unreadable");
    levelIds.add(level.id);
    for (const id of level.problemIds) {
      if (!isString(id) || !problemIds.has(id) || placed.has(id)) throw new Error("a level lists an unknown problem");
      placed.add(id);
    }
    return { id: level.id, title: level.title, problemIds: [...level.problemIds as string[]] };
  });
  if (placed.size !== problemIds.size) throw new Error("a problem is in no level");
  let document: ChemDraftDocument | undefined;
  if (data.document !== undefined) {
    if (!isString(data.document)) throw new Error("the draft's drawing is unreadable");
    document = deserializeDocument(data.document);
  }
  if (data.step === 2 && !document) throw new Error("the draft has problems but no drawing");
  if (data.typedNames !== undefined && !Array.isArray(data.typedNames)) throw new Error("the draft's typed names are unreadable");
  const typedNames = (data.typedNames as unknown[] | undefined)?.map(readTypedName) ?? [];
  return { step: data.step, ...(document ? { document } : {}), levels, problems, nextId: data.nextId as number, ...(typedNames.length ? { typedNames } : {}) };
}

/** A draft with nothing in it: no object on the canvas, no problem, no typed name, and the levels as they start. */
export function isEmptyDraft(draft: Draft): boolean {
  return (draft.document?.pages.every(page => page.objects.length === 0) ?? true) && draft.problems.length === 0 && !draft.typedNames?.length
    && JSON.stringify(draft.levels) === JSON.stringify(emptyState().levels);
}

/** The saved draft read back, with the exact text stored. */
export type DraftLoad = { status: "none" } | { status: "loaded"; draft: Draft; text: string } | { status: "corrupt"; notice: string } | { status: "denied"; notice: string };

/** The saved draft, if any. A corrupt one is removed. */
export function loadDraft(storage: Storage | undefined): DraftLoad {
  if (!storage) return { status: "denied", notice: STORAGE_DENIED_NOTICE };
  let text: string | null;
  try {
    text = storage.getItem(DRAFT_KEY);
  } catch {
    return { status: "denied", notice: STORAGE_DENIED_NOTICE };
  }
  if (text === null) return { status: "none" };
  try {
    return { status: "loaded", draft: parseDraft(text), text };
  } catch {
    try {
      storage.removeItem(DRAFT_KEY);
    } catch { /* Reported by the next save. */ }
    return { status: "corrupt", notice: CORRUPT_DRAFT_NOTICE };
  }
}

/** Save the draft; the notice to show when it could not be saved. */
export function saveDraft(storage: Storage | undefined, draft: Draft): string | undefined {
  if (!storage) return STORAGE_DENIED_NOTICE;
  try {
    return writeDraftText(storage, draftText(draft));
  } catch {
    // A drawing that does not serialize cannot be saved either.
    return STORAGE_DENIED_NOTICE;
  }
}

function writeDraftText(storage: Storage, text: string): string | undefined {
  try {
    storage.setItem(DRAFT_KEY, text);
    return undefined;
  } catch (error) {
    const name = (error as { name?: string }).name ?? "";
    return /quota/i.test(name) || /quota/i.test((error as Error).message ?? "") ? STORAGE_FULL_NOTICE : STORAGE_DENIED_NOTICE;
  }
}

/** The draft in storage as one tab may change it. */
export interface DraftStore {
  /**
   * Save the page's draft: `edit`, the tutor has edited since this tab last saved. Undefined when storage now holds
   * what it should; else the notice to show (and the edit is still to save). Never throws.
   */
  save(draft: Draft, edit: boolean): string | undefined;
  /** Remove the stored draft, only while it is still the text this tab last read or wrote. */
  remove(): void;
}

/**
 * The draft as this tab saves it, by what is stored at that moment. `own` is the text this tab last read (`loaded`)
 * or wrote, null when there was none or this tab removed it. With an edit waiting, storage must end up holding the
 * page's text; with none, the text is written only over `own`, so a tab never puts a change it made by itself over
 * another tab's newer draft. A page with nothing in it is saved as no draft: only `own` is removed.
 */
export function draftStore(storage: Storage | undefined, loaded: string | null): DraftStore {
  let own = loaded;
  const remove = () => {
    try {
      if (!storage || storage.getItem(DRAFT_KEY) !== own) return;
      storage.removeItem(DRAFT_KEY);
      own = null;
    } catch { /* Nothing saved can be removed either. */ }
  };
  return {
    save(draft, edit) {
      if (!storage) return STORAGE_DENIED_NOTICE;
      let text: string | null;
      let stored: string | null;
      try {
        text = isEmptyDraft(draft) ? null : draftText(draft);
        stored = storage.getItem(DRAFT_KEY);
      } catch {
        // A drawing that does not serialize, or storage that cannot be read: nothing is saved.
        return STORAGE_DENIED_NOTICE;
      }
      if (stored === text) {
        own = text;
        return undefined;
      }
      if (text === null) {
        if (stored === own) remove();
        return undefined;
      }
      // Another tab has saved or cleared since: only an edit is written over it.
      if (!edit && stored !== own) return undefined;
      // Only a write that succeeded is this tab's own.
      const failure = writeDraftText(storage, text);
      if (failure === undefined) own = text;
      return failure;
    },
    remove
  };
}

/** The page's localStorage, or undefined when the browser denies it (reading the property may throw). */
export function pageStorage(win: Window): Storage | undefined {
  try {
    const storage = win.localStorage;
    return storage ?? undefined;
  } catch {
    return undefined;
  }
}
