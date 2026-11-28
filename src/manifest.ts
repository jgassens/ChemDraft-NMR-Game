import type { PluginManifest } from "@chemdraft/plugin-api";

/**
 * Spectrum Match: an NMR teaching game. The student draws a molecule; the panel shows a target
 * spectrum above the predicted spectrum of the drawing, updated live, with a game score.
 *
 * The game only reads the drawing (document.read); it never changes it, so it does not request
 * document.write.
 */
export const nmrGamePluginId = "org.chemdraft.nmr.game";

export const nmrGamePlayCommandId = "plugin.nmrGame.play";
/** What the board re-runs after each edit (and on "Run again"): play without any question box. */
export const nmrGameRefreshCommandId = "plugin.nmrGame.refresh";
export const nmrGameMakePuzzleCommandId = "plugin.nmrGame.makePuzzle";
export const nmrGameLoadPuzzleCommandId = "plugin.nmrGame.loadPuzzle";
export const nmrGameNextPuzzleCommandId = "plugin.nmrGame.nextPuzzle";
export const nmrGameGiveUpCommandId = "plugin.nmrGame.giveUp";
export const nmrGameShowIntroCommandId = "plugin.nmrGame.showIntro";
export const nmrGameDismissIntroCommandId = "plugin.nmrGame.dismissIntro";
export const nmrGameUseModelCommandId = "plugin.nmrGame.useModel";
export const nmrGameUseLookupCommandId = "plugin.nmrGame.useLookup";
export const nmrGameBoardPanelId = "panel.nmrGame.board";

export const nmrGameManifest: PluginManifest = {
  id: nmrGamePluginId,
  name: "Spectrum Match",
  version: "0.1.0",
  apiVersion: "^0.1.29",
  description:
    "NMR teaching game: draw the molecule whose predicted 1H/13C spectrum matches a target spectrum. " +
    "Predictions come from the ChemDraft NMR predictor. The student chooses: a graph neural network trained on " +
    "NMRShiftDB2 shifts, run locally from model files bundled in the plugin (loaded only after the student picks it), " +
    "with a HOSE lookup as fallback; or the smaller HOSE lookup in NMRShiftDB2-derived statistics alone.",
  license:
    "MIT (code); bundled NMRShiftDB2-derived prediction data (HOSE statistics and GNN model weights): " +
    "nmrshiftdb2 Database License (ODbL-derived)",
  entry: "dist/plugin.js",
  // model.load: the bundled GNN model files are loaded from the installed package, and only after the
  // student chooses the model (question box or Prediction button; until then, and with the lookup tables, nothing is loaded).
  permissions: ["document.read", "selection.read", "chemistry.compute", "ui.menu", "ui.panel", "plugin.storage", "model.load"],
  contributes: {
    commands: [
      {
        id: nmrGamePlayCommandId,
        title: "Spectrum Match: Play",
        category: "Analyze",
        description: "Show the target spectrum and the live predicted spectrum of the molecule on the page.",
        requiredPermissions: ["document.read", "ui.panel", "plugin.storage"],
        enabled: true
      },
      {
        id: nmrGameRefreshCommandId,
        title: "Spectrum Match: Refresh",
        category: "Analyze",
        description: "Re-score the molecule on the page; the board runs this after every edit. Never asks a question.",
        requiredPermissions: ["document.read", "ui.panel", "plugin.storage"],
        enabled: true
      },
      {
        id: nmrGameMakePuzzleCommandId,
        title: "Spectrum Match: Make Puzzle",
        category: "Analyze",
        description: "Turn one molecule into a puzzle code that holds its predicted spectra but not its structure.",
        requiredPermissions: ["document.read", "selection.read", "chemistry.compute", "ui.panel"],
        enabled: true
      },
      {
        id: nmrGameLoadPuzzleCommandId,
        title: "Spectrum Match: Load Puzzle",
        category: "Analyze",
        description: "Load a puzzle code or a measured peak list pasted into the game panel.",
        requiredPermissions: ["ui.panel", "plugin.storage"],
        enabled: true
      },
      {
        id: nmrGameNextPuzzleCommandId,
        title: "Spectrum Match: Next Puzzle",
        category: "Analyze",
        description: "Load the next puzzle from the starter set.",
        requiredPermissions: ["ui.panel", "plugin.storage"],
        enabled: true
      },
      {
        id: nmrGameGiveUpCommandId,
        title: "Spectrum Match: Give Up",
        category: "Analyze",
        description: "Show what the game can reveal about the current puzzle.",
        requiredPermissions: ["ui.panel", "plugin.storage"],
        enabled: true
      },
      {
        id: nmrGameShowIntroCommandId,
        title: "Spectrum Match: How to Play",
        category: "Analyze",
        description: "Show the short how-to-play guide (a question box, or a card on the board in hosts without one).",
        requiredPermissions: ["ui.panel", "plugin.storage"],
        enabled: true
      },
      {
        id: nmrGameDismissIntroCommandId,
        title: "Spectrum Match: Hide How to Play",
        category: "Analyze",
        description: "Hide the how-to-play card (hosts without question boxes) and remember that it was seen.",
        requiredPermissions: ["ui.panel", "plugin.storage"],
        enabled: true
      },
      {
        id: nmrGameUseModelCommandId,
        title: "Spectrum Match: Predict with the Model",
        category: "Analyze",
        description: "Load the neural-network model files and predict with them (HOSE lookup as fallback).",
        requiredPermissions: ["ui.panel", "plugin.storage"],
        enabled: true
      },
      {
        id: nmrGameUseLookupCommandId,
        title: "Spectrum Match: Predict with Lookup Tables",
        category: "Analyze",
        description: "Predict with the smaller HOSE lookup tables only; no model file is loaded.",
        requiredPermissions: ["ui.panel", "plugin.storage"],
        enabled: true
      }
    ],
    menus: [
      {
        id: "menu.nmrGame.play",
        title: "Spectrum Match: Play",
        commandId: nmrGamePlayCommandId,
        location: "analyze",
        requiredPermissions: ["ui.menu"]
      },
      {
        id: "menu.nmrGame.makePuzzle",
        title: "Spectrum Match: Make Puzzle from Selection",
        commandId: nmrGameMakePuzzleCommandId,
        location: "analyze",
        requiredPermissions: ["ui.menu"]
      },
      {
        id: "menu.nmrGame.nextPuzzle",
        title: "Spectrum Match: Next Puzzle",
        commandId: nmrGameNextPuzzleCommandId,
        location: "analyze",
        requiredPermissions: ["ui.menu"]
      },
      {
        id: "menu.nmrGame.giveUp",
        title: "Spectrum Match: Give Up",
        commandId: nmrGameGiveUpCommandId,
        location: "analyze",
        requiredPermissions: ["ui.menu"]
      },
      {
        id: "menu.nmrGame.showIntro",
        title: "Spectrum Match: How to Play",
        commandId: nmrGameShowIntroCommandId,
        location: "analyze",
        requiredPermissions: ["ui.menu"]
      }
    ],
    panels: [
      {
        id: nmrGameBoardPanelId,
        title: "Spectrum Match",
        commandId: nmrGamePlayCommandId,
        requiredPermissions: ["ui.panel"]
      }
    ],
    analyzers: [],
    toolbarButtons: [],
    toolsets: [],
    inspectors: [],
    templates: [],
    importers: [],
    exporters: [],
    transformers: [],
    recognizers: []
  }
};
