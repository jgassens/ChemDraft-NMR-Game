import * as OCL from "openchemlib";
import { describe, expect, it, vi } from "vitest";

import type { NmrPredictionResult, NmrResonance } from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";

import source from "../../scripts/starter-molecules.json";
import {
  DIASTEREOTOPIC_SPLIT_FLAG,
  DIASTEREOTOPIC_SPLIT_WARNING_CODE,
  findDiastereotopicSites,
  PREDICTOR_DIASTEREOTOPIC_WARNING_CODE,
  SPLIT_GAP_PPM,
  SPLIT_J_HZ,
  withDiastereotopicSplit
} from "../application/diastereotopicSplit";
import { DIASTEREOTOPIC_SPLIT_NOTE } from "../domain/spectrum";
import {
  decodePuzzleCode, encodePuzzleCode, getStarterPuzzle, hashOclIdCode, listLevels, matchesHashes, oclIdCode,
  oclMirrorIdCode, puzzlesInLevel, racemicAnswerIdCode, roundSpectrum, STARTER_PUZZLES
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
      { ppm: 1.52, nH: 1, multiplicity: "m", jHz: [14, 7], estimated: true, estimate: true, diastereotopic: true, splitMeanPpm: 1.42, note: DIASTEREOTOPIC_SPLIT_NOTE },
      { ppm: 1.32, nH: 1, multiplicity: "m", jHz: [14, 7], estimated: true, estimate: true, diastereotopic: true, splitMeanPpm: 1.42, note: DIASTEREOTOPIC_SPLIT_NOTE }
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
        const identity = { oclIdCode: oclIdCode(smiles(value)), oclMirrorIdCode: oclMirrorIdCode(smiles(value)) };
        expect(await matchesHashes(puzzle.salt!, puzzle.hashes!, identity), `${entry.name} ${value}`).toBe(true);
      }
      const other = "CCCCO";
      expect(await matchesHashes(puzzle.salt!, puzzle.hashes!, {
        oclIdCode: oclIdCode(smiles(other)), oclMirrorIdCode: oclMirrorIdCode(smiles(other))
      })).toBe(false);
    }
  });

  it("gives a racemic hash only to an answer whose undrawn configuration names one enantiomer pair", async () => {
    for (let index = 0; index < 32; index++) {
      expect((await decodePuzzleCode(STARTER_PUZZLES.codes[index])).hashes?.racemic).toBeUndefined();
    }
    const pair = [oclIdCode(smiles("CC[C@H](C)O")), oclIdCode(smiles("CC[C@@H](C)O"))].sort();
    expect(racemicAnswerIdCode(smiles("CCC(C)O"))).toBe(pair[0]);
    expect(racemicAnswerIdCode(smiles("CC[C@H](C)O"))).toBeUndefined(); // one enantiomer given
    expect(racemicAnswerIdCode(smiles("CC(O)C(C)O"))).toBeUndefined(); // meso or dl: diastereomers
    expect(racemicAnswerIdCode(smiles("C[C@H](O)C(C)O"))).toBeUndefined(); // the undrawn centre gives diastereomers
    expect(racemicAnswerIdCode(smiles("CC=CC(C)O"))).toBeUndefined(); // undrawn E/Z
    expect(racemicAnswerIdCode(smiles("CC(O)C1CCC(C)CC1"))).toBeUndefined(); // ring cis/trans undrawn
    expect(racemicAnswerIdCode(smiles("CCO"))).toBeUndefined();
    // A drawn E double bond or ring configuration is kept: the undrawn centre still names one pair.
    expect(racemicAnswerIdCode(smiles("C/C=C/C(C)O"))).toBe(
      [oclIdCode(smiles("C/C=C/[C@H](C)O")), oclIdCode(smiles("C/C=C/[C@@H](C)O"))].sort()[0]
    );
    expect(racemicAnswerIdCode(smiles("CC(O)[C@H]1CC[C@H](C)CC1"))).toBeDefined();
  });

  it("solves any code with the drawn answer's enantiomer, never with another diastereomer", async () => {
    const salt = "teacher";
    const hashes = { ocl: await hashOclIdCode(salt, oclIdCode(smiles("CC[C@H](C)O"))) };
    const identity = (value: string) => ({ oclIdCode: oclIdCode(smiles(value)), oclMirrorIdCode: oclMirrorIdCode(smiles(value)) });
    expect(await matchesHashes(salt, hashes, identity("CC[C@@H](C)O"))).toBe(true);
    expect(await matchesHashes(salt, hashes, identity("CC[C@H](C)O"))).toBe(true);
    // A racemic drawing is not the single enantiomer the code names.
    expect(await matchesHashes(salt, hashes, identity("CCC(C)O"))).toBe(false);
  });
});

