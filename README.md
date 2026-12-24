# ChemDraft NMR Game: Spectrum Match

Spectrum Match is a browser game for teaching NMR. The live game is at https://game.chemdraft.ai.
Its root page is **NMR Match**: Mark Elliott's game design, in which you sketch a molecule until its
predicted ¹H spectrum matches a target spectrum, run on ChemDraft's chemistry. The earlier game, drawn
in ChemDraft's own editor and scored on ¹H and ¹³C, is still at
[/classic/](https://game.chemdraft.ai/classic/).

Tutors who want to use their own problems should read [docs/TUTORS.md](docs/TUTORS.md).

This repository is a standalone fork of [ChemDraft](https://github.com/jgassens/ChemDraft) (see
[UPSTREAM.md](UPSTREAM.md)) with the game backend in [`games/nmr-game`](games/nmr-game). It is not
merged back into ChemDraft.

## NMR Match: front end and backend

The front end is a port of Mark Elliott's NMR Match page (`free-draw-version.html`) to TypeScript in
[`apps/desktop/src/game/mark`](apps/desktop/src/game/mark): his layout, colours, fonts, splash screen,
header (problem n/N, formula, hint, timer bar with its 10 s grace period, score), level
navigation, drawing canvas and tools, spectrum renderer (his multiplet sticks and Lorentzian lineshape),
celebration and confetti, and his 60 problems in five levels (with Diethyl Malonate corrected to
CCOC(=O)CC(=O)OCC). Additions: a Draw | Fragments mode switch, a timer on/off checkbox in the timer
pill (on by default; with it off a solve earns the 500 base points), an options panel (the gear: How to
play, the magnet's field strength, 100 MHz until the player picks another, the build area, *Load
structures.js*, the Problem Setter and the debug panel's switch), the model download progress on the
splash screen, and scoring each problem once (re-solving it, in either mode, earns no more points).

**Fragments mode** is the fragment-assembly game of his v7 page
(`nmr_match_unified_h_nmr_structure_elucidation_v7.html`), without his primary fragment: every card is a
loose fragment with open valences drawn as `*`, and none is special. Click one open valence and then
another of the same bond order to join them, card to card, piece to piece, or two of one piece to close a
ring (clicking the same one again or empty space cancels); joined pieces are drawn as one cluster.
*Break a Bond* (then click a joined bond's scissors), *Undo* (Ctrl/Cmd+Z), *Reset* and Escape work as on
his page. The structure is the current piece: the one the player last joined into, broke, dragged or
tapped. Its remaining open valences count as H, the header's *Assembled:* formula and the live spectrum
are of that structure, and it is solved by the same identity check as Draw mode. Nothing is predicted
until the first join, however many cards were dealt, and a break that leaves no joined bond anywhere
empties the predicted trace again. The one exception is a card with no open valence: it is a finished
structure, so tapping or dragging it makes it the current piece at any time. After a join, a break, an
Undo or a resize, the piece just made is shown whole, a card that has to move goes to the nearest free
place inside the visible board, and a card that need not move stays put; only when the cards cannot all
fit is the board scrollable to what lies outside it. Ethyl Acetate and Diethyl Ether use the fragment
lists of his `structures.js`; every other problem's fragments are generated from its SMILES
(`fragments.ts`): one per heavy atom with its hydrogens, except that a carbonyl C=O, a nitrile C≡N, a
nitro group and an aromatic ring with its ring H stay whole (in an acid or ester only the C=O stays
merged); each cut bond is one open valence on both sides. The cards are listed in a fixed order (the
fragment holding the SMILES's first heavy atom, then the others shuffled the same way every time), which
decides nothing in play. A test reassembles all 60 problems
from their fragments and checks the identity. Differences from his page: fragments and clusters can be
dragged to move them, new fragments are laid out without overlap, two fragments already in one cluster
can be joined (ring closure, so 1,4-dioxane can be built from one-atom fragments), *Reset* deals the
fragments again without restarting the timer, and the timer, score and celebration are the Draw page's.
*Load structures.js*, in the options panel, reads a question bank in his format as data (`structuresFile.ts`): the file may
contain only comments and `const`/`let`/`var` declarations of object, array, string, number and boolean
literals; anything else (a function call, an expression, a template string) is rejected with its line and
column, and nothing in the file is executed.

Everything behind it is ChemDraft:

| Concern | Where |
| --- | --- |
| Structure | His drawing graph is converted directly into an OpenChemLib `Molecule` (`molecule.ts`): elements, charges, bond orders, aromatic flags resolved to a Kekulé structure. Implicit hydrogens, formulas, SMILES and stereocentres are OpenChemLib's. |
| ¹H prediction | Only the ChemDraft predictor, in the game's prediction worker (`predictor.ts`, `../prediction.worker.ts`): the GNN, with the HOSE lookup while the model downloads, where the GNN declines an atom, or if the model cannot load; plus the game's diastereotopic CH2 split and exchangeable-proton estimates. The target is the prediction for the problem's SMILES; the live spectrum is the prediction for the drawing, 250 ms after the last edit (a later edit supersedes an earlier one). Both are refreshed when the GNN finishes loading. His rule-based predictor is not included. |
| Spectra | `multiplets.ts` turns our peaks (shift, proton count, multiplicity, first-order couplings with partner counts) into his multiplets; couplings are never invented, so an `m` without partner counts and an exchangeable broad singlet are single lines. Rule-estimate peaks are labelled with ≈ in the spectrum and named as rule estimates in the debug panel, which shows each peak's source (GNN, HOSE or rule estimate). |
| Structure (Fragments) | Fragment SMILES (with `*`) are read by OpenChemLib (`fragments.ts`); the current piece becomes the same kind of graph and the same OpenChemLib `Molecule`, with H on its open valences (`assembly.ts`). |
| Answers | Solved means the drawing has the answer's identity by `games/nmr-game/src/puzzles/identity.ts` (`predictionInputIdCode`), not a spectrum comparison (`solved.ts`). |

The page has no inline script, loads no script from a CDN and uses no `eval` or `new Function`. The
Tailwind classes he used are compiled into `styles/tailwind.css` (Tailwind 3.4.17, the version his
page got from the Play CDN), and Inter and JetBrains Mono are self-hosted in `styles/fonts`.

## How to play the classic game (/classic/)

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

Code layout: the NMR Match page is in [`apps/desktop/src/game/mark`](apps/desktop/src/game/mark); the
game build (`vite --mode game`, see `apps/desktop/gameVite.ts`) serves it at the root and the classic
game (`apps/desktop/classic/index.html`) at `/classic/`. The classic game's UI and controller are in
[`apps/desktop/src/game`](apps/desktop/src/game) (see its [README](apps/desktop/src/game/README.md) and
[design checklist](apps/desktop/src/game/ui/DESIGN.md)); the puzzle bank, puzzle codes, scoring,
identity code and the predictor wrapper are in [`games/nmr-game`](games/nmr-game).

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
- The NMR Match front end is ported from Mark Elliott's pages; Inter and JetBrains Mono are under the
  SIL Open Font License 1.1 (see [NOTICE](NOTICE)).
- The game backend in `games/nmr-game` is MIT: see [games/nmr-game/LICENSE](games/nmr-game/LICENSE).
- The predictor's model weights and HOSE statistics are derived from NMRShiftDB2 and are not MIT: they
  are under the nmrshiftdb2 Database License (share-alike and attribution). See
  [games/nmr-game/NMRSHIFTDB2_LICENSE.md](games/nmr-game/NMRSHIFTDB2_LICENSE.md) and
  [games/nmr-game/THIRD_PARTY_NOTICES.md](games/nmr-game/THIRD_PARTY_NOTICES.md) for these and every
  other dependency.
