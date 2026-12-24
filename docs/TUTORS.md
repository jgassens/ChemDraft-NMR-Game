# Running NMR Match with your own problems

NMR Match (https://game.chemdraft.ai) ships with its own problems. You can give it yours. A set of problems is one
file, `structures.js`, and the easiest way to make one is the Problem Setter at https://game.chemdraft.ai/builder/
(also linked in the game, under **Options**, the gear at the top right). You draw or paste the molecules, decide how each one breaks
into pieces, and download the file. You don't have to touch any code.

## 1. Make a set in the Problem Setter

There are two steps and a Done button.

### Step 1: Structures

Every molecule on the canvas becomes one problem. There are three ways to get them there, and you can mix them.

- **Draw them.** The toolbar has single, double and triple bonds, a benzene ring, C, H, N, O, S, F, Cl and Br, an
  eraser, and Undo and Redo.
- **Paste them.** Paste SMILES, one per line, into the canvas or the paste box and the molecules come in at
  once. **Add** is for SMILES you typed or pasted into the box that haven't been brought in yet. A name typed after
  a SMILES on the same line becomes that problem's name, so `CCOC(C)=O ethyl acetate` gives a problem named ethyl
  acetate. A paste takes up to 100 lines, and that paste can also be a selection copied in ChemDraft, a ChemDraft
  CDXML, or a picture that still carries its ChemDraft drawing.
- **Upload a file** (.cdx, .cdxml or .chemdraft, up to 5 MB each). Every page of the file is read.

Drawings pasted from other programs are refused. Copy the structure as SMILES there and paste that instead.

Some molecules are turned away, each with its reason on screen. The ones you are most likely to meet:

- **Stated stereo** (a wedge, a hash, an `@` at a stereocentre, or `/` or `\` around a double bond). The pieces students join carry no stereo,
  so the game could only play that molecule in Draw mode. A drawn molecule still comes through to Step 2, and if
  it would be playable without the stereo, its tile offers **Play without stereo** (or **Play without E/Z**). That
  is your OK to play it without the configuration, and the tile says so afterwards. A pasted SMILES with `/`, `\`
  or `@` is refused outright; draw it instead and choose **Play without stereo**, or paste it without the marks. Be aware that a double bond drawn on
  the canvas states E or Z just by its shape, so a drawn alkene that could be E or Z (outside a small ring) needs
  that OK too. A terminal alkene can't be either, so it goes straight through, and so does a pasted SMILES with no
  `/` or `\`.
- **Salts and several pieces drawn as one molecule.** The game can play those only in Draw mode, so draw one
  connected molecule. Counterions are never split off for you.
- **More than 40 heavy atoms** in one molecule.
- **Only hydrogen.** The game rejects hydrogen-only fragments, so it cannot offer H2 or another molecule made only
  of hydrogen.
- **More than 60 molecules** on the canvas. A set holds at most 60 problems.

It also refuses brackets and repeat units, radicals, elements other than C, H, N, O, S, P, B, F, Cl, Br and I, and
an atom whose bonds don't add up to a valence it can have (a carbon with five bonds). In each case the message
says what to change.

Press **Next: problems** when the canvas is ready.

### Step 2: Problems

Each molecule now has a tile, grouped by level.

- **Name.** A name you pasted after the SMILES is already there. For the rest, the Setter fills in a name when it recognizes the molecule. Otherwise the box is empty and you type
  one. Every problem needs a name, and a name you type is never replaced.
- **Hint.** Shown in the game's header in place of the name. Leave it empty and the name is shown.
- **Time limit**, a positive number of seconds. It starts at 25.
- **Levels.** **Add a level** adds one, and you can retitle any level. Each level needs a title and at least one
  problem. **Remove level** works only on an empty
  level, and the last one always stays.
- **Order.** Drag a problem by its handle (on a phone, press and hold it), use its arrow buttons, or pick a level
  from its menu.
- **Cuts.** These decide the pieces (cards) a student joins in Fragments mode. Each tile starts with a default
  set of cuts. Tap a single bond to cut it, and tap it again to join it. Only single bonds between two heavy
  atoms can be cut (not aromatic bonds, and not the N–O of a nitro group). **Zoom** makes the molecule big enough
  to tap each bond. The Setter checks every cut, so it refuses one that would leave a piece the game can't join.
- **Start here.** The heaviest piece is marked Start here at first. Tap an atom to make its piece Start here
  instead; on a phone, tap the atom in **Zoom**, where the drawing is larger. Bond midpoints always remain bond
  taps. Cutting or joining bonds keeps Start here on the piece holding that atom. Going Back and changing the
  molecule clears your atom choice, so the heaviest piece becomes Start here again. It's the card the game suggests
  a student start from, not where it puts the cards. A molecule left as one card has no Start here or atom buttons.

A tile says "Checking…" while its cuts are checked. If a check doesn't finish, the tile says "Not checked yet"
and keeps your cuts; press **Retry**. A molecule with too many ways to cut starts uncut, and you mark the cuts
yourself.

**Back to structures** keeps everything you have done here. **Start over** deletes the canvas and every problem.

The Setter saves a draft in your browser, so a reload brings your work back. If the browser won't let it save,
it tells you, and you should finish and download in one go.

### Done

**Done: download structures.js** runs your set through the game's own reader first. It downloads the file only if
the game would read it with no notices. If anything is wrong you get "Not downloaded yet. Fix these first:", with
each problem marked on its own tile.

## 2. Try it in the game

1. Open https://game.chemdraft.ai.
2. Open **Options** (the gear at the top right) and press **Load structures.js**, under "Play your own problems".
   It works in Draw and in Fragments, and takes `.js`, `.json` and `.txt` files.
3. Pick your file. The game starts on its first problem. While your problems are in play, Options shows the file's name
   under the button. If the game can't use the file, an alert says why and the problems you had stay where they were.

The file is read in your own browser tab and isn't uploaded. It also lasts only as long as that tab: reload the
page and you're back to the `structures.js` the site hosts, if it has one, or else the built-in problems, so load
the file again. I'd do this with every set before handing it out.

If a hand-edited file has problems the game had to leave out or change, a notice lists them (see section 4).

## 3. Give it to your students

The simplest way is to send them the file and have them load it with the same button. Each student has to do
that every time they open or reload the page.

If you want the game to open with your problems already in it, host your own copy. When the game's page opens,
it looks for `structures.js` next to its `index.html` and uses it instead of the built-in problems. The copy
includes its own Problem Setter at `/builder/`. A `structures.js` saved in the `builder` folder does nothing.

### Build the folder

You do this once, and again when the game's code changes. Swapping in a new `structures.js` needs no rebuild.

1. Install Node.js 24 from https://nodejs.org.
2. Install pnpm 10.12.1:

   ```
   corepack enable
   corepack prepare pnpm@10.12.1 --activate
   ```

3. Get the code and build it:

   ```
   git clone https://github.com/jgassens/ChemDraft-NMR-Game
   cd ChemDraft-NMR-Game
   pnpm install
   NODE_OPTIONS=--max-old-space-size=6144 pnpm build:game
   ```

   The build needs more memory than Node allows by default, hence the first part of that last line. (In Windows
   PowerShell, run `$env:NODE_OPTIONS="--max-old-space-size=6144"` first, then `pnpm build:game`.)

4. The game is the folder `apps/desktop/dist`. Put your file in it, next to `index.html`, named exactly
   `structures.js`.
5. Upload what's inside `dist` to the root of a site on any host that serves plain files (university web space,
   GitHub Pages, Cloudflare Pages). There is no database and no server program. It has to be the root, because
   the game looks for its files at `/assets/` and `/builder/`. A GitHub Pages project site lives under a subpath
   (`you.github.io/project/`), so it won't work as is.

It has to be served. Double-clicking `index.html` opens it as a `file://` address, and the browser then won't let
the page read its own models or your `structures.js`. For a classroom or a quick test, open a terminal in
`apps/desktop/dist`, run `python3 -m http.server`, and go to http://localhost:8000/ (Ctrl+C stops it). Students on
the same network can reach it only if you give them your computer's address and port and your firewall allows it.

Once the page has loaded, it needs nothing from the internet. The models and fonts are part of the build, and the
students' browsers only need to reach your server.

The `_headers` file in `dist` sets security headers and caching. Cloudflare applies it; other hosts handle
headers their own way, and the game works without it. If your host keeps serving an old copy after you replace `structures.js`, clear
its cache.

### A caution about answers

Anyone who can open the page can download `structures.js` from the same address and read every SMILES in it.
So I wouldn't use this for anything marked. It's a practice tool.

## 4. The file format, for editing by hand

You don't need this if you use the Problem Setter. It's here for people who want to edit a file directly. The
game reads more than the Setter writes (up to 300 problems and 100 heavy atoms, for example), but it checks a
hand-made file when it loads and again as it deals each problem. The Setter checks its file against the game's reader before you ever get it.

```js
window.NMR_STRUCTURES = {
  "defaultTimeLimit": 30,
  "gracePeriod": 10,
  "levels": [
    {
      "title": "Week 1: Simple esters and alcohols",
      "problems": [
        {
          "name": "Ethyl Acetate",
          "smiles": "CCOC(=O)C",
          "hint": "Target: Ester",
          "timeLimit": 20,
          "fragments": [
            { "name": "Ethyl", "smiles": "CC*" },
            { "name": "Ester O", "smiles": "*OC(=O)*" },
            { "name": "Methyl", "smiles": "C*" }
          ]
        },
        { "name": "2-Propanol", "smiles": "CC(O)C", "hint": "Target: Secondary alcohol" }
      ]
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `defaultTimeLimit` | Seconds for a problem with no `timeLimit`. 25 if left out. |
| `gracePeriod` | Extra seconds after the timer runs out (0 allowed). 10 if left out. |
| `levels` | At least one level, each with a `title` and a list of `problems`. |
| `name`, `smiles` | Required for every problem. The game works out the spectrum from the SMILES; you never type shifts. |
| `hint` | Shown in the header instead of the name. |
| `timeLimit` | Seconds for this problem, a positive number. |
| `fragments` | Optional pieces for Fragments mode, each a `smiles` with `*` where it joins (and an optional `name`). |

Without a `fragments` list, the game makes its own pieces from the target. With one, the pieces must join at
their `*` atoms to give the target, and the first piece in the list is marked Start here. A target with stated
stereo, or made of several molecules (`C.C`), can't be built from pieces and plays in Draw mode only.

The file can also be plain JSON (start with `{`), or the older `const LEVELS = [ ... ];` form from Mark Elliott's
earlier page. The game reads it as data and never runs it, so it may hold only plain values: no function calls,
template strings, `+` or variables used as values. A file over 2 million characters is refused.

A bad problem doesn't sink the file, but a file with no problem the game can play is refused as a whole. Some
mistakes just fall back to the default: a `timeLimit` that isn't a positive number gets the default time. Otherwise
the game leaves the bad problem out (or plays it in Draw mode only, if its fragments are
the trouble) and lists it in a notice under the header, naming the level and problem and the reason. If you
dismissed the notice, load the file again to see it.

## 5. If your problems don't appear

- Check the name: exactly `structures.js`, lower case, in the same folder as `index.html`.
- Open `your-address/structures.js` in the browser. If you see the game page or an error instead of your text,
  the file isn't where the page looks.
- The page waits up to 5 seconds for `structures.js`. On a slow connection it may arrive later. Then it's used
  only if no puzzle has started; otherwise a notice says it was found but not loaded, and you can load it with
  **Load structures.js** in Options (the gear).
- A file chosen with that button takes the place of a `structures.js` on the server.
- If the game won't start at all, you probably opened `index.html` from a folder, or put it below the root of the
  site. Serve it as in section 3.
