# Spectrum Match

Spectrum Match is a browser teaching game. Draw a molecule and compare its predicted NMR spectrum
with a problem from the starter bank, a teacher's puzzle code, or a measured peak list.

Run `pnpm dev:game` from the workspace root. The browser build shows the score, move count, and
whether the drawing solves the puzzle. See the
[game controller contract](../../apps/desktop/src/game/README.md) for the data and actions that drive
the game.

## Playing

- Draw one molecule on the active page. To change an atom's element, hover over it and type its
  symbol (O, N, S, Cl, Br…).
- Each new drawing is scored against the current target after you pause editing. The app remembers
  the target and move count when browser storage is available.
- The browser downloads the GNN model (about 19 MB for the weights and ONNX Runtime Web assets)
  in the background. You can dismiss the loading card to draw and score with the HOSE lookup
  tables while the model loads. If the model fails to load, the game shows a notice and Retry button.
- A puzzle code can be solved by matching its salted structure hash. A measured peak list is scored
  for closeness. It carries no answer. Giving up on a code can reveal the formula hint, if included.

## Starter problem bank

The bank has eight puzzles in each of five levels, in difficulty order.

1. One or two signals
2. Ethyl and isopropyl patterns
3. Carbonyl compounds
4. Aromatic rings
5. Stereocentres and diastereotopic CH2 (2-butanol, 2-chlorobutane, 1-phenylethanol, 2-methyl-1-butanol,
   1-penten-3-ol, methyl 2-methylbutanoate, 1-phenyl-2-propanol, 2-phenylbutane)

Enantiomers have identical spectra in an achiral solvent, but the GNN treats a drawn configuration as an
input. So the game sends it one representative of a molecule and its mirror image: the one with the
smaller OpenChemLib ID code, with the same atom order and all relative configuration (the mirror image
inverts every stereocentre and ring cis/trans at once and leaves E/Z double bonds unchanged). OpenChemLib
re-reads the reflected drawing, and every configured element is checked: if any fails to invert (wedges
on collinear bonds can do that) or any double bond's E/Z changes, the mirror is not used and the drawing
is predicted as drawn. A molecule whose only stereo element of any kind is one stereocentre is predicted
with that configuration left unspecified, so R, S and the unwedged drawing get the same spectrum.

**Plain drawings only.** All of this, and the diastereotopic split below, applies to a plain drawing: one
connected molecule, flat (every z coordinate 0), no isotope label on any atom ([1H] and [2H] included),
and no enhanced stereo AND or OR group (a V2000 molfile with wedges but without the chiral flag reads as
one). That is what the game's editor writes for one molecule without isotope labels, wedged or not. The
game declines anything else rather than handling it: such a structure is predicted exactly as drawn, gets
no diastereotopic split (the spectrum notes say so), and is identified only by its exact structure.

**Which drawings solve a code.** A code made with the current rules (the `g` marker; every code Make
puzzle makes, and level 5) stores one salted hash (`h.p`) of the OpenChemLib ID code of the structure the
predictor was given for the answer. A drawing solves it exactly when its own prediction input is the same
structure, so an accepted drawing always gets the answer's spectrum. That accepts the answer, its verified
mirror image, and, when the only stereo element is one stereocentre (all level 5 answers), either
enantiomer or no wedges. With any other stereo element (a fixed E/Z bond, a ring cis/trans, a second
stereocentre) only the exact drawing or its mirror image solves it: unwedged `C/C=C/C(C)O` and wedged
`C/C=C/[C@@H](C)O` are different answers. A different diastereomer never solves a puzzle. A structure that
is not a plain drawing is its own prediction input, so it solves a code only when it is exactly the answer.

**Double-bond geometry is never lost.** A drawing's ID code must record every stereo bond the drawing
fixes, the same number of them with the same E or Z each, or it is not used. OpenChemLib perceives no
stereo in C=N–H or N=N–H, so when a hydrogen is drawn on such a nitrogen the E and the Z drawing share one
ID code. That drawing has no identity: it is still scored, but it never solves a code (older codes
included), and Make puzzle refuses it. Drawn without that hydrogen, the geometry is unspecified and the
molecule is identified as usual.

**Codes without the marker** (levels 1–4 and every code made before it) are scored with exactly the
pipeline they were made with: the drawing predicted as drawn, no diastereotopic split. They therefore
solve only with the exact drawn stereoisomer, through their `h.o` hash (or `h.s`, the host's canonical
SMILES, which is never mirror-matched either).

