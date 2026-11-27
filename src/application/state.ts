/** Game state kept in plugin storage (a single JSON value). */
import type { PluginStorage } from "@chemdraft/plugin-api";

import type { Puzzle } from "../domain/puzzle";

export const GAME_STATE_KEY = "game.state.v1";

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
    const stored = this.storage ? await this.storage.get<GameState>(GAME_STATE_KEY) : this.memory.state;
    if (!stored || typeof stored !== "object") return initialGameState();
    return { ...initialGameState(), ...stored };
  }

  async save(state: GameState): Promise<void> {
    if (this.storage) await this.storage.set(GAME_STATE_KEY, state);
    else this.memory.state = state;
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
