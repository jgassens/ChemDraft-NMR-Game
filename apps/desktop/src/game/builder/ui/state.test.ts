/**
 * The Problem Setter's problems and levels as data: matching a canvas reading to earlier edits, the tutor's stereo
 * choice, moves across levels, time limits, and what Done writes.
 */
import * as OCL from "openchemlib";
import { describe, expect, it } from "vitest";
import { STEREO_REFUSAL, type BuilderMolecule } from "../core/readMolecule";
import { defaultCuts } from "../core/cuts";
import {
  addLevel, builderSetOf, canStep, CHECKING_ISSUE, emptyState, fingerprintOf, moveProblem, parseTimeLimit, reconcile, removeLevel, removeStereo, SAVED_CUTS_NOTE,
  problemEdits, START_DROPPED_NOTE, statedStereoKind, stepProblem, stereoFreeTarget, updateProblem
} from "./state";
import { emptyGameDocument } from "../../mark/molecule";
import { draftText, parseDraft } from "./draft";

const canonical = (smiles: string) => OCL.Molecule.fromSmiles(smiles).toIsomericSmiles();
const target = (objectId: string, smiles: string): BuilderMolecule => {
  const molecule = OCL.Molecule.fromSmiles(smiles);
  return { status: "target", objectId, smiles: canonical(smiles), idcode: molecule.getIDCode(), formula: "" };
};

