// @vitest-environment node
/**
 * The path the UI uses, end to end with the real predictor: a drawn molecule graph, the editor's V2000
 * writer (readGameDrawing), the GameController, the worker's predict call, then the score and the answer
 * hash. The model takes a few seconds; set SKIP_SLOW_TESTS=1 to skip.
 */
import { readFile } from "node:fs/promises";

import { applyPatch, createEmptyDocument, MoleculeObjectSchema, type ChemDraftDocument } from "@chemdraft/chem-core";
import {
  encodePuzzleCode, GAME_RULES_VERSION, hashOclIdCode, hashPredictionInput, mapMolfileAtomIds, oclIdCode, predictionInputIdCode,
  STARTER_PUZZLES, type Spectrum, type StructureSource
} from "@nmr-game/core";
import { createGamePredictor, LEGACY_PREDICTION_OPTIONS, PREDICTION_OPTIONS, type NmrPredictor } from "@nmr-game/core/predictor";
import * as OCL from "openchemlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import source from "../../../../games/nmr-game/scripts/starter-molecules.json";
import { isPlainDrawing, parseStructure } from "../../../../games/nmr-game/src/puzzles/stereo";
import { GameController } from "./GameController";
import { readGameDrawing } from "./gameDrawing";
import type { GamePredictorWorker } from "./predictionProtocol";

type BondStyle = "wedge" | "hashed";
type DrawnAtom = readonly [element: string, x: number, y: number];
type DrawnBond = readonly [from: number, to: number, order: "single" | "double" | "triple", style?: BondStyle];

/** A document holding one molecule drawn as a graph, as the editor holds it (y down). */
function drawn(atoms: readonly DrawnAtom[], bonds: readonly DrawnBond[]): ChemDraftDocument {
  const molecule = MoleculeObjectSchema.parse({
    id: "m", type: "molecule", x: 0, y: 0, width: 200, height: 200, structureFormat: "smiles", structure: "",
    atoms: atoms.map(([element, x, y], index) => ({ id: `a${index}`, element, x: 30 * x, y: -30 * y, formalCharge: 0 })),
    bonds: bonds.map(([from, to, order, style], index) => ({
      id: `b${index}`, fromAtomId: `a${from}`, toAtomId: `a${to}`, order, ...(style ? { display: { bondStyle: style } } : {})
    }))
  });
  return applyPatch(createEmptyDocument({ id: "doc", pageId: "p1" }), { op: "addObject", pageId: "p1", object: molecule });
}

/** A molecule laid out by OpenChemLib and drawn as a graph; `style` wedges one bond from its stereocentre. */
function drawnFromSmiles(smiles: string, style?: BondStyle): ChemDraftDocument {
  const molecule = OCL.Molecule.fromSmiles(smiles);
  molecule.ensureHelperArrays(OCL.Molecule.cHelperParities);
  const atoms = Array.from({ length: molecule.getAllAtoms() }, (_, atom): DrawnAtom =>
    [molecule.getAtomLabel(atom), molecule.getAtomX(atom), molecule.getAtomY(atom)]);
  let wedged = false;
  const bonds = Array.from({ length: molecule.getAllBonds() }, (_, bond): DrawnBond => {
    const ends = [molecule.getBondAtom(0, bond), molecule.getBondAtom(1, bond)];
    const order = (["single", "double", "triple"] as const)[molecule.getBondOrder(bond) - 1];
    // The narrow end of a wedge is the bond's first atom: the stereocentre.
    const centre = style && !wedged && order === "single" ? ends.find(atom => molecule.isAtomStereoCenter(atom)) : undefined;
    if (centre === undefined) return [ends[0], ends[1], order];
    wedged = true;
    return [centre, ends.find(atom => atom !== centre)!, order, style];
  });
  if (style && !wedged) throw new Error(`${smiles} has no stereocentre to wedge.`);
  return drawn(atoms, bonds);
}

/** The structure the game reads from a drawing, exactly as the controller reads it. */
function structureOf(document: ChemDraftDocument): StructureSource {
  const result = readGameDrawing(document);
  if (result.status !== "ready") throw new Error(`The drawing was not read: ${result.status}.`);
  return result.drawing.structure;
}

const slow = describe.skipIf(Boolean(process.env.SKIP_SLOW_TESTS));
// ONNX Runtime Web's Emscripten loader sets globalThis.Worker in Node; undo it afterwards.
const hadWorker = "Worker" in globalThis;
const previousWorker = (globalThis as { Worker?: unknown }).Worker;

