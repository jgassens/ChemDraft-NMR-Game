# ChemDraft NMR Game: Spectrum Match

Spectrum Match is a browser game for teaching NMR. You draw a molecule in ChemDraft's drawing editor,
and the game compares its predicted ¹H and ¹³C NMR spectra with a target spectrum. The live game is at
https://game.chemdraft.ai.

This repository is a standalone fork of [ChemDraft](https://github.com/jgassens/ChemDraft) (see
[UPSTREAM.md](UPSTREAM.md)) with the game backend in [`games/nmr-game`](games/nmr-game). It is not
merged back into ChemDraft.

## How to play

1. Draw one molecule on the active page. To change an atom's element, hover over it and type its
   symbol (O, N, S, Cl, Br…).
2. After you pause editing, the game predicts the spectrum of your drawing and shows it under the
   target spectrum, with a game score from 0 to 100 and the number of peaks matched.
3. Adjust the drawing until the spectra agree. When the drawing's structure matches the answer, the
   game says *Solved* and reveals the compound's name.

The score is a game score: how closely the predicted peak list matches the target. It is not a
confidence and not a probability that a structure is right. Predicted shifts are predictions, and the
positions of exchangeable OH and NH protons are estimates (they vary with concentration and solvent)
and are marked with ≈ when they come from a rule rather than a model or database value. A drawing the
predictor can only read by changing its bonds, charges or atoms is scored as drawn but is never marked
*Solved*.

### Levels

The starter bank has five levels of eight puzzles, in difficulty order:

1. One or two signals
2. Ethyl and isopropyl patterns
3. Carbonyl compounds
4. Aromatic rings
5. Stereocentres and diastereotopic CH2

Enantiomers have identical spectra, so the game predicts a molecule and its mirror image identically, and
a new puzzle code is solved by any drawing the predictor sees as the same structure as the answer: the
answer itself, its mirror image, or, for a molecule whose only stereo element is one stereocentre (the
level 5 answers), either enantiomer or no wedges. A different diastereomer never solves it. That holds for
an ordinary flat drawing of one molecule. A structure with an isotope label, 3D coordinates, an enhanced
stereo group or more than one molecule is predicted exactly as drawn and solved only by that exact
structure. Codes made before this rule existed (levels 1–4 among them) are scored and solved exactly as
they always were. A hydrogen drawn on a double-bonded nitrogen (C=N–H) fixes an E or Z geometry the game
cannot record, so such a drawing never solves a code and cannot be made into one.

Teachers can make a puzzle code from a drawing (Teacher menu), or paste a measured peak list. A puzzle
code never contains the structure, a SMILES string, a molfile or atom numbers: it holds the predicted
peaks and a salted hash of the answer, so the game can say *Solved* without knowing the answer. A
measured peak list carries no answer: it is scored for closeness and never marked *Solved*. See
[`games/nmr-game/README.md`](games/nmr-game/README.md) for the code and peak-list formats and the
scoring rules.

## How prediction works

Spectra are predicted in your browser; nothing is sent to a server. The predictor
(`@chemdraft/plugin-nmr-predictor` v0.4.0) combines two engines:

- a graph neural network (GNN) trained on NMRShiftDB2 shifts, run with ONNX Runtime Web. The model
  downloads automatically when the game opens (about 19 MB with the runtime assets);
- HOSE-code lookup tables compiled from NMRShiftDB2, used while the model loads, when the model
  declines an atom, or if it fails to load. Lookup results shown while the model loads are labelled.

Each shift is labelled with its true source: model, lookup, or rule estimate. No shift is invented for
an environment the predictor cannot handle; the game shows the predictor's warning instead.

How good is it? The predictor's documented mean absolute error is 0.277 ppm for ¹H and 1.75 ppm for
¹³C, measured on a scaffold-held-out test set. That test set was opened a second time, so the figures
are not independent. See [`games/nmr-game/README.md`](games/nmr-game/README.md). ¹H multiplicities and
J values are first-order estimates.

## Run it

Needs Node 24 and pnpm 10.12.1 (see `.node-version` and `packageManager` in `package.json`).

```sh
pnpm install
pnpm dev:game     # dev server; open the URL Vite prints
pnpm build:game   # production build in apps/desktop/dist
pnpm test:game    # game and related tests
pnpm run lint     # type check
```

`pnpm test:game` runs only the game's tests. The rest of the ChemDraft fork's test suite is large and
is not part of the game's CI.

Code layout: the game UI and controller are in [`apps/desktop/src/game`](apps/desktop/src/game)
(see its [README](apps/desktop/src/game/README.md) and
[design checklist](apps/desktop/src/game/ui/DESIGN.md)); the puzzle bank, puzzle codes, scoring and
the predictor wrapper are in [`games/nmr-game`](games/nmr-game).

## Deploy

The game is a static site on Cloudflare Workers, built from this repository by Cloudflare Workers
Builds. Pushes to `main` deploy to https://game.chemdraft.ai. See [docs/DEPLOY.md](docs/DEPLOY.md) for
the dashboard setup, asset limits, the Content-Security-Policy and a manual fallback.

## Contributing

1. Fork the repository, or create a branch if you have access.
2. Make your change and run `pnpm run lint`, `pnpm test:game` and `pnpm build:game`.
3. Open a pull request against `main`. Cloudflare builds the branch and comments a preview link on the
   pull request, updated on every push. Merging to `main` deploys to production.

Preview links are public to anyone who has them, so do not put unpublished answers in a branch you
share. Changes to the game's chemistry or scoring should keep each value labelled with its true source
and must not put a structure in a puzzle code.

## Licences

- The ChemDraft fork at the repository root is Apache-2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE).
- The game backend in `games/nmr-game` is MIT: see [games/nmr-game/LICENSE](games/nmr-game/LICENSE).
- The predictor's model weights and HOSE statistics are derived from NMRShiftDB2 and are not MIT: they
  are under the nmrshiftdb2 Database License (share-alike and attribution). See
  [games/nmr-game/NMRSHIFTDB2_LICENSE.md](games/nmr-game/NMRSHIFTDB2_LICENSE.md) and
  [games/nmr-game/THIRD_PARTY_NOTICES.md](games/nmr-game/THIRD_PARTY_NOTICES.md) for these and every
  other dependency.
