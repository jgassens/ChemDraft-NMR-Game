/** The Problem Setter's draft: written and read back whole, and every malformed draft refused. */
import { describe, expect, it, vi } from "vitest";
import { applyPatch, type DocumentObject } from "@chemdraft/chem-core";
import { emptyGameDocument, nativeMolecule } from "../../mark/molecule";
import { MAX_PROBLEM_NAME_LENGTH } from "../core/limits";
import {
  draftOfState, draftStore, draftText, isEmptyDraft, loadDraft, parseDraft, saveDraft, STORAGE_DENIED_NOTICE, STORAGE_FULL_NOTICE, DRAFT_KEY, type Draft
} from "./draft";
import { emptyState } from "./state";

const document = () => {
  const doc = emptyGameDocument("draft");
  const molecule = nativeMolecule(doc, "m1", [{ id: "a1", element: "C", x: 100, y: 100, formalCharge: 0 }, { id: "a2", element: "O", x: 119, y: 89, formalCharge: 0 }],
    [{ id: "b1", fromAtomId: "a1", toAtomId: "a2", order: "single" }]);
  return applyPatch(doc, { op: "addObject", pageId: doc.pages[0].id, object: molecule });
};

const draft = (): Draft => ({
  step: 2, document: document(), nextId: 5,
  levels: [{ id: "level-1", title: "Alcohols", problemIds: ["problem-2"] }, { id: "level-3", title: "", problemIds: [] }],
  problems: [{ id: "problem-2", objectId: "m1", fingerprint: "x", cuts: [0], cutsSmiles: "CO", name: "méthanol ✓", nameEdited: true, hint: "", timeLimit: "25", stereoRemoved: "E/Z" }]
});

