import * as OCL from "openchemlib";
import { describe, expect, it } from "vitest";

import type { NmrPredictionResult, NmrResonance } from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";

import source from "../../scripts/starter-molecules.json";
import {
  DIASTEREOTOPIC_SPLIT_FLAG,
  DIASTEREOTOPIC_SPLIT_WARNING_CODE,
  findDiastereotopicSites,
  SPLIT_GAP_PPM,
  SPLIT_J_HZ,
  withDiastereotopicSplit
} from "../application/diastereotopicSplit";
import { DIASTEREOTOPIC_SPLIT_NOTE } from "../domain/spectrum";
import {
  decodePuzzleCode, encodePuzzleCode, getStarterPuzzle, hashOclIdCode, listLevels, matchesHashes, oclIdCode,
  oclStereoFreeIdCode, puzzlesInLevel, racemicAnswerIdCode, roundSpectrum, STARTER_PUZZLES
} from "../index";
import { base64UrlDecode } from "../puzzles/encoding";
import { predictionToSpectra } from "../puzzles/fromPrediction";
import { CODE_TOLERANCES, scoreSpectra } from "../scoring";

const smiles = (value: string) => ({ format: "smiles", value } as const);

/** The carbons whose CH2 is split, with each site's kind and gap. */
function splitCarbons(value: string) {
  return [...findDiastereotopicSites(smiles(value)).values()].map(({ atom, kind, gapPpm }) => ({ atom, kind, gapPpm }));
}

describe("diastereotopic CH2 detection", () => {
  it.each([
    ["2-butanol C3", "CCC(C)O", [{ atom: 1, kind: "sp3", gapPpm: SPLIT_GAP_PPM.sp3OneBond }]],
    ["2-chlorobutane C3", "CCC(C)Cl", [{ atom: 1, kind: "sp3", gapPpm: SPLIT_GAP_PPM.sp3OneBond }]],
    ["2-methyl-1-butanol, both CH2", "CCC(C)CO", [
      { atom: 1, kind: "sp3", gapPpm: SPLIT_GAP_PPM.sp3OneBond },
      { atom: 4, kind: "sp3", gapPpm: SPLIT_GAP_PPM.sp3OneBond }
    ]],
    ["1-phenyl-2-propanol benzylic CH2", "CC(O)Cc1ccccc1", [{ atom: 3, kind: "sp3", gapPpm: SPLIT_GAP_PPM.sp3OneBond }]],
    ["1-penten-3-ol =CH2 and CH2", "C=CC(O)CC", [
      { atom: 0, kind: "alkene", gapPpm: SPLIT_GAP_PPM.terminalAlkene },
      { atom: 4, kind: "sp3", gapPpm: SPLIT_GAP_PPM.sp3OneBond }
    ]],
    ["propene =CH2", "C=CC", [{ atom: 0, kind: "alkene", gapPpm: SPLIT_GAP_PPM.terminalAlkene }]]
  ])("splits %s", (_name, value, expected) => {
    expect(splitCarbons(value)).toEqual(expected);
  });

  it.each([
    ["ethanol", "CCO"],
    ["diethyl ether", "CCOCC"],
    ["ethyl acetate", "CCOC(C)=O"],
    ["propanoic acid", "CCC(=O)O"],
    ["ethylbenzene", "CCc1ccccc1"],
    ["2-methylpropene", "C=C(C)C"],
    ["1-chloropropane", "CCCCl"],
    ["cyclohexane", "C1CCCCC1"],
    ["ethene", "C=C"]
  ])("leaves the enantiotopic or homotopic CH2 of %s alone", (_name, value) => {
    expect(splitCarbons(value)).toEqual([]);
  });

  it("counts an undrawn stereocentre exactly like a drawn one, in either configuration", () => {
    expect(splitCarbons("CC[C@@H](C)O")).toEqual(splitCarbons("CCC(C)O"));
    expect(splitCarbons("CC[C@H](C)O")).toEqual(splitCarbons("CCC(C)O"));
  });

  it("finds the same sites in a molfile drawn without wedges", () => {
    const molecule = OCL.Molecule.fromSmiles("CCC(C)O");
    molecule.inventCoordinates();
    const molfile = { format: "molfile-v2000", value: molecule.toMolfile() } as const;
    expect([...findDiastereotopicSites(molfile).keys()]).toEqual([1]);
  });

  it("takes the gap from the documented table by distance to the nearest stereocentre", () => {
    // 2-hexanol: C3 one bond, C4 two bonds, C5 three bonds from C2.
    expect(splitCarbons("CC(O)CCCC")).toEqual([
      { atom: 3, kind: "sp3", gapPpm: SPLIT_GAP_PPM.sp3OneBond },
      { atom: 4, kind: "sp3", gapPpm: SPLIT_GAP_PPM.sp3TwoBonds },
      { atom: 5, kind: "sp3", gapPpm: SPLIT_GAP_PPM.sp3Distant }
    ]);
    // Methylcyclohexane: no stereocentre, ring stereo only.
    const ring = splitCarbons("CC1CCCCC1");
    expect(ring.length).toBeGreaterThan(0);
    expect(ring.every(site => site.gapPpm === SPLIT_GAP_PPM.sp3RingOnly)).toBe(true);
    expect(SPLIT_GAP_PPM).toEqual({ sp3OneBond: 0.2, sp3TwoBonds: 0.1, sp3Distant: 0.05, sp3RingOnly: 0.25, terminalAlkene: 0.15 });
    expect(SPLIT_J_HZ).toEqual({ geminalSp3: 14, geminalAlkene: 1.5, vinylTrans: 17, vinylCis: 10 });
  });
});

