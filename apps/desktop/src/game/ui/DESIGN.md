# Spectrum Match chrome: design checklist

The game's chrome follows the teacher's visual brief: a calm slate page, one white drawing sheet, and
small translucent cards floating on it. Colours come from the Tailwind slate, indigo, blue and
emerald scales and are defined once as `--sm-*` custom properties in [game.css](game.css). The
spectrum drawing, prediction and scoring code is this repository's own.

Checked by computed CSS and by headless Chrome screenshots at 1280×800 and 768×1024.

## Page and header

- [x] Page background is slate-100. The drawing sheet sits 12 px in from the edges (16 px from 640 px up).
- [x] Header is a white bar exactly 48 px tall, 16 px side padding, with a slate-200 hairline underneath.
- [x] Brand: a 24 px indigo-600 square with 4 px corners and white 12 px semibold initials, then the
      title in 14 px semibold slate-900 with slightly tightened tracking.
- [x] A 1 × 16 px slate-200 divider separates the brand from the problem stepper.
- [x] Stepper arrows and header buttons: 26 px tall, 4 px corners, slate-200 border, 12 px medium
      slate-600 text, slate-50 on hover, 40% opacity when disabled.
- [x] Problem display: slate-50 field with a faint border and 4 px corners, monospaced 12 px. The
      position is semibold indigo-600, then a slate-300 bar, then the formula in medium slate-800.
- [x] Legend on the right in 12 px monospaced slate-500, each entry led by a 10 × 2 px swatch
      (blue-600 target, emerald-600 predicted). The "400 MHz · CDCl₃" note follows in slate-400.
- [x] Our extra controls use the same treatment. The score is a monospaced emerald pill, the move
      count is monospaced slate-500, and the model progress chip is a monospaced indigo-50 pill.
      How to play and Teacher are ordinary header buttons. The Teacher menu opens on a translucent
      white card with 8 px corners.

## Drawing sheet and floating cards

- [x] Sheet: white with a 1 px slate-300 dot every 20 px, a slate-300 border, 12 px corners and a
      very small shadow.
- [x] Tool card: 12 px from the top-left corner, white at 95% over a 4 px backdrop blur, a slate-200
      border at 90%, a very small shadow. The ChemDraft icons are unchanged. Hover is slate-100.
      Separators are 16 px slate-200 rules.
- [x] Element row under the tools, after a slate-200 hairline, as on the teacher's prototype: C, O, N,
      Cl, Br, F, S and H as 24 px buttons with 12 px semibold symbols in CPK-style colours (C slate-700,
      O red-600, N blue-600, Cl green-700, Br amber-800 brown, F teal-700, S amber-700, H slate-500).
      An armed element is filled with its colour and carries `aria-pressed="true"`; none is armed by
      default. Clear sits at
      the right end as a header-style button and is disabled on an empty page. The row wraps inside
      the card's width (one row at 768 px and up). Tooltips read "Oxygen (O)" and "Clear the drawing";
      an armed button's reads "Click atoms to make them oxygen (Esc to stop)".
- [x] Hint card: 12 px from the top-right corner, 11 px slate-400 text on white at 85%, a faint
      slate-200 border at 70%, 4 px corners, 4 × 10 px padding. It hides below 768 px unless it carries
      the model Retry button or an editor refusal.
- [x] Editor refusals: ChemDraft's status row stays hidden, but a status that reports a refused
      action ("Dashed (dative) display needs a single bond", "Can't grow a chain from that atom",
      "Nothing to undo", a refused document drop) shows for 5 s on its own amber line in the hint
      card, in a polite live region. Ordinary narration and tool help stay out.

## Spectrum card

- [x] Floats across the bottom of the sheet, 12 px from the left, right and bottom edges. It has
      12 px padding and 8 px corners, with the tool card's translucency, blur, border and shadow.
- [x] Caption row: "Target ¹H NMR" in blue-600 and "Predicted ¹H NMR" in emerald-600. Both are
      11 px semibold uppercase with wide tracking, each led by an 8 px dot. The source note after
      each caption is in plain slate-500.
- [x] Right side of the caption row: the δ readout in 11 px monospaced indigo-600 (invisible until
      the pointer is over the plot), then the proton count in slate-400. Our nucleus toggle and
      collapse button follow as small header-style buttons.
- [x] Plot area is 208 px tall, 224 px from 640 px up. Traces stack in two equal lanes, target above
      prediction, over a 22 px axis band. Traces are inset 14 px from both sides.
