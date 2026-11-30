import {
  decodePuzzleCode, encodePuzzleCode, LEGACY_CODE_PREDICTOR, STARTER_PUZZLES,
  type Puzzle, type Spectrum
} from "@nmr-game/core";

export const STORAGE_KEYS = {
  progress: "spectrumMatch.progress.v1",
  intro: "spectrumMatch.intro.v1"
} as const;

/**
 * The ChemDraft plugin build of the game kept one JSON object in this localStorage key (the host's
 * browser plugin storage for org.chemdraft.nmr.game). It is read once, only while no
 * spectrumMatch progress exists, and never written.
 */
export const LEGACY_PLUGIN_STORAGE_KEY = "chemdraft.pluginStorage.org.chemdraft.nmr.game";
const LEGACY_STATE_KEY = "game.state.v1";
const LEGACY_INTRO_KEY = "game.intro.v1";

export type StorageProvider = () => Pick<Storage, "getItem" | "setItem"> | undefined;

export function readGameValue(storage: StorageProvider, key: string): unknown {
  try {
    const value = storage()?.getItem(key);
    return value == null ? undefined : JSON.parse(value);
  } catch {
    return undefined;
  }
}

export function writeGameValue(storage: StorageProvider, key: string, value: unknown): void {
  try {
    storage()?.setItem(key, JSON.stringify(value));
  } catch {
    // The controller keeps the running game's state in memory.
  }
}

/** The plugin build's saved state, as far as it can be read. */
export interface LegacySave {
  /** The last target the plugin loaded, as the plugin stored it (already decoded). */
  puzzle?: Puzzle;
  moves: number;
  solvedInMoves: number | null;
  givenUp: boolean;
  /** The plugin's starter index, -1 before the first. */
  starterIndex: number;
  introSeen: boolean;
}

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** Read the plugin build's save. Undefined when there is none or it is not an object. */
export function readLegacySave(storage: StorageProvider): LegacySave | undefined {
  const blob = readGameValue(storage, LEGACY_PLUGIN_STORAGE_KEY);
  if (!blob || typeof blob !== "object" || Array.isArray(blob)) return undefined;
  const values = blob as Record<string, unknown>;
  const state = values[LEGACY_STATE_KEY] && typeof values[LEGACY_STATE_KEY] === "object"
    ? values[LEGACY_STATE_KEY] as Record<string, unknown> : {};
  const intro = values[LEGACY_INTRO_KEY] as { introSeen?: unknown } | undefined;
  const moves = isCount(state.moves) ? state.moves : 0;
  const solved = state.solvedInMoves;
  const puzzle = state.puzzle && typeof state.puzzle === "object" ? state.puzzle as Puzzle : undefined;
  return {
    puzzle,
    moves,
    solvedInMoves: isCount(solved) && solved > 0 && solved <= moves ? solved : null,
    givenUp: state.hintShown === true,
    starterIndex: Number.isSafeInteger(state.starterIndex) ? state.starterIndex as number : -1,
    introSeen: intro?.introSeen === true
  };
}

/** Progress recovered from the plugin build: a bundled starter, or the raw text of a pasted target. */
export interface MigratedProgress {
  starterIndex: number;
  text?: string;
  moves: number;
  solvedInMoves: number | null;
  givenUp: boolean;
}

function isSpectra(value: unknown): value is Spectrum[] {
  return Array.isArray(value) && value.length > 0 && value.every(spectrum =>
    spectrum && typeof spectrum === "object" && (spectrum.nucleus === "1H" || spectrum.nucleus === "13C") &&
    Array.isArray(spectrum.peaks));
}

/** The peak-list text that parsePeakList reads back into the same measured target. */
function peakListText(spectra: readonly Spectrum[]): string | undefined {
  if (spectra.length !== 1) return undefined;
  const [{ nucleus, peaks }] = spectra;
  const lines = peaks.map(peak => nucleus === "13C"
    ? [peak.ppm, ...(peak.nC === undefined ? [] : [peak.nC])].join(", ")
    : [peak.ppm, peak.multiplicity, peak.nH, ...(peak.jHz ?? [])].join(", "));
  return [...(nucleus === "13C" ? ["13C"] : []), ...lines].join("\n");
}

/** Find the bundled starter that is the same puzzle: same salt and same answer hashes. */
async function bundledMatch(puzzle: Puzzle): Promise<number | undefined> {
  if (typeof puzzle.salt !== "string" || !puzzle.hashes) return undefined;
  for (const [index, code] of STARTER_PUZZLES.codes.entries()) {
    try {
      const starter = await decodePuzzleCode(code);
      if (starter.salt === puzzle.salt && starter.hashes?.smiles === puzzle.hashes.smiles &&
          starter.hashes?.ocl === puzzle.hashes.ocl) return index;
    } catch {
      // A bundled code that does not decode cannot match.
    }
  }
  return undefined;
}

/**
 * Convert the plugin build's progress. A target that is a bundled starter (same salt and answer hashes,
 * even if the bundled spectrum was regenerated since) continues as that starter with its move counts.
 * Any other target becomes the raw text the controller revalidates on restore: a puzzle code re-encoded
 * from the stored target, spectra, salt, hashes, formula and predictor unchanged, or a peak list. Nothing
 * is computed from a structure. A target that cannot be carried over starts the starter list fresh.
 */
export async function migrateLegacyProgress(save: LegacySave, starterCount: number): Promise<MigratedProgress> {
  const resume = save.starterIndex >= 0 && save.starterIndex < starterCount ? save.starterIndex : 0;
  const counts = { moves: save.moves, solvedInMoves: save.solvedInMoves, givenUp: save.givenUp };
  const fresh: MigratedProgress = { starterIndex: resume, moves: 0, solvedInMoves: null, givenUp: false };
  const { puzzle } = save;
  if (!puzzle || !isSpectra(puzzle.spectra)) return fresh;
  try {
    if (puzzle.kind === "code") {
      const starter = await bundledMatch(puzzle);
      if (starter !== undefined && starter < starterCount) return { starterIndex: starter, ...counts };
      if (typeof puzzle.salt !== "string" || !puzzle.hashes) return fresh;
      const text = await encodePuzzleCode({
        spectra: puzzle.spectra, salt: puzzle.salt, hashes: puzzle.hashes, formula: puzzle.formula,
        // The Puzzle contract: a stored code puzzle without a predictor id predates SM4 (hose-0.2.0).
        predictor: puzzle.predictor ?? LEGACY_CODE_PREDICTOR
      });
      return { starterIndex: resume, text, ...counts };
    }
    if (puzzle.kind === "measured") {
      const text = peakListText(puzzle.spectra);
      // A measured target has no answer, so a stored solve count cannot belong to it.
      return text ? { starterIndex: resume, text, ...counts, solvedInMoves: null } : fresh;
    }
  } catch {
    // An unreadable stored target starts fresh.
  }
  return fresh;
}
