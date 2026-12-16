/**
 * Where a fresh deal puts the fragment cards in the fragment viewport (assembly.ts): the primary fragment's
 * card at the viewport's centre and every other card around it, each as near the centre as it can go
 * without touching another card, all of them wholly inside the viewport. Distance from the centre is
 * measured in proportions of the viewport's width and height, so in a wide, short viewport the cards
 * spread out to the sides and in a tall one above and below too: a ring around the primary card.
 *
 * The primary card gets a space of its own (the build zone fragmentCanvas.ts draws around it), but never at
 * the cost of card size: the deal's scale is the largest at which the cards fit with no more than the ordinary
 * gap (DEAL_GAP, scaled) around the primary card, and at that scale every other card keeps the widest margin
 * that still fits: primaryMargin(scale) (PRIMARY_MARGIN at full size, never under MIN_PRIMARY_MARGIN), else
 * PRIMARY_MARGIN scaled with the cards, else narrower steps of it down to the gap. Wide viewports keep the
 * full margin; a phone's deal is as large as it would be with no primary margin at all.
 *
 * The deal's scale is chosen with no buildZoneReserve: room for the build zone's panel and its 'Build here'
 * label never costs card size. At that scale the primary card keeps that room inside DEAL_MARGIN whenever it
 * fits, trying the primary margins widest first and then the ordinary gap; otherwise the deal goes without it
 * and fragmentCanvas.ts leaves the label out where it does not fit. A one-card deal uses no reserve (no zone).
 *
 * When the cards do not all fit at full size, the whole deal is scaled down (the world-to-canvas scale,
 * assembly.ts) until they do, so no card is ever dealt outside the viewport. Card sizes and the gap between
 * cards scale with it; the margin inside the viewport's edges does not. Should the ring not fit even at
 * MIN_SCALE (a card far wider than the rest, say), the cards are dealt as a grid instead, row by row, at the
 * largest scale at which the grid fits, the primary card in a row of its own, the scaled primary margin
 * below it; only a viewport with no room inside its margins at all leaves the
 * grid larger than the viewport, which then scrolls over it. Cards never overlap, whichever way they are dealt.
 *
 * Pure: sizes in, scale and card centres out (viewport coordinates, CSS pixels).
 */
import type { Box } from "./assembly";

export interface DealSize {
  width: number;
  height: number;
}

export interface Deal {
  /** The scale the cards are dealt at: 1, or less when they do not all fit at full size. */
  scale: number;
  /** Each card's centre, in the order the cards were given. */
  centres: { x: number; y: number }[];
  /** Each card's box at `scale`, in the order the cards were given. */
  boxes: Box[];
}

/** The space between two dealt cards at full size, CSS pixels. */
export const DEAL_GAP = 16;
/** Every other card keeps this far from the primary card at full size, CSS pixels. */
export const PRIMARY_MARGIN = 48;
/** How far the build zone (fragmentCanvas.ts) reaches beyond the primary card at full size, CSS pixels. */
export const BUILD_ZONE_PAD = 14;
/** The build zone's padding never goes below this (CSS pixels), unless another card is closer (fragmentCanvas.ts). */
export const MIN_BUILD_ZONE_PAD = 6;
/** The space between the build zone's panel and its 'Build here' label, CSS pixels. */
export const BUILD_ZONE_LABEL_GAP = 3;
/** The build zone's padding at `scale`, before fragmentCanvas.ts caps it against the nearest other card. */
export const buildZonePad = (scale: number) => Math.max(MIN_BUILD_ZONE_PAD, BUILD_ZONE_PAD * scale);
/** The 'Build here' label's font size at `scale`, CSS pixels. */
export const buildZoneLabelSize = (scale: number) => Math.max(9, 12 * scale);
/**
 * The room a deal keeps between the primary card and the viewport's edges (inside DEAL_MARGIN) at `scale`: the
 * build zone's padding at the sides, and above and below it the label too.
 */