`listLevels()` returns the levels in order, and `puzzlesInLevel(level)` returns their entries and
flat indices. `getStarterPuzzle(index)` decodes a bundled puzzle and adds its level and answer name.
Display the name only after the structure hash matches. The answer names ship as separate metadata.
The original eight puzzles retain their indices in `STARTER_PUZZLES.codes`.

For a replay, call `createReplayOrder(level, seed)` and save the resulting array of indices with
progress. Pass that array as the third argument when restoring progress to keep the saved order.
Given the same level and seed, a new replay uses the same order.

Edit `scripts/starter-molecules.json` and run `pnpm --filter @nmr-game/core generate:starters`
from the workspace root to regenerate the bank. The generator uses the same v0.4.0 GNN predictor
and exchangeable-proton rules as the game. Levels 1–4 are generated with the legacy pipeline and no
marker, so their codes stay byte-identical; later levels use the current rules. It requires actual GNN resonances for both nuclei of
every bundled puzzle and reports any site the GNN declines.

## Teachers: making a puzzle

Draw the answer as the only molecule on the active page. The game controller's teacher action
produces a code you can share with students.

A code looks like `SM4.eyJk…`. It holds:

- the predicted ¹H peaks (shift to 0.01 ppm, number of protons, multiplicity, J values) and ¹³C peaks
  (shift to 0.1 ppm);
- the HOSE lookup value beside each GNN shift, where there is one (a comparison shift outside scoring);
- which peaks are exchangeable broad singlets, which come from a diastereotopic CH2 split, and which
  shifts are estimates;
- which predictor made it, judged per nucleus from the peaks themselves: `gnn-0.4.0` with the model,
  `hose-0.4.0` with the lookup tables or where the network could not load or run on the teacher's
  machine, and a mixed id such as `h.hose-0.4.0.c.gnn-0.4.0` when the two nuclei differ (here ¹H from
  the lookup, ¹³C from the model); Make puzzle uses the same worker as the board;
- the molecular formula, as an optional hint (when the host can compute it);
- the game's rules version (`g`), and a random salt with a salted SHA-256 hash of the structure the
  predictor was given for the answer, so the game can say *Solved* without knowing the answer (see the
  starter bank for which drawings solve it);
- a checksum: a code edited by hand is rejected with a message saying so.

It **never** contains the structure, a SMILES string, a molfile or atom numbers. A determined student
could still guess small molecules and test them against the hash, as they could by drawing them.

Older `SM4.` codes load with their original peaks. Codes from before exchangeable peaks were added
can score a correct drawing below 100 if its live spectrum has extra exchangeable peaks.
Older codes (`SM1.`, `SM2.`, `SM3.`) still load; they were made with the earlier HOSE-lookup predictor
(`hose-0.2.0`). When a code was made with a different predictor from the one scoring the drawing, the
board says so in one line: even the right molecule may then score below 100, but *Solved* (which checks
the structure hash) still works. Make a new code to get exact scores again. This also applies to the
starter puzzles (made with `gnn-0.4.0`) while the worker uses the lookup tables, and to
`hose-0.4.0` codes played with the model.

## Teachers: pasting a measured peak list

Supply one peak per line:

```
# ethyl acetate, CDCl3, 400 MHz       ← '#' starts a comment; blank lines are ignored
4.12, q, 2, 7.1                       ← ppm, multiplicity, nH, then optional J in Hz
2.05, s, 3
1.26, t, 3, 7.1
```

- Use `s`, `d`, `t`, `q`, `quint`, `sext`, `sept`, `m`, `dd`, `dt`, or `td` for multiplicity.
  Use `br s` for an exchangeable broad singlet, for example `10.6, br s, 1`. A singlet, broad
  singlet or `m` takes no J. `d`, `t`, `q`, `quint`, `sext`, and `sept` take at most one.
  `dd`, `dt`, and `td` take at most two.
- For a ¹³C list, make the first line `13C`, then one shift per line, optionally with a carbon count:

```
13C
171.1
60.4
21.0, 1
14.2
```

Every error names its line and the problem.

## Diastereotopic CH2 split (estimate)

