import type { PluginCommandHandler } from "@chemdraft/plugin-api";

import { createGameCommands, type GameServices } from "./application/game";
import { modelActivity, predictorFor } from "./application/predictor";
import {
  nmrGameDismissIntroCommandId,
  nmrGameGiveUpCommandId,
  nmrGameLoadPuzzleCommandId,
  nmrGameMakePuzzleCommandId,
  nmrGameNextPuzzleCommandId,
  nmrGamePlayCommandId,
  nmrGameRefreshCommandId,
  nmrGameShowIntroCommandId,
  nmrGameUseLookupCommandId,
  nmrGameUseModelCommandId
} from "./manifest";
import { STARTER_PUZZLES } from "./puzzles/starter";

export interface NmrGamePluginRegistration {
  commandHandlers: Record<string, PluginCommandHandler>;
}

export function createNmrGameRegistration(overrides: Partial<GameServices> = {}): NmrGamePluginRegistration {
  const commands = createGameCommands({
    getPredictor: predictorFor,
    modelActivity,
    starterCodes: STARTER_PUZZLES.codes,
    ...overrides
  });
  return {
    commandHandlers: {
      [nmrGamePlayCommandId]: (context) => commands.play(context),
      [nmrGameRefreshCommandId]: (context) => commands.refresh(context),
      [nmrGameMakePuzzleCommandId]: (context) => commands.makePuzzle(context),
      [nmrGameLoadPuzzleCommandId]: (context) => commands.loadPuzzle(context),
      [nmrGameNextPuzzleCommandId]: (context) => commands.nextPuzzle(context),
      [nmrGameGiveUpCommandId]: (context) => commands.giveUp(context),
      [nmrGameShowIntroCommandId]: (context) => commands.showIntro(context),
      [nmrGameDismissIntroCommandId]: (context) => commands.dismissIntro(context),
      [nmrGameUseModelCommandId]: (context) => commands.useModel(context),
      [nmrGameUseLookupCommandId]: (context) => commands.useLookup(context)
    }
  };
}