describe("reconcile", () => {
  it("adds new molecules to the last level in page order and asks for their names", () => {
    const { state, needsName } = reconcile(addLevel(emptyState()), [target("a", "CCO"), target("b", "CC(C)=O")]);
    expect(state.levels.map(level => level.problemIds.length)).toEqual([0, 2]);
    expect(needsName).toHaveLength(2);
  });

  it("keeps edits by object id, then by fingerprint, and drops problems whose molecule is gone", () => {
    const first = reconcile(emptyState(), [target("a", "CCO"), target("b", "CC(C)=O")]).state;
    const [idA, idB] = first.levels[0]!.problemIds;
    const edited = updateProblem(updateProblem(first, idA!, { hint: "alcohol", name: "ethanol", nameEdited: true }), idB!, { hint: "ketone" });
    // "a" re-imported as "c"; "b" deleted; "d" new.
    const { state, needsName } = reconcile(edited, [target("c", "CCO"), target("d", "CCC")]);
    expect(state.problems[idA!]).toMatchObject({ objectId: "c", hint: "alcohol", name: "ethanol" });
    expect(state.problems[idB!]).toBeUndefined();
    expect(needsName).toEqual([state.levels[0]!.problemIds[1]]);
  });

  it("re-reads a changed drawing under the same object: fields kept, cuts and an auto name renewed", () => {
    const first = reconcile(emptyState(), [target("a", "CCO")]).state;
    const id = first.levels[0]!.problemIds[0]!;
    const named = updateProblem(first, id, { name: "ethanol", hint: "kept" });
    const { state, needsName } = reconcile(named, [target("a", "CCCO")]);
    expect(state.problems[id]).toMatchObject({ hint: "kept", name: "", smiles: "CCCO" });
    expect(needsName).toEqual([id]);
  });

  it("clears a Start here atom when ethanol becomes methanol, restoring the default oxygen start", () => {
    const first = reconcile(emptyState(), [target("a", "CCO")]).state;
    const id = first.levels[0]!.problemIds[0]!;
    const terminalCarbon = 0;
    const chosen = updateProblem(first, id, { startAtom: terminalCarbon, checking: false });
    const { state } = reconcile(chosen, [target("a", "CO")]);
    expect(state.problems[id]!.startAtom).toBeUndefined();
    const { set } = builderSetOf(updateProblem(state, id, { checking: false }));
    expect(set.levels[0]!.problems[0]!.startAtom).toBeUndefined();
    expect(defaultCuts(canonical("CO"))!.fragments.templates[0]!.atoms.some(atom => atom.element === "O")).toBe(true);
  });

  describe("a Start here atom read as another SMILES of the same molecule", () => {
    // o-xylene, as its ring's double bonds are drawn: one fingerprint, two strings. Atom 3 is a methyl carbon in
    // the first and a ring CH in the second.
    const FIRST = "Cc1c(C)cccc1";
    const SECOND = "Cc1ccccc1C";
    /** A problem whose cuts were checked on FIRST and whose Start here is its atom 3, as a tap leaves it. */
    const chosen = () => {
      const first = reconcile(emptyState(), [target("a", FIRST)]).state;
      const id = first.levels[0]!.problemIds[0]!;
      return { id, state: updateProblem(first, id, { cutsSmiles: canonical(FIRST), cuts: [], startAtom: 3, checking: false }) };
    };

    it("are one molecule written two ways", () => {
      expect(canonical(FIRST)).toBe(FIRST);
      expect(canonical(SECOND)).toBe(SECOND);
      expect(fingerprintOf(target("a", FIRST))).toBe(fingerprintOf(target("a", SECOND)));
    });

    it("drops the atom, saying so on the tile, and keeps it while the string is unchanged", () => {
      const { id, state } = chosen();
      const again = reconcile(state, [target("a", FIRST)]).state.problems[id]!;
      expect(again).toMatchObject({ startAtom: 3 });
      expect(again.startNote).toBeUndefined();
      const other = reconcile(state, [target("a", SECOND)]).state;
      expect(other.problems[id]!.startAtom).toBeUndefined();
      expect(other.problems[id]!.startNote).toBe(START_DROPPED_NOTE);
      expect(builderSetOf(updateProblem(other, id, { checking: false })).set.levels[0]!.problems[0]!.startAtom).toBeUndefined();
      // The note is never saved.
      expect(problemEdits(other.problems[id]!)).not.toHaveProperty("startNote");
      expect(problemEdits(other.problems[id]!)).not.toHaveProperty("startAtom");
      // A deleted and re-pasted copy (found by fingerprint) of the same string keeps it too.
      expect(reconcile(state, [target("b", FIRST)]).state.problems[id]).toMatchObject({ objectId: "b", startAtom: 3 });
      expect(reconcile(state, [target("b", SECOND)]).state.problems[id]!.startAtom).toBeUndefined();
    });

    it("drops it from a saved draft whose canvas now reads as the other string, and keeps it otherwise", () => {
      const { id, state } = chosen();
      const restored = parseDraft(draftText({ step: 2, document: emptyGameDocument("d"), levels: state.levels,
        problems: Object.values(state.problems).map(problemEdits), nextId: state.nextId }));
      expect(restored.problems[0]).toMatchObject({ startAtom: 3, cutsSmiles: FIRST });
      const placeholders = (smiles: string) => Object.fromEntries(restored.problems.map(edits => [edits.id, { ...edits, read: target(edits.objectId, smiles) }]));
      const same = reconcile({ levels: restored.levels, problems: placeholders(FIRST), nextId: restored.nextId }, [target("a", FIRST)]).state;
      expect(same.problems[id]).toMatchObject({ startAtom: 3 });
      expect(same.problems[id]!.startNote).toBeUndefined();
      const other = reconcile({ levels: restored.levels, problems: placeholders(FIRST), nextId: restored.nextId }, [target("a", SECOND)]).state;
      expect(other.problems[id]!.startAtom).toBeUndefined();
      expect(other.problems[id]!.startNote).toBe(START_DROPPED_NOTE);
    });

    it("drops an atom saved with no target of its cuts, and keeps one chosen on the stereo-free form", () => {
      const first = reconcile(emptyState(), [target("a", "CCNCC")]).state;
      const id = first.levels[0]!.problemIds[0]!;
      const noCuts = updateProblem(first, id, { cutsSmiles: undefined, startAtom: 2, checking: false });
      expect(reconcile(noCuts, [target("a", "CCNCC")]).state.problems[id]).toMatchObject({ startAtom: undefined, startNote: START_DROPPED_NOTE });
      const refused: BuilderMolecule = { status: "refused", objectId: "s", reason: STEREO_REFUSAL, smiles: canonical("C/C=C/CN") };
      const read = reconcile(emptyState(), [refused]).state;
      const stereoId = read.levels[0]!.problemIds[0]!;
      const free = removeStereo(read, stereoId).state;
      const played = free.problems[stereoId]!.smiles!;
      const tapped = updateProblem(free, stereoId, { cutsSmiles: played, startAtom: 0, checking: false });
      expect(reconcile(tapped, [refused]).state.problems[stereoId]).toMatchObject({ smiles: played, stereoRemoved: "E/Z", startAtom: 0 });
      const otherCuts = updateProblem(tapped, stereoId, { cutsSmiles: "NCC=CC" });
      expect(reconcile(otherCuts, [refused]).state.problems[stereoId]).toMatchObject({ startAtom: undefined, startNote: START_DROPPED_NOTE });
    });
  });

  it("checks nothing itself: every problem with a target waits for the page's checks, its saved cuts kept until then", () => {
    const first = reconcile(emptyState(), [target("a", "CCOC(C)=O"), { status: "refused", objectId: "b", reason: "Nope." }]);
    const [id, refused] = first.state.levels[0]!.problemIds;
    expect(first.needsChecks).toEqual([id]);
    expect(first.state.problems[id!]).toMatchObject({ checking: true, cuts: [] });
    expect(first.state.problems[refused!]!.checking).toBeUndefined();
    const saved = updateProblem(first.state, id!, { cuts: [999], cutsSmiles: canonical("CCOC(C)=O"), cutsNote: SAVED_CUTS_NOTE, checking: false });
    const { state, needsChecks } = reconcile(saved, [target("a", "CCOC(C)=O")]);
    expect(needsChecks).toEqual([id]);
    expect(state.problems[id!]).toMatchObject({ checking: true, cuts: [999], cutsSmiles: canonical("CCOC(C)=O") });
    expect(state.problems[id!]!.cutsNote).toBeUndefined();
  });

  it("names a new problem by the name typed after its pasted SMILES, as an edited name; the lookup is asked only for the rest", () => {
    const typed = new Map([["a", "ethyl acetate"], ["c", "Ester two"], ["d", "3-methyl-2-butanone (MIPK)"]]);
    const reads = [target("a", "CCOC(C)=O"), target("b", "CC(C)=O"), target("c", "CCOC(C)=O"), target("d", "CC(=O)C(C)C")];
    const { state, needsName } = reconcile(emptyState(), reads, typed);
    const [a, b, c, d] = state.levels[0]!.problemIds.map(id => state.problems[id]!);
    expect([a, b, c, d].map(problem => [problem.name, problem.nameEdited])).toEqual([
      ["ethyl acetate", true], ["", false], ["Ester two", true], ["3-methyl-2-butanone (MIPK)", true]
    ]);
    expect(needsName).toEqual([b!.id]);
    // Read again (Back, Next): a problem found by its object id keeps its own name, the tutor's edit included.
    const edited = updateProblem(state, a!.id, { name: "My ester" });
    const again = reconcile(edited, reads, typed);
    expect(again.state.problems[a!.id]!.name).toBe("My ester");
    expect(again.state.problems[c!.id]!.name).toBe("Ester two");
    expect(again.needsName).toEqual([b!.id]);
    // Deleted and pasted again under a new name: the problem found by fingerprint takes the newer typed name.
    const repasted = reconcile(edited, [target("e", "CCOC(C)=O"), ...reads.slice(1)], new Map([...typed, ["e", "Ethyl ethanoate"]]));
    expect(repasted.state.problems[a!.id]).toMatchObject({ objectId: "e", name: "Ethyl ethanoate", nameEdited: true });
  });

  it("keeps a typed name with its object: a molecule found only by fingerprint gets the lookup, not the old object's typed name", () => {
    const typed = new Map([["a", "ethyl acetate"]]);
    const first = reconcile(emptyState(), [target("a", "CCOC(C)=O")], typed);
    const id = first.state.levels[0]!.problemIds[0]!;
    expect(first.state.problems[id]).toMatchObject({ name: "ethyl acetate", nameEdited: true, nameTyped: true });
    // The same object read again keeps it.
    expect(reconcile(first.state, [target("a", "CCOC(C)=O")], typed).state.problems[id]).toMatchObject({ name: "ethyl acetate", nameEdited: true });
    // Undone and pasted again with no name: a new object, matched by fingerprint, with no typed name of its own.
    const repasted = reconcile(first.state, [target("b", "CCOC(C)=O")], typed);
    expect(repasted.state.problems[id]).toMatchObject({ objectId: "b", name: "", nameEdited: false });
    expect(repasted.state.problems[id]!.nameTyped).toBeUndefined();
    expect(repasted.needsName).toEqual([id]);
    // A name the tutor edited (which ends the typed mark) still follows its problem to the new object.
    const edited = updateProblem(first.state, id, { name: "EtOAc", nameEdited: true, nameTyped: undefined });
    const moved = reconcile(edited, [target("b", "CCOC(C)=O")], typed);
    expect(moved.state.problems[id]).toMatchObject({ objectId: "b", name: "EtOAc", nameEdited: true });
    expect(moved.needsName).toEqual([]);
  });

  it("keeps a typed name's provenance through a saved draft: a fingerprint match after a reload does not inherit it", () => {
    const first = reconcile(emptyState(), [target("a", "CCOC(C)=O")], new Map([["a", "ethyl acetate"]]));
    const id = first.state.levels[0]!.problemIds[0]!;
    // Saved and read back while its molecule is still on the canvas: the name comes back marked as typed.
    const restored = parseDraft(draftText({ step: 2, document: emptyGameDocument("d"), levels: first.state.levels,
      problems: Object.values(first.state.problems).map(problemEdits), nextId: first.state.nextId }));
    expect(restored.problems[0]).toMatchObject({ name: "ethyl acetate", nameTyped: true });
    const placeholders = Object.fromEntries(restored.problems.map(edits => [edits.id, { ...edits, read: target(edits.objectId, "CCOC(C)=O") }]));
    // The paste undone and the molecule drawn again: a new object, found only by fingerprint, gets the lookup.
    const again = reconcile({ levels: restored.levels, problems: placeholders, nextId: restored.nextId }, [target("b", "CCOC(C)=O")]);
    expect(again.state.problems[id]).toMatchObject({ objectId: "b", name: "", nameEdited: false });
    expect(again.needsName).toEqual([id]);
  });
});