/** A fake ¹H result with one resonance per proton-bearing heavy atom group, as the predictor builds them. */
function resonanceOn(id: string, atoms: number[], deltaPpm: number, hPerAtom: number): NmrResonance {
  return {
    ...resonance(id, atoms[0], deltaPpm, hPerAtom * atoms.length, [[7, 1]]),
    atomRefs: atoms.map(atom => ({ sourceAtomIndex: atom, element: "H", equivalentCount: hPerAtom }))
  };
}

const couplingsOf = (item: NmrResonance) =>
  item.multiplet?.couplings.map(({ jHz, partnerCount, toAtomIndex }) => [jHz, partnerCount, toAtomIndex]);

describe("diastereotopic split: atom order, fragments and isotopes", () => {
  /** The split sites as kind and gap only, sorted: independent of how the atoms are numbered. */
  const shape = (value: string) => splitCarbons(value).map(({ kind, gapPpm }) => `${kind}:${gapPpm}`).sort();

  it.each([
    ["2,4-pentanediol, undrawn", ["CC(O)CC(O)C", "CC(O)CC(C)O", "OC(C)CC(C)O", "C(C(C)O)C(C)O"], []],
    ["2-butanol, undrawn", ["CCC(C)O", "OC(C)CC", "C(C)(O)CC", "C(CC)(C)O"], ["sp3:0.2"]],
    ["1-penten-3-ol, undrawn", ["C=CC(O)CC", "CCC(O)C=C", "OC(CC)C=C"], ["alkene:0.15", "sp3:0.2"]]
  ])("gives the same sites for %s in every atom order", (_name, orders, expected) => {
    for (const value of orders) expect(shape(value), value).toEqual(expected);
  });

  it("splits 2,4-pentanediol's CH2 only where the drawn diastereomer makes it diastereotopic", () => {
    // meso: the C3 hydrogens lie on either side of the mirror plane (diastereotopic); dl: a C2 axis swaps them.
    for (const meso of ["C[C@H](O)C[C@@H](C)O", "O[C@@H](C)C[C@@H](C)O"]) expect(shape(meso), meso).toEqual(["sp3:0.2"]);
    for (const dl of ["C[C@H](O)C[C@H](C)O", "C[C@@H](O)C[C@@H](C)O", "O[C@@H](C)C[C@H](C)O"]) expect(shape(dl), dl).toEqual([]);
  });

  it("gives the same split peaks for every atom order of the same molecule", () => {
    const peaksFor = (value: string) => {
      const molecule = OCL.Molecule.fromSmiles(value);
      const resonances: NmrResonance[] = [];
      for (let atom = 0; atom < molecule.getAtoms(); atom++) {
        const count = molecule.getAllHydrogens(atom);
        const ppm = { 1: 3.7, 2: 1.5, 3: 0.9 }[count];
        if (ppm !== undefined && molecule.getAtomicNo(atom) === 6) resonances.push(resonanceOn(`h-${atom}`, [atom], ppm, count));
      }
      const [spectrum] = predictionToSpectra(withDiastereotopicSplit(result(resonances), smiles(value)), ["1H"]);
      return spectrum.peaks.map(({ ppm, nH, multiplicity, jHz }) => [ppm, nH, multiplicity, jHz]);
    };
    for (const orders of [["CC(O)CC(O)C", "CC(O)CC(C)O", "OC(C)CC(C)O"], ["CCC(C)O", "OC(C)CC", "C(CC)(C)O"]]) {
      const expected = peaksFor(orders[0]);
      for (const value of orders.slice(1)) expect(peaksFor(value), value).toEqual(expected);
    }
  });

  it("keeps a stereocentre in one molecule of a drawing from splitting another molecule's CH2", () => {
    expect(splitCarbons("CC[C@H](F)C.CCO")).toEqual([{ atom: 1, kind: "sp3", gapPpm: SPLIT_GAP_PPM.sp3OneBond }]);
    expect(splitCarbons("CCO.CC[C@H](F)C")).toEqual([{ atom: 4, kind: "sp3", gapPpm: SPLIT_GAP_PPM.sp3OneBond }]);
    const raw = result([resonanceOn("h-1", [1], 1.5, 2), resonanceOn("h-6", [6], 3.6, 2)]);
    const split = withDiastereotopicSplit(raw, smiles("CC[C@H](F)C.CCO"));
    expect(split.resonances.map(item => item.id)).toEqual(["h-1-a", "h-1-b", "h-6"]);
  });

  it("reuses the pinned predictor's component-local analysis instead of repeating it on a long chain", () => {
    const chain = smiles("C".repeat(110));
    const ids = vi.spyOn(OCL.Molecule.prototype, "getDiastereotopicAtomIDs");
    try {
      const raw = result([resonanceOn("h-1", [1], 1.25, 2)]);
      const started = performance.now();
      expect(withDiastereotopicSplit(raw, chain, { fromPinnedPredictor: true })).toBe(raw);
      expect(performance.now() - started).toBeLessThan(1000);
      expect(ids).not.toHaveBeenCalled();
      // With the predictor's disclosure the listed site splits, still without a second analysis.
      const disclosed = { ...raw, warnings: [{ code: PREDICTOR_DIASTEREOTOPIC_WARNING_CODE, severity: "info" as const, message: "1 methylene site(s) …", atomIndices: [1] }] };
      expect(withDiastereotopicSplit(disclosed, chain, { fromPinnedPredictor: true }).resonances.map(item => item.id)).toEqual(["h-1-a", "h-1-b"]);
      expect(ids).not.toHaveBeenCalled();
    } finally {
      ids.mockRestore();
    }
  });

  it("does its own analysis where the predictor's list could be wrong: undrawn configuration or [1H]", () => {
    // The predictor's list says the ethanol CH2 is diastereotopic (as an isotope-labelled [1H] makes it look).
    const disclosed = (atoms: number[]) => ({
      ...result([resonanceOn("h-1", [1], 3.6, 2)]),
      warnings: [{ code: PREDICTOR_DIASTEREOTOPIC_WARNING_CODE, severity: "info" as const, message: "1 methylene site(s) …", atomIndices: atoms }]
    });
    expect(withDiastereotopicSplit(disclosed([1]), smiles("[1H]C(C)O"), { fromPinnedPredictor: true }).resonances.map(item => item.id)).toEqual(["h-1"]);
  });

  it("treats explicit [1H] as ordinary hydrogen", () => {
    expect(splitCarbons("[1H]C(C)O")).toEqual([]);
    expect(splitCarbons("C([1H])(C)O")).toEqual([]);
    expect(splitCarbons("CC([1H])C(C)O").map(site => site.kind)).toEqual(["sp3"]);
    expect(splitCarbons("CC([2H])C(C)O")).toEqual([]); // CHD: not a CH2
  });
});