The predictor gives one ¹H shift per carbon, so both hydrogens of a CH2 share it. When those two
hydrogens are diastereotopic, the game splits them by a rule of thumb. For example, the C3 CH2 of
2-butanol becomes two 1H signals. The split is an estimate. A per-hydrogen model will replace it.

**What triggers it.** Two hydrogens on one carbon are diastereotopic when OpenChemLib's
`getDiastereotopicAtomIDs()` gives them different IDs. Only a plain drawing (see the starter bank section)
is checked: two molecules drawn together, an isotope label anywhere, 3D coordinates or an enhanced stereo
group mean no split at all, and the spectrum notes say “diastereotopic split not estimated for this
molecule” once. The split applies to:

- an sp3 CH2 whose two hydrogens are diastereotopic. Enantiotopic pairs, such as the CH2 of ethanol,
  diethyl ether or propanoic acid, stay together.
- a terminal =CH2 whose partner carbon has two different groups, such as propene or a vinyl group.
  2-Methylpropene's =CH2 stays together.

Undrawn configuration is handled by an explicit rule, so the result never depends on the order the atoms
were drawn in: a CH2 splits only when its hydrogens are diastereotopic in every stereoisomer the drawing
allows. An undrawn stereocentre on its own (racemic 2-butanol) splits its neighbour CH2 either way, so it
splits. Unwedged 2,4-pentanediol could be meso (C3 hydrogens diastereotopic) or dl (C3 hydrogens
equivalent), so its C3 CH2 stays one peak; wedged meso-2,4-pentanediol splits, including when the wedges
are drawn to explicit hydrogens. Where the molecule has no undrawn configuration, the game reuses the
predictor's own analysis rather than repeating it. Its own analysis is bounded, because its cost grows
quickly: it runs only for molecules of at most 30 heavy atoms and at most eight stereoisomers (three
undrawn stereo atoms). A molecule beyond that, or with an undrawn E/Z bond, is not split, with the same
note. Doubt can only suppress a split, never add one.

**Shifts.** The predicted shift stays the mean of the pair. The two hydrogens sit at mean ± gap / 2.
The gap comes from this table in `src/application/diastereotopicSplit.ts`. These are rule-of-thumb
defaults and have not been fitted to any data:

| Site | Gap |
| --- | --- |
| sp3 CH2 bonded to a stereocentre | 0.20 ppm |
| sp3 CH2 two bonds from a stereocentre | 0.10 ppm |
| sp3 CH2 three or more bonds away, or open-chain with no stereocentre (e.g. 3-pentanol) | 0.05 ppm |
| sp3 ring CH2 diastereotopic only through ring stereo (no stereocentre) | 0.25 ppm |
| terminal =CH2 | 0.15 ppm |

**Couplings.** Each hydrogen's first-order couplings are rebuilt from its own neighbours. It gains a
geminal coupling, |²J| = 14 Hz for an sp3 CH2 and 1.5 Hz for a =CH2, and keeps the predictor's vicinal
constant to every hydrogen it is not equivalent to. That includes the now-distinct hydrogen on a
neighbouring CH2 split from the same resonance: each ring CH2 hydrogen of methylcyclopropane is a dt. The
two =CH2 hydrogens get their own couplings to the vinylic H on the partner carbon: 17 Hz (trans) for one
and 10 Hz (cis) for the other. That vinylic H's own multiplet uses the same two values. Which hydrogen of
the pair comes first is arbitrary. Multiplicity labels follow the predictor's first-order rules, so a
complex pattern becomes `m`.

**Labelling.** Every split peak is an estimate. It shows ≈ and carries the note “diastereotopic CH2: the
split between its two H is a rule-of-thumb estimate; the predictor gives one shift per carbon.” That note
appears once in the spectrum notes whenever either lane shows a split peak, including a code's target
when the live prediction has none. It replaces the predictor's own disclosure (“N methylene site(s) have
distinct OpenChemLib diastereotopic hydrogen IDs…”) for the sites it split; that disclosure stays for any
site the game did not split. Puzzle codes mark these peaks as estimates. A code lists them in its
optional `t` field, so the note survives a round trip. A code stores the pair as its rounded mean ± the
rounded half-gap, so the stored pair keeps the predicted mean. Starter puzzles go through the same
pipeline, so a correct drawing scores 100. The 32 puzzles in levels 1–4 have no diastereotopic hydrogens,
and their codes are unchanged.

