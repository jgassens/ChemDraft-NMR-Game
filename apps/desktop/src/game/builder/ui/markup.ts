/**
 * The Problem Setter's markup (mounted by page.ts into builder/index.html's #builder-root). Step 1 is the canvas
 * with its toolbar, paste box and upload; Step 2 is the problems, by level, with the enlarged cut view. Public
 * text names no commercial drawing program.
 */
import { MAX_BUILDER_PROBLEMS } from "../core/limits";

export const BUILDER_PAGE_TITLE = "Problem Setter — NMR Match";
/** The page's heading. */
export const BUILDER_HEADING = "Problem Setter";

/** The one line under the paste box about pastes the Problem Setter cannot read. */
export const PASTE_HELP =
  "Pastes from other drawing programs are not supported. In ChemDraft use Edit > Copy As > SMILES, paste a SMILES, or upload a .cdx, .cdxml or .chemdraft file.";

/** Step 1's one line on drawn alkenes. */
/** Step 1's lead: what to put on the canvas, and what the next page sets (the owner's words). */
export const STEP1_LEAD =
  `Draw, paste or upload all the molecules you'd like (up to ${MAX_BUILDER_PROBLEMS}). They don't need to be neatly arranged; just draw them as you want them to be. On the next page you can set, for each molecule, where its fragments form, its name and its time limit.`;

/** Step 2's line on where the downloaded file goes. The link is root-relative, so it opens the game on any host. */
export const STEP2_UPLOAD_HTML =
  `Done downloads a file, structures.js. To play your problem set, open <a href="/">game.chemdraft.ai</a>, open Options (the gear), press Load structures.js and pick that file.`;

export const ALKENE_NOTE =
  "A double bond drawn on the canvas states E or Z by its shape. The game's fragments carry no stereo, so such a molecule needs your OK to be played without it.";

const tool = (id: string, label: string, content: string, extra = "") =>
  `<button type="button" class="b-tool" data-builder-tool="${id}" aria-label="${label}" title="${label}" aria-pressed="false" disabled${extra}>${content}</button>`;

const ELEMENTS = ["C", "H", "N", "O", "S", "F", "Cl", "Br"];

export const BUILDER_BODY_HTML = `
<header class="b-header">
  <a class="b-home" href="/">← NMR Match</a>
  <h1>${BUILDER_HEADING}</h1>
  <button type="button" id="b-start-over" class="b-button b-quiet">Start over</button>
</header>
<p id="b-notice" class="b-notice" role="status" aria-live="polite" hidden></p>
<ol class="b-steps" aria-label="Steps">
  <li id="b-step1-tab" aria-current="step">1. Structures</li>
  <li id="b-step2-tab">2. Problems</li>
</ol>

<section id="b-step1" class="b-step" aria-labelledby="b-step1-title">
  <h2 id="b-step1-title" class="b-visually-hidden">Step 1: structures</h2>
  <p class="b-lead" id="b-step1-lead">${STEP1_LEAD}</p>
  <p class="b-small">${ALKENE_NOTE}</p>
  <div id="b-toolbar" class="b-toolbar" role="toolbar" aria-label="Drawing tools">
    ${tool("bond-1", "Single bond (1)", `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19L19 5"/></svg>`)}
    ${tool("bond-2", "Double bond (2)", `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17L17 4M7 20L20 7"/></svg>`)}
    ${tool("bond-3", "Triple bond (3)", `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 16L16 3M5.5 18.5L18.5 5.5M8 21L21 8"/></svg>`)}
    ${tool("ring-6", "Benzene ring", `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><circle cx="12" cy="12" r="4"/></svg>`)}
    ${ELEMENTS.map(element => tool(`atom-${element}`, `Element ${element}`, `<span>${element}</span>`)).join("\n    ")}
    ${tool("erase", "Erase atom or bond (E)", `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 20h10M5 15l9-9 5 5-9 9H8z"/></svg>`)}
    <span class="b-toolbar-gap" aria-hidden="true"></span>
    <button type="button" class="b-tool" id="b-undo" aria-label="Undo" title="Undo" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 010 11H11"/></svg></button>
    <button type="button" class="b-tool" id="b-redo" aria-label="Redo" title="Redo" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 000 11H13"/></svg></button>
  </div>
  <div id="b-editor" class="b-editor" aria-label="Drawing canvas"><p class="b-editor-loading">Loading the drawing canvas…</p></div>
  <div class="b-import">
    <div class="b-paste">
      <label for="b-paste-box">Paste SMILES (one per line, a name may follow each)</label>
      <div class="b-paste-row">
        <textarea id="b-paste-box" rows="2" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="CCOC(C)=O ethyl acetate"></textarea>
        <button type="button" id="b-paste-add" class="b-button">Add</button>
      </div>
    </div>
    <div class="b-upload">
      <input type="file" id="b-file" class="b-visually-hidden" accept=".cdx,.cdxml,.chemdraft" multiple />
      <label for="b-file" class="b-button">Upload a file</label>
    </div>
  </div>
  <p class="b-small" id="b-paste-help">${PASTE_HELP}</p>
  <div id="b-import-report" class="b-report" role="status" aria-live="polite"></div>
  <p id="b-read-refusal" class="b-read-refusal" role="alert" hidden></p>
  <div class="b-nav">
    <span id="b-next-reason" class="b-small"></span>
    <button type="button" id="b-next" class="b-button b-primary" disabled>Next: problems →</button>
  </div>
</section>

<section id="b-step2" class="b-step" aria-labelledby="b-step2-title" hidden>
  <h2 id="b-step2-title" class="b-visually-hidden">Step 2: problems</h2>
  <div class="b-nav b-nav-top">
    <button type="button" id="b-back" class="b-button">← Back to structures</button>
    <span id="b-count" class="b-small"></span>
  </div>
  <p class="b-small">Tap a single bond to cut it or join it again; Zoom shows a molecule large enough to tap each bond. Tap an atom to make its piece Start here; on a phone, tap it in Zoom. The game deals one card per piece; the piece marked Start here comes first. Drag a problem by its handle (on a phone, press and hold it), or use its arrow buttons.</p>
  <p class="b-small" id="b-step2-upload">${STEP2_UPLOAD_HTML}</p>
  <div id="b-levels" class="b-levels"></div>
  <div class="b-nav">
    <button type="button" id="b-add-level" class="b-button">Add a level</button>
    <span id="b-done-reason" class="b-small"></span>
    <button type="button" id="b-done" class="b-button b-primary" disabled>Done: download structures.js</button>
  </div>
  <div id="b-done-report" class="b-report" role="status" aria-live="polite"></div>
</section>

<div id="b-zoom" class="b-zoom" role="dialog" aria-modal="true" aria-labelledby="b-zoom-title" tabindex="-1" hidden>
  <div class="b-zoom-card">
    <div class="b-zoom-head">
      <h2 id="b-zoom-title" class="b-zoom-title">Cut bonds</h2>
      <button type="button" id="b-zoom-close" class="b-button">Close</button>
    </div>
    <p id="b-zoom-status" class="b-tile-status" aria-live="polite"></p>
    <div id="b-zoom-view" class="b-zoom-view"></div>
  </div>
</div>
`;
