# ChemDraft Spectrum Match

A ChemDraft teaching plugin: match an unlabeled NMR spectrum by drawing the molecule.

A teacher gives students a target spectrum, either as a **puzzle code** made in ChemDraft or as a
**measured peak list**. The student draws a molecule. The Spectrum Match panel shows the target
spectrum above the **predicted** spectrum of the drawing, which updates as bonds are placed, with a
game score. The goal is to get as close to the target as possible.

Plugin id `org.chemdraft.nmr.game`, plugin API `^0.1.29`.

## Install

1. Download `nmr-game-<version>.zip` (and, if offered, its `.zip.sha256`). Do not unzip it.
2. In ChemDraft choose **Plugins → Add or Remove Plugins…**, then **Add plugin from package…**, and
   pick the zip. Keep the `.sha256` beside it: ChemDraft checks it automatically.
3. Review the permissions and choose **Install**.

The plugin asks for:

| Permission | Why |
| --- | --- |
| `document.read` | read the molecule drawn on the page |
| `selection.read` | read the selected molecule when a teacher makes a puzzle |
| `chemistry.compute` | canonicalise structures (to recognise the answer) and compute the formula hint |
| `ui.menu`, `ui.panel` | the Analyze menu items and the game panel |
| `plugin.storage` | remember the current puzzle, the move count and the predictor choice |
| `model.load` | load the bundled neural-network model files from the installed package, only after the student chooses the model (nothing comes from the network) |

It never changes your drawing (it does not request `document.write`).

## Students: playing

- **Analyze → Spectrum Match: Play** opens the game. With no puzzle loaded it starts the first of eight
  built-in starter puzzles; **Next puzzle** moves through them.
  Opening or reloading the site resumes your current puzzle; only **Next puzzle** advances.
- The first time you play, the board appears and then a **How to play** question box opens over the page
  with the short guide as a numbered list. Press **Got it** (or close the box); the game remembers that
  (in plugin storage) and does not show it again on its own. The **How to play** button on the board (or
  **Analyze → Spectrum Match: How to Play**) opens it again. If the host has no storage the guide shows
  on every play.
- Question boxes open only when you start the game (**Play**, or opening the panel) or press a button,
  never from the board's live update after an edit (the live update never asks). A question box is modal;
  live updates that arrive while it is open run after you answer it. Answering a question is not a move.
- When the host has no question UI (or refuses the question), the guide and the predictor question
  appear as cards on the board instead, with the same buttons.
- Draw **one** molecule on the page. The panel predicts its spectrum as you draw and compares it with
  the target, peak by peak. With nothing drawn it says *Start drawing*; with more than one molecule on
  the page it asks you to keep one.
- To change an atom's element, hover over it and type its symbol (O, N, S, Cl, Br...).
- **You choose the predictor.** After the guide, a **Choose the predictor** question box asks: *"Download 19 MB of model weight files for
  better NMR prediction, or use weaker, but smaller, lookup tables?"* (19 MB: the ¹H and ¹³C model files
  plus ONNX Runtime Web's loader and WebAssembly binary, loaded from the installed plugin). **Download
  model (19 MB)** predicts with a graph neural network (GNN) trained on NMRShiftDB2 shifts; **Use lookup
  tables** predicts with the HOSE lookup in NMRShiftDB2-derived statistics only. Until you choose, and
  whenever you chose the lookup tables, spectra come from the lookup and no model file is loaded. Closing the
  box without choosing stores nothing: the lookup tables keep predicting and the question comes back the
  next time you start the game. Once you choose, the game remembers it (in plugin storage) and does not
  ask again; the **Prediction** button in the board's actions switches between the two whenever you like
  (it never switches by itself). Choosing is not a move.
- With the model, the HOSE lookup is the fallback where the network declines an atom or cannot load.
  Where a spectrum has HOSE lookup values beside the GNN shifts (predicted spectra and new puzzle codes),
  a dropdown compares the GNN with the lookup: GNN shifts, HOSE lookup shifts, or both. The score always
  uses the primary shifts (the GNN's, or the lookup's with the lookup tables). If the network cannot load
  in your browser, the board says so in one line and the game keeps playing on the HOSE lookup.
- Hover a predicted peak to highlight its atoms. The target has no structure, so its peaks link to
  nothing.
- Paste a code or a peak list from your teacher into the **New target** box and press **Load**.
- **Give up** tells you what the game can reveal. For a puzzle code that is only the molecular formula
  (when the code has one): the answer itself is not in the code, by design. For a measured spectrum
  there is no answer to reveal at all.
- For a puzzle code, drawing the exact answer shows **Solved** with the number of moves. A move is a
  play in which your drawing was scored.

## Teachers: making a puzzle

1. Draw the answer molecule and select it (exactly one molecule).
2. Choose **Analyze → Spectrum Match: Make Puzzle from Selection**.
3. Copy the whole **Puzzle code** from the panel and give it to your students.

