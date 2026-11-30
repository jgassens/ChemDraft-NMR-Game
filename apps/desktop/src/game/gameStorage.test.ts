import { decodePuzzleCode, encodePuzzleCode, getStarterPuzzle, hashCanonicalSmiles, parsePeakList, STARTER_PUZZLES } from "@nmr-game/core";
import { describe, expect, it } from "vitest";
import { LEGACY_PLUGIN_STORAGE_KEY, migrateLegacyProgress, readLegacySave, type LegacySave } from "./gameStorage";

const count = STARTER_PUZZLES.codes.length;
const storageWith = (value: unknown) => () => ({
  getItem: (key: string) => key === LEGACY_PLUGIN_STORAGE_KEY ? JSON.stringify(value) : null,
  setItem: () => {}
});
const save = (patch: Partial<LegacySave>): LegacySave =>
  ({ moves: 0, solvedInMoves: null, givenUp: false, starterIndex: -1, introSeen: false, ...patch });

describe("plugin build save", () => {
  it("reads the plugin's state, counts and intro flag defensively", () => {
    expect(readLegacySave(() => undefined)).toBeUndefined();
    expect(readLegacySave(storageWith([1]))).toBeUndefined();
    expect(readLegacySave(storageWith({
      "game.state.v1": { moves: 7, solvedInMoves: 5, hintShown: true, starterIndex: 4 },
      "game.intro.v1": { introSeen: true }
    }))).toEqual({ puzzle: undefined, moves: 7, solvedInMoves: 5, givenUp: true, starterIndex: 4, introSeen: true });
    expect(readLegacySave(storageWith({ "game.state.v1": { moves: -2, solvedInMoves: 9, starterIndex: "x" } })))
      .toEqual({ puzzle: undefined, moves: 0, solvedInMoves: null, givenUp: false, starterIndex: -1, introSeen: false });
  });

  it("matches a bundled starter by salt and answer hashes, even after its spectrum was regenerated", async () => {
    const ethanol = (await getStarterPuzzle(1))!;
    const older = { ...ethanol, spectra: ethanol.spectra.map(spectrum => ({ ...spectrum, peaks: spectrum.peaks.slice(1) })) };
    expect(await migrateLegacyProgress(save({ puzzle: older, moves: 4, solvedInMoves: 4, givenUp: true, starterIndex: 1 }), count))
      .toEqual({ starterIndex: 1, moves: 4, solvedInMoves: 4, givenUp: true });
    const wrongHash = { ...ethanol, hashes: { ...ethanol.hashes, ocl: "0".repeat(64) } };
    expect((await migrateLegacyProgress(save({ puzzle: wrongHash, starterIndex: 1 }), count)).text).toMatch(/^SM4\./);
  });

  it("re-encodes a pasted code from the stored target without changing it", async () => {
    const salt = "migrate";
    const code = await encodePuzzleCode({
      spectra: [{ nucleus: "1H", peaks: [{ ppm: 2.1, nH: 3, multiplicity: "s" }] }, { nucleus: "13C", peaks: [{ ppm: 30.2 }] }],
      salt, hashes: { smiles: await hashCanonicalSmiles(salt, "CC(C)=O") }, predictor: "gnn-0.4.0", formula: "C3H6O"
    });
    const pasted = await decodePuzzleCode(code);
    const migrated = await migrateLegacyProgress(save({ puzzle: pasted, moves: 2, starterIndex: 6 }), count);
    expect(migrated).toMatchObject({ starterIndex: 6, moves: 2, solvedInMoves: null });
    expect(await decodePuzzleCode(migrated.text!)).toEqual(pasted);
    const { predictor: _, ...legacy } = pasted;
    expect((await decodePuzzleCode((await migrateLegacyProgress(save({ puzzle: legacy }), count)).text!)).predictor).toBe("hose-0.2.0");
  });

  it("writes a measured target back as a peak list and drops any solve count", async () => {
    for (const text of ["1.25, t, 3, 7.1\n3.69, q, 2, 7.1\n2.0, br s, 1", "13C\n58.3\n18.4, 1"]) {
      const puzzle = parsePeakList(text);
      const migrated = await migrateLegacyProgress(save({ puzzle, moves: 3, solvedInMoves: 2, starterIndex: 40 }), count);
      expect(migrated).toMatchObject({ starterIndex: 0, moves: 3, solvedInMoves: null });
      expect(parsePeakList(migrated.text!)).toEqual(puzzle);
    }
  });

  it("starts fresh when there is no usable target", async () => {
    const fresh = { moves: 0, solvedInMoves: null, givenUp: false };
    expect(await migrateLegacyProgress(save({ moves: 5, starterIndex: 3 }), count)).toEqual({ starterIndex: 3, ...fresh });
    const broken = { kind: "code", spectra: [{ nucleus: "1H", peaks: [] }], salt: "x", hashes: { smiles: "bad" } } as never;
    expect(await migrateLegacyProgress(save({ puzzle: broken, moves: 5 }), count)).toEqual({ starterIndex: 0, ...fresh });
    expect(await migrateLegacyProgress(save({ puzzle: { kind: "code", spectra: "x" } as never }), count))
      .toEqual({ starterIndex: 0, ...fresh });
  });
});
