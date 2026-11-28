# ChemDraft Spectrum Match

A ChemDraft teaching plugin: match an unlabeled NMR spectrum by drawing the molecule.

A teacher gives students a target spectrum, either as a **puzzle code** made in ChemDraft or as a
**measured peak list**. The student draws a molecule. The Spectrum Match panel shows the target
spectrum above the **predicted** spectrum of the drawing, which updates as bonds are placed, with a
game score. The goal is to get as close to the target as possible.

Plugin id `org.chemdraft.nmr.game`, plugin API `^0.1.28`.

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
| `plugin.storage` | remember the current puzzle and the move count |

It never changes your drawing (it does not request `document.write`).

## Students: playing

- **Analyze → Spectrum Match: Play** opens the game. With no puzzle loaded it starts the first of eight
  built-in starter puzzles; **Next puzzle** moves through them.
  Opening or reloading the site resumes your current puzzle; only **Next puzzle** advances.
- The first time the board opens it shows a short **How to play** card above the targets. Press **Got it**
  to hide it; the game remembers that (in plugin storage). The **How to play** button (or **Analyze →
  Spectrum Match: How to Play**) brings it back. If the host has no storage the card shows every time.
- Draw **one** molecule on the page. The panel predicts its spectrum as you draw and compares it with
  the target, peak by peak. With nothing drawn it says *Start drawing*; with more than one molecule on
  the page it asks you to keep one.
- To change an atom's element, hover over it and type its symbol (O, N, S, Cl, Br...).
- Where a spectrum has increment estimates (predicted spectra and new puzzle codes), a dropdown switches
  between the HOSE shifts, the additive-increment shifts, or both. The score always uses the HOSE shifts.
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

A code looks like `SM3.eyJk…`. It holds:

- the predicted ¹H peaks (shift to 0.01 ppm, number of protons, multiplicity, J values) and ¹³C peaks
  (shift to 0.1 ppm);
- the molecular formula, as an optional hint (when the host can compute it);
- a random salt and a salted SHA-256 hash of the answer's canonical structure, so the game can say
  *Solved* without knowing the answer;
- a checksum: a code edited by hand is rejected with a message saying so.

It **never** contains the structure, a SMILES string, a molfile or atom numbers. A determined student
could still guess small molecules and test them against the hash, as they could by drawing them.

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

- Every predicted spectrum comes from an approximate predictor (HOSE-code lookup in statistics
  compiled from nmrshiftdb2, with labelled rule estimates where the database has no match). ≈ marks a rough estimate (no database match).
  Warnings from the predictor (for example an environment with no database
  match) are shown as text, and no shift is invented for an environment the predictor cannot handle.
- Against a **puzzle code** both spectra come from the same predictor, so the answer scores 100 and is
  marked *Solved*. A different molecule with a very similar predicted spectrum can also score high.
- Against a **measured spectrum** the score is closeness to a measured spectrum. Because the predictor
  is approximate, even the right molecule rarely scores 100, and the game never says *Solved*.
- ¹H multiplicities and J values are first-order estimates.

## Licences

- **Code:** MIT (see `LICENSE`).
- **Prediction data:** the plugin bundles the NMR predictor
  [`@chemdraft/plugin-nmr-predictor`](https://github.com/jgassens/ChemDraft-NMR-Plugin) v0.2.0 and its
  database of shift statistics compiled from **nmrshiftdb2**. That database is **not** MIT: it is a
  derivative database under the **nmrshiftdb2 Database License** (ODbL-derived: share-alike and
  attribution), © nmrshiftdb2 contributors. Its notice is `NMRSHIFTDB2_LICENSE.md`, shipped in
  the package. It is declared separately in `package.json` under `dataLicenses`.
- See `THIRD_PARTY_NOTICES.md` for every dependency.

## Developers

```bash
npm install          # vendored SDK tarballs + the predictor from GitHub (tag v0.2.0)
npm test             # vitest; SKIP_SLOW_TESTS=1 skips the real-predictor tests (a few seconds)
npm run typecheck
npm run generate:starters   # regenerate src/puzzles/starter.json with the real predictor
npm run package      # → dist/plugin-packages/nmr-game-<version>.zip and .zip.sha256
```

- **SDK:** `@chemdraft/plugin-api` and `@chemdraft/plugin-host` 0.1.28 are vendored as tarballs in
  `vendor/` (see `vendor/README.md`).
- **Predictor:** `"@chemdraft/plugin-nmr-predictor": "github:jgassens/ChemDraft-NMR-Plugin#v0.2.0"`.
  The game imports `OclHosePredictor` from its source
  (`@chemdraft/plugin-nmr-predictor/src/providers/ocl/OclHosePredictor`) and keeps one instance per
  worker. No predictor source is copied into this repository. The `overrides` entry makes the
  predictor use this repository's plugin-api 0.1.28 rather than its own vendored 0.1.0.
- `npm run package` refuses a dirty or uncommitted tree: commit first. `dist/` is git-ignored.
- `tsconfig.typecheck.json` points `tsc` (only) at `types/oclHosePredictor.d.ts`, because one line of
  the predictor's TypeScript source does not pass this repository's strict settings.

Layout:

```
src/manifest.ts, register.ts, workerEntry.ts, index.ts   plugin wiring
src/application/   commands: play, makePuzzle, loadPuzzle, nextPuzzle, giveUp; predictor singleton; storage
src/scoring/       pure scoring (optimal one-to-one assignment)
src/puzzles/       puzzle codes, peak-list parser, structure hashes, starter set (codes only)
src/report/        the panel report (target and predicted linked figures, score, actions, prompt)
scripts/           starter-set generator (holds the starter answers; never bundled)
tools/             packaging tool and its gates (adapted from the predictor's v0.2.0 tooling)
```
