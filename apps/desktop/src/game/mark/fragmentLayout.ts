/**
 * The page layout of Fragments mode. The fragments live in a box of their own (the viewport onto the
 * fragment world, assembly.ts) that nothing on the page overlays: the fragment toolbar, the mode switch,
 * the notices and Debug panel (#hud-right), the congratulations card and the spectrum panel are all placed
 * outside it, beside, above or below. At ordinary desktop sizes everything sits where Mark's page puts
 * it (toolbar top left, mode switch top centre, notices top right, spectrum panel along the foot) and the
 * viewport is the free area between them; on a small window the spectrum panel gets shorter (to
 * MIN_SPECTRUM_HEIGHT) and, when even that leaves too little room, the workspace scrolls instead of
 * anything covering the fragments.
 *
 * Every box stays inside the workspace's width: the toolbar and the notices / Debug column are no wider than
 * the workspace less its insets (the page caps them to the same width), and the mode switch goes under the
 * toolbar when there is no room beside it. The congratulations card's box includes the whole of its pop-in
 * animation (CONGRATS_POP), so not even the animation's overshoot reaches the viewport.
 *
 * Pure: the page measures its elements' natural sizes and applies the boxes this returns (app.ts).
 */
import type { Box } from "./assembly";
import { UPRIGHT_PHONE_SPECTRUM_HEIGHT } from "./phoneLayout";

export { isLandscapePhoneSize, LANDSCAPE_PHONE_MAX_HEIGHT } from "./phoneLayout";

export interface Size {
  width: number;
  height: number;
}

/** The Fragments toolbar's buttons (Break a Bond, Undo, Reset). */
const TOOLBAR_BUTTONS = 3;
/** The toolbar's length: its round buttons, the gaps between them, its 4 px padding and 1 px border. */
const toolbarLength = (button: number, gap: number) => TOOLBAR_BUTTONS * button + (TOOLBAR_BUTTONS - 1) * gap + 2 * (4 + 1);
/** The Fragments toolbar's natural size (markup.ts), for a page that cannot be measured yet. */
export const FRAGMENT_TOOLBAR_SIZE: Readonly<Record<"desktop" | "uprightPhone" | "landscapePhone", Size>> = {
  desktop: { width: toolbarLength(36, 4), height: 46 },
  uprightPhone: { width: toolbarLength(40, 2), height: 50 },
  landscapePhone: { width: 50, height: toolbarLength(40, 2) }
};

export interface FragmentPageInput {
  /** The workspace (the <main> under the header). */
  width: number;
  height: number;
  /** Natural sizes of the page's UI; a zero size means the element is not shown. */
  toolbar: Size;
  modeSwitch: Size;
  /** The notices / Debug column at the top right. */
  hud: Size;
  /** The congratulations card, while it is shown. */
  congrats?: Size;
  /** The spectrum panel's natural height (his h-[290px] sm:h-[315px]). */
  spectrumHeight: number;
  /**
   * The least the panel may be squeezed to on a small workspace (MIN_SPECTRUM_HEIGHT by default): grown for
   * the solved structure card, it keeps that growth and the workspace scrolls instead.
   */
  minSpectrumHeight?: number;
  /** The phone's sideways layout: board and spectrum side by side (app.ts matches the same media query). */
  landscapePhone?: boolean;
  /** The upright layout: one tool/mode strip, a full-width board and a 210px spectrum. */
  uprightPhone?: boolean;
}

export interface FragmentPageLayout {
  toolbar: Box;
  modeSwitch: Box;
  hud: Box | null;
  /** The congratulations card where it rests (the page places it there). */
  congrats: Box | null;
  /** Everything the card covers during its pop-in animation: its box scaled and moved by CONGRATS_POP. */
  congratsExtent: Box | null;
  spectrum: Box;
  /** The fragment viewport: overlapped by none of the boxes above. */
  viewport: Box;
  /** The workspace's content height: more than its height when it must scroll. */
  contentHeight: number;
}

/** His left-3 / right-3 / bottom-3 insets and top-4 / top-14 offsets, CSS pixels. */
const INSET = 12;
const UI_TOP = 16;
const CONGRATS_TOP = 56;
const UI_GAP = 8;
/** The viewport keeps this far from other UI and 8 px from the workspace edges; clusters keep WORLD_MARGIN inside it. */
const VIEW_GAP = 4;
const VIEW_EDGE = 8;
/** His fragment area began 56 px down (clear of the mode switch); with the 4 px world margin, so does ours. */
const VIEW_TOP = 52;
export const MIN_VIEW_WIDTH = 160;
export const MIN_VIEW_HEIGHT = 140;
export const MIN_SPECTRUM_HEIGHT = 140;

