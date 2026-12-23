# Problem Setter: core

The Problem Setter is the problem-set builder at `/builder/`. This folder is its core: pure TypeScript (no DOM,
no React). A tutor draws, pastes or uploads molecules, chooses cuts, and downloads a `structures.js` in the v17
format the game reads. Everything here refuses with a reason rather than changing chemistry silently. Public text
names no commercial drawing program ("other drawing programs").

Tests: `pnpm test:game` (the suites beside each module, `mark/brackets.test.ts`, `mark/fragmentsFromCuts.test.ts`,
`packages/clipboard-adapter/src/pngSelection.test.ts`, `scripts/build-name-index.test.ts`).

## Flow

1. **Step 1, Structures.** Put molecules on the canvas with `importStructureFile`, `importPastedText` or
   `importPastedPng`. Each returns `{ molecules, refused, notes }`. Append `molecules` as one undoable step;
   the editor's append endpoint remaps ids and places them, and refuses anything `findBracket` finds. Show
   `refused` and `notes`.
2. **Next.** Commit any label being edited. Refuse more than 60 molecules with `countCanvasMolecules(document)`
   before reading anything, then run `readCanvas(document)`:
   - `{ status: "refused", reason, detail? }`: show `reason` (`BRACKETS_REFUSAL` or `TOO_MANY_MOLECULES(n)`),
     and make no tiles;
   - `{ status: "read", molecules }`: one `BuilderMolecule` per molecule object, in page order:
     `{ status: "target", objectId, smiles, idcode, formula }` or `{ status: "refused", objectId, reason, smiles? }`.
3. **Step 2, Problems.** All chemistry runs in the worker, through one client:
   `const checks = createBuilderChecks()` (`checksClient.ts`). Use the tile's problem id as `tile`.
   - `await checks.defaultCuts(tile, smiles)` gives `{ status: "cuts", cuts, adjusted, fragments }` or
     `{ status: "none", reason, timedOut }`. With `TOO_MANY_WAYS` the tile starts uncut and the tutor marks the
     cuts; with `NOT_CUTTABLE_REFUSAL` (or a target refusal) it cannot be offered.
   - A tap: `await checks.toggleCut(tile, smiles, cuts, bond)` gives `{ status: "ok", cuts, fragments }` or
     `{ status: "refused", reason, timedOut? }`.
   - A restored draft's cuts: `await checks.checkCuts(tile, smiles, cuts)`, with the same answers.
   - Any of them may resolve `{ status: "cancelled" }`: a newer request for the same tile replaced it. Ignore it.
   - The name comes from `createNameLookup().lookup(smiles)` and is undefined on a miss. A name typed after a
     pasted SMILES (`ImportResult.names`, cut to `MAX_PROBLEM_NAME_LENGTH` with `limitName` from `limits.ts`, as
     the Name field cuts a paste) comes first: it is the problem's name, and the lookup is asked only for problems
     without one. A typed name belongs to the canvas object its paste became: the same SMILES pasted again
     without a name is looked up.
4. **Done.** `await checks.checkSet(set)` gives `{ status: "ok", text, parseMs }` (download exactly `text` as
   `structures.js`) or `{ status: "refused", issues, text? }` (show every issue, and do not download).

## Modules

### `mark/brackets.ts`: the one bracket detector

- `findBracket(document: ChemDraftDocument): string | undefined`: a plain description of the first bracket in a
  document ("a bracket (object b1, page 1)", "a bracketedgroup (object u1, page 1)", ...), or undefined. Never
  throws.
  - It walks every page and every object, whatever its type, with all its nested data: raw, unknown,
    compatibility and embedded data (a bracket group kept inside an unknown `embeddedobject`), raw markup kept as
    text, and the document's preserved native extensions.
  - A bracket is a `bracket` object, any key containing "bracket" or "repeat" (`repeatCount`, `BracketUsage`,
    `cdxmlBracketMembers`, ...), any type or name containing either word, or, in markup, an element or attribute
    so named. Nesting deeper than 64 levels counts as a bracket.
  - Captions and labels a person wrote are not read as brackets.