- [x] Vertical grid: a faint slate-50 line at each fifth of a division and slate-200 at labelled
      shifts, from the top down to the lower baseline.
- [x] Baselines: slate-300 under the target and slate-400 under the prediction.
- [x] Axis: ticks hang below the lower baseline (5 px slate-500 at labels, 2 px slate-300 between).
      Numbers are 10 px monospaced slate-600, and a small 9 px slate-400 "δ (ppm)" title sits at the
      right.
- [x] Traces are drawn with a 1.25 px round-joined line, blue-700 for the target and emerald-700 for
      the prediction, with an 8% wash of the lane colour filled under each curve.
- [x] Peak labels: 9.5 px medium monospaced, deep blue (blue-800) over the target and deep green
      (emerald-800) over the prediction. Each is centred over its peak and stacked upward when two
      would collide. A faint slate leader tick joins each label to its peak.
- [x] Crosshair: a dashed indigo line at 55% opacity, 3 px on and 3 px off, spanning both lanes.
- [x] Notes under the plot in 11 px slate-500 above a slate-100 rule. The predictor-mismatch line
      sits directly under the plot in the same muted style.

## Solved card and confetti

- [x] Card centred horizontally a third of the way down the sheet, at most 384 px wide. It is white
      at 95% over a 12 px blur, with a 2 px emerald-400 border, 16 px corners, 20 × 28 px padding
      and a wide, soft emerald shadow.
- [x] A 44 px emerald-100 circle with a 4 px emerald-50 ring holds an emerald-600 check mark.
- [x] "Congratulations!" is 24 px extra-bold with tight tracking. When freshly solved, an emerald
      gradient sweeps across it on a loop. The subtitle is 12 px medium slate-600.
- [x] Next action below a slate-100 rule: a full-width indigo-600 button with 8 px corners and 12 px
      semibold white text. It darkens to indigo-700 on hover and presses in slightly.
- [x] Entrance: the card rises and swells past full size, then settles, over about half a second.
- [x] Confetti: about a hundred small emerald, blue, indigo, amber, pink and teal strips. They burst
      outward from behind the card, slow, fall and spin, then fade out by 2.8 s.
- [x] The animation, shimmer and confetti play once per puzzle per round. The card and its action
      stay visible for as long as the puzzle is solved. Reduced motion shows the card at rest.

## Element row behaviour

- No element is armed by default, so every click does what ChemDraft normally does (the bond tool
  sprouts a bond from any atom, O and N included; the selection tool selects). Element changes
  happen only after the student picks an element.
- Clicking an element button arms it, C included (armed C turns a heteroatom back into carbon).
  Arming while a tool that cannot take an atom click is active (eraser, text) switches to the bond
  tool. The element stays armed until the student clicks the armed button again, presses Escape,
  chooses any ChemDraft tool on the card, or presses Clear; changing puzzle also disarms. Escape
  while armed only disarms: the tool stays as it was (unless a dialog, menu or text field has focus,
  which keeps its own Escape).
- While armed, a plain click (no drag) with a bond tool or a selection tool on an atom whose element
  differs from the armed one changes that atom, as one undo step ("Change atom to Oxygen"). It uses the same
  mutator as ChemDraft's element hotkeys (`atom.setHoveredElement.*`), so implicit hydrogens follow
  the usual rules. Where the hotkey would attach a one-bond element (Cl, Br, F, H) as a new
  substituent atom, on a chain carbon with two or more bonds, the click is refused with a status
  message instead, so only the clicked atom can ever change.
- A click on an atom that already has the armed element does what the tool normally does (the
  bond tool adds a bond, the selection tool selects). Drags always draw or move as usual, and new
  bond ends are carbon: change them afterwards with a click.
- Clear removes everything on the page as one undo step labelled "Clear". It reuses the new-puzzle
  clear but keeps the view and the puzzle, and counts as an ordinary edit.

## Deliberate differences

- The active tool is shown with a light indigo tint, not a solid indigo fill, because several of our
  tool icons are coloured images that would disappear on solid indigo.
- The tool card keeps 9 px corners rather than 8 px; the shell test pins that value.
- Inter and JetBrains Mono are named first in the font stacks but are not bundled, so machines
  without them fall back to the system sans-serif and monospace fonts.
- Both lanes share one intensity scale so peak heights can be compared between target and
  prediction.
- Our header carries more controls, so the legend hides below 900 px and the conditions note below
  1100 px.