function resonance(id: string, atom: number, deltaPpm: number, nH: number, couplings: [number, number][]): NmrResonance {
  return {
    id,
    nucleus: "1H",
    source: "model",
    method: "GNN prediction",
    evidence: { method: "gnn" },
    deltaPpm,
    atomRefs: [{ sourceAtomIndex: atom, element: "H", equivalentCount: nH }],
    equivalentNuclei: nH,
    multiplet: {
      label: "m",
      couplings: couplings.map(([jHz, partnerCount]) => ({ jHz, partnerCount, kind: "vicinal" as const }))
    },
    flags: []
  };
}

function result(resonances: NmrResonance[]): NmrPredictionResult {
  return {
    schemaVersion: "1",
    sourceFingerprint: "fp",
    backend: { id: "fake", version: "0", method: "fake" },
    resonances,
    warnings: [],
    generatedAt: "1970-01-01T00:00:00.000Z"
  } as NmrPredictionResult;
}

describe("diastereotopic CH2 split", () => {
  it("splits 2-butanol's CH2 around the predicted mean with a geminal coupling, flagged as an estimate", () => {
    const raw = result([
      resonance("h-0", 0, 0.95, 3, [[7, 2]]),
      resonance("h-1", 1, 1.42, 2, [[7, 4]]),
      resonance("h-2", 2, 3.64, 1, [[7, 5]]),
      resonance("h-3", 3, 1.15, 3, [[7, 1]])
    ]);
    const split = withDiastereotopicSplit(raw, smiles("CCC(C)O"));
    const pair = split.resonances.filter(item => item.flags.includes(DIASTEREOTOPIC_SPLIT_FLAG));
    expect(pair.map(item => item.id)).toEqual(["h-1-a", "h-1-b"]);
    expect(pair.map(item => item.deltaPpm)).toEqual([1.52, 1.32]);
    expect((pair[0].deltaPpm + pair[1].deltaPpm) / 2).toBeCloseTo(1.42, 10);
    for (const item of pair) {
      expect(item.equivalentNuclei).toBe(1);
      expect(item.multiplet?.couplings.map(({ jHz, partnerCount }) => [jHz, partnerCount])).toEqual([[14, 1], [7, 4]]);
      // A d plus a quintet collapses to m, as the predictor's own builder does.
      expect(item.multiplet?.label).toBe("m");
    }
    // Every other resonance is untouched.
    expect(split.resonances.filter(item => !item.flags.includes(DIASTEREOTOPIC_SPLIT_FLAG))).toEqual(
      raw.resonances.filter(item => item.id !== "h-1")
    );
    expect(split.warnings).toEqual([
      { code: DIASTEREOTOPIC_SPLIT_WARNING_CODE, severity: "info", message: DIASTEREOTOPIC_SPLIT_NOTE }
    ]);

    const [spectrum] = predictionToSpectra(split, ["1H"]);
    const peaks = spectrum.peaks.filter(peak => peak.diastereotopic);
    expect(peaks).toEqual([
      { ppm: 1.52, nH: 1, multiplicity: "m", jHz: [14, 7], estimated: true, estimate: true, diastereotopic: true, note: DIASTEREOTOPIC_SPLIT_NOTE },
      { ppm: 1.32, nH: 1, multiplicity: "m", jHz: [14, 7], estimated: true, estimate: true, diastereotopic: true, note: DIASTEREOTOPIC_SPLIT_NOTE }
    ]);
  });

  it("gives a split =CH2 its geminal, trans and cis couplings and relabels the vinylic partner", () => {
    const raw = result([
      resonance("h-0", 0, 5.1, 2, [[7, 1]]),
      resonance("h-1", 1, 5.77, 1, [[7, 5]]),
      resonance("h-2", 2, 1.67, 3, [[7, 1]])
    ]);
    const split = withDiastereotopicSplit(raw, smiles("C=CC"));
    const [a, b, vinyl, methyl] = split.resonances;
    expect([a.deltaPpm, b.deltaPpm]).toEqual([5.175, 5.025]);
    expect(a.multiplet).toMatchObject({ label: "dd", couplings: [{ jHz: 17, partnerCount: 1 }, { jHz: 1.5, partnerCount: 1 }] });
    expect(b.multiplet).toMatchObject({ label: "dd", couplings: [{ jHz: 10, partnerCount: 1 }, { jHz: 1.5, partnerCount: 1 }] });
    expect(vinyl.multiplet).toMatchObject({
      label: "ddq", couplings: [{ jHz: 17, partnerCount: 1 }, { jHz: 10, partnerCount: 1 }, { jHz: 7, partnerCount: 3 }]
    });
    // The vinylic H keeps its own predicted shift: only its first-order couplings changed.
    expect(vinyl.deltaPpm).toBe(5.77);
    expect(vinyl.flags).toEqual([]);
    expect(methyl).toEqual(raw.resonances[2]);
  });

  it("splits a pair of equivalent CH2 carbons into two peaks of one H per carbon", () => {
    const raw = result([
      { ...resonance("h-1", 1, 1.54, 2, [[7, 4]]), atomRefs: [
        { sourceAtomIndex: 1, element: "H", equivalentCount: 2 }, { sourceAtomIndex: 4, element: "H", equivalentCount: 2 }
      ], equivalentNuclei: 4 }
    ]);
    const split = withDiastereotopicSplit(raw, smiles("CCC(O)CC"));
    expect(split.resonances.map(item => [item.deltaPpm, item.equivalentNuclei])).toEqual([[1.565, 2], [1.515, 2]]);
  });

  it("returns the result unchanged when nothing is diastereotopic", () => {
    const raw = result([resonance("h-0", 0, 1.2, 3, [[7, 2]]), resonance("h-1", 1, 3.6, 2, [[7, 3]])]);
    expect(withDiastereotopicSplit(raw, smiles("CCO"))).toBe(raw);
  });

  it("scores a drawing with a split CH2 at 100 against its own target", async () => {
    const raw = result([
      resonance("h-0", 0, 0.95, 3, [[7, 2]]),
      resonance("h-1", 1, 1.42, 2, [[7, 4]]),
      resonance("h-2", 2, 3.64, 1, [[7, 5]]),
      resonance("h-3", 3, 1.15, 3, [[7, 1]])
    ]);
    const spectra = predictionToSpectra(withDiastereotopicSplit(raw, smiles("CCC(C)O")), ["1H"]);
    const code = await encodePuzzleCode({ spectra, salt: "s", hashes: {}, predictor: "gnn-0.4.0" });
    const target = (await decodePuzzleCode(code)).spectra;
    expect(scoreSpectra(spectra.map(roundSpectrum), target, CODE_TOLERANCES).score).toBe(100);
    // Without the split the same drawing no longer matches: the target really has two 1H peaks there.
    expect(scoreSpectra(predictionToSpectra(raw, ["1H"]).map(roundSpectrum), target, CODE_TOLERANCES).score).toBeLessThan(100);
  });
});