- `BRACKETS_REFUSAL`: the one plain message, "Brackets and repeat units are not supported in problem sets; remove
  them and try again." `importStructures.ts` and `readMolecule.ts` re-export it.
- Who calls it:
  - the imports, page by page;
  - the editor's append endpoint;
  - `readCanvas`. It is the authoritative gate: a bracket drawn by hand (Shift+T)
    never reaches a tile or the file.

### `readMolecule.ts`

- `readBuilderMolecule(object: MoleculeObject): BuilderMolecule`. It reads one object in an isolated
  one-object document with the game's own reader (`readDrawing` → `readGameDrawing`), so the reader's
  refusals are kept: lossy label expansions, R groups and unknown labels, radicals, unknown bond orders.
  Abbreviations such as Ph, OMe or CO2Et are read as the groups they stand for. Reading is cheap: no cut or
  faithful check runs here. On top of the game's reader it refuses:
  - `BRACKETS_REFUSAL`: the object carries bracket or repeat data of its own.
  - `STEREO_REFUSAL`: a wedge, `@`, or an E/Z double bond outside a small ring. A double bond drawn with the
    bond tool states E or Z by its geometry. A pasted SMILES with no stated E/Z gets an open double bond and
    passes.
  - `SEVERAL_PARTS_REFUSAL`: salts, or pieces drawn as one object. Counterions are never split off.
  - `XENON_REFUSAL`.
  - `RADICAL_REFUSAL`: an unpaired electron; `CHARGE_REFUSAL` when it sits on a charged atom (a chloride
    bonded to carbon: a charge that atom cannot carry with its bonds).
  - The Problem Setter's valence table (`valenceTable.ts`, `tableFinding`), on the drawing as the game read it
    and on its SMILES. OpenChemLib's own valence model (`getFreeValence`, abnormal valences, `validate()`) is
    never asked. An atom's occupied valence (bond orders, hydrogen atoms of their own included, plus implicit
    hydrogens) must be one the table allows: C 4 (C+ 3, C- 3); N 3 (N+ 4, N- 2); O 2 (O+ 3, O- 1); S 2, 4 or 6
    (S+ 3: a sulfoxide written `C[S+](C)[O-]`, or a sulfonium); P 3 or 5; F, Cl, Br, I 1; B 3; H 1 (D and T
    are H). Refusals:
    - `ELEMENT_REFUSAL(symbol)`: an element the table does not list (silicon, selenium, ...);
    - `CHARGE_NOT_TAKEN_REFUSAL(atom)`: a charge it does not list for the element (phosphonium P+, borate B-);
      the message lists the charges taken (`TABLE_CHARGED_NAMES`: C+, C-, N+, N-, O+, O- and S+);
    - `VALENCE_REFUSAL(atom, occupied, allowed)`: a carbon with five bonds, a neutral nitrogen with four.
  - `SIZE_REFUSAL`: more than 40 heavy atoms (`MAX_BUILDER_HEAVY_ATOMS` in `cuts.ts`, the owner's cap).
    `cutTarget` throws `TOO_LARGE_FOR_SET` for such a target, so no cut, tap or check of it runs.
  - Whatever the game's reader refuses as a target (`targetSmilesRefusal`).
  - `ROUND_TRIP_REFUSAL`: a SMILES that does not read back as the same structure. It is judged before the wedge
    refusal, so the tutor's "Play without stereo" (offered only for `STEREO_REFUSAL`) never skips it.
  - A target that cannot be cut even uncut is no longer refused here. The worker's default cuts say so
    (`NOT_CUTTABLE_REFUSAL`, defined in `cuts.ts` and re-exported here).
- The target SMILES is OpenChemLib's isomeric SMILES of the drawing. Bond indices for cuts refer to it. Its text
  is not canonical (OpenChemLib's `toIsomericSmiles` depends on the atom order and Kekulé form it starts from), so
  identity is always compared by idcode, never by SMILES text.
- `idcode` is the stereo-sensitive chemistry fingerprint. Use it, with the object id, for "Back keeps edits".
  Two identical drawings give the same idcode but stay two problems, because their object ids differ.
- `countCanvasMolecules(document): number`: the molecule objects on the active page. It reads nothing.
- `readCanvas(document): CanvasReading` reads the canvas into tiles, or refuses it whole:
  - `{ status: "refused", reason: BRACKETS_REFUSAL, detail }` when `findBracket(document)` finds a bracket;
  - `{ status: "refused", reason: TOO_MANY_MOLECULES(count) }` for more than `MAX_BUILDER_PROBLEMS` (60), before
    any molecule is read;
  - else `{ status: "read", molecules }`.
- `builderTargetRefusal(smiles)` applies the same cheap target rules to a SMILES, for a restored draft.

### `cuts.ts`

Bond indices are OpenChemLib's for the target after `removeExplicitHydrogens` (as `generateFragments`
numbers them). Every check here keeps a time budget (`CHECK_BUDGET_MS`, 2 s, in `limits.ts`). The page runs
them in the worker (`checksClient.ts`); the synchronous forms are what the worker runs and what tests call.

- `isCuttableBond(cutTarget(smiles), bond)` is the one eligibility predicate. A bond is cuttable when it is
  order 1 and not aromatic, between two heavy atoms (never to H or D), and not a nitro N–O. Refusal texts:
  - `NOT_SINGLE` ("Only single bonds can be cut")
  - `HYDROGEN_BOND`
  - `NITRO_BOND`
  - `NO_SUCH_BOND`

  `cuttableBonds(smiles)` lists the cuttable bonds, for hit areas. It is cheap, and the page may call it directly.
- `defaultCutsWithin(smiles, budgetMs = 2000): DefaultCutsOutcome` works as follows:
  - It starts from the generator's grouping without the cuts that are not cuttable.
  - If that fails the faithful check, cuts are removed highest bond index first until it passes, and
    `adjusted: true` says so. Show that on the tile.
  - Every check and retry shares the one budget.
  - It returns `{ status: "cuts", cuts, adjusted, fragments }`, or `{ status: "none", reason, timedOut }`:
    - `TOO_MANY_WAYS` ("Too many ways to cut this one automatically: mark the cuts yourself.") when the budget
      ran out;
    - `NOT_CUTTABLE_REFUSAL` when not even the uncut target passes;
    - `HYDROGEN_ONLY_REFUSAL` when every atom is hydrogen (including H2), because the game rejects hydrogen-only fragments;
    - the target's own refusal.
  - `defaultCuts(smiles)` is the same, giving `DefaultCuts | undefined`.
- `checkCuts(smiles, cuts, budgetMs)` and `toggleCut(smiles, cuts, bond, budgetMs)` give
  `{ ok: true, cuts, fragments }` or `{ ok: false, reason, timedOut? }`. The reason is one of:
  - the bond's refusal;
  - `CANNOT_JOIN` ("These cuts would leave a piece the game cannot join");
  - `CHECK_TOO_LONG` ("Checking these cuts took too long. Cut fewer bonds, or cut them elsewhere.").
- `fragmentsForCuts(smiles, cuts)` returns `BuilderFragments` with no check. It is cheap enough for drawing a
  tile:
  - `cuts`, sorted;
  - `templates`, the cut pieces, with `source` on atoms and on open-valence bonds (map a piece's atoms back
    to the tile's atoms with it);
  - `readBack`, the same pieces as the game will read them;
  - `startHere`: 0, or null for one card.

  The Start here piece is first and the rest follow in the generator's deterministic order.
  `startHereIndex` and `fragmentWeight` are the default rule: the heaviest piece (isotope masses, implicit and
  explicit H, open valences weigh nothing), ties to more open valences, then to the generator's order.
  `fragmentsStartingAtAtom(fragments, atom)` instead puts the piece holding the tutor's chosen target atom first,
  preserving the parallel `templates` and `readBack` order; after a cut or join it follows that atom to its new
  piece, and an absent atom leaves the default choice unchanged. The atom is builder-only state: the exported
  format still carries Start here solely by putting that fragment first.
- `faithfulCheck(smiles, cuts, nodeBudget?, deadline?)` returns `{ ok: true, fragments }` or
  `{ ok: false, failures, timedOut? }`. It checks (a) to (f) from the plan:
  - (a) every atom is in exactly one piece;
  - (b) two single open valences per cut and no others;
  - (c) every uncut bond is kept;
  - (d) each piece reads back as the same piece (an isomorphism, with charges, isotopes and H);
  - (e) the game's `checkFragmentsBuildTarget` gives `buildable` (it tries the pieces in an order of its own, so
    whichever atom is Start here the verdict is the same; the cost can move by a node or so, as two pieces with
    one SMILES may hold their atoms in different orders);
  - (f) joining the read-back pieces along their cut bonds gives the target, as the game judges an assembly
    (`assembledGraphSolves`).

  `deadline` is a `now()` time (`limits.ts`). It is looked at between the steps and inside (e). A result that
  ran out of time (`timedOut`) is not cached; every other result is. Treat it as read-only.

### `checks.ts`, `checksWorker.ts`, `checksClient.ts`: the checks off the UI thread

`checksWorker.ts` is a module Web Worker. The game build's Vite config sets `worker.format: "es"` for every mode.
It only boots: `installChecksWorker(self)` installs the handler from `checks.ts` synchronously and posts
`{ kind: "ready" }`.

- `createBuilderChecks(options?): BuilderChecks`. The options are:
  - `workerFactory`: the default is the module worker, or `createInThreadChecksWorker` where there is no
    `Worker`, as in jsdom tests;
  - `budgetMs`: 2000;
  - `graceMs`: 1500;
  - `startupMs`: 20000.
- `BuilderChecks`:
  - `defaultCuts(tile, smiles): Promise<DefaultCutsReply>`
  - `checkCuts(tile, smiles, cuts): Promise<CutsReply>`
  - `toggleCut(tile, smiles, cuts, bond): Promise<CutsReply>`
  - `checkSet(set: BuilderSet): Promise<SetReply>`
  - `cancel(tile): void`
  - `dispose(): void`
- Replies. Every one may also be `{ status: "cancelled" }`.
  - `DefaultCutsReply`: `{ status: "cuts", cuts, adjusted, fragments }` or `{ status: "none", reason, timedOut }`.
  - `CutsReply`: `{ status: "ok", cuts, fragments }` or `{ status: "refused", reason, timedOut? }`.
  - `SetReply`: `{ status: "ok", text, parseMs }` or `{ status: "refused", issues: BuilderSetIssue[], text? }`.
- Budget:
  - Every request for a target shares one budget of 2 s, and default cuts' retries count against it. The
    worker keeps it itself.
  - A worker that has not answered after the budget plus 1.5 s is terminated. Its request gets the plain
    refusal: `TOO_MANY_WAYS`, `CHECK_TOO_LONG`, or for Done `SET_CHECK_TOO_LONG`. The next request starts a new
    worker. One step of a check can run about 0.3 s past the deadline on the iMac before it looks again, so the
    stop is the hard bound.
- Order and cancelling:
  - Requests run one at a time, in order.
  - A newer request for the same tile cancels the older one, which resolves `cancelled` at once and never
    delivers. A running one is stopped.
  - Done uses its own tile, `SET_TILE`.
- Done (`checkSet`):
  - each problem's faithful check gets 2 s of its own;
  - the exact text is parsed at the game's own limits, `GAME_READ_LIMITS`: `TOTAL_CHECK_NODES` 1,000,000 and
    `TOTAL_CHECK_MS` 1500 shared across the file;
  - its hard stop is 2 s per problem plus 1.5 s plus the grace.
- Failures:
  - A worker that crashes, or does not start within `startupMs`, fails its requests with
    `CHECKS_FAILED(message)`.
  - After `MAX_WORKER_FAILURES` (3) such failures, every request fails at once. Stops for time do not count as
    failures.

### `writeStructuresFile.ts`

- `BuilderSet`, the input:

  ```ts
  { defaultTimeLimit?: number; levels: { title: string; problems: { name: string; smiles: string; hint?: string; timeLimit?: number; cuts: number[]; startAtom?: number }[] }[] }
  ```

  `defaultTimeLimit` is 25 when absent.
- `builderSetIssues(set, budgetMs = 2000)` lists every problem before anything is written. Each issue carries `level` and
  `problem` indices, so it can be shown on the right tile. It covers:
  - at most `MAX_BUILDER_PROBLEMS` (60) problems;
  - no empty level and no empty title;
  - a name on every problem;
  - positive, finite time limits;
  - target rules and the faithful check, each problem within its own budget (a check that does not fit is an
    issue, never a stall).
- `writeStructuresFile(set)` returns the text: a header comment, then
  `window.NMR_STRUCTURES = {...};` as indented JSON. Text fields are trimmed, Unicode is kept, and a
  fragment's `formula` and `openValencies` come from its read-back. It throws `BuilderSetError`.
- `checkBuilderSet(set, limits?, clock?, budgetMs?)` is plan decision 4. The page calls it through the worker
  (`checks.checkSet`). It writes the set, then parses that exact text with the game's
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
  - A page is refused as a whole with `BRACKETS_REFUSAL` when `findBracket` finds a bracket on it, or when a
    bracket or repeat-unit reader warning names it. Such a warning that names no page, or a bracket in the
    document's preserved fields, refuses every page. This applies to pasted CDXML and selections too.
  - Any other reader warning that may touch chemistry refuses the molecule it names, or the whole file
    when it names none (for example an unknown element or a dashed bond read as dative).
  - Informational warnings are listed (the `INFORMATIONAL_WARNING` allowlist).
  - Objects that are not molecules are counted in a note.
- `importPastedText(text, deps)` accepts:
  - SMILES, one per line, with an optional name after each (the rest of the line, trimmed, as typed: returned
    in `names`, index for index with `molecules`; it never decides whether a line is SMILES);
  - ChemDraft's own CDXML (with its embedded document);
  - ChemDraft's selection JSON.

  Anything else gets `FOREIGN_PASTE`, one plain line. `deps = await appSmilesPasteDeps()` draws each SMILES
  with the chemistry the game itself runs under the site's script policy: OpenChemLib
  (`depictSmilesWithOpenChemLib`: the ocl-adapter's `depictSmiles2D`, with every isotope its molfile states
  carried onto its atom, and deuterium and tritium as the elements D and T), then ChemDraft's
  `createSmilesMolecule`. RDKit is never started: its JavaScript glue (Emscripten's embind) builds functions
  with `new Function(...)` as it loads, which the site's `script-src 'self' 'wasm-unsafe-eval'` refuses.

  SMILES paste is a deliberately narrow subset. OpenChemLib normalizes some structures while it parses them (a
  nitro group given charges, a hydrogen added), so a check of its reading against itself proves nothing; each
  line is checked against the text as **written** (`writtenSmiles.ts`, which reads it without OpenChemLib) and
  the valence table above. Anything outside the subset is refused with a plain message; drawing on the canvas
  stays fully supported. In order, per line:
  0. For the whole paste, before the first line: whether it is a SMILES list at all (`smilesShaped`, one linear
     pass per line that decides what the clipboard adapter's `looksLikeSmilesStrict` decides, without a pattern
     that can backtrack; a test checks the two agree on 5,000 generated strings). A batch of 50 lines of 1,999
     characters is judged in a few milliseconds, and the page gets a turn before each line's own checks, the first
     included (`pasteChecks.test.ts` times the work before the first turn).
  1. Before any parser reads it:
     - a CXSMILES block (`CXSMILES_REFUSAL`);
     - a line longer than `MAX_WRITTEN_LINE_CHARS` (2,000) characters (`PASTE_LINE_TOO_LONG`), before it is
       tokenized;
     - a stereo mark `/`, `\` or `@` (`PASTE_STEREO`: draw it on the canvas, where the tutor can choose Play
       without stereo);
     - more than `MAX_PASTE_WRITTEN_ATOMS` (200) written atoms of any kind (`PASTE_TOO_MANY_ATOMS`);
     - more than 40 heavy atoms (`PASTE_TOO_LARGE`). D, T, [2H], [3H], [D], [T] and [H] count as hydrogens, not
       heavy atoms;
     - '.' (`PASTE_SEVERAL_PARTS`);
     - text outside the strict subset `readWrittenSmiles` reads: organic-subset atoms, bracket atoms without
       stereo, bonds `- = # :`, branches and ring closures (`PASTE_UNREADABLE`). A branch opens on an atom, after
       at most one bond symbol: `C()C`, `C((C))`, `C(=)C`, unbalanced branches and a branch that opens on a ring
       label (`C(1)CC1`) are refused, and so is `:` unless both ends are written aromatic. A ring label straight
       after a branch closes belongs to the atom the branch hangs from: `C(C)1CC1` is methylcyclopropane;
     - an element the table does not list (`PASTE_ELEMENT`);
     - an atom written aromatic (lowercase) that is on no ring (`writtenGraph` returns `"aromaticOutsideRing"`):
       `PASTE_AROMATIC_OUTSIDE_RING`. `c:c`, `c#n` and `c1ccccc1:c:c` are refused here, never read as ethene,
       hydrogen cyanide or styrene;
     - an aromatic ring the text cannot give alternating single and double bonds while keeping every explicit
       bond (`writtenGraph` finds no Kekulé assignment): `PASTE_AROMATIC_RING`, plus `PASTE_NH_HINT` when the
       text writes a ring nitrogen with no H (explicit hydrogens or not). `c1cccc1`, `c1ccnc1` and
       `c1-c-c-c-c-c-1` (which OpenChemLib would read as benzene) are refused here.
  2. OpenChemLib reads the line once. Its reading must be one part, without a radical, with exactly the charged
     atoms written, and pass the table, and it must be the graph the text writes (`compareGraphs`, below). The
     refusals:
     - a radical: `PASTE_AROMATIC_MISREAD` on an aromatic atom (the text's own Kekulé assignment exists, so the
       reading misread the ring: lowercase pyridine written with `=`); `PASTE_CHARGE` for a bonded chloride or a
       four-bonded S+; else `PASTE_RADICAL`;
     - `PASTE_CHARGES` when the charged atoms (element and charge) differ from the bracket atoms written with
       a charge. CN(=O)=O and CN=N#N are refused this way, not redrawn: "write the charges as you mean them,
       e.g. C[N+](=O)[O-]";
     - `PASTE_VALENCE`, `PASTE_CHARGE_NOT_TAKEN` from the table;
     - from the graph comparison: `PASTE_HYDROGEN_ISOTOPE` when the stated masses differ and a written D or T is
       missing (the mass comparison, the first step); `PASTE_CHECK_TOO_COMPLEX` when the bounded search ran out;
       else `PASTE_LOSES_CHEMISTRY`.
     - Aromaticity flags alone are never a difference: they are OpenChemLib's perception, not chemistry. A ring
       written aromatic that a reading holds as plain single and double bonds (2-pyridone `O=c1cccc[nH]1`,
       caffeine, theobromine, uracil) is accepted when its bonds are an allowed Kekulé assignment of the written
       ring: every written aromatic bond lands single or double, only on a ring bond between two atoms written
       aromatic (a `:` written between two rings, `c1ccccc1:c1ccccc1`, gets no relaxation), and every atom keeps its bond-order sum and
       hydrogens, so the double bonds fall exactly once on each atom that takes a ring double bond (the text's
       own assignment, `writtenGraph`) and nowhere else. Atoms, bond orders, charges, masses and hydrogens are
       compared as before; `c1-c-c-c-c-c-1` is still refused from its text.
  3. It is drawn and read by the game, and that reading goes through the same checks as step 2. It must also be
     OpenChemLib's reading: the same stereo-, isotope-, charge- and radical-sensitive idcode, for the game's
     reading and for its SMILES read again. The SMILES texts themselves are not compared: OpenChemLib's
     `toIsomericSmiles` depends on the atom order and Kekulé form it starts from (one naphthalene gives
     `c1cc2ccccc2cc1` or `c(cc1)cc2c1cccc2`), which refused fused aromatic rings such as `C1=CC=C2C=CC=CC2=C1`.
     A difference found only there is `PASTE_LOSES_CHEMISTRY` (a lost D or T was already named at the mass
     comparison).

  An atom is named by its written number only when the written-to-parsed mapping is certain: the line has no
  hydrogen atom of its own (OpenChemLib moves or drops those), and OpenChemLib has as many atoms as written,
  element by element in the written order. Otherwise the message names the element. The page gets a turn
  before each line. A line that lands costs, in all, three SMILES parses and one molfile parse: the importer's
  SMILES parse, the depiction's, the game's reading of the drawing (the molfile), and the read-back. A line with
  bracket atoms costs one more SMILES parse in the depiction (its bracket check reads the line again with atom
  maps), and one more again when a bracket atom is a hydrogen (`[2H]`, `[H]`: the depiction reads it with
  explicit hydrogens through a `SmilesParser` of its own). `pasteChecks.test.ts` counts every call at
  `SmilesParser.parseMolecule`, which `Molecule.fromSmiles` also goes through: `OCC` 3, `[13CH3]C(=O)OC` 4,
  `[2H]C(C)=O` 5, each with one molfile parse.
- `importPastedPng(bytes)` reads ChemDraft's embedded selection from a clipboard PNG
  (`readChemDraftSelectionFromPng` in `packages/clipboard-adapter/src/pngSelection.ts`, which returns it
  only from a well-framed picture: exactly one IHDR, first, 13 bytes, with a correct CRC; a correct CRC on every
  IDAT and at least one that is not empty; a valid IEND, last in the picture). When the browser
  dropped it, the result is `PNG_WITHOUT_DRAWING`, which says to use Copy As SMILES or to upload a
  .chemdraft file.
- Paste routing (canvas or paste box only) is the page's job: text fields keep their native paste.

### `valenceTable.ts` and `writtenSmiles.ts`

- `tableFinding(molecule)` is the valence table's verdict on an OpenChemLib molecule:
  `{ kind: "element" | "charge" | "valence", ... }` for the first atom it refuses, or undefined. A bond stored
  without an order (an unresolved delocalized bond) is refused too.
- `readWrittenSmiles(smiles)` reads the strict subset as written, with no OpenChemLib: atoms, and bonds with the
  symbol written (or none). It returns undefined outside it, and for any line over `MAX_WRITTEN_LINE_CHARS`.
- `countWrittenAtoms(smiles)` gives `{ all, heavy }`. It is linear, and it is the size gate.
- `writtenCharges` and `moleculeCharges` give the charged atoms of the text and of a reading.
- `writtenGraph(written)` is the full graph the text writes: `{ status: "graph", graph }`, or
  `"aromaticOutsideRing"` when an atom written aromatic is on no ring bond, `"kekule"` when its aromatic rings
  cannot alternate as written, or `"tooComplex"`. Every bond carries whether it is on a ring (`ring`); the
  relaxed comparison uses it.
  - Bonds: `-` single, `=` double, `#` triple, `:` aromatic, exactly as written. A bond with no symbol is aromatic
    between two aromatic atoms in a ring, else single (biphenyl's middle bond is single).
  - Kekulé: an aromatic atom takes one ring double bond when it has no `=` or `#` of its own and the table
    allows it (c, n and p with two bonds; not o, s or three-bonded n; a bracket atom when its written H and bonds
    fall one short of an allowed valence, as `[nH+]` and `[o+]` do). Those atoms are matched in pairs along
    aromatic bonds (a bounded search, most-constrained atom first); explicit bonds are kept as written.
  - Hydrogens: a bracket atom has those written; an organic-subset atom enough to reach the table's lowest
    valence not below its bonds after the Kekulé assignment (-1 when none: no reading has it). A plain `[H]`
    bonded once by a single bond to a heavy atom is counted on that atom; D and T stay atoms.
- `moleculeGraph(molecule)` is the same graph for a reading, with OpenChemLib's aromaticity and bond orders.
- `compareGraphs(written, landed, { orderCertain?, maxSteps? })` maps one onto the other. Every atom keeps its
  element, charge, mass, hydrogens, neighbour count and bond-order sum, and an atom written aromatic must land
  aromatic. Every bond keeps its adjacency, and a written aromatic bond must land aromatic. A written single,
  double or triple bond must land with that order, or inside a ring the reading holds aromatic: that is how a
  Kekulé spelling (`C1=CC=CC=C1`, `c1=c-c=c-c=c-1`) is the same ring as `c1ccccc1`, with equal per-atom sums. The
  written order is tried first when it is certain; otherwise (or when it does not fit) colour refinement and a
  bounded backtracking search (`MAX_SEARCH_STEPS`, 200,000) find a mapping. It gives `"same"`,
  `"hydrogenIsotope"` (masses differ and D or T is missing: the first check), `"differs"` or `"tooComplex"`. An
  isomer rewrite (`CC(C)CCC` read as `CCC(C)CC`, which has the same per-atom summary) is `"differs"`.
- Tests: `pasteChecks.test.ts`. Every expected atom fact and graph there is written out by hand.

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
  (about 0.1 MB gzipped, 6,799 names) and takes a few seconds. It is not committed.
- A name is suggested only with OPSIN's provenance: a column-5 name. Column 2 is never a source, because
  nothing in the dictionary verifies separately that one of its names is a chemical name, and a lowercase brand
  name ("xanax") cannot be told from one.
- A name the row marks with the README's `!` (a lookup preference, which brands carry too: "!xanax") is never
  suggested, from either column.
- Dev server (`pnpm dev:game`): the index is not built, so lookups miss until it is. Run
  `node scripts/build-name-index.mjs --out apps/desktop/public/builder/name-index.json` for a local copy, and
  do not commit it.
- Name choice is documented in the script's header. In short:
  - a leading racemate descriptor ((RS)-, (+/-)-, (±)-, rac-, DL-) is read off first, since no row read states
    a configuration: "(RS)-acetoin" offers acetoin (named Acetoin, not Gamma-hydroxy-beta-oxobutane);
  - English-looking names only;
  - no capitals except locants, so no trade names or codes;
  - the common English name first, before length: no non-English spelling when the row offers the English one,
    spaces and hyphens not compared (Naphthalin, Pyridin, Indol, Chinolin, Styrol, N-nitroso-piperidin,
    Dimethylsulfoxid; the name chosen keeps the row's own spelling), no class name or archaic alias (azole for pyrrole, m-diazine,
    carbinol, carboxyethane), no abbreviated `i-` prefix (i-propanol), then a one-word name at least ten other
    rows build their names on (thiophene over thiofuran);
  - then a name in both dictionary columns, then the shortest;
  - ambiguous idcodes get no name;
  - rows that state stereo are skipped, because a builder target never does.