describe("diastereotopic split: couplings", () => {
  it("couples a split ring CH2 hydrogen to the now-distinct hydrogen of its equivalent neighbour (methylcyclopropane)", () => {
    expect(splitCarbons("CC1CC1").map(site => site.atom)).toEqual([2, 3]);
    const raw = result([
      resonanceOn("h-0", [0], 1.05, 3), resonanceOn("h-1", [1], 0.65, 1), resonanceOn("h-2", [2, 3], 0.3, 2)
    ]);
    const pair = withDiastereotopicSplit(raw, smiles("CC1CC1")).resonances.filter(item => item.flags.includes(DIASTEREOTOPIC_SPLIT_FLAG));
    expect(pair).toHaveLength(2);
    for (const item of pair) {
      // Geminal partner, the CH, and the other-half H on the other ring CH2 (its same-half H is equivalent).
      expect(item.multiplet?.label).toBe("dt");
      expect(item.multiplet?.couplings.map(({ jHz, partnerCount }) => [jHz, partnerCount])).toEqual([[SPLIT_J_HZ.geminalSp3, 1], [7, 2]]);
    }
  });

  it("keeps 2-butanol's split CH2 coupled to the CH3 and the CH, and the CH multiplet unchanged", () => {
    const raw = result([
      resonanceOn("h-0", [0], 0.95, 3), resonanceOn("h-1", [1], 1.42, 2), resonanceOn("h-2", [2], 3.64, 1), resonanceOn("h-3", [3], 1.15, 3)
    ]);
    const split = withDiastereotopicSplit(raw, smiles("CCC(C)O"));
    for (const item of split.resonances.filter(entry => entry.flags.includes(DIASTEREOTOPIC_SPLIT_FLAG))) {
      expect(item.multiplet?.label).toBe("m");
      expect(couplingsOf(item)).toEqual([[14, 1, 1], [7, 4, 0]]);
    }
    expect(split.resonances.find(item => item.id === "h-2")).toEqual(raw.resonances[2]);
  });

  it("points each coupling at its partner carbon (propene)", () => {
    const raw = result([resonanceOn("h-0", [0], 5.1, 2), resonanceOn("h-1", [1], 5.77, 1), resonanceOn("h-2", [2], 1.67, 3)]);
    const [a, b, vinyl] = withDiastereotopicSplit(raw, smiles("C=CC")).resonances;
    expect(couplingsOf(vinyl)).toEqual([[17, 1, 0], [10, 1, 0], [7, 3, 2]]);
    expect(couplingsOf(a)).toEqual([[17, 1, 1], [1.5, 1, 0]]);
    expect(couplingsOf(b)).toEqual([[10, 1, 1], [1.5, 1, 0]]);
  });
});

