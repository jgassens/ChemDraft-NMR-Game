# Running NMR Match with your own problems

This guide is for a chemistry tutor, not a programmer. It shows how to give the NMR Match game
(the root page of https://game.chemdraft.ai) a set of problems of your own, and how to hand the game
to your students.

A set of problems is one text file. Its usual name is `structures.js`. Each problem is a molecule
written as a SMILES string, with an optional hint and time limit. The file format is in section 3.

## 1. Try your problems without installing anything

1. Open https://game.chemdraft.ai in a browser.
2. Press the folder button in the small tool bar at the top left of the board, beside Break a Bond, Undo and Reset. Its label is **Load structures.js**.
3. Pick your file. The button takes `.js`, `.json` and `.txt` files.
4. The game starts on the first problem of your file. The button now shows your file's name.
5. If any problem was left out or changed, a notice appears with a count and a list of the entries
   affected. You can dismiss it. Section 3 explains the notices.

Your file is read inside your own browser tab and is not uploaded: the game's code only reads it
locally. The file applies to that tab only. When you reload the page the game goes back to
its built-in problems. Load the file again to continue.

Use this route to check a file before you give it to students.

## 2. Give your students your own copy

The game is a folder of static files. It needs no database and no server program. Any web host that
serves files will do: university web space, GitHub Pages, Cloudflare Pages or a similar service.

When the page opens, it looks for a file named `structures.js` next to `index.html`. If it finds
one, it uses that instead of the built-in problems. A student sees your problems at once and has
nothing to load.

### Get the folder by building it

You do this once, and again when the game's code changes. Changing only your problem file needs no
rebuild.

1. Install Node.js version 24 (the repository's `.node-version` file names it) from https://nodejs.org.
2. Install pnpm version 10.12.1 (named by `packageManager` in `package.json`). With Node installed:

   ```
   corepack enable
   corepack prepare pnpm@10.12.1 --activate
   ```

3. Download the code and install what it needs:

   ```
   git clone https://github.com/jgassens/ChemDraft-NMR-Game
   cd ChemDraft-NMR-Game
   pnpm install
   ```

4. Build the game. The build needs a larger memory limit than Node's default, so set it as shown:

   ```
   NODE_OPTIONS=--max-old-space-size=6144 pnpm build:game
   ```

   (On Windows PowerShell, run `$env:NODE_OPTIONS="--max-old-space-size=6144"` first, then
   `pnpm build:game`.)

5. The finished game is the folder `apps/desktop/dist`. Its page is `index.html`.
6. Copy your problem file into that folder, next to `index.html`, and name it exactly `structures.js`.
7. Upload the whole `dist` folder to your web host. Keep the folder's contents together, with
   `index.html` and `structures.js` in the same directory. At the last measurement the folder was about 105 MB in about 170 files.

### It must be served, not opened

Do not open `index.html` by double-clicking it. A browser opened that way (an address starting
`file://`) refuses to let the page read its own models and your `structures.js`, so the game cannot start
properly. It must come from a web server, even a very small one.

### Run it on your own computer (a class room or testing)

1. Open a terminal in the `apps/desktop/dist` folder.
2. Start a small web server:

   ```
   python3 -m http.server
   ```

3. In the browser, open http://localhost:8000/

Press Ctrl+C in the terminal to stop it. Students on the same network can reach it only if you give
them your computer's address and port and your firewall allows it.

### Does it need the internet?

Not once the page has loaded from your server. The chemistry models and the fonts are part of the
build, and the page makes no requests to other sites. The students' browsers only need to reach the
server that holds the folder.

### Headers on other hosts

The file `_headers` inside `dist` sets security headers and caching. Only Cloudflare reads it. On
another host it does nothing and the game still works. If your host serves old copies for a long time,
clear its cache after you replace `structures.js`.

## 3. The problem file format

### A worked example

Save this as `structures.js` (the first line is part of the file):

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
        {
          "name": "2-Propanol",
          "smiles": "CC(O)C",
          "hint": "Target: Secondary alcohol"
        }
      ]
    },
    {
      "title": "Week 2: Aromatics",
      "problems": [
        {
          "name": "Acetophenone",
          "smiles": "CC(=O)c1ccccc1",
          "hint": "Target: Aryl ketone",
          "timeLimit": 40
        }
      ]
    }
  ]
}
```

The file may also be plain JSON (start it with `{` and leave out `window.NMR_STRUCTURES =`). Comments
(`//` and `/* */`) are allowed in the `.js` form.

### What each field means

| Field | Where | Meaning |
|---|---|---|
| `defaultTimeLimit` | top | Seconds allowed for a problem that has no `timeLimit`. Must be a positive number. Left out, the game uses 25. |
| `gracePeriod` | top | Seconds of extra time after the timer runs out. A number, 0 allowed. Left out, the game uses 10. |
| `levels` | top | The list of levels. It must contain at least one level. |
| `title` | level | The level's name in the level menu. Left out, it is called "Level 1", "Level 2" and so on. |
| `problems` | level | The level's list of problems. A level with none is left out. |
| `name` | problem | The molecule's name. Required. |
| `smiles` | problem | The target molecule as a SMILES string. Required. |
| `hint` | problem | Text shown in the header. Left out, the name is shown instead. |
| `timeLimit` | problem | Seconds for this problem. A positive number. Left out, `defaultTimeLimit` applies. |
| `fragments` | problem | The pieces the student joins in Fragments mode. Optional. |
| fragment `name` | fragment | The label on the piece. Left out, it is called "Fragment 1", "Fragment 2" and so on. |
| fragment `smiles` | fragment | The piece as SMILES. A `*` marks an open valence, a bond to be joined to another piece. Required. |

The target is the molecule the student's predicted spectrum has to match. The game works out the spectrum
itself from the SMILES. You do not type any shifts.

### Fragments, and when to leave them out

In Fragments mode the student joins pieces to build the target. If a problem has a `fragments` list, those
are the pieces. If it has none, the game generates pieces from the target's SMILES. Leaving the list out is
the easy choice. Write your own list when you want to control which pieces the student sees.

Rules for your own list:

1. Write each piece as SMILES and put `*` where it joins. `CC*` is an ethyl group; `*OC(=O)*` is an
   ester linkage with two open bonds.
2. The pieces, joined at their `*` atoms, must be able to give the target. The game checks this when it
   reads the file.
3. **The first fragment in the list is the suggested starting piece.** The game marks it "Start here".
   (For a problem with generated pieces the game picks one itself, the largest.) Put the piece you want
   students to begin from first. No piece is marked when the list has only one fragment, when the target
   has stereochemistry, when the fragment list has an error, or when every piece is only hydrogen and `*`.
4. A piece made only of hydrogen and `*` is not enough: the list needs at least one real atom.

A target that states stereochemistry (an E or Z double bond, or a configured stereocentre) and a target of several separate molecules
(`C.C`) cannot be built from fragments. Those problems are played in Draw mode only.

### Which files the button takes

The folder button (**Load structures.js**) accepts `.js`, `.json` and `.txt` files. Whatever the extension, the
content must be in one of these forms:

1. JSON, as in the example without the first line.
2. `window.NMR_STRUCTURES = { ... };` or `const NMR_STRUCTURES = { ... };`
3. The older v9 form from Mark Elliott's earlier page: `const LEVELS = [ ... ];`, with optional
   `const DEFAULT_PROBLEM_TIME_SEC = 25;` and `const TIMER_GRACE_PERIOD_SEC = 10;`. Such a file is
   read as it is.

### The file is data; it is never run

The game reads your file as text and picks out the values. It does not run it as a program. The file
may hold only declarations and assignments of plain values: objects, lists, text, numbers, `true`,
`false` and `null`. Anything else is refused with the line and column where it was found. That
includes function calls, names used as values, template strings (backticks), operators such as `+`, and
regular expressions. A file that is not valid in one of the three forms above, or that has no levels, is
refused as a whole and the built-in problems stay.

A file that gives the same property twice in one object (for example two `"smiles"` in one problem) has
that problem left out, because it is unclear which value is meant.

### What happens to a bad problem

The rest of the file still loads. The game lists what it changed:

| What is wrong | What the game does |
|---|---|
| No `name`, no `smiles`, or the entry is not an object | The problem is left out, with a notice. |
| The target SMILES cannot be read (for example an unclosed bracket or branch, or atoms that would need extra hydrogen or an unpaired electron) | The problem is left out, with a notice. |
| `timeLimit` is not a positive number | The default time is used, with a notice. |
| `hint` is not text | No hint is shown, with a notice. |
| A fragment has no SMILES, a fragment's SMILES cannot be read, or the pieces cannot be joined into the target | The problem is kept but is **Draw-only**, with a notice. |
| A fragment says a formula or an open-valence count that its SMILES does not give | The SMILES is used, with a notice. |
| A level has no title | It is named "Level N", with a notice. |
| A level has no playable problem | The level is left out. |
| No problem in the file can be played | The whole file is refused; the built-in problems stay. |

The notice appears under the header. It shows at most 40 lines, then "and N more".

If many problems must be checked, the game may check some of them only when it comes to deal them. Such
a problem can then be skipped with a notice at that point.

### Size limits

1. A file may be at most 2 million characters. (A file you choose with the button that is too big shows
   "file is larger than 2 MB". That is this same limit, counted in characters.) (For the automatic `structures.js`, the server's
   file size may not exceed 8 MB either.)
2. At most 300 problems are used in all. Entries after the 300th are left out, with one notice. Entries that are
   refused count towards the 300.
3. A target may have at most 100 heavy atoms, at most 150 atoms written in its SMILES (hydrogens
   included) and at most 4 separate molecules.
4. Lists and objects may be nested at most 32 levels deep.

## 4. A caution about answers

Anyone who can open the page can also download `structures.js` from the same address and read every
SMILES in it. The answers are in that file, and the pieces are in the page. Do not rely on this game
for marked assessment. Use it for practice.

## 5. Troubleshooting

**My problems do not appear; the built-in ones play.**
Check that:

1. The file is named exactly `structures.js`, in lower case, and sits in the same folder as `index.html`.
2. You can open `your-address/structures.js` in the browser and see the text. If you see the game page
   or an error instead, the file is not where the page looks.
3. The server has the newest copy. The page asks the server for a fresh copy each time, but a web host's
   own cache may not.
4. The page waits at most 5 seconds for `structures.js` before starting the first problem. On a very slow
   connection the file may arrive after that; it is applied afterwards only if you have not started
   a puzzle. If you have, a notice says it was found but not loaded, and you can load it with the button.
5. If you chose a file with the button, the page ignores `structures.js` beside it.

**The game does not start, or shows a notice that `structures.js` could not be loaded.**
You probably opened `index.html` from a folder (`file://`). Run a server as in section 2. If the notice
shows a message, it names what is wrong with the file.

**A problem is missing, or is Draw-only.**
Read the notice (if you dismissed it, load the file again). It names the level and problem (for example "Level 2, problem 3")
and the reason. Common causes: a typing mistake in the SMILES, a missing `name`, or fragments that do not
join into the target.

**An older file does not load.**
1. The file must start with `window.NMR_STRUCTURES =`, `const NMR_STRUCTURES =`, `const LEVELS =` or `{`.
2. It must hold only plain values. A file that builds its levels with code (a function, `+`, a template string
   or a variable used as a value) is refused. Write the values out in full.
3. A file with only one problem (the fragment generator's Save Problem file) is refused. Put the problem into
   a `levels` list.
4. A file bigger than the limits in section 3 is refused.

If the load button shows an alert "Failed to load structures file", the message after it says why.
