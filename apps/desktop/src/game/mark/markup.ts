import { DESKTOP_DRAW_TOOLBAR_OWN_LINE_MAX_WIDTH, LANDSCAPE_PHONE_MEDIA_QUERY, UPRIGHT_PHONE_MEDIA_QUERY } from "./phoneLayout";

/**
 * Phones, both ways up (in each phone block below): Draw's stereo badge is a one-line pill with its short text,
 * always in the same place, inside the drawing area at its bottom left (right of the sideways rail); #hud-right
 * reaches the area's bottom in Draw for it. It takes no pointer, so strokes pass through it, and showing or
 * hiding it moves nothing.
 */
const PHONE_STEREO_PILL = `
      #workspace-container:has(#draw-toolbar:not(.hidden)) #hud-right > #stereo-badge { position: absolute; left: 4px; top: auto; bottom: 4px; box-sizing: border-box; width: max-content; height: 20px; padding: 2px 8px; overflow: hidden; border-radius: 9999px; font-size: 10px; line-height: 14px; white-space: nowrap; text-overflow: ellipsis; pointer-events: none; }
      #stereo-badge .stereo-long { display: none; }
      #stereo-badge .stereo-short { display: inline; }`;

/**
 * The page body of Mark Elliott's free-draw-version.html, ported as static markup, with the fragment
 * canvas and left toolbar of his v7 fragment-assembly page (Break a Bond, Undo, Reset, Load structures.js)
 * for Fragments mode. Changes from his pages: a Draw | Fragments mode switch (floating at the top of the
 * workspace), a timer on/off checkbox in the timer pill, model download status on the splash screen and
 * in the spectrum header, the debug panel's labels (OpenChemLib SMILES, ChemDraft peaks), ids on the
 * labels Fragments mode changes, fragment-toolbar ids that do not clash with the drawing toolbar
 * (btn-frag-undo, btn-frag-reset), and a Fragments mode notice (#fragment-notice) for a problem whose
 * fragments cannot be dealt or whose target states stereochemistry (Fragments mode builds none), ChemDraft's
 * editor canvas over his draw canvas in Draw mode (#draw-editor, chemdraftSurface.tsx; his canvas keeps only
 * the grid, the prompt and the stereo rings), and the layer that holds ChemDraft's drawing of the fragments
 * (#fragment-molecules in the fragment world that #fragment-viewport scrolls, with the '*' badges on
 * #fragment-overlay above it), a question bank notice (#bank-notice: entries a loaded bank left out or
 * flagged), the layer over the spectrum canvas for v17.7's solved-structure card (#spectrum-structure), and a
 * link to the tutors' Problem Setter (/builder/) on the splash screen and, so that it stays reachable once the
 * splash has gone, in the header beside How to play (an icon, labelled from 1536px; on phones and from 1024 to
 * 1179px a row at the foot of the options panel instead), and the options gear, the header's last item (from 640
 * to 1023px shown at the first row's right end, after the Problem Setter link), with its panel (#options-panel,
 * optionsPanel.ts: the magnet field strength and the build area).
 * In Fragments mode the
 * page places the viewport, the toolbar, the mode switch, the notices, the congratulations card and the
 * spectrum panel so that none of them covers the fragments (fragmentLayout.ts); the toolbar, its loaded
 * file name and the notices column are capped to the workspace's width. The Vite game build inlines
 * it into index.html (gameVite.ts) so the first paint shows it; tests mount it directly.
 */
export const MARK_BODY_CLASS = "bg-slate-100 text-slate-800 h-screen w-screen flex flex-col";

export const MARK_PAGE_TITLE = "NMR Match — Unified ¹H and ¹³C NMR Structure Elucidation";