describe("the draft", () => {
  it("round-trips", () => {
    const saved = draft();
    expect(parseDraft(draftText(saved))).toEqual(saved);
  });

  it("round-trips the names typed after pasted SMILES, and reads a draft saved without them", () => {
    const saved: Draft = { ...draft(), typedNames: [{ objectId: "m1", name: "3-methyl-2-butanone (MIPK)" }, { objectId: "m2", name: "ethyl acetate" }] };
    expect(parseDraft(draftText(saved))).toEqual(saved);
    expect(JSON.parse(draftText(draft())).typedNames).toBeUndefined();
    expect(parseDraft(draftText(draft())).typedNames).toBeUndefined();
  });

  it("round-trips a problem's typed-name mark", () => {
    const saved = draft();
    saved.problems[0] = { ...saved.problems[0]!, nameTyped: true };
    expect(parseDraft(draftText(saved))).toEqual(saved);
  });

  it("round-trips the chosen Start here atom", () => {
    const saved = draft();
    saved.problems[0] = { ...saved.problems[0]!, startAtom: 1 };
    expect(parseDraft(draftText(saved))).toEqual(saved);
  });

  it("saves a problem's typed name only while its molecule is on the canvas, keeping the problem's other fields", () => {
    const state = { levels: draft().levels, problems: {}, nextId: 5 };
    const base = draft().problems[0]!;
    const typedHere = { ...base, id: "problem-2", objectId: "m1", name: "methanol (typed)", nameEdited: true, nameTyped: true as const };
    const typedGone = { ...base, id: "problem-4", objectId: "m9", name: "ethanol (typed)", nameEdited: true, nameTyped: true as const, hint: "kept" };
    const editedGone = { ...base, id: "problem-6", objectId: "m8", name: "EtOAc", nameEdited: true };
    const saved = draftOfState(2, document(), state, [typedHere, typedGone, editedGone]);
    expect(saved.problems).toEqual([
      typedHere,
      { id: "problem-4", objectId: "m9", fingerprint: "x", cuts: [0], cutsSmiles: "CO", name: "", nameEdited: false, hint: "kept", timeLimit: "25", stereoRemoved: "E/Z" },
      editedGone
    ]);
    // The provenance is saved and read back with the name it marks.
    expect(parseDraft(draftText({ ...saved, levels: [{ id: "level-1", title: "", problemIds: ["problem-2", "problem-4", "problem-6"] }] })).problems[0])
      .toEqual(typedHere);
    // With no drawing to check against, nothing is cleared.
    expect(draftOfState(1, undefined, state, [typedGone]).problems).toEqual([typedGone]);
  });

  it("saves only the typed names whose molecule is on the saved canvas, each cut to the Name field's length", () => {
    const long = "x".repeat(MAX_PROBLEM_NAME_LENGTH + 30);
    const state = { levels: draft().levels, problems: {}, nextId: 5 };
    const saved = draftOfState(1, document(), state, [], new Map([["m1", long], ["m2", "ethyl acetate (undone)"]]));
    expect(saved.typedNames).toEqual([{ objectId: "m1", name: "x".repeat(MAX_PROBLEM_NAME_LENGTH) }]);
    expect(draftOfState(1, undefined, state, [], new Map([["m1", "ethanol"]])).typedNames).toBeUndefined();
    // A longer name in an older draft is cut as it is read, never half of a surrogate pair.
    const text = JSON.stringify({ ...JSON.parse(draftText(draft())), typedNames: [{ objectId: "m1", name: `${"y".repeat(MAX_PROBLEM_NAME_LENGTH - 1)}😀z` }] });
    expect(parseDraft(text).typedNames).toEqual([{ objectId: "m1", name: "y".repeat(MAX_PROBLEM_NAME_LENGTH - 1) }]);
  });

  it.each([
    ["not JSON", "{"],
    ["a typed-name mark that is not true", JSON.stringify({ ...JSON.parse(draftText(draft())), problems: [{ ...draft().problems[0], nameTyped: "yes" }] })],
    ["another format", JSON.stringify({ ...JSON.parse(draftText(draft())), format: "other" })],
    ["a problem in two levels", JSON.stringify({ ...JSON.parse(draftText(draft())), levels: [{ id: "a", title: "", problemIds: ["problem-2"] }, { id: "b", title: "", problemIds: ["problem-2"] }] })],
    ["a problem in no level", JSON.stringify({ ...JSON.parse(draftText(draft())), levels: [{ id: "a", title: "", problemIds: [] }] })],
    ["cuts that are not bond numbers", JSON.stringify({ ...JSON.parse(draftText(draft())), problems: [{ ...draft().problems[0], cuts: [-1] }] })],
    ["a Start here atom that is not an atom number", JSON.stringify({ ...JSON.parse(draftText(draft())), problems: [{ ...draft().problems[0], startAtom: -1 }] })],
    ["an unknown stereo choice", JSON.stringify({ ...JSON.parse(draftText(draft())), problems: [{ ...draft().problems[0], stereoRemoved: "all" }] })],
    ["a drawing that is not a document", JSON.stringify({ ...JSON.parse(draftText(draft())), document: "{\"pages\":3}" })],
    ["step 2 with no drawing", JSON.stringify({ ...JSON.parse(draftText(draft())), document: undefined })],
    ["typed names that are not a list", JSON.stringify({ ...JSON.parse(draftText(draft())), typedNames: { m1: "ethanol" } })],
    ["a typed name with no object", JSON.stringify({ ...JSON.parse(draftText(draft())), typedNames: [{ objectId: "", name: "ethanol" }] })],
    ["a typed name that is not text", JSON.stringify({ ...JSON.parse(draftText(draft())), typedNames: [{ objectId: "m1", name: 3 }] })]
  ])("refuses %s", (_what, text) => {
    expect(() => parseDraft(text)).toThrow();
  });

  it("reports denied storage on load and on save", () => {
    expect(loadDraft(undefined)).toEqual({ status: "denied", notice: STORAGE_DENIED_NOTICE });
    const throwing = { getItem() { throw new Error("SecurityError"); }, setItem() { throw new Error("SecurityError"); } } as unknown as Storage;
    expect(loadDraft(throwing).status).toBe("denied");
    expect(saveDraft(throwing, draft())).toBe(STORAGE_DENIED_NOTICE);
    expect(DRAFT_KEY).toBe("chemdraft-builder-draft");
  });
});