slow("the editor's drawings through the game controller (slow)", () => {
  let predictor: NmrPredictor;
  beforeAll(async () => {
    predictor = await createGamePredictor({ fetchAsset: async url => new Uint8Array(await readFile(url)) });
    await predictor.predict({ structure: { format: "smiles", value: "CCO" }, nuclei: ["1H", "13C"], options: PREDICTION_OPTIONS });
  }, 60_000);
  afterAll(() => {
    if (hadWorker) (globalThis as { Worker?: unknown }).Worker = previousWorker;
    else delete (globalThis as { Worker?: unknown }).Worker;
  });

  /** A controller whose worker does what prediction.worker.ts does, with the real predictor. */
  function controller(): GameController {
    const worker: GamePredictorWorker = {
      loadModel() {},
      close() {},
      async predict({ structure, nuclei, atomIds, legacyPipeline }) {
        const options = legacyPipeline === true ? LEGACY_PREDICTION_OPTIONS : PREDICTION_OPTIONS;
        return { result: await predictor.predict({ structure, nuclei, options }), atomIds: mapMolfileAtomIds(structure, atomIds) };
      }
    };
    const game = new GameController({
      createWorker: () => worker, storage: () => undefined, clearDrawing: document => document,
      inspect: async () => { throw new Error("no host identity"); }
    });
    game.connect();
    return game;
  }

  /** Open a puzzle code, then draw. */
  async function play(code: string, document: ChemDraftDocument) {
    const game = controller();
    expect(await game.loadFromText(code)).toBe(true);
    game.setDocument(document);
    await vi.waitFor(() => expect(game.getSnapshot().status, game.getSnapshot().errors.drawing).toBe("scored"), { timeout: 20_000, interval: 20 });
    return game;
  }

  it("solves all eight level 5 answers at 100, drawn without wedges and with either enantiomer wedged", { timeout: 180_000 }, async () => {
    const level5 = source.molecules.flatMap((molecule, index) => (molecule.level === 5 ? [{ ...molecule, index }] : []));
    expect(level5).toHaveLength(8);
    for (const { smiles, name, index } of level5) {
      const drawings = [drawnFromSmiles(smiles), drawnFromSmiles(smiles, "wedge"), drawnFromSmiles(smiles, "hashed")];
      const structures = drawings.map(structureOf);
      // What the editor writes is a plain drawing, wedged or not, and the wedges give the two enantiomers.
      for (const structure of structures) {
        expect(structure.format, name).toBe("molfile-v2000");
        expect(isPlainDrawing(parseStructure(structure)), name).toBe(true);
      }
      expect(new Set(structures.map(oclIdCode)).size, name).toBe(3);
      expect(oclIdCode(structures[0]), name).toBe(oclIdCode({ format: "smiles", value: smiles }));
      for (const [drawing, document] of drawings.entries()) {
        const snapshot = (await play(STARTER_PUZZLES.codes[index], document)).getSnapshot();
        expect(snapshot, `${name}, drawing ${drawing}`).toMatchObject({ solved: true, score: { score: 100 }, errors: {} });
      }
    }
    // A different molecule of the same formula does not solve the 2-butanol puzzle.
    const butanol = level5.find(molecule => molecule.name === "2-Butanol")!.index;
    expect((await play(STARTER_PUZZLES.codes[butanol], drawnFromSmiles("CCCCO"))).getSnapshot().solved).toBe(false);
  });

  it("never solves or encodes a drawing whose hydrogen fixes an E or Z geometry no identity records", { timeout: 60_000 }, async () => {
    const spectra: Spectrum[] = [{ nucleus: "1H", peaks: [{ ppm: 1.25, nH: 3, multiplicity: "s" }] }];
    const ethanimine = { format: "smiles", value: "CC=N" } as const;
    const salt = "testing";
    const current = await encodePuzzleCode({
      spectra, salt, predictor: "gnn-0.4.0", rules: GAME_RULES_VERSION,
      hashes: { predictionInput: await hashPredictionInput(salt, predictionInputIdCode(ethanimine)!) }
    });
    const older = await encodePuzzleCode({ spectra, salt, predictor: "gnn-0.4.0", hashes: { ocl: await hashOclIdCode(salt, oclIdCode(ethanimine)) } });
    // CH3–CH=N with the hydrogen on nitrogen drawn trans (E) or cis (Z) to the methyl, or not drawn.
    const imine = (hydrogenY?: number) => drawn(
      [["C", -0.75, 1.3], ["C", 0, 0], ["N", 1.5, 0], ...(hydrogenY === undefined ? [] : [["H", 2.25, hydrogenY] as const])],
      [[0, 1, "single"], [1, 2, "double"], ...(hydrogenY === undefined ? [] : [[2, 3, "single"] as const])]
    );
    for (const code of [current, older]) {
      expect((await play(code, imine())).getSnapshot().solved).toBe(true);
      for (const hydrogenY of [-1.3, 1.3]) {
        const game = await play(code, imine(hydrogenY));
        expect(game.getSnapshot()).toMatchObject({ status: "scored", solved: false });
        expect(await game.makePuzzleCodeFromDrawing()).toBeNull();
        expect(game.getSnapshot().errors.teacher).toMatch(/cannot be identified exactly.*hydrogen/);
      }
    }
    // E and Z 2-butene are identified, each as itself.
    const butene = (methylY: number) => drawn(
      [["C", -0.75, 1.3], ["C", 0, 0], ["C", 1.5, 0], ["C", 2.25, methylY]], [[0, 1, "single"], [1, 2, "double"], [2, 3, "single"]]
    );
    const made = await (await play(current, butene(-1.3))).makePuzzleCodeFromDrawing();
    expect(made).not.toBeNull();
    expect((await play(made!.code, butene(-1.3))).getSnapshot()).toMatchObject({ solved: true, score: { score: 100 } });
    expect((await play(made!.code, butene(1.3))).getSnapshot().solved).toBe(false);
  });
});
