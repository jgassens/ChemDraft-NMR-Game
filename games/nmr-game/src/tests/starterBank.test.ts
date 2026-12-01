import { describe, expect, it } from "vitest";

import source from "../../scripts/starter-molecules.json";
import {
  createReplayOrder, decodePuzzleCode, getStarterPuzzle, listLevels, matchesHashes, oclIdCode,
  predictionInputIdCode, puzzlesInLevel, STARTER_PUZZLES
} from "../index";
import { base64UrlDecode } from "../puzzles/encoding";

const originalNames = [
  "Acetone", "Ethanol", "2-Propanol", "Diethyl ether", "2-Butanone", "Ethyl acetate", "Propanoic acid", "Toluene"
];

describe("starter problem bank", () => {
  it("groups all puzzles into five difficulty levels and preserves the original flat indices", () => {
    expect(listLevels().map(level => level.levelName)).toEqual([
      "One or two signals", "Ethyl and isopropyl patterns", "Carbonyl compounds", "Aromatic rings",
      "Stereocentres and diastereotopic CH2"
    ]);
    const levels = listLevels().map(({ level }) => puzzlesInLevel(level));
    for (const puzzles of levels) {
      expect(puzzles.length).toBeGreaterThanOrEqual(8);
      expect(puzzles.length).toBeLessThanOrEqual(10);
    }
    const flat = levels.flat().sort((a, b) => a.index - b.index);
    expect(flat.map(puzzle => puzzle.code)).toEqual(STARTER_PUZZLES.codes);
    expect(flat.slice(0, originalNames.length).map(puzzle => puzzle.name)).toEqual(originalNames);
    expect(levels[0].map(puzzle => puzzle.name)).toContain("1,2-Dichloroethane");
    expect(levels[1].map(puzzle => puzzle.name)).toContain("2-Bromopropane");
    expect(levels[2].map(puzzle => puzzle.name)).toEqual(expect.arrayContaining([
      "Methyl propanoate", "Isobutyraldehyde", "Ethyl propanoate"
    ]));
    expect(levels[4].map(puzzle => puzzle.name)).toEqual(expect.arrayContaining(["2-Butanol", "1-Penten-3-ol"]));
    expect(puzzlesInLevel(0)).toEqual([]);
  });

  it("loads each code with metadata and matches the salted hash of its specific answer", async () => {
    const seenIds = new Set();
    const seenSalts = new Set();
    for (const [index, { smiles, name, level }] of source.molecules.entries()) {
      const code = STARTER_PUZZLES.codes[index];
      const puzzle = await getStarterPuzzle(index);
      const id = oclIdCode({ format: "smiles", value: smiles });
      expect(puzzle).toMatchObject({
        name, level, levelName: listLevels()[level - 1].levelName, predictor: "gnn-0.4.0"
      });
      const identity = { oclIdCode: id, predictionInputIdCode: predictionInputIdCode({ format: "smiles", value: smiles }) };
      expect(await matchesHashes(puzzle!.salt!, puzzle!.hashes!, identity), name).toBe(true);
      expect(seenIds.has(id)).toBe(false);
      expect(seenSalts.has(puzzle?.salt)).toBe(false);
      seenIds.add(id);
      seenSalts.add(puzzle?.salt);
      const decoded = await decodePuzzleCode(code);
      expect(decoded.name).toBeUndefined();
      expect(decoded.level).toBeUndefined();
      expect(decoded.levelName).toBeUndefined();
      const json = base64UrlDecode(code.slice(4))!;
      expect(json).not.toContain(smiles);
      expect(json).not.toContain(name);
      expect(json).not.toContain(id);
    }
    expect(await getStarterPuzzle(-1)).toBeUndefined();
  });

  it("keeps seeded replays stable and restores the saved order without reshuffling", () => {
    for (const { level } of listLevels()) {
      const indices = puzzlesInLevel(level).map(puzzle => puzzle.index);
      const order = createReplayOrder(level, 1234);
      expect([...order].sort((a, b) => a - b)).toEqual(indices);
      expect(createReplayOrder(level, 1234)).toEqual(order);
      expect(createReplayOrder(level, 4321)).not.toEqual(order);
      expect(createReplayOrder(level, 4321, JSON.parse(JSON.stringify(order)))).toEqual(order);
      expect(createReplayOrder(level, 1234, indices.map(() => indices[0]))).toEqual(order);
    }
  });
});
