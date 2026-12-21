/** The Problem Setter's draft: written and read back whole, and every malformed draft refused. */
import { describe, expect, it } from "vitest";
import { applyPatch } from "@chemdraft/chem-core";
import { emptyGameDocument, nativeMolecule } from "../../mark/molecule";
import { draftText, loadDraft, parseDraft, saveDraft, STORAGE_DENIED_NOTICE, DRAFT_KEY, type Draft } from "./draft";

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

  it.each([
    ["not JSON", "{"],
    ["another format", JSON.stringify({ ...JSON.parse(draftText(draft())), format: "other" })],
    ["a problem in two levels", JSON.stringify({ ...JSON.parse(draftText(draft())), levels: [{ id: "a", title: "", problemIds: ["problem-2"] }, { id: "b", title: "", problemIds: ["problem-2"] }] })],
    ["a problem in no level", JSON.stringify({ ...JSON.parse(draftText(draft())), levels: [{ id: "a", title: "", problemIds: [] }] })],
    ["cuts that are not bond numbers", JSON.stringify({ ...JSON.parse(draftText(draft())), problems: [{ ...draft().problems[0], cuts: [-1] }] })],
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
