# Problem-set builder: core

Pure TypeScript (no DOM, no React) behind the builder page at `/builder/`. A tutor draws, pastes or uploads
molecules, chooses cuts, and downloads a `structures.js` in the v17 format the game reads. Everything here
refuses with a reason rather than changing chemistry silently. Public text names no commercial drawing
program ("other drawing programs").

Tests: `pnpm test:game` (the suites beside each module, `mark/fragmentsFromCuts.test.ts`,
`packages/clipboard-adapter/src/pngSelection.test.ts`, `scripts/build-name-index.test.ts`).

## Flow

1. **Step 1, Structures.** Put molecules on the canvas with `importStructureFile`, `importPastedText` or
   `importPastedPng`. Each returns `{ molecules, refused, notes }`. Append `molecules` as one undoable step;
   the editor's append endpoint remaps ids and places them. Show `refused` and `notes`.
2. **Next.** Commit any label being edited, then run `readBuilderCanvas(document)`. That gives one
   `BuilderMolecule` per molecule object, in page order: `{ status: "target", objectId, smiles, idcode, formula }`
   or `{ status: "refused", objectId, reason, smiles? }`.
3. **Step 2, Problems.** For each target, `defaultCuts(smiles)` gives `{ cuts, adjusted, fragments }`. A tap
   calls `toggleCut(smiles, cuts, bond)` and gets `{ ok: true, cuts, fragments }` or `{ ok: false, reason }`.
   The name comes from `createNameLookup().lookup(smiles)` and is undefined on a miss.
4. **Done.** `checkBuilderSet(set)` gives `{ ok: true, text, bank, parseMs }` (download `text` as
   `structures.js`) or `{ ok: false, issues, text? }` (show every issue, and do not download).

## Modules

### `readMolecule.ts`

- `readBuilderMolecule(object: MoleculeObject): BuilderMolecule`. It reads one object in an isolated
  one-object document with the game's own reader (`readDrawing` → `readGameDrawing`), so the reader's
  refusals are kept: lossy label expansions, R groups and unknown labels, radicals, unknown bond orders.
  Abbreviations such as Ph, OMe or CO2Et are read as the groups they stand for. On top of that it refuses:
  - `STEREO_REFUSAL`: a wedge, `@`, or an E/Z double bond outside a small ring. A double bond drawn with the
    bond tool states E or Z by its geometry. A pasted SMILES with no stated E/Z gets an open double bond and
    passes.
  - `SEVERAL_PARTS_REFUSAL`: salts, or pieces drawn as one object. Counterions are never split off.
  - `XENON_REFUSAL`.
  - `SIZE_REFUSAL`: more than 40 heavy atoms (`MAX_BUILDER_HEAVY_ATOMS` in `cuts.ts`), so the synchronous
    faithful check stays short. `cutTarget` throws `TOO_LARGE_FOR_SET` for such a target, so no cut, tap or
    check of it runs. A 40-carbon chain takes about 0.7 s for default cuts and their check on the iMac.
  - Whatever the game's reader refuses as a target (`targetSmilesRefusal`).
  - `ROUND_TRIP_REFUSAL`: a SMILES that does not read back as the same structure.
  - `NOT_CUTTABLE_REFUSAL`.
- The target SMILES is OpenChemLib's isomeric canonical SMILES. Bond indices for cuts refer to it.
- `idcode` is the stereo-sensitive chemistry fingerprint. Use it, with the object id, for "Back keeps edits".
  Two identical drawings give the same idcode but stay two problems, because their object ids differ.
- `readBuilderCanvas(document)` reads every molecule object on the active page.
- `builderTargetRefusal(smiles)` applies the same target rules to a SMILES, for a restored draft.

### `cuts.ts`

Bond indices are OpenChemLib's for the target after `removeExplicitHydrogens` (as `generateFragments`
numbers them).