/**
 * The card's pop-in (mark.css @keyframes popBounce, transform-origin at its centre): `scale(s)
 * translateY(t px)` at each keyframe, in order. mark.css and this list are checked against each other.
 */
export const CONGRATS_POP: readonly { scale: number; translateY: number }[] = [
  { scale: 0.75, translateY: 16 }, { scale: 1.04, translateY: -4 }, { scale: 0.98, translateY: 1 }, { scale: 1, translateY: 0 }
];
/** Steps per keyframe interval at which the animation's extent is sampled, and the margin kept besides. */
const POP_STEPS = 32;
const POP_MARGIN = 1;

/** The box a card at `card` covers at any moment of its pop-in. */
export function popExtent(card: Box): Box {
  const cx = (card.minX + card.maxX) / 2;
  const cy = (card.minY + card.maxY) / 2;
  const halfW = (card.maxX - card.minX) / 2;
  const halfH = (card.maxY - card.minY) / 2;
  let extent = { ...card };
  for (let i = 0; i + 1 < CONGRATS_POP.length; i++) {
    const [from, to] = [CONGRATS_POP[i], CONGRATS_POP[i + 1]];
    for (let step = 0; step <= POP_STEPS; step++) {
      const u = step / POP_STEPS;
      const scale = from.scale + (to.scale - from.scale) * u;
      const dy = scale * (from.translateY + (to.translateY - from.translateY) * u);
      extent = {
        minX: Math.min(extent.minX, cx - scale * halfW), maxX: Math.max(extent.maxX, cx + scale * halfW),
        minY: Math.min(extent.minY, cy + dy - scale * halfH), maxY: Math.max(extent.maxY, cy + dy + scale * halfH)
      };
    }
  }
  // Whole pixels, outwards: the boxes laid out around it stay whole too.
  return {
    minX: Math.floor(extent.minX - POP_MARGIN), minY: Math.floor(extent.minY - POP_MARGIN),
    maxX: Math.ceil(extent.maxX + POP_MARGIN), maxY: Math.ceil(extent.maxY + POP_MARGIN)
  };
}

const box = (x: number, y: number, size: Size): Box => ({ minX: x, minY: y, maxX: x + size.width, maxY: y + size.height });
const shown = (size: Size | undefined): size is Size => !!size && size.width > 0 && size.height > 0;
const horizontallyOverlap = (a: Box, b: Box, gap: number) => a.minX < b.maxX + gap && b.minX < a.maxX + gap;
const overlap = (a: Box, b: Box, gap = 0) => horizontallyOverlap(a, b, gap) && a.minY < b.maxY + gap && b.minY < a.maxY + gap;

/** Move a box down below every placed box it would overlap (horizontally), until it overlaps none. */
function below(candidate: Box, placed: readonly Box[]): Box {
  let next = candidate;
  for (let moved = true; moved;) {
    moved = false;
    for (const other of placed) {
      if (overlap(next, other, UI_GAP)) {
        const dy = other.maxY + UI_GAP - next.minY;
        next = { ...next, minY: next.minY + dy, maxY: next.maxY + dy };
        moved = true;
      }
    }
  }
  return next;
}

/**
 * The widest a toolbar or notices column may be on a workspace this wide: all of it but its insets (the
 * page caps both with max-width: calc(100% - 24px), markup.ts).
 */
const maxUiWidth = (width: number) => Math.max(0, width - 2 * INSET);

const capped = (size: Size, width: number): Size => ({ width: Math.min(size.width, maxUiWidth(width)), height: size.height });