export const buildZoneReserve = (scale: number) => {
  const pad = buildZonePad(scale);
  return { x: pad, y: pad + BUILD_ZONE_LABEL_GAP + buildZoneLabelSize(scale) };
};
/** The primary margin never goes below this (CSS pixels) while the cards can be dealt with it at the same scale. */
export const MIN_PRIMARY_MARGIN = 32;
/** Every card keeps this far inside the viewport's edges (assembly.ts WORLD_MARGIN). */
export const DEAL_MARGIN = 4;
/** Each try at a smaller scale is this much smaller than the last. */
const SHRINK = 0.95;
/** The smallest scale the ring is tried at (12 cards fit a 160 x 140 viewport at 0.1); below it the grid deals. */
const MIN_SCALE = 0.02;
/** The smallest scale the grid is tried at; a viewport the grid does not fit even then scrolls over it. */
const MIN_GRID_SCALE = 1e-4;
const EPSILON = 1e-6;
/** Card areas closer than this (square CSS pixels) count as equal when the deal orders the cards. */
const AREA_TOLERANCE = 1e-3;

/** The space kept around the primary card at `scale` when it costs the cards no size: scaled, but at least MIN_PRIMARY_MARGIN. */
export const primaryMargin = (scale: number) => Math.max(PRIMARY_MARGIN * scale, MIN_PRIMARY_MARGIN);
/** The primary margin scaled with the cards, as the grid keeps it. */
const scaledPrimaryMargin = (scale: number) => PRIMARY_MARGIN * scale;
/** The least primary margin: the ordinary gap between cards. */
const leastPrimaryMargin = (scale: number) => DEAL_GAP * scale;
/** The primary margins a deal at `scale` tries, widest first: floored, scaled, then down in steps to the gap. */
const primaryMargins = (scale: number) =>
  [primaryMargin(scale), ...[48, 40, 32, 24].map(margin => margin * scale)].filter(margin => margin > leastPrimaryMargin(scale));
const NO_RESERVE = () => ({ x: 0, y: 0 });

const overlaps = (a: Box, b: Box, gap: number) =>
  a.minX < b.maxX + gap - EPSILON && b.minX < a.maxX + gap - EPSILON && a.minY < b.maxY + gap - EPSILON && b.minY < a.maxY + gap - EPSILON;

/**
 * Deal `cards` (full-size card sizes, the primary card first) into a viewport `width` x `height`: the
 * largest scale up to 1 at which every card fits, the primary card centred.
 */
export function dealCards(cards: readonly DealSize[], width: number, height: number): Deal {
  if (cards.length === 0) return { scale: 1, centres: [], boxes: [] };
  const innerW = Math.max(0, width - 2 * DEAL_MARGIN);
  const innerH = Math.max(0, height - 2 * DEAL_MARGIN);
  // Bounds no deal can beat: the primary card must fit, and so must the cards' total area.
  const primary = cards[0];
  const area = cards.reduce((sum, card) => sum + card.width * card.height, 0);
  const largest = Math.min(1,
    primary.width > 0 ? innerW / primary.width : 1,
    primary.height > 0 ? innerH / primary.height : 1,
    area > 0 ? Math.sqrt((innerW * innerH) / area) : 1);
  // Card size first: the largest scale at which the ring fits with no reserve and the primary margin at its
  // least (the ordinary gap). At that scale, keep the build zone's room if it fits with the widest primary
  // margin that still fits, the least included; otherwise use the widest margin without the room. Neither
  // the room nor a wider margin ever costs the cards any size. One card has no zone to make room for.
  const ring = ringDeal(cards, width, height, largest, leastPrimaryMargin, NO_RESERVE);
  if (!ring) return gridDeal(cards, width, height, largest);
  if (cards.length === 1) return ring;
  for (const reserve of [buildZoneReserve, NO_RESERVE]) {
    const margins = reserve === buildZoneReserve ? [...primaryMargins(ring.scale), leastPrimaryMargin(ring.scale)] : primaryMargins(ring.scale);
    for (const margin of margins) {
      const boxes = tryDeal(cards, width, height, ring.scale, margin, reserve(ring.scale));
      if (boxes) return withCentres(ring.scale, boxes);
    }
  }
  return ring;
}