**Older codes.** A code is scored in the mode it was made with, read from an explicit marker: a code with
the rules marker (`g`) is compared with the current prediction (split, enantiomer-neutral input); any
other code, whatever peaks it carries, with exactly the pipeline from before the split (the drawing as
drawn, no split), so a correct drawing still scores 100 against a code made then. Two unreleased builds
wrote split codes without the marker; those are scored the legacy way, so a correct drawing may score
below 100 against them, and it solves them only as the exact drawn stereoisomer. A measured peak list is
compared with the current prediction.

## Exchangeable protons

OH and NH resonances appear as broad singlets without a coupling constant. When the predictor
supplies a shift, the game uses it and keeps its provenance. The default prediction options omit
labile hydrogens in the upstream predictor, keeping their coupling out of the ordinary multiplets.
The game supplies these approximate positions for the supported neutral groups as labelled estimates.

| Group | Typical estimate |
| --- | --- |
| Alcohol OH | ≈2 ppm |
| Carboxylic acid OH | ≈11 ppm |
| Amine NH | ≈1.5 ppm |
| Amide NH | ≈7 ppm |

Each broad singlet carries the note “exchangeable proton, position varies with concentration
and solvent.” A missing shift outside these four environments stays missing.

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

| Target | Ordinary ¹H tolerance | ¹³C tolerance |
| --- | --- | --- |
| Puzzle code | 0.05 ppm | 1.0 ppm |
| Measured spectrum | 0.3 ppm | 5 ppm |

Exchangeable ¹H peaks pair with other exchangeable peaks. Their shift costs no points within
1.5 ppm, or within 2 ppm when either peak is marked as a carboxylic acid OH. Beyond that window,
the shift cost grows linearly and reaches its cap of 1 at twice the tolerance. A missing peak
and a proton-count mismatch still cost points.

**Peaks matched (k of n)** counts target peaks paired with a predicted peak within tolerance.

Limits to keep in mind:

- Every predicted spectrum comes from an approximate predictor: a graph neural network trained on
  NMRShiftDB2 shifts (the database does not mark which are experimental), with a HOSE-code lookup in
  statistics compiled from NMRShiftDB2 as fallback. The predictor's own figures (mean absolute error
  0.277 ppm ¹H, 1.75 ppm ¹³C) come from a scaffold-held-out test that was the second, non-independent
  opening of that test set. Where the network declines an atom the HOSE value is shown instead, with
  labelled rule estimates where the database has no match. The ≈ symbol marks a rule estimate,
  including those from the exchangeable-proton table. GNN shifts are predictions. Where the
  predictor flags that the GNN and the lookup disagree,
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
- **Prediction data:** the game uses the NMR predictor
  [`@chemdraft/plugin-nmr-predictor`](https://github.com/jgassens/ChemDraft-NMR-Plugin) v0.4.0 with
  its ¹H/¹³C GNN model weights and its database of HOSE shift statistics, both derived from
  **NMRShiftDB2**. Neither is MIT: both are under the **nmrshiftdb2 Database License** (ODbL-derived:
  share-alike and attribution), © nmrshiftdb2 contributors. Their notice is `NMRSHIFTDB2_LICENSE.md`,
  distributed with the browser build, and both are declared separately in `package.json` under `dataLicenses`.
  The predictor's ¹⁹F and ³¹P data are left out of the browser build (the game never uses them).
- **Runtime:** ONNX Runtime Web 1.22.0 (MIT, Microsoft) runs the models. The predictor's own licence
  and notices ship in `licenses/spectrum-match/nmr-predictor/`; its `THIRD_PARTY_NOTICES.md` carries the ONNX
  Runtime Web licence text.
- See `THIRD_PARTY_NOTICES.md` for every dependency.

## Developers

```sh
pnpm install
pnpm run lint
pnpm test:game
pnpm dev:game
pnpm build:game   # apps/desktop/dist
pnpm --filter @nmr-game/core generate:starters
```

The worker imports `@nmr-game/core/predictor`, which wraps the pinned
`@chemdraft/plugin-nmr-predictor` v0.4.0. Its transitive SDK import resolves to the workspace
`@chemdraft/plugin-api`. The Vite build emits separate model assets. Model loading verifies the
weights' SHA-256 and initializes the single-threaded ONNX WebAssembly backend at game startup.
The development-only starter generator stays outside the browser dependency graph.