A code looks like `SM4.eyJk…`. It holds:

- the predicted ¹H peaks (shift to 0.01 ppm, number of protons, multiplicity, J values) and ¹³C peaks
  (shift to 0.1 ppm);
- the HOSE lookup value beside each GNN shift, where there is one (for the dropdown; never scored);
- which predictor made it, judged per nucleus from the peaks themselves: `gnn-0.4.0` with the model,
  `hose-0.4.0` with the lookup tables or where the network could not load or run on the teacher's
  machine, and a mixed id such as `h.hose-0.4.0.c.gnn-0.4.0` when the two nuclei differ (here ¹H from
  the lookup, ¹³C from the model); Make puzzle uses the same predictor choice as the board;
- the molecular formula, as an optional hint (when the host can compute it);
- a random salt and a salted SHA-256 hash of the answer's canonical structure, so the game can say
  *Solved* without knowing the answer;
- a checksum: a code edited by hand is rejected with a message saying so.

It **never** contains the structure, a SMILES string, a molfile or atom numbers. A determined student
could still guess small molecules and test them against the hash, as they could by drawing them.

Older codes (`SM1.`, `SM2.`, `SM3.`) still load; they were made with the earlier HOSE-lookup predictor
(`hose-0.2.0`). When a code was made with a different predictor from the one scoring the drawing, the
board says so in one line: even the right molecule may then score below 100, but *Solved* (which checks
the structure hash) still works. Make a new code to get exact scores again. This also applies to the
starter puzzles (made with `gnn-0.4.0`) when you play with the lookup tables, and to a `hose-0.4.0` code
played with the model; either predictor can play any code.

## Teachers: pasting a measured peak list

Paste one peak per line into the **New target** box:

```
# ethyl acetate, CDCl3, 400 MHz       ← '#' starts a comment; blank lines are ignored
4.12, q, 2, 7.1                       ← ppm, multiplicity, nH, then optional J in Hz
2.05, s, 3
1.26, t, 3, 7.1
```

- Multiplicities: `s d t q quint sext sept m dd dt td`. A singlet or `m` takes no J; `d`, `t`, `q`,
  `quint`, `sext`, `sept` take at most one; `dd`, `dt`, `td` at most two.
- For a ¹³C list, make the first line `13C`, then one shift per line, optionally with a carbon count:

```
13C
171.1
60.4
21.0, 1
14.2
```

Every error names its line and the problem, for example `Line 3: "w" is not a multiplicity; use one
of s d t q quint sext sept m dd dt td.`

Leave out OH, NH and COOH protons: the predictor does not predict exchangeable protons, so such a peak
can never be matched.

## What the score means, and its limits

The score (0–100) is a **game score**: how closely the predicted spectrum of the drawn molecule matches
the target peak list. It is **not** a confidence and **not** a probability that a structure is right.

How it is computed:

1. Each peak is weighted: by its number of protons for ¹H, 1 for ¹³C.
2. Predicted and target peaks are paired one-to-one by the assignment that costs least overall.
3. A pair costs its shift error divided by the tolerance (at most 1), plus 0.25 if the multiplicities
   differ (an `m` is never penalised), plus 0.25 × the proton-count difference over the larger count
   (¹H). A peak left unpaired costs 1. Costs are weighted.
4. Score = 100 × (1 − total cost ÷ total weight of the larger spectrum), between 0 and 100.
5. With ¹H and ¹³C, the nucleus scores are averaged, weighted by their number of target peaks.

| Target | ¹H tolerance | ¹³C tolerance |
| --- | --- | --- |
| Puzzle code | 0.05 ppm | 1.0 ppm |
| Measured spectrum | 0.3 ppm | 5 ppm |

**Peaks matched (k of n)** counts target peaks paired with a predicted peak within tolerance.

Limits to keep in mind:

- Every predicted spectrum comes from an approximate predictor: a graph neural network trained on
  NMRShiftDB2 shifts (the database does not mark which are experimental), with a HOSE-code lookup in
  statistics compiled from NMRShiftDB2 as fallback. The predictor's own figures (mean absolute error
  0.277 ppm ¹H, 1.75 ppm ¹³C) come from a scaffold-held-out test that was the second, non-independent
  opening of that test set. Where the network declines an atom the HOSE value is shown instead, with
  labelled rule estimates where the database has no match: ≈ marks a rough estimate (no database
  match); a GNN value never carries it. Where the predictor flags that the GNN and the lookup disagree,
  the caption says those peaks are less certain.
  Warnings from the predictor (for example an environment with no database
  match) are shown as text, and no shift is invented for an environment the predictor cannot handle.
- Against a **puzzle code** made with the same predictor, both spectra come from it, so the answer
  scores 100 and is marked *Solved*. A different molecule with a very similar predicted spectrum can also score high.
