// @vitest-environment jsdom
/**
 * The Problem Setter's one bracket detector (brackets.ts): a native bracket, a bracket group kept as an unknown
 * object, one nested inside an unknown embeddedobject, repeat counts and bracket fields in compatibility data,
 * bracket markup kept as raw text, deep nesting; and no bracket in ordinary drawings, captions or the repository's
 * bracket-free CDXML fixtures.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { applyPatch, type ChemDraftDocument, type DocumentObject } from "@chemdraft/chem-core";
import { createSmilesMolecule, SMILES_PASTE_SOURCE } from "@chemdraft/document-workflow-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { describe, expect, it } from "vitest";
import { openNativeDocument } from "../../documentWorkflow";
import { BRACKETS_REFUSAL, findBracket, MAX_DEPTH } from "./brackets";
import { emptyGameDocument } from "./molecule";

const base = { x: 0, y: 0, width: 1, height: 1, rotation: 0, style: {} };

const molecule = (smiles: string, id: string) => ({
  ...createSmilesMolecule(emptyGameDocument("t"), { x: 100, y: 100 }, depictSmiles2D(smiles, { openUnspecifiedDoubleBonds: true }), smiles,
    SMILES_PASTE_SOURCE, { openUnspecifiedDoubleBonds: true }),
  id
});

/** A document with these objects on its one page (not validated: findBracket must read anything). */
function documentWith(...objects: unknown[]): ChemDraftDocument {
  const document = emptyGameDocument("brackets");
  return { ...document, pages: [{ ...document.pages[0]!, objects: objects as DocumentObject[] }] };
}

const unknownObject = (sourceObjectType: string, raw: unknown) => ({
  ...base, id: "u1", type: "unknown-compatibility-object", sourceFormat: "cdxml", sourceObjectType,
  warning: `Unsupported CDXML object "${sourceObjectType}" was preserved as an unknown compatibility object.`, raw
});

describe("findBracket", () => {
  it("states the one plain message", () => {
    expect(BRACKETS_REFUSAL).toBe("Brackets and repeat units are not supported in problem sets; remove them and try again.");
  });

  it("finds nothing in an ordinary drawing, with a caption that mentions brackets", () => {
    let document = emptyGameDocument("plain");
    document = applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object: molecule("CCOC(C)=O", "m1") });
    document = applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object: molecule("c1ccccc1Br", "m2") });
    expect(findBracket(document)).toBeUndefined();
    const caption = { ...base, id: "t1", type: "text", text: "Repeat after me: no brackets here [sic] (x = 3)" };
    expect(findBracket(documentWith(caption))).toBeUndefined();
  });

  it("finds a native bracket, as drawn on the canvas (Shift+T) or imported", () => {
    const bracket = { ...base, id: "b1", type: "bracket", bracketKind: "square", containedObjectIds: [] };
    expect(findBracket(documentWith(molecule("CC", "m1"), bracket))).toBe("a bracket (object b1, page 1)");
  });

  it("finds a bracket group kept as an unknown object, and one nested inside an unknown embeddedobject", () => {
    const group = unknownObject("bracketedgroup", { name: "bracketedgroup", attributes: { id: "20" }, children: [] });
    expect(findBracket(documentWith(group))).toMatch(/bracketedgroup/);
    const nested = unknownObject("embeddedobject", {
      name: "embeddedobject", attributes: { id: "40" },
      children: [{ name: "fragment", attributes: { id: "41" }, children: [] }, { name: "bracketedgroup", attributes: { id: "42" }, children: [] }]
    });
    expect(findBracket(documentWith(molecule("CC", "m1"), nested))).toMatch(/bracketedgroup.*object u1, page 1/);
    // The same group with no name of its own: its bracket attribute still gives it away.
    const anonymous = unknownObject("embeddedobject", { name: "embeddedobject", children: [{ name: "group", attributes: { BracketUsage: "SRU" } }] });
    expect(findBracket(documentWith(anonymous))).toMatch(/"BracketUsage"/);
  });

  it("finds a repeat count or bracket field anywhere: on a bracket's fields, in a molecule's compatibility data, on another page", () => {
    const counted = { ...molecule("CC", "m1"), compatibility: { sourceFormat: "cdxml", warnings: [], unknown: { RepeatCount: "7" } } };
    expect(findBracket(documentWith(counted))).toMatch(/"RepeatCount"/);
    const member = { ...molecule("CC", "m2"), compatibility: { sourceFormat: "cdxml", warnings: [], unknown: { cdxmlBracketMembers: [] } } };
    expect(findBracket(documentWith(member))).toMatch(/"cdxmlBracketMembers"/);
    const document = emptyGameDocument("two");
    const twoPages: ChemDraftDocument = {
      ...document,
      pages: [{ ...document.pages[0]!, objects: [molecule("CC", "m3")] }, { ...document.pages[0]!, id: "p2", objects: [counted] }]
    };
    expect(findBracket(twoPages)).toMatch(/page 2/);
  });

  it("finds bracket markup kept as raw text, and a graphic whose kind is a bracket", () => {
    const raw = unknownObject("embeddedobject", '<embeddedobject id="40"><bracketedgroup id="42" BracketUsage="SRU"/></embeddedobject>');
    expect(findBracket(documentWith(raw))).toMatch(/markup/);
    const graphicMarkup = unknownObject("graphic", '<graphic id="21" GraphicType="Bracket" BracketType="Square"/>');
    expect(findBracket(documentWith(graphicMarkup))).toBeDefined();
    const graphic = { ...base, id: "g1", type: "graphic", graphicKind: "unknown", data: { GraphicType: "Bracket" } };
    expect(findBracket(documentWith(graphic))).toMatch(/Bracket/);
    // Markup with no bracket in it is not one.
    expect(findBracket(documentWith(unknownObject("embeddedobject", '<embeddedobject id="40"><fragment id="41"/></embeddedobject>')))).toBeUndefined();
  });

  it("finds bracket fields in the document's preserved native extensions", () => {
    const document = documentWith(molecule("CC", "m1"));
    const extended = { ...document, compatibility: { warnings: [], nativeExtensions: { future: { repeatPattern: 2 } } } } as unknown as ChemDraftDocument;
    expect(findBracket(extended)).toMatch(/"repeatPattern"/);
  });

  it("refuses data nested deeper than it walks, rather than guessing", () => {
    let deep: unknown = { leaf: 1 };
    for (let level = 0; level <= MAX_DEPTH + 2; level++) deep = { inner: deep };
    expect(findBracket(documentWith(unknownObject("embeddedobject", deep)))).toMatch(/nested too deeply/);
  });

  it("agrees with the repository's CDXML fixtures: a file with a bracket or repeat element has one, the others none", () => {
    const folder = resolve(process.cwd(), "packages/fixtures/cdxml");
    const names = readdirSync(folder).filter(name => name.endsWith(".cdxml"));
    expect(names.filter(name => name.startsWith("brackets-")).length).toBeGreaterThanOrEqual(8);
    for (const name of names) {
      const text = readFileSync(resolve(folder, name), "utf8");
      const open = openNativeDocument(text);
      const document = open.document ?? open.conflict?.embeddedDocument;
      if (!document) continue;
      const expected = /<[a-z]*bracket|\sBracket\w*=|\sRepeat\w*=/i.test(text);
      expect(findBracket(document) !== undefined, name).toBe(expected);
    }
  });
});
