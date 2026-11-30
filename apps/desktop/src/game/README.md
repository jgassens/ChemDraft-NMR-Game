# Spectrum Match game engine

Run `pnpm dev:game` from the workspace root and open the URL that Vite prints. Use the drawing
toolbar to draw one molecule. The dock shows the target and the predicted spectrum. Use the problem
arrows to browse five levels of eight puzzles, or the Teacher menu to make and load puzzle codes
or load a measured peak list.

The prediction worker starts when the game opens. It prepares the lookup tables while the model
downloads and runs one warmup prediction with each engine. Start drawing dismisses the loading
card while the download continues. The dock labels interim lookup predictions and refreshes the
drawing when the model is ready. A failed download or model initialization leaves the lookup tables
available and shows a Retry button. See [prediction timings](PERFORMANCE.md).

`useGame(document, tabId, clearDrawing)` returns `{ snapshot, actions }` for the active drawing. It owns a
framework-free `GameController`. The hook subscribes through `useSyncExternalStore` and closes its
prediction worker on unmount. The controller accepts committed document updates through
`setDocument(document, tabId)`. It waits 250 ms before reading the active page and aborts superseded
predictions. Selection changes within that page leave the timer alone. When a student changes
puzzles, `clearDrawing` clears the active page in a single undoable edit, restores the centred 120%
view and returns the committed document. The controller cancels any old predictions and opens the
new target with zero moves.

## GameSnapshot

`GameSnapshot` in [gameSnapshot.ts](gameSnapshot.ts) is JSON-serializable. Read it as an immutable
value. Subscribe to the controller with `subscribe(listener)` and read it with `getSnapshot()`.

| Field | Contents |
| --- | --- |
| `status` | `starting`, `pending`, `empty`, `tooMany`, `unsupported`, `predictionFailed`, or `scored`. |
| `puzzle` | `null` until loaded. Otherwise `kind` (`code` or `measured`), zero-based `index` (`null` for a pasted target), which is the puzzle's position in this playthrough's play order, not its index in the bundled bank, `total` starter puzzles, display `label`, optional `formulaHint` and `predictorId`, and `target` spectra. Code targets have a stable `id` when a salt is available. Starter metadata supplies `level`, `levelName`, a zero-based `levelPosition` with its level count, and a `name` to reveal after solving. `endsLevel` indicates that the next starter belongs to a different level. Each spectrum contains a nucleus label and peak labels. Peaks carry `ppm`, optional `nH` or `nC`, multiplicity, `jHz`, `estimated`, and `alternativePpm` when available. A peak from the rule-of-thumb diastereotopic CH2 split also carries `diastereotopic`, `estimate` and its `note` (a live peak also has `splitMeanPpm`, the pair's predicted mean). A code target is scored in the mode it was made with: against the split prediction only when it has split peaks. |
| `prediction` | `null` until scored. Otherwise the source `objectId`, actual `predictorId`, warnings with codes and messages, and spectra for the target nuclei. Each spectrum gives its provenance (`model`, `lookup`, `rule`, or `none`), the detailed `source` (including model failure or decline), and labelled peaks. Spectrum provenance is `model` when any shift is a GNN value, `lookup` when the lookup engine ran or any shift is a HOSE lookup value, `rule` when every shift is a rule estimate, and `none` with no peaks. Peaks carry the same shift and splitting fields as the target, plus ID, predictor flags, native `atomIds`, and their own provenance: `model` (GNN), `lookup` (HOSE table) or `rule` (a fixed estimate with no database match, such as the exchangeable-proton table). Each shift keeps its true source. Atoms with no corresponding drawn atom ID have no link. |
| `score` | `null` until scored. Otherwise the 0–100 game score, matched and unmatched peak counts, and per-nucleus pairing details. The aggregate unmatched counts are the peaks on each side without a partner within tolerance. Indices in per-nucleus assignments refer to the snapshot's peak order. |
| `solved`, `moves`, `solvedInMoves` | `solved` describes the current drawing and requires a salted structure hash to match. `solvedInMoves` is the first move on which this target was solved, or `null`. A measured target has no answer hash. |
| `modelLoadState`, `modelProgress` | The worker state is `idle`, `loading`, `loaded`, or `unavailable`. During startup, progress reports the bytes received for both weights and the WASM binary, the total when known, and whether those downloads have finished. |
| `predictorNote` | Present only when the live predictor differs from the one that made a scored code target (`{ target, live }` predictor ids, both narrowed to the target's nuclei). The UI says so in one line; *Solved* is unaffected. |
| `showIntro`, `givenUp`, `errors` | First-visit help, whether the player requested the formula hint, and separate drawing, puzzle input and teacher errors. |

A code's target and a live prediction both originate from approximate predictions. Label them
accordingly. The `estimated` flag and the ≈ prefix indicate a rule estimate for an environment that
had no database match. ¹H multiplicities and J values on predicted spectra are first-order estimates.
Use the primary shifts to explain the game score. The optional alternate shifts are for comparison.
A score of 100 measures peak-list agreement. Solving a puzzle requires matching the structure.

## Lossy drawings

If a drawing can only be passed to the predictor by changing its bonds, charges, atoms or similar, the
drawing reader reports it as lossy. The controller still scores the drawing as drawn, shows the reason
as a drawing error, never marks it *Solved*, and refuses to make a puzzle code from it.

## Actions

- `setPuzzle(position)`, `next()` and `previous()` load a starter and reset the current target's progress.
  `position` (and the snapshot's `puzzle.index`) is the place in the play order, not the bundled bank
  index. `next()` and `previous()` follow that order and wrap. After a pasted target, they resume from
  the last starter.
- `loadFromText(text)` verifies a puzzle code or parses a measured peak list. It returns whether it
  accepted the target and preserves the current puzzle on a parse error.
- `makePuzzleCodeFromDrawing()` scores one molecule on the active page for both nuclei, using the
  same worker as the board. It resolves to `{ code, warnings }` or `null` on failure or supersession.
- `retryModel()` requests another model load after a failure. It starts a fresh worker, because a
  worker keeps a failed import or WebAssembly initialization for its life; the new worker prepares its
  own lookup tables, and a drawing being scored is scored again without counting another move.
- `giveUp()` reveals the hint state and refreshes the score. Only the formula, if present, can be
  revealed from a puzzle code.
- `resetProgress()` returns to the first starter and clears the move counts and hint state.
- `dismissIntro()` marks the guide seen.

Progress and the intro flag use the versioned `spectrumMatch.*` keys in
localStorage. The controller continues in memory if storage is unavailable. Storage reads and writes
are wrapped in try/catch.

The ChemDraft plugin build of the game kept its save in the localStorage key
`chemdraft.pluginStorage.org.chemdraft.nmr.game`. While no `spectrumMatch.*` progress exists, the
controller reads that save once on the first restore and migrates the progress and intro flag. It
never writes the old key.
