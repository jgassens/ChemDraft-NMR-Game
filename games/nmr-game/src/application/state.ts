/** Game state kept in plugin storage (a single JSON value). */
import type { PluginStorage } from "@chemdraft/plugin-api";

import type { Puzzle } from "../domain/puzzle";
import type { PredictorChoice } from "./predictor";

export const GAME_STATE_KEY = "game.state.v1";

export const INTRO_KEY = "game.intro.v1";

/** Whether the one-time "How to play" card was dismissed. Never throws; unreadable storage means "not seen". */
export async function readIntroSeen(storage: PluginStorage | undefined): Promise<boolean> {
  if (!storage) return false;
  try {
    const stored = await storage.get<{ introSeen?: boolean }>(INTRO_KEY);
    return stored?.introSeen === true;
  } catch {
    return false;
  }
}

/** Remember (or clear) the flag. Never throws; returns false when storage could not take it. */
export async function writeIntroSeen(storage: PluginStorage | undefined, seen: boolean): Promise<boolean> {
  if (!storage) return false;
  try {
    if (seen) await storage.set(INTRO_KEY, { introSeen: true });
    else await storage.delete(INTRO_KEY);
    return true;
  } catch {
    return false;
  }
}

export const PREDICTOR_CHOICE_KEY = "game.predictor.v1";

/** Holder for the choice when the host provides no plugin storage (or storage fails). */
export interface MemoryChoiceHolder {
  choice?: PredictorChoice;
}

function isChoice(value: unknown): value is PredictorChoice {
  return value === "model" || value === "lookup";
}

/**
 * The student's predictor choice, or undefined before they chose. Never throws; unreadable storage
 * falls back to what this session holds in memory.
 */
export async function readPredictorChoice(
  storage: PluginStorage | undefined,
  memory: MemoryChoiceHolder
): Promise<PredictorChoice | undefined> {
  if (storage) {
    try {
      const stored = await storage.get<{ choice?: unknown }>(PREDICTOR_CHOICE_KEY);
      if (isChoice(stored?.choice)) return stored.choice;
      if (stored === undefined || stored === null) return memory.choice;
      return undefined;
    } catch {
      return memory.choice;
    }
  }
  return memory.choice;
}

/** Remember the choice (in memory always, in storage when it takes it). Never throws. */
export async function writePredictorChoice(
  storage: PluginStorage | undefined,
  memory: MemoryChoiceHolder,
  choice: PredictorChoice
): Promise<boolean> {
  memory.choice = choice;
  if (!storage) return false;
  try {
    await storage.set(PREDICTOR_CHOICE_KEY, { choice });
    return true;
  } catch {
    return false;
  }
}

export interface GameState {
  puzzle?: Puzzle;
  /** Plays that scored a drawn molecule since the puzzle was loaded. */
  moves: number;
  /** Move count at which a code puzzle was first solved. */
  solvedInMoves?: number;
  /** The student pressed "Give up". */
  hintShown: boolean;
  /** Index of the starter puzzle last loaded, -1 before the first. */
  starterIndex: number;
}

export function initialGameState(): GameState {
  return { moves: 0, hintShown: false, starterIndex: -1 };
}

/** Holder for state when the host provides no plugin storage. */
export interface MemoryStateHolder {
  state?: GameState;
}

/** Storage-backed state, with an in-memory fallback for hosts without storage. */
export class GameStateStore {
  constructor(
    private readonly storage: PluginStorage | undefined,
    private readonly memory: MemoryStateHolder
  ) {}

  async load(): Promise<GameState> {
    let stored: GameState | undefined = this.memory.state;
    if (this.storage) {
      try {
        stored = await this.storage.get<GameState>(GAME_STATE_KEY);
      } catch {
        // Storage failed: carry on with what this session holds in memory.
      }
    }
    if (!stored || typeof stored !== "object") return initialGameState();
    return { ...initialGameState(), ...stored };
  }

  async save(state: GameState): Promise<void> {
    this.memory.state = state;
    if (this.storage) {
      try {
        await this.storage.set(GAME_STATE_KEY, state);
      } catch {
        // Storage failed: the in-memory copy keeps the game going.
      }
    }
  }

  /** A freshly loaded puzzle: moves reset, hint hidden. */
  async startPuzzle(puzzle: Puzzle, starterIndex?: number): Promise<GameState> {
    const previous = await this.load();
    const next: GameState = {
      puzzle,
      moves: 0,
      hintShown: false,
      starterIndex: starterIndex ?? previous.starterIndex
    };
    await this.save(next);
    return next;
  }
}