- `isCuttableBond(cutTarget(smiles), bond)` is the one eligibility predicate. A bond is cuttable when it is
  order 1 and not aromatic, between two heavy atoms (never to H or D), and not a nitro N–O. Refusal texts:
  - `NOT_SINGLE` ("Only single bonds can be cut")
  - `HYDROGEN_BOND`
  - `NITRO_BOND`
  - `NO_SUCH_BOND`

  `cuttableBonds(smiles)` lists the cuttable bonds, for hit areas.
- `defaultCuts(smiles)`: the generator's grouping without the cuts that are not cuttable. If that fails
  the faithful check, cuts are removed highest bond index first until it passes, and `adjusted: true` says
  so; show that on the tile. It returns undefined when not even the uncut target passes.
- `toggleCut(smiles, cuts, bond)`: a refused tap returns the bond's refusal, or `CANNOT_JOIN` ("These cuts
  would leave a piece the game cannot join").
- `fragmentsForCuts(smiles, cuts)` returns `BuilderFragments`:
  - `cuts`, sorted;
  - `templates`, the cut pieces, with `source` on atoms and on open-valence bonds (map a piece's atoms back
    to the tile's atoms with it);
  - `readBack`, the same pieces as the game will read them;
  - `startHere`: 0, or null for one card.

  The Start here piece is first and the rest follow in the generator's deterministic order.
  `startHereIndex` and `fragmentWeight` are the rule: the heaviest piece (isotope masses, implicit and
  explicit H, open valences weigh nothing), ties to more open valences, then to the generator's order.
- `faithfulCheck(smiles, cuts)` returns `{ ok: true, fragments }` or `{ ok: false, failures }`. It checks
  (a) to (f) from the plan:
  - (a) every atom is in exactly one piece;
  - (b) two single open valences per cut and no others;
  - (c) every uncut bond is kept;
  - (d) each piece reads back as the same piece (an isomorphism, with charges, isotopes and H);
  - (e) the game's `checkFragmentsBuildTarget` gives `buildable`;
  - (f) joining the read-back pieces along their cut bonds gives the target, as the game judges an assembly
    (`assembledGraphSolves`).

  The result is cached. Treat it as read-only.

### `writeStructuresFile.ts`

- `BuilderSet`, the input:

  ```ts
  { defaultTimeLimit?: number; levels: { title: string; problems: { name: string; smiles: string; hint?: string; timeLimit?: number; cuts: number[] }[] }[] }
  ```

  `defaultTimeLimit` is 25 when absent.
- `builderSetIssues(set)` lists every problem before anything is written. Each issue carries `level` and
  `problem` indices, so it can be shown on the right tile. It covers:
  - at most `MAX_BUILDER_PROBLEMS` (60) problems;
  - no empty level and no empty title;
  - a name on every problem;
  - positive, finite time limits;
  - target rules and the faithful check.
- `writeStructuresFile(set)` returns the text: a header comment, then
  `window.NMR_STRUCTURES = {...};` as indented JSON. Text fields are trimmed, Unicode is kept, and a
  fragment's `formula` and `openValencies` come from its read-back. It throws `BuilderSetError`.
- `checkBuilderSet(set)` is plan decision 4. It writes the set, then parses that exact text with the game's
  `parseStructuresFile` at the game's limits. It passes only when the parse has zero notices and returns
  every level and problem exactly as written, with no fragment error and no target or check deferred.
  `parseMs` is the parse time. A 60-problem set parses in about 0.3 s on the iMac (0.4 s with the whole game
  suite running beside it), against the reader's 1.5 s file budget. Done must download exactly `text`.

### `importStructures.ts`

Bounds:

- `MAX_IMPORT_BYTES` is 5 MB per file or picture;
- `MAX_PASTE_CHARS` is 100,000;
- `MAX_PASTE_LINES` is 100 SMILES per paste.

Imports never throw, apart from an aborted paste.

- `importStructureFile(name, bytes)` reads .cdx (bytes), .cdxml and .chemdraft (UTF-8; a ChemDraft CDXML
  envelope or the JSON document) through the app's `openNativeDocument`.
  - Every page is read, and the first note states the page count.
  - A file whose visible layer was edited elsewhere uses the ChemDraft document inside it, with the note
    `VISIBLE_LAYER_EDITED`.
  - A page that holds a bracket, a bracket group or a repeat count of any kind, or that a bracket or
    repeat-unit reader warning names, is refused as a whole with `BRACKETS_REFUSAL`. Such a warning that
    names no page refuses every page. This applies to pasted CDXML and selections too.
  - Any other reader warning that may touch chemistry refuses the molecule it names, or the whole file
    when it names none (for example an unknown element or a dashed bond read as dative).
  - Informational warnings are listed (the `INFORMATIONAL_WARNING` allowlist).
  - Objects that are not molecules are counted in a note.
- `importPastedText(text, deps)` accepts:
  - SMILES, one per line, with an optional name after each;
  - ChemDraft's own CDXML (with its embedded document);
  - ChemDraft's selection JSON.

  Anything else gets `FOREIGN_PASTE`, one plain line. `deps = await appSmilesPasteDeps()` is the app's
  SMILES paste path (`depictSmilesForPaste`, `verifySmilesPaste`), loaded on first use. Each pasted molecule
  must read back, by the game's reader, as its SMILES: the same stereo-, isotope- and charge-sensitive
  idcode. If it does not, it is refused with `PASTE_LOSES_CHEMISTRY`. The OpenChemLib fallback depiction
  draws no isotope label, so an isotope SMILES pasted through it is refused rather than added without its
  label.
- `importPastedPng(bytes)` reads ChemDraft's embedded selection from a clipboard PNG
  (`readChemDraftSelectionFromPng` in `packages/clipboard-adapter/src/pngSelection.ts`, which returns it
  only from a well-framed picture: IHDR first, at least one IDAT, a valid IEND). When the browser
  dropped it, the result is `PNG_WITHOUT_DRAWING`, which says to use Copy As SMILES or to upload a
  .chemdraft file.
- Paste routing (canvas or paste box only) is the page's job: text fields keep their native paste.

### `nameLookup.ts`

- `createNameLookup(load?)` returns `{ lookup(smiles): Promise<string | undefined> }`, which never rejects.
  - Mark Elliott's built-in names come first (60 of them, by idcode).
  - Then the reverse index at `NAME_INDEX_URL` (`/builder/name-index.json`, same origin, fetched once, on
    the first lookup that needs it, and only by the builder page).
  - A miss is undefined and leaves the name box empty.
  - A failed fetch is a miss and is retried on the next lookup.
- The page must not overwrite a name the tutor typed, and must drop a late result.
- The index is built at `pnpm build:game` time by `scripts/build-name-index.mjs` from
  `data/names/dictionary.tsv.gz`, into `apps/desktop/dist/builder/name-index.json`. It is about 0.3 MB
  (about 0.1 MB gzipped, 7,176 names) and takes a few seconds. It is not committed.
- A name is suggested only with positive chemical-name provenance: a column-5 name (one OPSIN understood),
  or a column-2 name with the dictionary README's `!` marker (one upstream preferred). An unmarked column-2
  name is never suggested, because a lowercase brand name ("xanax") cannot be told from a chemical name.
- Dev server (`pnpm dev:game`): the index is not built, so lookups miss until it is. Run
  `node scripts/build-name-index.mjs --out apps/desktop/public/builder/name-index.json` for a local copy, and
  do not commit it.
- Name choice is documented in the script's header. In short:
  - English-looking names only;
  - no capitals except locants, so no trade names or codes;
  - a name in both dictionary columns first, then the shortest;
  - ambiguous idcodes get no name;
  - rows that state stereo are skipped, because a builder target never does.