describe("puzzle codes with a diastereotopic split", () => {
  it("round-trips the split peaks with their estimate flag and note; other codes carry no split list", async () => {
    const spectra = [{ nucleus: "1H" as const, peaks: [
      { ppm: 1.52, nH: 1, multiplicity: "m", jHz: [14, 7], estimated: true, estimate: true, diastereotopic: true, note: DIASTEREOTOPIC_SPLIT_NOTE },
      { ppm: 0.95, nH: 3, multiplicity: "t", jHz: [7] }
    ] }];
    const code = await encodePuzzleCode({ spectra, salt: "s", hashes: {}, predictor: "gnn-0.4.0" });
    const payload = JSON.parse(base64UrlDecode(code.slice(4))!).d;
    expect(payload.t).toEqual([0]);
    expect(payload.e).toEqual({ "1H": [0] });
    const decoded = await decodePuzzleCode(code);
    expect(decoded.spectra[0].peaks).toEqual([
      { ppm: 1.52, nH: 1, multiplicity: "m", jHz: [14, 7], estimated: true, estimate: true, diastereotopic: true, note: DIASTEREOTOPIC_SPLIT_NOTE },
      { ppm: 0.95, nH: 3, multiplicity: "t", jHz: [7] }
    ]);

    const plain = await encodePuzzleCode({ spectra: [{ nucleus: "1H", peaks: [spectra[0].peaks[1]] }], salt: "s", hashes: {}, predictor: "gnn-0.4.0" });
    expect(JSON.parse(base64UrlDecode(plain.slice(4))!).d).not.toHaveProperty("t");
  });
});