export const MARK_BODY_HTML = `

  <style>
    html:root:not(#root) { height: 100vh; height: 100dvh; min-height: 0; }
    body.h-screen:not(#root) { height: 100vh; height: 100dvh; min-height: 0; }
    .tutorial-overlay { position: fixed; inset: 0; z-index: 100; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(15,23,42,.58); }
    .tutorial-overlay[hidden] { display: none; }
    .tutorial-card { position: relative; z-index: 2; box-sizing: border-box; width: min(100%, 520px); max-height: calc(100dvh - 32px); overflow-y: auto; padding: 24px; border-radius: 16px; background: white; color: #1e293b; box-shadow: 0 20px 60px #0005; }
    .tutorial-card h2 { font-size: 1.3rem; font-weight: 700; margin: 0 0 8px; }
    .tutorial-card p { margin: 12px 0; line-height: 1.5; }
    .tutorial-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 20px; }
    .tutorial-actions button, #btn-how-to-play { border: 1px solid #94a3b8; border-radius: 8px; padding: 8px 12px; background: white; color: #1e293b; cursor: pointer; }
    .tutorial-actions button:focus-visible, #btn-how-to-play:focus-visible { outline: 3px solid #2563eb; outline-offset: 2px; }
    .tutorial-actions button:disabled, #btn-how-to-play:disabled { opacity: .45; cursor: default; }
    .tutorial-actions #tutorial-next { background: #1d4ed8; color: white; margin-left: auto; }
    .tutorial-ring { position: fixed; pointer-events: none; border: 3px solid #fbbf24; border-radius: 9px; box-shadow: 0 0 0 3px #fff; z-index: 1; }
    #btn-how-to-play { white-space: nowrap; flex-shrink: 0; border-radius: 9999px; padding: 5px 9px; }
    @media (max-width: 640px) { #btn-how-to-play { padding: 5px 7px; font-size: 12px; } #btn-how-to-play .how-label { display: none; } .tutorial-card { padding: 18px; } }
    /* Header bar (no page-level horizontal scroll). From 1024px the bar is one row and its lower-priority items give way:
       the level select truncates first (capped only from 1024px to 1279px, natural width above), the problem hint keeps a
       220px floor from 1180px (a hover title carries the full text if it is cut off), the match pill gives way below
       1180px and is capped at 9.5rem from 1180px to 1599px (its title keeps the whole text), and the "Drawn:" pill shows only from
       1536px, the "How to play" label from 1280px, the subtitle badge from 1800px. Below 1024px the bar and its groups
       wrap, so every control stays visible. No text is made smaller. */
    .hdr-bar { flex-wrap: wrap; row-gap: 6px; min-width: 0; max-width: 100%; box-sizing: border-box; }
    .hdr-bar > * { min-width: 0; max-width: 100%; }
    .hdr-brand { flex: 0 0 auto; }
    .hdr-brand .hdr-badge { display: none; }
    .hdr-problem { flex: 0 1 auto; min-width: 0; flex-wrap: wrap; row-gap: 4px; }
    .hdr-problem > button, .hdr-problem > div:not(.hdr-problem-info) { flex-shrink: 0; }
    .hdr-problem .hdr-level { flex: 0 1 auto; min-width: 4.5rem; max-width: 100%; text-overflow: ellipsis; }
    .hdr-problem .hdr-problem-info { flex: 0 1 auto; min-width: min-content; }
    .hdr-problem .hdr-problem-info > div:first-child { white-space: nowrap; }
    .hdr-problem #problem-hint-label { contain: inline-size; max-width: 240px; }
    .hdr-status { flex: 0 1 auto; min-width: 0; flex-wrap: wrap; row-gap: 6px; justify-content: flex-end; }
    .hdr-status > * { flex-shrink: 0; white-space: nowrap; }
    .hdr-status > #match-pill { flex-shrink: 1; min-width: 5rem; }
    #match-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    .hdr-bar .hdr-drawn { display: none; }
    @media (min-width: 640px) { .hdr-bar .hdr-drawn { display: flex; } }
    @media (min-width: 1024px) {
      .hdr-bar { flex-wrap: nowrap; }
      .hdr-problem, .hdr-status { flex-wrap: nowrap; }
      .hdr-bar .hdr-drawn { display: none; }
      #btn-how-to-play .how-label { display: none; }
      .hdr-problem .hdr-level { max-width: 9rem; }
      .hdr-problem .hdr-problem-info { min-width: calc(220px + 1rem); }
      .hdr-problem #problem-hint-label { min-width: 220px; }
    }
    @media (min-width: 1280px) {
      #btn-how-to-play .how-label { display: inline; }
      .hdr-problem .hdr-level { max-width: none; }
    }
    /* From 1180px the status group keeps its width, so no shorter status ("In Progress", "Tap to check") is drawn over
       #btn-next-problem; up to 1599px the match pill is capped at 9.5rem, which cuts only the timed-out text
       ("Time's Up (Solve for 500 pts)"). Below 1180px the group shrinks, its match pill giving way down to 5rem. */
    @media (min-width: 1180px) { .hdr-status { flex-shrink: 0; } }
    @media (min-width: 1180px) and (max-width: 1599.98px) { .hdr-status > #match-pill { max-width: 9.5rem; } }
    @media (min-width: 1536px) { .hdr-bar .hdr-drawn { display: flex; } }
    @media (min-width: 1800px) { .hdr-brand .hdr-badge { display: inline-flex; } }
    /* The tutors' Problem Setter (/builder/): a link on the splash screen, and one beside How to play at every size, so it
       stays reachable (and keyboard reachable) once the splash has gone: a 32px icon, labelled from 1536px. */
    .builder-link { align-items: center; min-height: 24px; text-decoration: underline; text-underline-offset: 3px; }
    .builder-link:focus-visible { outline: 3px solid #60a5fa; outline-offset: 2px; border-radius: 4px; }
    #splash-builder-link { display: inline-flex; margin-top: 12px; font-size: 12px; color: #cbd5e1; }
    .hdr-help { display: flex; flex-shrink: 0; align-items: center; gap: 4px; }
    .hdr-bar .hdr-setter-link { display: inline-flex; flex-shrink: 0; justify-content: center; gap: 4px; box-sizing: border-box; min-width: 32px; min-height: 32px; padding: 0 7px; border: 1px solid #c7d2fe; border-radius: 9999px; background: white; color: #4338ca; font-weight: 600; text-decoration: none; white-space: nowrap; }
    .hdr-setter-link:focus-visible { outline: 3px solid #2563eb; outline-offset: 2px; border-radius: 9999px; }
    .hdr-setter-link svg { width: 16px; height: 16px; flex-shrink: 0; }
    .hdr-setter-link .setter-label { display: none; }
    @media (min-width: 1536px) { .hdr-setter-link .setter-label { display: inline; } }
    /* The options gear: the header's last item, never shrunk. Painted over anything a shrunk group before it lets
       overflow, so the one-row phone headers (overflow: hidden) never clip it: the groups before it shrink to make
       its room. The panel is placed by optionsPanel.ts, clear of the spectrum, and scrolls inside. */
    .hdr-bar .hdr-options { position: relative; z-index: 1; display: inline-flex; flex: 0 0 auto; align-items: center; justify-content: center; box-sizing: border-box; width: 32px; min-width: 32px; height: 32px; padding: 0; border: 1px solid #cbd5e1; border-radius: 9999px; background: white; color: #475569; cursor: pointer; }
    .hdr-options svg { width: 18px; height: 18px; }
    .hdr-options:hover, .hdr-options[aria-expanded="true"] { border-color: #a5b4fc; background: #eef2ff; color: #4338ca; }
    .hdr-options:focus-visible { outline: 3px solid #2563eb; outline-offset: 2px; }
    .options-panel { position: fixed; top: 60px; right: 8px; z-index: 45; box-sizing: border-box; width: 300px; max-width: calc(100vw - 16px); overflow-y: auto; overscroll-behavior: contain; padding: 12px 14px; border: 1px solid #e2e8f0; border-radius: 12px; background: white; color: #1e293b; box-shadow: 0 12px 32px rgba(15, 23, 42, .18); font-size: 13px; line-height: 1.4; }
    .options-panel[hidden] { display: none; }
    .options-panel:focus { outline: none; }
    .options-panel:focus-visible { outline: 3px solid #2563eb; outline-offset: 2px; }
    .options-panel h2 { margin: 0 0 8px; font-size: 14px; font-weight: 700; }
    .options-row { padding: 8px 0; border-top: 1px solid #f1f5f9; }
    .options-row[hidden] { display: none; }
    .options-row label, .options-switch-label { font-weight: 600; }
    .options-field-line, .options-switch-line { display: flex; align-items: center; gap: 10px; min-height: 32px; }
    .options-field-line input { flex: 1 1 auto; min-width: 0; height: 32px; margin: 0; accent-color: #4f46e5; cursor: pointer; }
    .options-field-line output { flex: 0 0 auto; min-width: 4.5em; text-align: right; font: 600 12px 'JetBrains Mono', monospace; color: #3730a3; }
    .options-switch-line { justify-content: space-between; }
    .options-help { margin: 2px 0 0; color: #64748b; font-size: 12px; }
    .options-note { margin: 4px 0 0; color: #92400e; font-size: 12px; }
    .options-note[hidden] { display: none; }
    .options-switch { position: relative; flex: 0 0 auto; box-sizing: border-box; width: 44px; height: 26px; padding: 0; border: 1px solid #94a3b8; border-radius: 9999px; background: #e2e8f0; cursor: pointer; }
    .options-switch::after { content: ""; position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: white; box-shadow: 0 1px 2px rgba(15, 23, 42, .3); transition: left .15s; }
    .options-switch[aria-checked="true"] { border-color: #4338ca; background: #4f46e5; }
    .options-switch[aria-checked="true"]::after { left: 21px; }
    .options-switch:disabled { opacity: .45; cursor: default; }
    .options-switch:focus-visible { outline: 3px solid #2563eb; outline-offset: 2px; }
    /* Only where the Problem Setter link leaves the header for the gear's room: on phones (the phone blocks) and
       from 1024 to 1179px (below). Every block that hides the one shows the other. */
    .options-panel .options-setter-row { display: none; align-items: center; gap: 6px; min-height: 32px; margin-top: 4px; padding-top: 8px; border-top: 1px solid #f1f5f9; color: #4338ca; font-weight: 600; }
    .options-setter-row svg { width: 16px; height: 16px; flex-shrink: 0; }
    /* From 1024px the header is one row, and up to 1179px the gear (32px and an 8px gap) leaves the problem group
       40px short of its least width, and a solved problem's status group ("Spectrum Matched!", "Grace 7s", a five
       digit score) more. As on phones the Problem Setter link leaves for the panel (its 32px and the 4px gap before
       it), and the bar's side padding goes from 20px to 16px: 44px. The status group shrinks below 1180px (above),
       and the problem group gives up the hint's floor down to 150px, so the status group never covers it. */
    @media (min-width: 1024px) and (max-width: 1179.98px) {
      .hdr-bar { padding-left: 16px; padding-right: 16px; }
      .hdr-bar .hdr-setter-link { display: none; }
      .options-panel .options-setter-row { display: flex; }
      .hdr-problem .hdr-problem-info { min-width: 150px; }
      .hdr-problem #problem-hint-label { min-width: 0; }
    }
    /* From 640 to 1023px the header wraps: brand at the left of the first row, How to play, the Problem Setter link
       and the gear at its right, the problem and status groups on the rows below. A zero-height item ends the first
       row; with no row gap, a top margin keeps the 6px between rows that its empty row would otherwise double. Not
       on a sideways phone, whose header is one row. */
    @media (min-width: 640px) and (max-width: 1023.98px) {
      @media not all and ${LANDSCAPE_PHONE_MEDIA_QUERY} {
        .hdr-bar { row-gap: 0; }
        .hdr-bar::after { content: ""; order: 1; flex: 0 0 100%; height: 0; }
        .hdr-help { margin-left: auto; }
        .hdr-problem, .hdr-status { order: 2; margin-top: 6px; }
      }
    }
    /* Every tool is a compact circular icon; its accessible name and tooltip keep the written label. */
    #draw-toolbar, #fragment-toolbar { flex-direction: row; align-items: center; gap: 4px; padding: 4px; border-radius: 9999px; }
    #draw-toolbar > .grid, #fragment-toolbar > .grid { display: contents; }
    #draw-toolbar > .h-px, #fragment-toolbar > .h-px { display: none; }
    #draw-toolbar button, #fragment-toolbar button { box-sizing: border-box; width: 36px; height: 36px; flex: 0 0 36px; padding: 0; justify-content: center; border-radius: 50%; }
    #draw-toolbar button span, #fragment-toolbar button span { display: none; }
    #draw-toolbar button svg, #fragment-toolbar button svg { width: 18px; height: 18px; }
    #btn-break-bond[aria-pressed="true"] { box-shadow: 0 0 0 3px rgba(244, 63, 94, .28); }
    #draw-surface { width: 100%; height: 100%; }
    #draw-canvas, #draw-editor { width: 100%; height: 100%; }
    #congrats-compact-summary { display: none; }
    #stereo-badge .stereo-short { display: none; }
    @media (min-width: 600px) and (max-width: ${DESKTOP_DRAW_TOOLBAR_OWN_LINE_MAX_WIDTH}px) {
      #draw-toolbar { top: 60px; }
    }
    @media (min-width: 951px) and (max-width: ${DESKTOP_DRAW_TOOLBAR_OWN_LINE_MAX_WIDTH}px) and (max-height: 540px) {
      /* Draw only: Fragments mode sizes the spectrum panel itself (fragmentLayout.ts). */
      #workspace-container:has(#draw-toolbar:not(.hidden)) #spectrum-panel { height: min(315px, calc(100% - 124px)); max-height: calc(100% - 124px); }
    }
    /* Sideways phones: one 44px header, then a 55/45 board/spectrum split with no page scrolling. */
    @media ${LANDSCAPE_PHONE_MEDIA_QUERY} {
      .hdr-bar { box-sizing: border-box; height: 44px; min-height: 44px; max-height: 44px; padding: 2px 6px; flex-wrap: nowrap; gap: 4px; overflow: hidden; }
      .hdr-brand, .hdr-status > label[for="debug-mode-checkbox"], .hdr-bar .hdr-drawn { display: none; }
      .hdr-problem { flex: 1 1 auto; flex-wrap: nowrap; gap: 2px; padding: 2px 4px; border-radius: 8px; }
      .hdr-problem > div:not(.hdr-problem-info) { display: none; }
      .hdr-problem .hdr-problem-info { flex: 0 1 118px; min-width: 0; padding: 0 2px; }
      .hdr-problem #problem-hint-label { min-width: 0; max-width: 110px; }
      #level-select { width: 112px; min-width: 52px; max-width: 112px; padding: 2px 4px; }
      #btn-prev-problem, #btn-next-problem { width: 40px; height: 40px; flex-basis: 40px; }
      .hdr-status { flex: 0 1 auto; flex-wrap: nowrap; gap: 4px; }
      .hdr-status > div:first-child { gap: 4px; padding: 2px 5px; border-radius: 8px; }
      .hdr-status > #match-pill { min-width: 0; max-width: 112px; padding: 2px 6px; }
      #match-text { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      #btn-how-to-play { width: 40px; height: 40px; padding: 0; }
      #btn-how-to-play .how-label { display: none; }
      /* The gear takes the Problem Setter link's place; the link is a row at the foot of the options panel. */
      .hdr-bar .hdr-setter-link { display: none; }
      .options-panel .options-setter-row { display: flex; }
      .hdr-bar .hdr-options { width: 40px; min-width: 40px; height: 40px; }
      #workspace-container { flex: 1 1 0%; height: auto; min-height: 0; overflow: hidden; }
      #mode-switch { box-sizing: border-box; left: 62px; top: 12px; height: 50px; transform: none; padding: 2px; border-radius: 8px; }
      .mode-btn { height: 40px; padding: 2px 6px; font-size: 10px; border-radius: 6px; }
      #workspace-container:has(#draw-toolbar:not(.hidden)) #mode-switch { left: 84px; }
      #spectrum-panel { left: calc(55% + 3px); right: 8px; top: 12px; bottom: 8px; width: auto; height: auto; min-height: 0; border-radius: 12px; }
      /* The upright phone's short legends ("TARGET ¹H", "PREDICTED ¹H") on one line, without their colour swatches
         (the text keeps its colour), so the atoms chip beside them is never cut short: it does not shrink, and if
         anything must give way it is the legend's end. */
      .spectrum-header { height: 26px; min-height: 26px; padding: 0 3px; flex-wrap: nowrap; }
      .spectrum-header > div:first-child { min-width: 0; gap: 3px; }
      .spectrum-header > div:first-child > div { min-width: 0; gap: 4px; font-size: 9px; }
      .spectrum-header .legend-long, .spectrum-header .legend-swatch { display: none; }
      .spectrum-header .legend { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      #nucleus-switch { flex-shrink: 0; gap: 1px; padding: 1px; }
      .spectrum-header > div:last-child { display: none; }
      .nucleus-btn { min-width: 32px; min-height: 32px; padding: 1px 4px; font-size: 9px; }
      /* Draw's rail: 32px tracks for its 32px tools inside 4px of padding, two columns of seven where the page is
         at least 280px tall, three or four columns below (the media queries after this one); the mode switch,
         the drawing surface and its notice start to the rail's right. */
      #draw-surface { top: 66px; right: auto; bottom: 8px; left: 84px; width: calc(55% - 89px); height: calc(100% - 74px); }
      #draw-toolbar { box-sizing: border-box; left: 4px; top: 2px; width: 74px; max-width: 74px; height: 234px; display: grid; grid-template-columns: repeat(2, 32px); grid-auto-rows: 32px; gap: 0; padding: 4px; overflow: visible; border-radius: 12px; }
      #draw-toolbar.hidden { display: none; }
      #draw-toolbar button { box-sizing: border-box; width: 32px; min-width: 32px; height: 32px; min-height: 32px; flex-basis: 32px; justify-self: center; align-self: center; }
      #fragment-toolbar button { width: 40px; height: 40px; flex-basis: 40px; }
      #draw-hint, #debug-panel { display: none !important; }
      #draw-tool-notice { left: 84px; top: 70px; width: calc(55% - 97px); }
      #hud-right { right: calc(45% + 5px); max-width: calc(55% - 72px) !important; gap: 2px; }
      /* In Draw the notices column spans the board's width down to its bottom, where the stereo pill sits. */
      #workspace-container:has(#draw-toolbar:not(.hidden)) #hud-right { left: 84px; bottom: 8px; }
      #workspace-container:has(#draw-toolbar:not(.hidden)) #hud-right > #stereo-badge { max-width: calc(100% - 8px); }${PHONE_STEREO_PILL}
      #spectrum-atoms-slot { display: contents; min-width: 0; }
      #remaining-formula-card { box-sizing: border-box; flex: 0 0 auto; min-width: 24px; max-width: 104px; height: 26px; padding: 1px 3px; border-radius: 9999px; flex-direction: row; align-items: center; overflow: hidden; }
      #remaining-formula-card > div:first-child { min-width: 0; }
      #remaining-formula-card > div:first-child > span:first-child, #excess-atoms-warning { display: none; }
      #remaining-formula-display { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 10px; line-height: 14px; }
      #fragment-toolbar { box-sizing: border-box; left: 4px; top: 12px; width: 50px; max-width: 50px !important; flex-direction: column; gap: 2px; padding: 4px; border-radius: 12px; }
      #btn-dismiss-bank-notice, #btn-dismiss-carry-notice { min-width: 32px; min-height: 32px; }
      /* Draw's notices start below the switch and share the canvas's right and bottom edges. Long refusals
         and bank lists scroll inside their own box; neither notice can cover the rail, switch or spectrum. */
      #workspace-container:has(#draw-toolbar:not(.hidden)) #hud-right > :is(#bank-notice, #carry-notice):not(.hidden) { position: absolute; left: 0; top: 54px; box-sizing: border-box; width: 100%; max-width: none !important; max-height: calc(100% - 54px); overflow-y: auto; overscroll-behavior: contain; }
      #workspace-container:has(#draw-toolbar:not(.hidden)) #hud-right > #carry-notice:not(.hidden) { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 4px; padding: 2px 4px; }
      #carry-notice > div { display: contents; }
      #carry-notice #carry-notice-text { flex: 1 1 88px; min-width: 0; overflow-wrap: anywhere; line-height: 14px; }
      #carry-notice #btn-carry-replace { order: 1; flex: 0 1 auto; min-width: 32px; min-height: 32px; margin-top: 0; padding: 2px 6px; line-height: 14px; white-space: nowrap; }
      #carry-notice #btn-dismiss-carry-notice { order: 2; flex: 0 0 32px; }
      /* The full offer stays in the DOM for assistive technology; only its visual phone label is short. */
      #carry-notice.carry-offer #carry-notice-text, #carry-notice.carry-offer #btn-carry-replace { font-size: 0px; }
      #carry-notice.carry-offer #carry-notice-text::after { content: "Draw kept its own drawing."; font-size: 10px; }
      #carry-notice.carry-offer #btn-carry-replace::after { content: "Use Fragments"; font-size: 10px; font-weight: 600; }
      #fragment-click-notice { padding: 4px 6px; font-size: 11px; }
      .hdr-problem-info { position: relative; }
      .hdr-problem:has(#congrats-overlay.header-solved) { padding: 0; border: 0; }
      .hdr-problem-info:has(> #congrats-overlay.header-solved) { flex: 1 1 auto; min-width: 100px; height: 40px; padding: 0; }
      .hdr-problem-info:has(> #congrats-overlay.header-solved) > :not(#congrats-overlay) { display: none; }
      #congrats-overlay.header-solved { box-sizing: border-box; left: 0; top: 0; right: 0; bottom: 0; width: 100%; height: 100%; padding: 0; }
      #congrats-overlay > div { box-sizing: border-box; display: flex; align-items: center; gap: 6px; width: 100%; max-width: none; height: 48px; max-height: none; overflow: hidden; padding: 3px 6px; border-radius: 12px; white-space: nowrap; }
      #congrats-overlay.header-solved > div { height: 100%; max-height: 40px; padding: 2px 4px; border-radius: 8px; animation: none; }
      #congrats-overlay > div > .inline-flex:first-child, #congrats-overlay h2, #congrats-subtitle, #congrats-score-breakdown { display: none; }
      /* One tick only (the summary's), and the problem's name before the Next label: the summary never shrinks
         below its content but leaves Next its 40px arrow, and it is Next's label that gives way. */
      #congrats-overlay > div > #congrats-compact-summary + .inline-flex { display: none; }
      #congrats-compact-summary { display: flex; flex: 1 0 auto; max-width: calc(100% - 46px); align-items: center; gap: 4px; min-width: 0; overflow: hidden; }
      #congrats-compact-summary > span:first-child { flex-shrink: 0; font-size: 11px; }
      #congrats-compact-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; font-weight: 700; }
      #congrats-compact-points { flex-shrink: 0; color: #4f46e5; font: 700 10px 'JetBrains Mono', monospace; }
      #next-problem-cta-wrap { flex: 0 1 auto; min-width: 0; max-width: 65%; margin-top: 0; }
      #btn-congrats-next { box-sizing: border-box; min-width: 40px; max-width: 100%; min-height: 40px; padding: 4px 8px; overflow: hidden; pointer-events: auto; }
      #btn-congrats-next span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      #btn-congrats-next svg { flex-shrink: 0; }
      .tutorial-overlay { padding: 8px; }
      .tutorial-card { display: flex; flex-direction: column; max-height: calc(100dvh - 16px); overflow: hidden; padding: 12px; }
      .tutorial-card[hidden] { display: none; }
      .tutorial-card h2 { margin-bottom: 4px; font-size: 16px; }
      .tutorial-card p { margin: 6px 0; font-size: 12px; line-height: 1.35; }
      .tutorial-card #tutorial-content { flex: 1 1 auto; min-height: 32px; overflow-y: auto; }
      #tutorial-demo { flex-shrink: 0; max-height: 56px !important; }
      .tutorial-actions { flex-shrink: 0; gap: 6px; margin-top: 8px; }
      .tutorial-actions button { padding: 6px 8px; }
      /* Under 280px tall: Draw's rail in three columns of five (it fits from 216px), under 216px in four of four. */
      @media (max-height: 279px) {
        #draw-toolbar { width: 106px; max-width: 106px; height: 170px; grid-template-columns: repeat(3, 32px); }
        #workspace-container:has(#draw-toolbar:not(.hidden)) #mode-switch { left: 116px; }
        #draw-surface { left: 116px; width: calc(55% - 121px); }
        #workspace-container:has(#draw-toolbar:not(.hidden)) #hud-right { left: 116px; }
        #draw-tool-notice { left: 116px; width: calc(55% - 129px); }
      }
      @media (max-height: 215px) {
        #draw-toolbar { width: 138px; max-width: 138px; height: 138px; grid-template-columns: repeat(4, 32px); }
        #workspace-container:has(#draw-toolbar:not(.hidden)) #mode-switch { left: 148px; }
        #draw-surface { left: 148px; width: calc(55% - 153px); }
        #workspace-container:has(#draw-toolbar:not(.hidden)) #hud-right { left: 148px; }
        #draw-tool-notice { left: 148px; width: calc(55% - 161px); }
      }
    }
    /* Upright phones: controls occupy their own strips and the shared-axis spectrum needs less height. */
    @media ${UPRIGHT_PHONE_MEDIA_QUERY} {
      .hdr-bar { box-sizing: border-box; height: 56px; min-height: 56px; max-height: 56px; padding: 2px 4px; flex-wrap: nowrap; gap: 2px; overflow: hidden; }
      .hdr-brand, .hdr-status > label[for="debug-mode-checkbox"], .hdr-bar .hdr-drawn, .hdr-problem-info { display: none; }
      .hdr-problem { flex: 0 1 auto; flex-wrap: nowrap; gap: 2px; padding: 2px; border-radius: 8px; }
      .hdr-problem > div:not(.hdr-problem-info) { display: none; }
      #level-select { width: 64px; min-width: 48px; max-width: 64px; padding: 2px; }
      #btn-prev-problem, #btn-next-problem { width: 32px; height: 32px; flex-basis: 32px; }
      .hdr-status { flex: 0 1 auto; flex-wrap: nowrap; gap: 2px; }
      .hdr-status > div:first-child { gap: 2px; padding: 2px 4px; border-radius: 8px; }
      .hdr-status > div:first-child > div:last-child > span:first-child, #timer-pill svg { display: none; }
      .hdr-status > #match-pill { min-width: 0; max-width: 72px; padding: 2px 4px; }
      #match-dot { flex-shrink: 0; }
      #match-text { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      #btn-how-to-play { width: 32px; height: 32px; padding: 0; }
      #btn-how-to-play .how-label { display: none; }
      /* As on a sideways phone: the gear in the Problem Setter link's place, the link in the options panel. */
      .hdr-bar .hdr-setter-link { display: none; }
      .options-panel .options-setter-row { display: flex; }
      #mode-switch { box-sizing: border-box; top: 12px; height: 50px; padding: 2px; }
      #workspace-container:has(#draw-toolbar:not(.hidden)) #mode-switch { left: auto; right: 12px; transform: none; }
      .mode-btn { height: 40px; padding: 2px 6px; font-size: 10px; }
      #draw-surface { top: 120px; right: 0; bottom: 226px; left: 0; width: 100%; height: calc(100% - 346px); }
      #draw-toolbar { box-sizing: border-box; left: 8px; right: 8px; top: 66px; height: 50px; max-width: calc(100% - 16px); gap: 1px; padding: 4px; overflow: visible; }
      #draw-toolbar button { box-sizing: border-box; min-width: 32px; height: 40px; min-height: 40px; flex: 1 1 32px; }
      #fragment-toolbar button { width: 40px; height: 40px; flex-basis: 40px; }
      #draw-toolbar button svg { width: 16px; height: 16px; }
      /* Erase, Undo and Clear: a pill in row 1, level with the mode switch. The id pair outranks the shared
         "#draw-toolbar > .grid { display: contents }", which would otherwise put them back in row 2. */
      #draw-toolbar > #draw-action-tools { position: absolute; box-sizing: border-box; left: 4px; top: -54px; width: 134px; height: 50px; display: flex; gap: 2px; padding: 4px; border: 1px solid rgba(226, 232, 240, .9); border-radius: 9999px; background: rgba(255, 255, 255, .95); box-shadow: 0 4px 12px rgba(203, 213, 225, .5); }
      #hud-right { left: 4px; right: auto; top: 12px; max-width: 82px !important; }
      #spectrum-atoms-slot { display: contents; min-width: 0; }
      #remaining-formula-card { box-sizing: border-box; flex: 0 1 auto; min-width: 24px; max-width: 104px; height: 32px; padding: 2px 6px; border-radius: 9999px; flex-direction: row; align-items: center; overflow: hidden; }
      #remaining-formula-card > div:first-child { min-width: 0; gap: 0; }
      #remaining-formula-card > div:first-child > span:first-child, #excess-atoms-warning { display: none; }
      #remaining-formula-display { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; line-height: 16px; }
      #draw-hint, #debug-panel { display: none !important; }
      #draw-tool-notice { left: 8px; top: 120px; width: calc(100% - 16px); }
      /* Draw's notices overlay the top of the drawing area, below the tools; nothing shown during Draw moves or
         resizes #draw-surface. The notices column reaches the drawing area's bottom, where the stereo pill sits. */
      #workspace-container:has(#draw-toolbar:not(.hidden)) #hud-right > :is(#bank-notice, #carry-notice):not(.hidden) { position: absolute; left: 0; top: 108px; box-sizing: border-box; width: min(320px, calc(100vw - 16px)); max-height: 36px; overflow-y: auto; }
      #workspace-container:has(#draw-toolbar:not(.hidden)) #hud-right { bottom: 226px; }
      #workspace-container:has(#draw-toolbar:not(.hidden)) #hud-right > #stereo-badge { max-width: calc(100vw - 24px); }${PHONE_STEREO_PILL}
      #fragment-toolbar { box-sizing: border-box; left: 12px; top: 12px; height: 50px; max-width: calc(100% - 174px) !important; gap: 2px; padding: 4px; overflow-x: auto; }
      #btn-dismiss-bank-notice, #btn-dismiss-carry-notice { min-width: 32px; min-height: 32px; }
      #spectrum-panel { left: 8px; right: 8px; bottom: 8px; height: 210px; }
      .spectrum-header { height: 36px; min-height: 36px; max-height: 36px; padding: 0 6px; flex-wrap: nowrap; }
      .spectrum-header > div:first-child { flex: 1 1 auto; min-width: 0; gap: 6px; }
      .spectrum-header > div:first-child > div { gap: 3px; font-size: 9px; }
      .spectrum-header > div:last-child { display: none; }
      .nucleus-btn { min-width: 32px; min-height: 32px; padding: 1px 4px; font-size: 9px; }
      #congrats-overlay { box-sizing: border-box; left: 8px; top: 120px; right: 8px; bottom: auto; height: 48px; padding: 0; }
      #congrats-overlay > div { box-sizing: border-box; display: flex; align-items: center; gap: 6px; width: 100%; max-width: none; height: 48px; max-height: none; overflow: hidden; padding: 3px 6px; border-radius: 12px; white-space: nowrap; }
      #congrats-overlay > div > .inline-flex:first-child, #congrats-overlay h2, #congrats-subtitle, #congrats-score-breakdown { display: none; }
      #congrats-compact-summary { display: flex; flex: 1 1 auto; align-items: center; gap: 6px; min-width: 0; overflow: hidden; }
      #congrats-compact-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; font-weight: 700; }
      #congrats-compact-points { flex-shrink: 0; color: #4f46e5; font: 700 10px 'JetBrains Mono', monospace; }
      #next-problem-cta-wrap { flex: 0 1 auto; min-width: 0; max-width: 65%; margin-top: 0; }
      #btn-congrats-next { box-sizing: border-box; min-width: 40px; max-width: 100%; min-height: 40px; padding: 4px 8px; overflow: hidden; pointer-events: auto; }
      #btn-congrats-next span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      #btn-congrats-next svg { flex-shrink: 0; }
      #workspace-container:has(#draw-toolbar:not(.hidden)) #congrats-overlay { top: 66px; height: 50px; }
      #workspace-container:has(#draw-toolbar:not(.hidden)) #congrats-overlay > div { height: 50px; }
      #workspace-container:has(#draw-toolbar:not(.hidden)):has(#congrats-overlay:not(.hidden)) #draw-toolbar > :is(#draw-bond-tools, #draw-atom-tools) { visibility: hidden; }
      #bank-notice.phone-spectrum-notice { position: absolute; left: 6px; right: 6px; top: 40px; z-index: 30; box-sizing: border-box; width: auto; max-width: none !important; max-height: 64px; overflow-y: auto; }
    }
  </style>
  <div id="tutorial-overlay" class="tutorial-overlay" hidden>
    <div id="tutorial-ring" class="tutorial-ring" hidden></div>
    <section id="tutorial-dialog" class="tutorial-card" role="dialog" aria-modal="true" aria-labelledby="tutorial-title" tabindex="-1" hidden>
      <div id="tutorial-counter" aria-live="polite"></div>
      <h2 id="tutorial-title">How to play</h2>
      <div id="tutorial-content" aria-live="polite"></div>
      <div class="tutorial-actions">
        <button type="button" id="tutorial-back">Back</button>
        <button type="button" id="tutorial-skip">Skip tutorial</button>
        <button type="button" id="tutorial-next">Next</button>
      </div>
    </section>
  </div>

  <!-- ===================================================================== -->
  <!-- BRANDED SPLASH SCREEN OVERLAY                                         -->
  <!-- ===================================================================== -->
  <div id="splash-screen"
    class="fixed inset-0 z-50 flex flex-col items-center justify-center bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white px-6 transition-opacity duration-500">
    <!-- Subtle radial glow accents -->
    <div class="absolute inset-0 overflow-hidden pointer-events-none">
      <div class="absolute -top-24 -left-24 w-96 h-96 rounded-full bg-blue-600/20 blur-3xl"></div>
      <div class="absolute -bottom-24 -right-24 w-96 h-96 rounded-full bg-emerald-500/20 blur-3xl"></div>
    </div>

    <div class="relative z-10 flex flex-col items-center text-center max-w-md w-full">
      <!-- Animated Benzene + NMR FID Crest -->
      <div class="animate-float-slow w-20 h-20 rounded-2xl bg-gradient-to-br from-blue-500 to-emerald-500 p-0.5 shadow-2xl shadow-blue-500/30 mb-6">
        <div class="w-full h-full rounded-[14px] bg-slate-900/90 flex items-center justify-center">
          <svg class="w-11 h-11 text-emerald-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
            <polygon points="12 2.5 20.2 7.25 20.2 16.75 12 21.5 3.8 16.75 3.8 7.25" stroke-linejoin="round" />
            <circle cx="12" cy="12" r="4" stroke="#60a5fa" />
            <path d="M2 12h4l1.5-3 2 6 2-5 1.5 2h9" stroke="#34d399" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </div>
      </div>

      <!-- Title & Tagline -->
      <h1 class="text-3xl sm:text-4xl font-bold tracking-tight bg-gradient-to-r from-white via-blue-100 to-emerald-200 bg-clip-text text-transparent">
        NMR Match
      </h1>
      <p class="mt-2 text-sm sm:text-base text-slate-300 font-medium">
        Interactive ¹H &amp; ¹³C NMR Structure Elucidation
      </p>
      <p class="mt-1 text-xs text-slate-400">
        Sketch molecules • Analyze splitting &amp; diastereotopic shifts • Beat the clock
      </p>

      <!-- Loading Progress Bar -->
      <div class="w-full max-w-xs mt-8">
        <div class="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden border border-slate-700/70">
          <div id="splash-bar-fill" class="h-full bg-gradient-to-r from-blue-500 via-indigo-400 to-emerald-400 rounded-full transition-[width] duration-300 ease-out" style="width: 0%"></div>
        </div>
        <div class="flex items-center justify-between mt-2 text-[11px] font-mono-code text-slate-400">
          <span>Calibrating <span data-field-mhz>400</span> MHz magnet...</span>
          <span class="text-emerald-400">CDCl₃</span>
        </div>
        <div id="splash-model-status" class="mt-1.5 text-left text-[10px] font-mono-code text-slate-500">Loading ChemDraft NMR predictor...</div>
      </div>

      <!-- Optional Instant Skip Button -->
      <button id="btn-skip-splash"
        class="mt-6 px-5 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-white border border-white/15 backdrop-blur-xs transition active:scale-95 cursor-pointer">
        Start Now →
      </button>
      <a id="splash-builder-link" class="builder-link" href="/builder/">Teaching? Try the Problem Setter</a>
    </div>
  </div>

  <!-- ===================================================================== -->
  <!-- TOP HEADER BAR                                                        -->
  <!-- ===================================================================== -->
  <header class="hdr-bar h-13 bg-white border-b border-slate-200/90 px-3 sm:px-5 py-2 flex items-center justify-between gap-2 z-20 shrink-0 shadow-xs">
    <!-- Brand & Title -->
    <div class="hdr-brand flex items-center gap-2.5">
      <div class="w-8 h-8 rounded-lg bg-gradient-to-br from-blue-600 to-emerald-600 flex items-center justify-center text-white shadow-sm">
        <!-- Benzene / NMR Pulse SVG Icon -->
        <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polygon points="12 3 19.8 7.5 19.8 16.5 12 21 4.2 16.5 4.2 7.5" stroke-linejoin="round" />
          <circle cx="12" cy="12" r="3.5" />
        </svg>
      </div>
      <div>
        <div class="flex items-center gap-2">
          <span class="font-bold text-slate-900 tracking-tight text-sm sm:text-base">NMR Match</span>
          <span class="hdr-badge hidden items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200/70">
            Stereochemistry &amp; ¹H / ¹³C NMR
          </span>
        </div>
      </div>
    </div>

    <div class="hdr-help">
      <button id="btn-how-to-play" type="button" aria-label="How to play" title="How to play" disabled><span aria-hidden="true">?</span><span class="how-label" aria-hidden="true"> How to play</span></button>
      <!-- The tutors' Problem Setter (/builder/), reachable at every size once the splash has gone. -->
      <a id="hdr-setter-link" class="builder-link hdr-setter-link" href="/builder/" aria-label="Problem Setter" title="Problem Setter"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg><span class="setter-label text-xs" aria-hidden="true">Problem Setter</span></a>
    </div>

    <!-- Problem Selector & Navigation -->
    <div class="hdr-problem flex items-center gap-1.5 sm:gap-2 bg-slate-50 border border-slate-200/90 rounded-xl px-2 py-1">
      <!-- Level Selector Dropdown -->
      <select id="level-select" title="Select Difficulty Level"
        class="hdr-level text-xs font-semibold bg-white text-indigo-700 border border-indigo-200/80 rounded-lg px-2 py-1 cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500/30">
      </select>

      <div class="h-5 w-px bg-slate-200 mx-0.5"></div>

      <button id="btn-prev-problem" title="Previous Problem"
        class="w-7 h-7 rounded-lg flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-white hover:shadow-xs transition active:scale-95">
        <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7" />
        </svg>
      </button>

      <div class="hdr-problem-info px-2 text-center min-w-[140px] sm:min-w-[210px]">
        <div class="flex items-center justify-center gap-1.5">
          <span id="problem-counter" class="text-[11px] font-semibold uppercase tracking-wider text-blue-600">Problem 1 / 10</span>
          <span id="target-formula-badge" class="font-mono-code text-xs font-semibold px-1.5 py-0.2 bg-blue-50 text-blue-700 rounded border border-blue-200/70">C4H8O2</span>
        </div>
        <div id="problem-hint-label" title="Target: Ester (IHD = 1)" class="text-[11px] text-slate-500 truncate max-w-[180px] sm:max-w-[240px]">
          Target: Ester (IHD = 1)
        </div>
      </div>

      <button id="btn-next-problem" title="Next Problem"
        class="w-7 h-7 rounded-lg flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-white hover:shadow-xs transition active:scale-95">
        <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
        </svg>
      </button>
    </div>

    <!-- Live Drawn Formula & Status -->
    <div class="hdr-status flex items-center gap-2 sm:gap-3">
      <!-- Countdown Timer & Live Score Pill -->
      <div class="flex items-center gap-2 bg-slate-50 border border-slate-200/90 rounded-xl px-2.5 py-1">
        <label for="timer-toggle-checkbox" title="Timer on/off" class="flex items-center cursor-pointer">
          <input id="timer-toggle-checkbox" type="checkbox" checked aria-label="Timer on" class="rounded border-blue-400 text-blue-600 focus:ring-blue-500 cursor-pointer" />
        </label>
        <div id="timer-pill" class="flex items-center gap-1 font-mono-code text-xs font-bold text-blue-700" title="Time Remaining">
          <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">
            <circle cx="12" cy="13" r="8" />
            <path stroke-linecap="round" d="M12 9v4l2.5 2.5M9 2h6" />
          </svg>
          <span id="timer-display">20.0s</span>
        </div>
        <div class="h-4 w-px bg-slate-200"></div>
        <div class="flex items-center gap-1 font-mono-code text-xs font-bold text-indigo-700" title="Total Score">
          <span class="text-[10px] font-sans font-semibold uppercase tracking-wider text-slate-400">Score</span>
          <span id="score-display">0</span>
        </div>
      </div>

      <!-- Temporary Debug Mode Checkbox -->
      <label for="debug-mode-checkbox" title="Toggle SMILES & Match Diagnostics"
        class="flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-medium bg-amber-50/80 hover:bg-amber-100/80 text-amber-800 border border-amber-200/90 cursor-pointer transition select-none">
        <input id="debug-mode-checkbox" type="checkbox" class="rounded border-amber-400 text-amber-600 focus:ring-amber-500 cursor-pointer" />
        <span>Debug</span>
      </label>

      <div id="drawn-formula-pill" class="hdr-drawn hidden items-center gap-2 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-1">
        <span id="drawn-formula-label" class="text-xs text-slate-500">Drawn:</span>
        <span id="drawn-formula" class="font-mono-code text-xs font-semibold text-emerald-700">—</span>
      </div>
      <div id="match-pill" aria-label="In Progress" aria-live="polite" class="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-600 border border-slate-200 transition-colors">
        <span id="match-dot" class="w-2 h-2 rounded-full bg-slate-400"></span>
        <span id="match-text">In Progress</span>
      </div>
    </div>

    <!-- Options (optionsPanel.ts): the header's last item, drawn at the first row's right end from 640 to 1023px. -->
    <button id="btn-options" class="hdr-options" type="button" aria-label="Options" title="Options" aria-haspopup="dialog" aria-expanded="false" aria-controls="options-panel"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M19.1 9.2 L21.8 10.0 L21.8 14.0 L19.1 14.8 L19.0 15.0 L20.3 17.6 L17.6 20.3 L15.0 19.0 L14.8 19.1 L14.0 21.8 L10.0 21.8 L9.2 19.1 L9.0 19.0 L6.4 20.3 L3.7 17.6 L5.0 15.0 L4.9 14.8 L2.2 14.0 L2.2 10.0 L4.9 9.2 L5.0 9.0 L3.7 6.4 L6.4 3.7 L9.0 5.0 L9.2 4.9 L10.0 2.2 L14.0 2.2 L14.8 4.9 L15.0 5.0 L17.6 3.7 L20.3 6.4 L19.0 9.0Z"/><circle cx="12" cy="12" r="3.2"/></svg></button>
  </header>

  <!-- The options panel: non-modal, under the gear (desktop, tablet), under the header (upright phone) or over the
       board (sideways phone), never over the spectrum (optionsPanel.ts places it). -->
  <section id="options-panel" class="options-panel" role="dialog" aria-labelledby="options-title" tabindex="-1" hidden>
    <h2 id="options-title">Options</h2>
    <div class="options-row">
      <label for="options-field">Magnet field strength</label>
      <div class="options-field-line">
        <input id="options-field" type="range" min="100" max="1000" step="50" value="400" aria-valuetext="400 MHz" aria-describedby="options-field-help" />
        <output id="options-field-value" for="options-field" aria-hidden="true">400 MHz</output>
      </div>
      <p id="options-field-help" class="options-help">A lower field spreads the splitting out. A higher field pulls it in.</p>
    </div>
    <div id="options-build-row" class="options-row" hidden>
      <div class="options-switch-line">
        <span id="options-build-label" class="options-switch-label">Build area</span>
        <button id="options-build" class="options-switch" type="button" role="switch" aria-checked="false" aria-labelledby="options-build-label" aria-describedby="options-build-help"></button>
      </div>
      <p id="options-build-help" class="options-help">Build in a space of its own, from the starting fragment.</p>
      <p id="options-build-note" class="options-note" hidden></p>
    </div>
    <a id="options-setter-link" class="builder-link options-setter-row" href="/builder/"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>Problem Setter</a>
  </section>

  <!-- ===================================================================== -->
  <!-- MAIN UNIFIED DRAWING & SPECTRUM WORKSPACE                             -->
  <!-- ===================================================================== -->
  <main id="workspace-container" class="relative flex-1 w-full h-full overflow-hidden bg-gradient-to-b from-slate-50 to-slate-100/80">

    <!-- Top-of-Drawing-Area Countdown Progress Bar -->
    <div id="timer-bar-track" class="absolute top-0 left-0 right-0 h-2 bg-slate-200/80 z-30 overflow-hidden pointer-events-none">
      <div id="timer-bar-fill"
        class="h-full w-full bg-gradient-to-r from-blue-500 to-emerald-500 transition-[width,background-color] duration-100 ease-linear origin-left shadow-xs">
      </div>
    </div>

    <!-- Draw | Fragments Mode Switch -->
    <div id="mode-switch" role="group" aria-label="Game mode" class="absolute left-1/2 -translate-x-1/2 top-4 z-20 flex items-center gap-0.5 bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-xl p-0.5 shadow-md shadow-slate-200/50">
      <button type="button" data-mode="draw" aria-pressed="false" title="Draw the structure freehand"
        class="mode-btn px-2.5 py-1 rounded-lg text-xs font-semibold transition active:scale-95 text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-transparent">Draw</button>
      <button type="button" data-mode="fragments" aria-pressed="true" title="Assemble the structure from fragments"
        class="mode-btn px-2.5 py-1 rounded-lg text-xs font-semibold transition active:scale-95 bg-blue-600 text-white border border-blue-600 shadow-sm">Fragments</button>
    </div>

    <!-- Draw mode: his grid, prompt and stereo rings, under ChemDraft's editor canvas, which takes the pointer.
         The sized wrapper keeps a canvas's pixel buffer out of its CSS sizing on every viewport. -->
    <div id="draw-surface" class="absolute inset-0">
      <canvas id="draw-canvas" class="absolute inset-0 w-full h-full block pointer-events-none"></canvas>
      <div id="draw-editor" class="absolute inset-0 w-full h-full"></div>
    </div>

    <!-- Interactive 2D Fragment Assembly Canvas (Fragments mode): his grid and the cluster boxes under the -->
    <!-- fragment viewport, which scrolls over the fragment world (ChemDraft's drawing of the molecules), -->
    <!-- and the '*' badges over it. The page lays the viewport out where nothing overlays it (fragmentLayout.ts). -->
    <canvas id="fragment-canvas" class="hidden absolute inset-0 w-full h-full block pointer-events-none"></canvas>
    <div id="fragment-viewport" class="hidden absolute touch-none" style="overflow: auto; overscroll-behavior: contain">
      <div id="fragment-world" class="relative">
        <div id="fragment-molecules" class="absolute inset-0 pointer-events-none" aria-hidden="true"></div>
      </div>
    </div>
    <canvas id="fragment-overlay" class="hidden absolute block pointer-events-none"></canvas>

    <!-- Confetti Overlay Canvas (pointer-events-none) -->
    <canvas id="confetti-canvas" class="absolute inset-0 w-full h-full pointer-events-none z-40"></canvas>

    <!-- Floating Left Toolbar: Two-Column Grid of Bonds, Elements & Actions -->
    <aside id="draw-toolbar" class="absolute left-3 top-4 z-20 flex flex-col gap-1.5 bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-2xl p-2 shadow-lg shadow-slate-200/50">
      <!-- Column 1 & 2: Bonds & Ring Template -->
      <div id="draw-bond-tools" class="grid grid-cols-2 gap-1">
        <button data-tool="bond-1" aria-label="Single Bond" title="Single Bond (1)"
          class="tool-btn active bg-blue-600 text-white shadow-xs w-9 h-9 rounded-xl flex items-center justify-center transition">
          <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
            <line x1="5" y1="19" x2="19" y2="5" stroke-linecap="round" />
          </svg>
        </button>
        <button data-tool="bond-2" aria-label="Double Bond" title="Double Bond (2)"
          class="tool-btn w-9 h-9 rounded-xl flex items-center justify-center text-slate-700 hover:bg-slate-100 transition">
          <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="4.5" y1="16.5" x2="16.5" y2="4.5" stroke-linecap="round" />
            <line x1="7.5" y1="19.5" x2="19.5" y2="7.5" stroke-linecap="round" />
          </svg>
        </button>
        <button data-tool="bond-3" aria-label="Triple Bond" title="Triple Bond (3)"
          class="tool-btn w-9 h-9 rounded-xl flex items-center justify-center text-slate-700 hover:bg-slate-100 transition">
          <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
            <line x1="4" y1="15" x2="15" y2="4" stroke-linecap="round" />
            <line x1="6.5" y1="17.5" x2="17.5" y2="6.5" stroke-linecap="round" />
            <line x1="9" y1="20" x2="20" y2="9" stroke-linecap="round" />
          </svg>
        </button>
        <button data-tool="ring-6" aria-label="Benzene Ring Template" title="Benzene Ring Template"
          class="tool-btn w-9 h-9 rounded-xl flex items-center justify-center text-slate-700 hover:bg-slate-100 transition">
          <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9">
            <polygon points="12 3 19.5 7.5 19.5 16.5 12 21 4.5 16.5 4.5 7.5" stroke-linejoin="round" />
            <circle cx="12" cy="12" r="3.4" />
          </svg>
        </button>
      </div>

      <div class="h-px bg-slate-200 mx-0.5"></div>

      <!-- Atom Element Tools (2 Columns) -->
      <div id="draw-atom-tools" class="grid grid-cols-2 gap-1">
        <button data-tool="atom-C" aria-label="Carbon (C)" title="Carbon (C)" class="tool-btn w-9 h-9 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-100 transition">C</button>
        <button data-tool="atom-O" aria-label="Oxygen (O)" title="Oxygen (O)" class="tool-btn w-9 h-9 rounded-xl text-xs font-bold text-red-600 hover:bg-red-50 transition">O</button>
        <button data-tool="atom-N" aria-label="Nitrogen (N)" title="Nitrogen (N)" class="tool-btn w-9 h-9 rounded-xl text-xs font-bold text-blue-600 hover:bg-blue-50 transition">N</button>
        <button data-tool="atom-F" aria-label="Fluorine (F)" title="Fluorine (F)" class="tool-btn w-9 h-9 rounded-xl text-xs font-bold text-teal-600 hover:bg-teal-50 transition">F</button>
        <button data-tool="atom-Cl" aria-label="Chlorine (Cl)" title="Chlorine (Cl)" class="tool-btn w-9 h-9 rounded-xl text-xs font-bold text-emerald-600 hover:bg-emerald-50 transition">Cl</button>
        <button data-tool="atom-Br" aria-label="Bromine (Br)" title="Bromine (Br)" class="tool-btn w-9 h-9 rounded-xl text-xs font-bold text-amber-700 hover:bg-amber-50 transition">Br</button>
      </div>

      <div class="h-px bg-slate-200 mx-0.5"></div>

      <!-- Edit / Erase / Undo / Clear (2 Columns) -->
      <div id="draw-action-tools" class="grid grid-cols-2 gap-1">
        <button data-tool="erase" aria-label="Erase Atom or Bond" title="Erase Atom or Bond (E)"
          class="tool-btn w-9 h-9 rounded-xl flex items-center justify-center text-slate-600 hover:text-rose-600 hover:bg-rose-50 transition">
          <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M20 20H7L3 16c-.8-.8-.8-2 0-2.8L13.4 2.8c.8-.8 2-.8 2.8 0l5 5c.8.8.8 2 0 2.8L12 20" />
          </svg>
        </button>
        <button id="btn-undo" aria-label="Undo" title="Undo (Ctrl+Z)"
          class="w-9 h-9 rounded-xl flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition">
          <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M9 14L4 9l5-5" />
            <path stroke-linecap="round" stroke-linejoin="round" d="M4 9h10.5a5.5 5.5 0 015.5 5.5v0a5.5 5.5 0 01-5.5 5.5H11" />
          </svg>
        </button>
        <button id="btn-clear" aria-label="Clear Canvas" title="Clear Canvas"
          class="col-span-2 h-8 rounded-xl flex items-center justify-center gap-1.5 text-[11px] font-medium text-slate-600 hover:text-rose-600 hover:bg-rose-50 transition">
          <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
          </svg>
          <span>Clear</span>
        </button>
      </div>
    </aside>

    <!-- Subtle Top-Right Drawing & Stereochemistry Hint Badge -->
    <div id="hud-right" style="max-width: calc(100% - 24px)" class="absolute right-3 top-4 z-20 flex flex-col items-end gap-1.5 pointer-events-none">
      <!-- Live Remaining Molecular Formula HUD -->
      <div id="remaining-formula-card" aria-label="Atoms remaining" class="bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-2xl px-4 py-2 shadow-md shadow-slate-200/50 flex flex-col items-end transition-colors">
        <div class="flex items-center gap-2">
          <span class="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Atoms Remaining</span>
          <span id="remaining-formula-display" class="font-mono-code text-xl sm:text-2xl font-bold tracking-tight text-blue-700">C4H8O2</span>
        </div>
        <div id="excess-atoms-warning" class="hidden text-xs font-semibold text-rose-600 mt-0.5"></div>
      </div>

      <div id="draw-hint" class="bg-white/90 backdrop-blur-md border border-slate-200/80 rounded-xl px-3 py-1.5 shadow-xs text-[11px] text-slate-600 flex items-center gap-2">
        <span class="inline-block w-2 h-2 rounded-full bg-blue-500"></span>
        <span id="draw-hint-text">Click or drag to draw bonds • Click bonds to cycle order • Diastereotopic CH₂ auto-detected</span>
      </div>
      <!-- Stereochemistry / Diastereotopic Live Detection Pill -->
      <div id="stereo-badge" class="hidden bg-amber-50/95 backdrop-blur-md border border-amber-200/90 rounded-xl px-3 py-1 shadow-xs text-[11px] text-amber-800 font-medium">
        Chiral / Diastereotopic centers active
      </div>
      <!-- Question bank notice: what a loaded or auto-loaded bank left out or flagged (structuresFile.ts) -->
      <div id="bank-notice" role="status" style="max-width: min(22rem, 100%)" class="hidden pointer-events-auto bg-amber-50/95 backdrop-blur-md border border-amber-300 rounded-xl px-3 py-2 shadow-md text-[11px] text-amber-900">
        <div class="flex items-start justify-between gap-2">
          <span id="bank-notice-title" class="font-semibold"></span>
          <button id="btn-dismiss-bank-notice" type="button" aria-label="Dismiss" class="text-amber-700 hover:text-amber-900 font-bold leading-none cursor-pointer">×</button>
        </div>
        <ul id="bank-notice-list" style="max-height: 8rem" class="mt-1 list-disc pl-4 overflow-y-auto space-y-0.5"></ul>
      </div>
      <!-- Fragments mode notice: a problem whose fragments cannot be dealt or whose target states stereochemistry -->
      <div id="fragment-notice" role="status" style="max-width: min(20rem, 100%)" class="hidden bg-amber-50/95 backdrop-blur-md border border-amber-300 rounded-xl px-3 py-2 shadow-md text-xs text-amber-800 font-semibold"></div>
      <!-- Draw mode notice (fragmentCarry.ts): the Fragments structure was not brought into Draw mode, why, and the offer to replace the drawing with it -->
      <div id="carry-notice" role="status" style="max-width: min(20rem, 100%)" class="hidden pointer-events-auto bg-blue-50/95 backdrop-blur-md border border-blue-300 rounded-xl px-3 py-2 shadow-md text-[11px] text-blue-900">
        <div class="flex items-start justify-between gap-2">
          <span id="carry-notice-text"></span>
          <button id="btn-dismiss-carry-notice" type="button" aria-label="Dismiss" class="text-blue-700 hover:text-blue-900 font-bold leading-none cursor-pointer">×</button>
        </div>
        <button id="btn-carry-replace" type="button" aria-label="Replace with Fragments structure" class="hidden mt-1.5 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer">Replace with Fragments structure</button>
      </div>

      <!-- Temporary Debug Inspector Panel (Visible when Debug checkbox is checked) -->
      <div id="debug-panel" style="max-width: 100%" class="hidden pointer-events-auto w-80 sm:w-96 max-h-[260px] overflow-y-auto bg-slate-900/95 text-slate-100 backdrop-blur-md border border-slate-700 rounded-2xl p-3 shadow-2xl text-[11px] font-mono-code">
        <div class="flex items-center justify-between border-b border-slate-700/80 pb-1.5 mb-2">
          <span class="font-semibold text-amber-400 uppercase tracking-wider text-[10px]">Debug Inspector (SMILES &amp; Identity)</span>
          <span id="debug-match-reason" class="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-slate-300">Waiting...</span>
        </div>
        <div class="space-y-1.5">
          <div>
            <span class="text-slate-400">Target SMILES:</span>
            <div id="debug-target-smiles" class="text-blue-300 break-all bg-slate-800/70 px-2 py-1 rounded mt-0.5">—</div>
          </div>
          <div>
            <span id="debug-drawn-label" class="text-slate-400">Drawn SMILES (OpenChemLib):</span>
            <div id="debug-drawn-smiles" class="text-emerald-300 break-all bg-slate-800/70 px-2 py-1 rounded mt-0.5">—</div>
          </div>
          <div>
            <span class="text-slate-400">ChemDraft <span data-nucleus-label>¹H</span> Peaks (Target vs Drawn):</span>
            <div id="debug-multiplet-diff" class="text-[10px] text-slate-300 bg-slate-800/70 px-2 py-1 rounded mt-0.5 space-y-0.5 max-h-24 overflow-y-auto">—</div>
          </div>
          <div>
            <span class="text-slate-400">Predictor:</span>
            <div id="debug-predictor" class="text-[10px] text-slate-300 bg-slate-800/70 px-2 py-1 rounded mt-0.5">—</div>
          </div>
        </div>
      </div>
    </div>

    <!-- Fragments mode: why the player's last action did nothing (a refused join or break, a dead end); it
         lasts until their next action. Outside the page layout and the notices column, so it never moves,
         rescales or re-deals the cards; app.ts floats it over the fragment viewport where it covers no card
         and no open valence, else over the top of the spectrum panel (z-30
         keeps it above the panel). -->
    <div id="fragment-click-notice" role="status" class="hidden absolute z-30 pointer-events-none bg-amber-50/95 backdrop-blur-md border border-amber-300 rounded-xl px-3 py-2 shadow-md text-xs text-amber-800 font-semibold" style="max-width: min(20rem, calc(100% - 24px))"></div>
    <div id="draw-tool-notice" role="status" aria-live="polite" class="hidden absolute z-30 pointer-events-none bg-amber-50/95 border border-amber-300 rounded-xl px-3 py-2 shadow-md text-xs text-amber-800 font-semibold"></div>

    <!-- =================================================================== -->
    <!-- CELEBRATORY CONGRATULATIONS & NEXT PROBLEM OVERLAY                  -->
    <!-- =================================================================== -->
    <div id="congrats-overlay" class="hidden absolute inset-x-0 top-14 z-30 flex justify-center pointer-events-none px-4">
      <div class="animate-congrats pointer-events-auto bg-white/95 backdrop-blur-md border border-emerald-300 rounded-2xl px-6 py-4 max-w-md w-full text-center">
        <div id="congrats-compact-summary">
          <span aria-hidden="true" class="text-emerald-600 font-bold">✓</span>
          <span id="congrats-compact-name"></span>
          <span id="congrats-compact-points"></span>
        </div>
        <div class="inline-flex items-center justify-center w-10 h-10 rounded-full bg-emerald-100 text-emerald-600 mb-2">
          <svg class="w-6 h-6" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
          </svg>
        </div>
        <h2 class="text-lg font-bold text-slate-900 tracking-tight">Congratulations!</h2>
        <p id="congrats-subtitle" class="text-xs text-slate-600 mt-1">
          Spectrum matched!
        </p>
        <div id="congrats-score-breakdown" class="mt-2 inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200/80 text-[11px] font-mono-code font-semibold text-indigo-700">
          +1000 pts
        </div>
        <div id="next-problem-cta-wrap" class="hidden mt-3.5">
          <button id="btn-congrats-next"
            class="inline-flex items-center justify-center gap-2 px-5 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-emerald-600 hover:from-blue-700 hover:to-emerald-700 text-white text-xs font-semibold shadow-md transition active:scale-95 cursor-pointer">
            <span>Next Problem</span>
            <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" d="M13 7l5 5m0 0l-5 5m5-5H6" />
            </svg>
          </button>
        </div>
      </div>
    </div>

    <!-- =================================================================== -->
    <!-- FRAGMENTS MODE: Floating Left Toolbar (Break a Bond, Undo, Reset)   -->
    <!-- =================================================================== -->
    <aside id="fragment-toolbar" style="max-width: calc(100% - 24px)" class="hidden absolute left-3 top-4 z-20 flex flex-col gap-1.5 bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-2xl p-2 shadow-lg shadow-slate-200/50">
      <button id="btn-break-bond" aria-label="Break a Bond" aria-pressed="false" title="Break a Bond between joined fragments"
        class="px-3 py-2 rounded-xl flex items-center gap-2 text-xs font-bold text-rose-700 bg-rose-50/80 hover:bg-rose-100 border border-rose-200/90 transition cursor-pointer">
        <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" d="M14.121 14.121L19 19m-7-7l7-7m-7 7l-2.879 2.879M12 12L9.121 9.121m0 5.758a3 3 0 10-4.243 4.243 3 3 0 004.243-4.243zm0-5.758a3 3 0 10-4.243-4.243 3 3 0 004.243 4.243z" />
        </svg>
        <span id="break-bond-label">Break a Bond</span>
      </button>

      <div class="h-px bg-slate-200 mx-0.5"></div>

      <div class="grid grid-cols-2 gap-1">
        <button id="btn-frag-undo" aria-label="Undo" title="Undo Last Bond Action (Ctrl+Z)"
          class="h-8 px-2 rounded-xl flex items-center justify-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition cursor-pointer">
          <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M9 14L4 9l5-5" />
            <path stroke-linecap="round" stroke-linejoin="round" d="M4 9h10.5a5.5 5.5 0 015.5 5.5v0a5.5 5.5 0 01-5.5 5.5H11" />
          </svg>
          <span>Undo</span>
        </button>
        <button id="btn-frag-reset" aria-label="Reset" title="Reset All Fragments"
          class="h-8 px-2 rounded-xl flex items-center justify-center gap-1 text-[11px] font-medium text-slate-600 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer">
          <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
          <span>Reset</span>
        </button>
      </div>

      <div class="h-px bg-slate-200 mx-0.5"></div>

      <!-- Load Custom structures.js / .json -->
      <button id="btn-load-structures" aria-label="Load structures.js" title="Load structures.js"
        class="px-2.5 py-1.5 rounded-xl flex items-center justify-center gap-1.5 text-[11px] font-medium text-slate-600 hover:text-indigo-700 hover:bg-indigo-50 transition cursor-pointer">
        <svg class="w-3.5 h-3.5 text-indigo-600" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
        </svg>
        <span id="loaded-bank-label" style="max-width: 6.5rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">Load structures.js</span>
      </button>
      <input id="structures-file-input" type="file" accept=".js,.json,.txt,application/javascript,text/javascript,application/json" class="hidden" />
    </aside>

    <!-- =================================================================== -->
    <!-- BOTTOM-DOCKED FULL-WIDTH DUAL 1H NMR SPECTRUM PANEL                 -->
    <!-- =================================================================== -->
    <section id="spectrum-panel"
      class="absolute left-3 right-3 bottom-3 h-[290px] sm:h-[315px] z-20 bg-white/95 backdrop-blur-md border border-slate-200/95 rounded-2xl shadow-xl shadow-slate-300/40 flex flex-col overflow-hidden">

      <!-- Spectrum Header Legend Strip -->
      <div class="spectrum-header h-8 px-3.5 border-b border-slate-100 flex items-center justify-between text-[11px] shrink-0 bg-slate-50/70">
        <div class="flex items-center gap-4">
          <!-- ¹H | ¹³C toggle (nucleus.ts): the nucleus both spectra show. On a phone the legends drop "NMR" to fit it. -->
          <div id="nucleus-switch" role="group" aria-label="Nucleus" class="flex items-center gap-0.5 bg-white border border-slate-200/90 rounded-lg p-0.5 shrink-0">
            <button type="button" data-nucleus="1H" aria-pressed="true" title="Show ¹H NMR spectra"
              class="nucleus-btn px-1.5 py-0.5 rounded text-[10px] font-semibold transition active:scale-95 bg-blue-600 text-white border border-blue-600 shadow-sm">¹H</button>
            <button type="button" data-nucleus="13C" aria-pressed="false" title="Show proton-decoupled ¹³C NMR spectra"
              class="nucleus-btn px-1.5 py-0.5 rounded text-[10px] font-semibold transition active:scale-95 text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-transparent">¹³C</button>
          </div>
          <div class="flex items-center gap-1.5 font-semibold text-blue-700">
            <span class="legend-swatch w-2.5 h-2.5 rounded-xs bg-blue-600 inline-block"></span>
            <span class="legend">TARGET <span data-nucleus-label>¹H</span><span class="legend-long hidden sm:inline"> NMR</span></span>
          </div>
          <div class="flex items-center gap-1.5 font-semibold text-emerald-700">
            <span class="legend-swatch w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block"></span>
            <span class="legend">PREDICTED <span data-nucleus-label>¹H</span><span class="legend-long hidden sm:inline"> NMR (LIVE)</span></span>
          </div>
          <div id="spectrum-atoms-slot"></div>
        </div>
        <div class="flex items-center gap-3">
          <span id="model-status" class="hidden font-mono-code text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200/70"></span>
          <span class="text-slate-400 hidden lg:inline" title="Peaks marked ≈ are rule estimates, not GNN or HOSE predictions: on ¹H, diastereotopic CH₂ split halves and exchangeable OH/NH protons; on ¹³C, carbons the predictor could only estimate by rule">≈ rule estimate</span>
          <span id="hover-ppm-readout" aria-live="polite" aria-atomic="true" class="font-mono-code text-slate-600 font-medium">
            Hover spectrum for δ (ppm)
          </span>
          <span id="spectrum-conditions" class="text-slate-400 hidden md:inline">400 MHz • CDCl₃ • 12.0 → 0.0 ppm</span>
        </div>
      </div>

      <!-- High-DPI Dual Spectrum Canvas -->
      <div class="relative flex-1 min-h-0 w-full">
        <canvas id="nmr-canvas" class="w-full h-full block cursor-crosshair"></canvas>
        <!-- Solved: the answer's structure card with its peak assignments, over the canvas (structureCard.ts) -->
        <div id="spectrum-structure" aria-hidden="true" style="opacity: 0" class="hidden absolute inset-0 pointer-events-none overflow-hidden"></div>
        <button id="spectrum-reset" type="button" aria-label="Show the whole spectrum" title="Show the whole spectrum"
          class="spectrum-reset-button hidden absolute rounded-full border border-slate-200 bg-white/95 text-slate-600 shadow-sm hover:text-blue-700 hover:bg-blue-50 transition items-center justify-center">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M3 3l6 6m12-6-6 6M3 21l6-6m12 6-6-6" />
          </svg>
        </button>
      </div>
    </section>

  </main>
`;