describe("stereo", () => {
  it("is removed only by the tutor's choice, E/Z and centres told apart", () => {
    expect(statedStereoKind(canonical("C/C=C/C"))).toBe("E/Z");
    expect(statedStereoKind(canonical("C[C@H](O)CC"))).toBe("stereo");
    expect(stereoFreeTarget(canonical("C/C=C/C"))).toEqual({ kind: "E/Z", smiles: "CC=CC" });
    const refused: BuilderMolecule = { status: "refused", objectId: "a", reason: STEREO_REFUSAL, smiles: canonical("C/C=C/C") };
    const { state } = reconcile(emptyState(), [refused]);
    const id = state.levels[0]!.problemIds[0]!;
    expect(state.problems[id]).toMatchObject({ refusal: STEREO_REFUSAL, stereoChoice: { kind: "E/Z", smiles: "CC=CC" } });
    expect(state.problems[id]!.smiles).toBeUndefined();
    const chosen = removeStereo(state, id);
    expect(chosen.changed).toBe(true);
    expect(chosen.state.problems[id]).toMatchObject({ smiles: "CC=CC", stereoRemoved: "E/Z", refusal: undefined });
  });

  it("offers Play without stereo for a drawing refused only for a drawn wedge, whose SMILES states nothing", () => {
    expect(stereoFreeTarget("CC")).toEqual({ kind: "stereo", smiles: "CC" });
    const { state } = reconcile(emptyState(), [{ status: "refused", objectId: "a", reason: STEREO_REFUSAL, smiles: "CC" }]);
    const id = state.levels[0]!.problemIds[0]!;
    expect(state.problems[id]!.stereoChoice).toEqual({ kind: "stereo", smiles: "CC" });
    expect(removeStereo(state, id).state.problems[id]).toMatchObject({ smiles: "CC", stereoRemoved: "stereo", refusal: undefined, checking: true });
  });

  it("offers no choice for other refusals", () => {
    const { state } = reconcile(emptyState(), [{ status: "refused", objectId: "a", reason: "It is made of several separate parts.", smiles: "CC.O" }]);
    const id = state.levels[0]!.problemIds[0]!;
    expect(state.problems[id]!.stereoChoice).toBeUndefined();
    expect(removeStereo(state, id).changed).toBe(false);
  });
});