describe("racemic answers", () => {
  const level = listLevels().at(-1)!;
  const entries = puzzlesInLevel(level.level);

  it("adds the stereocentre level at the end of the bank with its eight molecules", () => {
    expect(level).toEqual({ level: 5, levelName: "Stereocentres and diastereotopic CH2" });
    expect(entries.map(entry => entry.name)).toEqual([
      "2-Butanol", "2-Chlorobutane", "1-Phenylethanol", "2-Methyl-1-butanol", "1-Penten-3-ol",
      "Methyl 2-methylbutanoate", "1-Phenyl-2-propanol", "2-Phenylbutane"
    ]);
    expect(entries.map(entry => entry.index)).toEqual([32, 33, 34, 35, 36, 37, 38, 39]);
  });

  it("solves each new puzzle with no wedges or with either enantiomer, and with nothing else", async () => {
    for (const entry of entries) {
      const answer = source.molecules[entry.index].smiles;
      const puzzle = (await getStarterPuzzle(entry.index))!;
      expect(puzzle.hashes?.racemic, entry.name).toMatch(/^[0-9a-f]{64}$/);
      const molecule = OCL.Molecule.fromSmiles(answer);
      molecule.ensureHelperArrays(OCL.Molecule.cHelperParities);
      let centre = -1;
      for (let atom = 0; atom < molecule.getAtoms(); atom++) if (molecule.isAtomStereoCenter(atom)) centre = atom;
      const drawings = [answer];
      for (const parity of [OCL.Molecule.cAtomParity1, OCL.Molecule.cAtomParity2]) {
        const enantiomer = OCL.Molecule.fromSmiles(answer);
        enantiomer.ensureHelperArrays(OCL.Molecule.cHelperParities);
        enantiomer.setAtomParity(centre, parity, false);
        enantiomer.setParitiesValid(0);
        drawings.push(enantiomer.toIsomericSmiles());
      }
      expect(new Set(drawings.map(value => oclIdCode(smiles(value)))).size, entry.name).toBe(3);
      for (const value of drawings) {
        const identity = { oclIdCode: oclIdCode(smiles(value)), oclStereoFreeIdCode: oclStereoFreeIdCode(smiles(value)) };
        expect(await matchesHashes(puzzle.salt!, puzzle.hashes!, identity), `${entry.name} ${value}`).toBe(true);
      }
      const other = "CCCCO";
      expect(await matchesHashes(puzzle.salt!, puzzle.hashes!, {
        oclIdCode: oclIdCode(smiles(other)), oclStereoFreeIdCode: oclStereoFreeIdCode(smiles(other))
      })).toBe(false);
    }
  });

  it("never gives an earlier puzzle, or an answer with more than one stereo element, a racemic hash", async () => {
    for (let index = 0; index < 32; index++) {
      expect((await decodePuzzleCode(STARTER_PUZZLES.codes[index])).hashes?.racemic).toBeUndefined();
    }
    expect(racemicAnswerIdCode(smiles("CCC(C)O"))).toBe(oclStereoFreeIdCode(smiles("CC[C@H](C)O")));
    expect(racemicAnswerIdCode(smiles("CC[C@H](C)O"))).toBeUndefined(); // one enantiomer given
    expect(racemicAnswerIdCode(smiles("CC(O)C(C)O"))).toBeUndefined(); // two stereocentres
    expect(racemicAnswerIdCode(smiles("C/C=C/C(C)O"))).toBeUndefined(); // a stereo double bond too
    expect(racemicAnswerIdCode(smiles("CCO"))).toBeUndefined();
  });

  it("keeps a stereo-specific code strict: the other enantiomer does not solve it", async () => {
    const salt = "teacher";
    const hashes = { ocl: await hashOclIdCode(salt, oclIdCode(smiles("CC[C@H](C)O"))) };
    const other = smiles("CC[C@@H](C)O");
    expect(await matchesHashes(salt, hashes, { oclIdCode: oclIdCode(other), oclStereoFreeIdCode: oclStereoFreeIdCode(other) })).toBe(false);
  });
});