describe("diastereotopic split: the predictor's own disclosure", () => {
  const disclosure = (atoms: number[]) => ({
    code: PREDICTOR_DIASTEREOTOPIC_WARNING_CODE,
    severity: "info" as const,
    message: `${atoms.length} methylene site(s) have distinct OpenChemLib diastereotopic hydrogen IDs; when predicted, this model reports one carbon-hosted shift per site and does not predict separate diastereotopic values.`,
    atomIndices: atoms,
    details: { methyleneSiteCount: atoms.length }
  });

  it("drops the predictor's warning for the sites the game split, and keeps it where it did not split", () => {
    const raw = { ...result([resonanceOn("h-1", [1], 1.42, 2), resonanceOn("h-2", [2], 3.64, 1)]), warnings: [disclosure([1])] };
    expect(withDiastereotopicSplit(raw, smiles("CCC(C)O")).warnings.map(warning => warning.code)).toEqual([DIASTEREOTOPIC_SPLIT_WARNING_CODE]);

    // 2-hexanol, with C3 and C4 split but the C5 resonance not given to the split (it covers a CH3 too).
    const partial = {
      ...result([resonanceOn("h-3", [3], 1.45, 2), resonanceOn("h-4", [4], 1.35, 2), resonanceOn("h-5", [5, 6], 1.3, 2)]),
      warnings: [disclosure([3, 4, 5])]
    };
    const kept = withDiastereotopicSplit(partial, smiles("CC(O)CCCC")).warnings.find(warning => warning.code === PREDICTOR_DIASTEREOTOPIC_WARNING_CODE);
    expect(kept).toMatchObject({ atomIndices: [5], details: { methyleneSiteCount: 1 } });
    expect(kept?.message.startsWith("1 methylene site(s)")).toBe(true);

    // Nothing split: the predictor's warning stays as it was.
    const none = { ...result([resonanceOn("h-5", [5, 6], 1.3, 2)]), warnings: [disclosure([5])] };
    expect(withDiastereotopicSplit(none, smiles("CC(O)CCCC")).warnings).toEqual([disclosure([5])]);
  });
});

describe("diastereotopic split: stored shifts", () => {
  it("stores a split pair so that it keeps the rounded predicted mean (1-penten-3-ol =CH2)", async () => {
    const raw = result([resonanceOn("h-0", [0], 5.16, 2), resonanceOn("h-1", [1], 5.86, 1), resonanceOn("h-4", [4], 1.55, 2)]);
    const spectra = predictionToSpectra(withDiastereotopicSplit(raw, smiles("C=CC(O)CC")), ["1H"]);
    const vinyl = roundSpectrum(spectra[0]).peaks.filter(peak => peak.diastereotopic && peak.ppm > 5);
    expect(vinyl.map(peak => peak.ppm)).toEqual([5.24, 5.08]);
    expect((vinyl[0].ppm + vinyl[1].ppm) / 2).toBeCloseTo(5.16, 10);
    const decoded = await decodePuzzleCode(await encodePuzzleCode({ spectra, salt: "s", hashes: {}, predictor: "gnn-0.4.0" }));
    expect(decoded.spectra[0].peaks.filter(peak => peak.diastereotopic && peak.ppm > 5).map(peak => peak.ppm)).toEqual([5.24, 5.08]);
    expect(decoded.spectra[0].peaks.every(peak => peak.splitMeanPpm === undefined)).toBe(true);
  });

  it("rounds a split peak without its pair mean, and every other peak, exactly as before", () => {
    const spectrum = { nucleus: "1H" as const, peaks: [
      { ppm: 5.235, nH: 1, diastereotopic: true }, { ppm: 1.235, nH: 3 }, { ppm: 1.234999, nH: 2 }
    ] };
    expect(roundSpectrum(spectrum).peaks.map(peak => peak.ppm)).toEqual([5.24, 1.24, 1.23]);
  });
});
