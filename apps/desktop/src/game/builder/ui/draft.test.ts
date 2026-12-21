/** The Problem Setter's draft: written and read back whole, and every malformed draft refused. */
import { describe, expect, it } from "vitest";
import { applyPatch } from "@chemdraft/chem-core";
import { emptyGameDocument, nativeMolecule } from "../../mark/molecule";
import { MAX_PROBLEM_NAME_LENGTH } from "../core/limits";
import { draftOfState, draftText, loadDraft, parseDraft, saveDraft, STORAGE_DENIED_NOTICE, DRAFT_KEY, type Draft } from "./draft";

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