/** One localStorage shared by two tabs. */
class MemoryStorage implements Storage {
  data = new Map<string, string>();
  failWith?: Error;
  get length() { return this.data.size; }
  clear() { this.data.clear(); }
  getItem(key: string) { return this.data.get(key) ?? null; }
  key(index: number) { return [...this.data.keys()][index] ?? null; }
  removeItem(key: string) { this.data.delete(key); }
  setItem(key: string, value: string) {
    if (this.failWith) throw this.failWith;
    this.data.set(key, value);
  }
}

describe("this tab's own draft", () => {
  const empty = (): Draft => ({ step: 1, document: emptyGameDocument("blank"), levels: emptyState().levels, problems: [], nextId: 2 });
  // One drawing throughout: a new document is stamped with the time it was made.
  const base = draft();
  const edited = (hint: string): Draft => ({ ...base, problems: [{ ...base.problems[0]!, hint }] });
  /** Storage holding `saved`, and a tab that has loaded it. */
  const loadedTab = (saved: Draft) => {
    const storage = new MemoryStorage();
    storage.setItem(DRAFT_KEY, draftText(saved));
    const load = loadDraft(storage);
    if (load.status !== "loaded") throw new Error("not loaded");
    expect(load.text).toBe(draftText(saved));
    return { storage, store: draftStore(storage, load.text) };
  };

  it("calls a page with no object, no problem, no typed name and the levels as they start empty", () => {
    expect(isEmptyDraft(empty())).toBe(true);
    expect(isEmptyDraft({ ...empty(), document: undefined })).toBe(true);
    expect(isEmptyDraft({ ...empty(), document: document() })).toBe(false);
    expect(isEmptyDraft({ ...empty(), levels: [{ id: "level-1", title: "Alcohols", problemIds: [] }] })).toBe(false);
    expect(isEmptyDraft({ ...empty(), levels: [...emptyState().levels, { id: "level-2", title: "", problemIds: [] }] })).toBe(false);
    expect(isEmptyDraft({ ...empty(), document: undefined, problems: base.problems })).toBe(false);
    expect(isEmptyDraft({ ...empty(), typedNames: [{ objectId: "m1", name: "methanol" }] })).toBe(false);
  });

  it("writes a change the page made by itself only over the text it last read or wrote, so another tab's newer draft stays", () => {
    const { storage, store } = loadedTab(base);
    // Nobody else has saved: written, and the tab's own from then on.
    expect(store.save(edited("looked up"), false)).toBeUndefined();
    expect(storage.getItem(DRAFT_KEY)).toBe(draftText(edited("looked up")));
    expect(store.save(edited("checked"), false)).toBeUndefined();
    expect(storage.getItem(DRAFT_KEY)).toBe(draftText(edited("checked")));
    const newer = draftText(edited("newer"));
    storage.setItem(DRAFT_KEY, newer);
    expect(store.save(edited("looked up later"), false)).toBeUndefined();
    expect(storage.getItem(DRAFT_KEY)).toBe(newer);
  });

  it("writes an edit whatever is stored, unless storage holds that text already: the last edit wins", () => {
    const { storage, store } = loadedTab(base);
    const newer = draftText(edited("newer"));
    storage.setItem(DRAFT_KEY, newer);
    expect(store.save(edited("mine"), true)).toBeUndefined();
    expect(storage.getItem(DRAFT_KEY)).toBe(draftText(edited("mine")));
    // Undone back to the text it loaded, after another tab saved: written too, as the last edit.
    storage.setItem(DRAFT_KEY, newer);
    store.save(base, true);
    expect(storage.getItem(DRAFT_KEY)).toBe(draftText(base));
    // Another tab saved this very text: nothing to write, and it is this tab's own.
    const same = draftText(edited("same"));
    storage.setItem(DRAFT_KEY, same);
    const write = vi.spyOn(storage, "setItem");
    expect(store.save(edited("same"), true)).toBeUndefined();
    expect(write).not.toHaveBeenCalled();
    store.save(edited("after"), false);
    expect(storage.getItem(DRAFT_KEY)).toBe(draftText(edited("after")));
  });

  it("saves a page with nothing in it as no draft: its own is removed, another tab's left, edit or not", () => {
    for (const edit of [true, false]) {
      const { storage, store } = loadedTab(base);
      const newer = draftText(edited("newer"));
      storage.setItem(DRAFT_KEY, newer);
      expect(store.save(empty(), edit)).toBeUndefined();
      expect(storage.getItem(DRAFT_KEY)).toBe(newer);
      store.save(edited("mine"), true);
      store.save(empty(), edit);
      expect(storage.getItem(DRAFT_KEY)).toBeNull();
      // Still empty, after another tab saves: left alone.
      storage.setItem(DRAFT_KEY, newer);
      store.save(empty(), edit);
      expect(storage.getItem(DRAFT_KEY)).toBe(newer);
      // A tab that found no draft writes none for an empty page.
      const fresh = new MemoryStorage();
      draftStore(fresh, null).save(empty(), edit);
      expect(fresh.getItem(DRAFT_KEY)).toBeNull();
    }
  });

  it("removes the stored draft only while it is this tab's own (Start over, a refused drawing)", () => {
    const { storage, store } = loadedTab(base);
    const newer = draftText(edited("newer"));
    storage.setItem(DRAFT_KEY, newer);
    store.remove();
    expect(storage.getItem(DRAFT_KEY)).toBe(newer);
    const mine = loadedTab(base);
    mine.store.remove();
    expect(mine.storage.getItem(DRAFT_KEY)).toBeNull();
    // After its own write too.
    mine.store.save(edited("mine"), true);
    mine.store.remove();
    expect(mine.storage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("tries a save that failed on full storage again, with the same text", () => {
    const { storage, store } = loadedTab(base);
    storage.failWith = Object.assign(new Error("exceeded the quota"), { name: "QuotaExceededError" });
    expect(store.save(edited("mine"), true)).toBe(STORAGE_FULL_NOTICE);
    storage.failWith = undefined;
    expect(store.save(edited("mine"), true)).toBeUndefined();
    expect(storage.getItem(DRAFT_KEY)).toBe(draftText(edited("mine")));
  });

  it("starts with no draft of its own after a corrupt one is discarded, and saves the next edit", () => {
    const storage = new MemoryStorage();
    storage.setItem(DRAFT_KEY, "{");
    expect(loadDraft(storage).status).toBe("corrupt");
    expect(storage.getItem(DRAFT_KEY)).toBeNull();
    const store = draftStore(storage, null);
    store.save(base, true);
    expect(storage.getItem(DRAFT_KEY)).toBe(draftText(base));
  });

  it("says storage is denied on every save, however little changed, and when storage cannot be read", () => {
    expect(draftStore(undefined, null).save(empty(), false)).toBe(STORAGE_DENIED_NOTICE);
    const { storage, store } = loadedTab(base);
    storage.getItem = () => { throw new Error("SecurityError"); };
    for (const edit of [true, false]) {
      expect(store.save(edited("mine"), edit)).toBe(STORAGE_DENIED_NOTICE);
      expect(store.save(empty(), edit)).toBe(STORAGE_DENIED_NOTICE);
    }
    expect(() => store.remove()).not.toThrow();
    expect(storage.data.get(DRAFT_KEY)).toBe(draftText(base));
  });

  it("never throws for a drawing that does not serialize: storage is left, and the notice is as for denied storage", () => {
    const drawn = document();
    const bracket = { id: "b1", type: "bracket", x: 0, y: 0, width: 10, height: 40 } as unknown as DocumentObject;
    const unserializable: Draft = { ...base, document: { ...drawn, pages: drawn.pages.map(page => ({ ...page, objects: [...page.objects, bracket] })) } };
    expect(() => draftText(unserializable)).toThrow();
    const { storage, store } = loadedTab(base);
    for (const edit of [true, false]) expect(store.save(unserializable, edit)).toBe(STORAGE_DENIED_NOTICE);
    expect(storage.getItem(DRAFT_KEY)).toBe(draftText(base));
    expect(saveDraft(storage, unserializable)).toBe(STORAGE_DENIED_NOTICE);
  });
});