describe("levels and moves", () => {
  const two = () => {
    const { state } = reconcile(addLevel(emptyState()), [target("a", "CCO"), target("b", "CCC")]);
    return moveProblem(state, state.levels[1]!.problemIds[0]!, 0, 0);
  };

  it("steps a problem within and across levels", () => {
    let state = two();
    const [a] = state.levels[0]!.problemIds;
    expect(canStep(state, a!, -1)).toBe(false);
    state = stepProblem(state, a!, 1);
    expect(state.levels.map(level => level.problemIds)).toEqual([[], [a, state.levels[1]!.problemIds[1]]]);
    expect(canStep(state, a!, -1)).toBe(true);
    state = stepProblem(state, a!, -1);
    expect(state.levels[0]!.problemIds).toEqual([a]);
  });

  it("removes only an empty level, never the last one", () => {
    const state = two();
    expect(removeLevel(state, state.levels[0]!.id)).toBe(state);
    const emptied = moveProblem(state, state.levels[0]!.problemIds[0]!, 1, 0);
    expect(removeLevel(emptied, emptied.levels[0]!.id).levels).toHaveLength(1);
    expect(removeLevel(emptyState(), "level-1").levels).toHaveLength(1);
  });
});

describe("done", () => {
  it("takes positive, finite time limits only", () => {
    expect(parseTimeLimit("25")).toBe(25);
    expect(parseTimeLimit(" 12.5 ")).toBe(12.5);
    for (const bad of ["", "0", "-3", "1e999", "Infinity", "abc", "3s"]) expect(parseTimeLimit(bad), bad).toBeUndefined();
  });

  it("lists refused problems and bad time limits as issues on their tiles", () => {
    const { state } = reconcile(emptyState(), [target("a", "CCO"), { status: "refused", objectId: "b", reason: "Nope." }]);
    const [a] = state.levels[0]!.problemIds;
    const { set, issues } = builderSetOf(updateProblem(state, a!, { timeLimit: "0", checking: false }));
    expect(set.defaultTimeLimit).toBe(25);
    expect(issues.map(issue => [issue.level, issue.problem])).toEqual([[0, 0], [0, 1]]);
    expect(issues[1]!.message).toContain("Nope.");
    // A problem still being checked is never written: it is an issue, with no target in the set.
    const waiting = builderSetOf(state);
    expect(waiting.issues[0]!.message).toContain(CHECKING_ISSUE);
    expect(waiting.set.levels[0]!.problems[0]!.smiles).toBe("");
  });
});