function landscapePhoneFragmentPageLayout(input: FragmentPageInput): FragmentPageLayout {
  const { width, height } = input;
  const spectrum = { minX: width * 0.55 + 3, minY: 12, maxX: width - VIEW_EDGE, maxY: height - VIEW_EDGE };
  const boardRight = spectrum.minX - UI_GAP;
  const toolbar = box(4, 12, input.toolbar);
  const contentX = toolbar.maxX + UI_GAP;
  const modeSwitch = box(contentX, 12, {
    width: Math.min(input.modeSwitch.width, Math.max(0, boardRight - contentX)), height: input.modeSwitch.height
  });
  const hud = shown(input.hud) ? box(contentX, modeSwitch.maxY + UI_GAP, {
    width: Math.min(input.hud.width, Math.max(0, boardRight - contentX)), height: input.hud.height
  }) : null;
  const controlsBottom = Math.max(modeSwitch.maxY, hud?.maxY ?? 0);
  const congrats = shown(input.congrats) ? box(contentX + 10, controlsBottom + UI_GAP, {
    width: Math.max(0, boardRight - contentX - 20), height: input.congrats.height
  }) : null;
  const congratsExtent = congrats ? popExtent(congrats) : null;
  const top = Math.max(controlsBottom, congratsExtent?.maxY ?? 0) + VIEW_GAP;
  const viewport = { minX: contentX, minY: top, maxX: boardRight, maxY: height - VIEW_EDGE };
  return { toolbar, modeSwitch, hud, congrats, congratsExtent, spectrum, viewport, contentHeight: height };
}

function uprightPhoneFragmentPageLayout(input: FragmentPageInput): FragmentPageLayout {
  const { width, height } = input;
  const switchSize = capped(input.modeSwitch, width);
  const toolbar = box(INSET, 12, {
    width: Math.min(input.toolbar.width, Math.max(0, width - 2 * INSET - switchSize.width - UI_GAP)),
    height: input.toolbar.height
  });
  const modeSwitch = box(width - INSET - switchSize.width, 12, switchSize);
  const placed = [toolbar, modeSwitch];
  const hudSize = capped(input.hud, width);
  const hud = shown(hudSize) ? box(INSET, modeSwitch.maxY + UI_GAP, hudSize) : null;
  if (hud) placed.push(hud);
  const controlsBottom = Math.max(...placed.map(entry => entry.maxY));
  const congrats = shown(input.congrats) ? box(INSET, controlsBottom + UI_GAP, {
    width: Math.max(0, width - 2 * INSET), height: input.congrats.height
  }) : null;
  const congratsExtent = congrats ? popExtent(congrats) : null;
  if (congratsExtent) placed.push(congratsExtent);
  const boardTop = Math.max(controlsBottom, congratsExtent?.maxY ?? 0) + VIEW_GAP;

  let spectrumHeight = UPRIGHT_PHONE_SPECTRUM_HEIGHT;
  let spectrumTop = height - VIEW_EDGE - spectrumHeight;
  let viewportBottom = spectrumTop - UI_GAP;
  if (viewportBottom - boardTop < MIN_VIEW_HEIGHT) {
    spectrumHeight = Math.max(MIN_SPECTRUM_HEIGHT, height - VIEW_EDGE - boardTop - UI_GAP - MIN_VIEW_HEIGHT);
    spectrumTop = height - VIEW_EDGE - spectrumHeight;
    viewportBottom = spectrumTop - UI_GAP;
  }
  if (viewportBottom - boardTop < MIN_VIEW_HEIGHT) {
    viewportBottom = boardTop + MIN_VIEW_HEIGHT;
    spectrumTop = viewportBottom + UI_GAP;
  }
  const viewport = { minX: VIEW_EDGE, minY: boardTop, maxX: width - VIEW_EDGE, maxY: viewportBottom };
  const spectrum = { minX: VIEW_EDGE, minY: spectrumTop, maxX: width - VIEW_EDGE, maxY: spectrumTop + spectrumHeight };
  return {
    toolbar, modeSwitch, hud, congrats, congratsExtent, spectrum, viewport,
    contentHeight: Math.max(height, spectrum.maxY + VIEW_EDGE)
  };
}