- Against a **measured spectrum** the score is closeness to a measured spectrum. Because the predictor
  is approximate, even the right molecule rarely scores 100, and the game never says *Solved*.
- ¹H multiplicities and J values are first-order estimates.

## Licences

- **Code:** MIT (see `LICENSE`).
- **Prediction data:** the plugin bundles the NMR predictor
  [`@chemdraft/plugin-nmr-predictor`](https://github.com/jgassens/ChemDraft-NMR-Plugin) v0.4.0 with
  its ¹H/¹³C GNN model weights and its database of HOSE shift statistics, both derived from
  **NMRShiftDB2**. Neither is MIT: both are under the **nmrshiftdb2 Database License** (ODbL-derived:
  share-alike and attribution), © nmrshiftdb2 contributors. Their notice is `NMRSHIFTDB2_LICENSE.md`,
  shipped in the package, and both are declared separately in `package.json` under `dataLicenses`.
  The predictor's ¹⁹F and ³¹P data are left out of the package (the game never uses them).
- **Runtime:** ONNX Runtime Web 1.22.0 (MIT, Microsoft) runs the models. The predictor's own licence
  and notices ship in `third-party/nmr-predictor/`; its `THIRD_PARTY_NOTICES.md` carries the ONNX
  Runtime Web licence text.
- See `THIRD_PARTY_NOTICES.md` for every dependency.

## Developers

```bash
npm install          # vendored SDK tarballs + the predictor from GitHub (tag v0.4.0)
npm test             # vitest; SKIP_SLOW_TESTS=1 skips the real-predictor tests (a few seconds; they run the GNN in Node)
npm run typecheck
npm run generate:starters   # regenerate src/puzzles/starter.json with the real predictor
npm run package      # → dist/plugin-packages/nmr-game-<version>.zip and .zip.sha256
```

- **SDK:** `@chemdraft/plugin-api` and `@chemdraft/plugin-host` 0.1.29 are vendored as tarballs in
  `vendor/` (see `vendor/README.md`).
- **Predictor:** `"@chemdraft/plugin-nmr-predictor": "github:jgassens/ChemDraft-NMR-Plugin#v0.4.0"`.
  The game imports `GnnShiftPredictor` from its source
  (`@chemdraft/plugin-nmr-predictor/src/providers/gnn/GnnShiftPredictor`), asks it for ¹H and ¹³C only,
  and keeps one instance per worker. The models load only after the student chooses **Download model**
  (in the question box, or with the **Prediction** button), on the next prediction, and their SHA-256 is checked. Until then, and with **Use lookup
  tables**, the game runs the same `GnnShiftPredictor` with a model provider that loads nothing, so every
  shift is its HOSE lookup value and no model runtime is constructed, imported or fetched
  (`src/tests/predictorChoiceRuntime.test.ts` trip-wires all three). The choice is stored under
  `game.predictor.v1` in plugin storage. No predictor source is copied into this repository. The `overrides` entry makes the
  predictor use this repository's plugin-api 0.1.29 rather than its own vendored 0.1.0.
- **Commands:** `plugin.nmrGame.play` (menu, panel) shows the board and then asks the question boxes
  (`PluginDialogsAPI.ask`, API 0.1.29); the board's `rerunCommandId` is `plugin.nmrGame.refresh`, the
  same play without any question, so the host's live re-run after each edit (and **Run again**) never
  asks. Without `dialogs.ask` the guide and the predictor question fall back to board cards
  (`plugin.nmrGame.dismissIntro`, `useModel`, `useLookup`).
- `npm run package` refuses a dirty or uncommitted tree: commit first. `dist/` is git-ignored. It
  emits the two models and ONNX Runtime Web's `.mjs` loader and `.wasm` binary next to `entry.js`, and
  leaves the predictor's ¹⁹F model and table and its ³¹P table out
  (`tools/plugin-package/predictorScope.ts`). The worker fetches the models and dynamically imports the
  `.mjs` from the package's own origin, so a host CSP must allow same-origin scripts and
  `'wasm-unsafe-eval'`.
- `tsconfig.typecheck.json` points `tsc` (only) at `types/*.d.ts` for the predictor modules the game
  imports, because parts of the predictor's TypeScript source do not pass this repository's strict settings.

Layout:

```
src/manifest.ts, register.ts, workerEntry.ts, index.ts   plugin wiring
src/application/   commands: play, makePuzzle, loadPuzzle, nextPuzzle, giveUp, useModel, useLookup; predictors; storage
src/scoring/       pure scoring (optimal one-to-one assignment)
src/puzzles/       puzzle codes, peak-list parser, structure hashes, starter set (codes only)
src/report/        the panel report (target and predicted linked figures, score, actions, prompt)
scripts/           starter-set generator (holds the starter answers; never bundled)
tools/             packaging tool and its gates (adapted from the predictor's v0.2.0 tooling)
```