const withCentres = (scale: number, boxes: Box[]): Deal =>
  ({ scale, boxes, centres: boxes.map(box => ({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 })) });

/**
 * The scales to try from `largest` down: SHRINK times smaller each time, and MIN_SCALE itself last, so that a
 * deal that fits only there is not missed by stepping past it.
 */
function scalesFrom(largest: number, least: number): number[] {
  const scales: number[] = [];
  let scale = largest;
  for (; scale >= least; scale *= SHRINK) scales.push(scale);
  if (largest >= least && scales[scales.length - 1] > least) scales.push(least);
  return scales;
}

/** The ring at the largest scale (from `largest` down to MIN_SCALE) at which it fits, or null. */
function ringDeal(cards: readonly DealSize[], width: number, height: number, largest: number,
  margin: (scale: number) => number, reserve: (scale: number) => { x: number; y: number }): Deal | null {
  for (const scale of scalesFrom(largest, MIN_SCALE)) {
    const boxes = tryDeal(cards, width, height, scale, margin(scale), reserve(scale));
    if (boxes) return withCentres(scale, boxes);
  }
  return null;
}

/**
 * The fallback: the primary card alone in the top row, centred over the grid, then the scaled primary
 * margin, then the other cards in the order given, left to right in rows, DEAL_GAP (scaled) apart; the
 * whole grid centred in the viewport, at the largest scale (up to `largest`) at which it fits. When it
 * fits at no scale (no room inside the margins), it is dealt at MIN_SCALE from the top-left margin, still
 * row by row and never overlapping, and the viewport scrolls over it.
 */
function gridDeal(cards: readonly DealSize[], width: number, height: number, largest: number): Deal {
  const innerW = width - 2 * DEAL_MARGIN;
  const innerH = height - 2 * DEAL_MARGIN;
  for (const scale of scalesFrom(Math.min(1, largest), MIN_GRID_SCALE)) {
    const grid = gridAt(cards, Math.max(0, innerW), scale);
    if (grid.width <= innerW + EPSILON && grid.height <= innerH + EPSILON) {
      return dealt(scale, grid.boxes, (width - grid.width) / 2, (height - grid.height) / 2);
    }
  }
  const grid = gridAt(cards, Math.max(0, innerW), MIN_SCALE);
  return dealt(MIN_SCALE, grid.boxes, DEAL_MARGIN, DEAL_MARGIN);
}

function dealt(scale: number, boxes: readonly Box[], dx: number, dy: number): Deal {
  const moved = boxes.map(box => ({ minX: box.minX + dx, minY: box.minY + dy, maxX: box.maxX + dx, maxY: box.maxY + dy }));
  return { scale, boxes: moved, centres: moved.map(box => ({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 })) };
}

/**
 * The primary card in a row of its own, then rows no wider than `rowWidth` (a card wider than that gets a
 * row of its own), from (0, 0); with the grid's size.
 */
function gridAt(cards: readonly DealSize[], rowWidth: number, scale: number): { boxes: Box[]; width: number; height: number } {
  const gap = DEAL_GAP * scale;
  const primaryW = cards[0].width * scale;
  const primaryH = cards[0].height * scale;
  const boxes: Box[] = [{ minX: 0, minY: 0, maxX: primaryW, maxY: primaryH }];
  let x = 0;
  let y = primaryH + scaledPrimaryMargin(scale);
  let rowHeight = 0;
  let width = primaryW;
  if (cards.length === 1) return { boxes, width, height: primaryH };
  for (const card of cards.slice(1)) {
    const w = card.width * scale;
    const h = card.height * scale;
    if (x > 0 && x + w > rowWidth + EPSILON) {
      y += rowHeight + gap;
      x = 0;
      rowHeight = 0;
    }
    boxes.push({ minX: x, minY: y, maxX: x + w, maxY: y + h });
    width = Math.max(width, x + w);
    rowHeight = Math.max(rowHeight, h);
    x += w + gap;
  }
  // The primary card centred over the rows below it.
  const shift = (width - primaryW) / 2;
  boxes[0] = { minX: shift, minY: 0, maxX: shift + primaryW, maxY: primaryH };
  return { boxes, width, height: y + rowHeight };
}