export function fragmentPageLayout(input: FragmentPageInput): FragmentPageLayout {
  if (input.landscapePhone) return landscapePhoneFragmentPageLayout(input);
  if (input.uprightPhone) return uprightPhoneFragmentPageLayout(input);
  const { width, height } = input;
  const toolbar = box(INSET, UI_TOP, capped(input.toolbar, width));
  // Centred, as his mode switch is, unless that would put it on the toolbar: then beside the toolbar, or,
  // when there is no room beside it, centred under it.
  const switchSize = capped(input.modeSwitch, width);
  const switchRoom = width - INSET - switchSize.width;
  const besideX = Math.max((width - switchSize.width) / 2, toolbar.maxX + UI_GAP);
  const modeSwitch = besideX <= switchRoom
    ? box(besideX, UI_TOP, switchSize)
    : box(Math.max(INSET, Math.min(switchRoom, (width - switchSize.width) / 2)), toolbar.maxY + UI_GAP, switchSize);
  const placed = [toolbar, modeSwitch];
  const hudSize = capped(input.hud, width);
  const hud = shown(hudSize) ? below(box(width - INSET - hudSize.width, UI_TOP, hudSize), placed) : null;
  if (hud) placed.push(hud);
  let congrats: Box | null = null;
  let congratsExtent: Box | null = null;
  if (shown(input.congrats)) {
    // The card's whole animation is placed clear of the rest, then the card rests inside it.
    const card = box((width - input.congrats.width) / 2, CONGRATS_TOP, input.congrats);
    const extent = popExtent(card);
    congratsExtent = below(extent, placed);
    const dy = congratsExtent.minY - extent.minY;
    congrats = { ...card, minY: card.minY + dy, maxY: card.maxY + dy };
    placed.push(congratsExtent);
  }
  const uiBottom = Math.max(...placed.map(entry => entry.maxY));

  // Candidate viewport edges: the workspace's own, and each UI box's far side.
  const lefts = [VIEW_EDGE, ...placed.map(entry => entry.maxX + VIEW_GAP)];
  const rights = [width - VIEW_EDGE, ...placed.map(entry => entry.minX - VIEW_GAP)];
  // Never above his 56 px top margin (the viewport's 52 plus the world's 4).
  const tops = [...new Set([modeSwitch.maxY + VIEW_GAP, ...placed.map(entry => entry.maxY + VIEW_GAP)].map(top => Math.max(VIEW_TOP, top)))];
  const free = (candidate: Box) => candidate.maxX - candidate.minX >= MIN_VIEW_WIDTH &&
    placed.every(entry => !overlap(candidate, entry, VIEW_GAP - 0.001));

  // The largest free rectangle above the spectrum panel at its natural height, if it is big enough.
  const naturalSpectrumTop = height - INSET - input.spectrumHeight;
  let best: Box | null = null;
  let bestArea = 0;
  for (const top of tops) {
    const bottoms = [naturalSpectrumTop - UI_GAP, ...placed.filter(entry => entry.minY > top).map(entry => entry.minY - VIEW_GAP)];
    for (const bottom of bottoms) {
      if (bottom - top < MIN_VIEW_HEIGHT) continue;
      for (const left of lefts) {
        for (const right of rights) {
          const candidate = { minX: left, minY: top, maxX: right, maxY: bottom };
          const area = (right - left) * (bottom - top);
          if (area > bestArea && free(candidate)) {
            best = candidate;
            bestArea = area;
          }
        }
      }
    }
  }
  let spectrumTop = naturalSpectrumTop;
  let spectrumHeight = input.spectrumHeight;
  if (!best || naturalSpectrumTop < uiBottom + UI_GAP) {
    // Too little room: the highest (then widest) free rectangle of the minimum height; the spectrum panel
    // goes under it, shorter if need be, and the workspace scrolls when even that does not fit.
    let chosen: Box | null = best;
    if (!chosen) {
      for (const top of [...tops].sort((a, b) => a - b)) {
        for (const left of lefts) {
          for (const right of rights) {
            const candidate = { minX: left, minY: top, maxX: right, maxY: top + MIN_VIEW_HEIGHT };
            if (free(candidate) && (!chosen || candidate.minY < chosen.minY ||
              (candidate.minY === chosen.minY && right - left > chosen.maxX - chosen.minX))) chosen = candidate;
          }
        }
      }
    }
    // A full-width rectangle under all the UI is always free.
    chosen ??= { minX: VIEW_EDGE, minY: uiBottom + VIEW_GAP, maxX: Math.max(VIEW_EDGE + MIN_VIEW_WIDTH, width - VIEW_EDGE), maxY: uiBottom + VIEW_GAP + MIN_VIEW_HEIGHT };
    spectrumTop = Math.max(chosen.maxY + UI_GAP, uiBottom + UI_GAP);
    const least = Math.min(input.spectrumHeight, Math.max(MIN_SPECTRUM_HEIGHT, input.minSpectrumHeight ?? 0));
    spectrumHeight = Math.max(least, Math.min(input.spectrumHeight, height - INSET - spectrumTop));
    best = chosen;
  }
  const spectrum = { minX: INSET, minY: spectrumTop, maxX: width - INSET, maxY: spectrumTop + spectrumHeight };
  return {
    toolbar, modeSwitch, hud, congrats, congratsExtent, spectrum, viewport: best,
    contentHeight: Math.max(height, spectrum.maxY + INSET)
  };
}
