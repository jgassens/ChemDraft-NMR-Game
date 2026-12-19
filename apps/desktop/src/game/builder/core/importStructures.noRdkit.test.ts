/**
 * SMILES paste on the live site, where RDKit never loads: the site's Content-Security-Policy
 * (script-src 'self' 'wasm-unsafe-eval') refuses the string evaluation RDKit's JavaScript glue does at load, so the
 * engine's load fails with an EvalError. Here that load is made to fail the same way (ensureRdkit rejects with an
 * EvalError inside the identity worker, run in this thread through the app's real worker client), and the paste
 * still works through OpenChemLib, refusing what would change.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { MoleculeObject } from "@chemdraft/chem-core";
import { applyPatch } from "@chemdraft/chem-core";
import * as OCL from "openchemlib";
import { emptyGameDocument, readDrawing } from "../../mark/molecule";
import { appSmilesPasteDeps, importPastedText, PASTE_RADICAL, PASTE_SEVERAL_PARTS, type SmilesPasteDeps } from "./importStructures";
import { readBuilderMolecule } from "./readMolecule";

const CSP_EVAL_ERROR = "Evaluating a string as JavaScript violates the following Content Security Policy directive because 'unsafe-eval' is not an allowed source of script: script-src 'self' 'wasm-unsafe-eval'";

vi.mock("@chemdraft/rdkit-adapter", async importOriginal => ({
  ...(await importOriginal<typeof import("@chemdraft/rdkit-adapter")>()),
  ensureRdkit: () => Promise.reject(new EvalError(CSP_EVAL_ERROR))
}));

/** Every worker the paste starts, by script URL. */
const started: string[] = [];

/** A module worker run in this thread: the identity worker's real runtime, with RDKit's load failing as above. */
class InThreadWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  private readonly listeners: ((event: MessageEvent) => void)[] = [];
  constructor(url: URL | string) {
    const script = String(url);
    started.push(script);
    if (!/identityWorker/.test(script)) {
      // Any other RDKit worker (the depiction worker) fails to load the same way.
      setTimeout(() => this.onerror?.({ message: `EvalError: ${CSP_EVAL_ERROR}` }), 0);
      return;
    }
    void import("../../../depiction2d/identityRuntime").then(({ startIdentityWorker }) => startIdentityWorker({
      onRequest: listener => this.listeners.push(listener),
      postMessage: reply => setTimeout(() => this.onmessage?.({ data: reply }), 0)
    }));
  }
  postMessage(data: unknown): void {
    setTimeout(() => { for (const listener of this.listeners) listener({ data } as MessageEvent); }, 0);
  }
  terminate(): void {}
}

beforeAll(() => vi.stubGlobal("Worker", InThreadWorker));
afterAll(() => vi.unstubAllGlobals());

const canonical = (smiles: string) => OCL.Molecule.fromSmiles(smiles).toIsomericSmiles();

/** The game's own reading of a pasted molecule, as isomeric canonical SMILES. */
function gameReading(molecule: MoleculeObject): string {
  const document = emptyGameDocument("check");
  const read = readDrawing(applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object: molecule }));
  if (read.status !== "ready") throw new Error(`not read: ${read.message}`);
  return read.molecule.toIsomericSmiles();
}

const CHAIN_40 = "C".repeat(40);
const ADDED = ["CCOC(C)=O", "CC(=O)c1ccccc1", "CC(C)O", CHAIN_40];

describe.each([
  ["the page's paste (OpenChemLib only)", {}],
  ["with RDKit's stricter check asked for", { rdkit: true }]
] as const)("SMILES paste with RDKit failing to load: %s", (_label, options) => {
  let deps: SmilesPasteDeps;
  beforeAll(async () => {
    started.length = 0;
    deps = await appSmilesPasteDeps(options);
  });

  it("adds ethyl acetate, acetophenone, isopropanol and a 40-carbon chain, each read by the game exactly as pasted", async () => {
    const result = await importPastedText(ADDED.join("\n"), deps);
    expect(result.refused).toEqual([]);
    expect(result.molecules.map(gameReading)).toEqual(ADDED.map(canonical));
    expect(result.molecules.map(molecule => readBuilderMolecule(molecule).status)).toEqual(["target", "target", "target", "target"]);
    if ("rdkit" in options) {
      // RDKit was asked, failed to load with the EvalError, and the paste did not depend on it.
      expect(started.some(script => /identityWorker/.test(script))).toBe(true);
    } else {
      // The page starts no RDKit worker at all, so the site's policy is never tripped.
      expect(started).toEqual([]);
    }
  }, 30_000);

  it("keeps a charge and a bracketed isotope exactly, or refuses them plainly", async () => {
    for (const smiles of ["C[N+](C)(C)C", "[13CH3]C(=O)OC", "CC(=O)[O-]"]) {
      const result = await importPastedText(smiles, deps);
      if (result.molecules.length === 1) {
        expect(gameReading(result.molecules[0]!), smiles).toBe(canonical(smiles));
        expect(result.refused).toEqual([]);
      } else {
        expect(result.molecules).toEqual([]);
        expect(result.refused).toHaveLength(1);
        expect(result.refused[0]!.reason).not.toMatch(/RDKit|EvalError/);
      }
    }
    // OpenChemLib keeps both here: the isotope is carried from its molfile, the charge from its atoms.
    expect((await importPastedText("[13CH3]C(=O)OC", deps)).molecules).toHaveLength(1);
    expect((await importPastedText("C[N+](C)(C)C", deps)).molecules).toHaveLength(1);
  });

  it("keeps a stated configuration exactly (the tile then asks the tutor), and refuses a radical and several parts", async () => {
    const [stereo] = (await importPastedText("C[C@H](O)CC", deps)).molecules;
    expect(gameReading(stereo!)).toBe(canonical("C[C@H](O)CC"));
    const [alkene] = (await importPastedText("C/C=C/C", deps)).molecules;
    expect(gameReading(alkene!)).toBe(canonical("C/C=C/C"));
    expect((await importPastedText("C[CH2]", deps)).refused).toEqual([{ item: "C[CH2]", reason: PASTE_RADICAL }]);
    expect((await importPastedText("C[N+](C)(C)C.[Cl-]", deps)).refused).toEqual([{ item: "C[N+](C)(C)C.[Cl-]", reason: PASTE_SEVERAL_PARTS }]);
    expect((await importPastedText("CCO.CC", deps)).molecules).toEqual([]);
  });
});