function centred(card: DealSize, width: number, height: number, scale: number): Box {
  const w = card.width * scale;
  const h = card.height * scale;
  return { minX: (width - w) / 2, minY: (height - h) / 2, maxX: (width + w) / 2, maxY: (height + h) / 2 };
}

/**
 * The deal at one scale, every other card at least `margin` from the primary card and the primary card at
 * least `reserve` inside the viewport's margins, or null when some card has no place in the viewport.
 */
function tryDeal(cards: readonly DealSize[], width: number, height: number, scale: number, margin: number,
  reserve: { x: number; y: number }): Box[] | null {
  const gap = DEAL_GAP * scale;
  const lo = { x: DEAL_MARGIN, y: DEAL_MARGIN };
  const hi = { x: width - DEAL_MARGIN, y: height - DEAL_MARGIN };
  const inside = (box: Box) => box.minX >= lo.x - EPSILON && box.minY >= lo.y - EPSILON && box.maxX <= hi.x + EPSILON && box.maxY <= hi.y + EPSILON;
  const boxes: Box[] = new Array(cards.length);
  boxes[0] = centred(cards[0], width, height, scale);
  const primary = boxes[0];
  if (primary.minX < lo.x + reserve.x - EPSILON || primary.minY < lo.y + reserve.y - EPSILON ||
    primary.maxX > hi.x - reserve.x + EPSILON || primary.maxY > hi.y - reserve.y + EPSILON) return null;
  const placed = [boxes[0]];
  const cx = width / 2;
  const cy = height / 2;
  // The larger cards first, while there is most room near the centre; cards of the same area (to within
  // AREA_TOLERANCE: measured card sizes carry float noise) in the order given.
  const area = (index: number) => cards[index].width * cards[index].height;
  const order = cards.map((_, index) => index).slice(1)
    .sort((a, b) => Math.abs(area(b) - area(a)) > AREA_TOLERANCE ? area(b) - area(a) : a - b);
  for (const index of order) {
    const w = cards[index].width * scale;
    const h = cards[index].height * scale;
    // Every spot touching a placed card (at the gap) on one of its sides, at either end or the middle, and
    // that spot moved inside the viewport.
    const spots: [number, number][] = [];
    for (const [k, other] of placed.entries()) {
      const space = k === 0 ? margin : gap;
      const xs = [other.minX, (other.minX + other.maxX - w) / 2, other.maxX - w];
      const ys = [other.minY, (other.minY + other.maxY - h) / 2, other.maxY - h];
      for (const y of ys) spots.push([other.maxX + space, y], [other.minX - space - w, y]);
      for (const x of xs) spots.push([x, other.maxY + space], [x, other.minY - space - h]);
    }
    let best: Box | null = null;
    let bestScore = Infinity;
    for (const [x, y] of spots) {
      for (const [bx, by] of [[x, y], [Math.min(Math.max(x, lo.x), hi.x - w), Math.min(Math.max(y, lo.y), hi.y - h)]]) {
        const box = { minX: bx, minY: by, maxX: bx + w, maxY: by + h };
        if (!inside(box) || placed.some((other, k) => overlaps(box, other, k === 0 ? margin : gap))) continue;
        const score = Math.hypot((bx + w / 2 - cx) / width, (by + h / 2 - cy) / height);
        if (score < bestScore - EPSILON) {
          best = box;
          bestScore = score;
        }
      }
    }
    if (!best) return null;
    boxes[index] = best;
    placed.push(best);
  }
  return boxes;
}
