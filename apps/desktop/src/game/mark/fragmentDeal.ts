/**
 * Where a fresh deal puts the fragment cards in the fragment viewport (assembly.ts): all of them together,
 * centred in the viewport. No card is special: the largest card is laid down first, and every other card
 * goes around it, each as near the first card's centre as it can go without coming closer than DEAL_GAP to
 * another card, while the box around every card placed still fits inside the viewport's margins. Distance
 * from the centre is measured in proportions of the viewport's width and height, so in a wide, short viewport
 * the cards spread out to the sides and in a tall one above and below too: a ring. The whole deal is then
 * moved so that the box around every card is centred in the viewport.
 *
 * When the cards do not all fit at full size, the whole deal is scaled down (the world-to-canvas scale,
 * assembly.ts) to the largest scale at which they do, so no card is ever dealt outside the viewport. Card
 * sizes and the gap between cards scale with it; the margin inside the viewport's edges does not. At each
 * scale the ring is tried and then a grid (rows in the order given, centred) before the next smaller scale,
 * so cards that fit at full size in rows are dealt at full size. Should neither fit even at MIN_SCALE, the
 * grid is dealt at the largest scale at which it fits, down to MIN_GRID_SCALE; only a viewport with no
 * room inside its margins at all leaves the grid larger than the viewport, which then scrolls over it. Cards
 * never overlap, whichever way they are dealt.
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
/** Every card keeps this far inside the viewport's edges (assembly.ts WORLD_MARGIN). */
export const DEAL_MARGIN = 4;
/** Each try at a smaller scale is this much smaller than the last. */
const SHRINK = 0.95;
/** The smallest scale the ring is tried at (12 cards fit a 160 x 140 viewport at 0.1); below it the grid deals. */
const MIN_SCALE = 0.02;
/** The smallest scale the grid is tried at; a viewport the grid does not fit even then scrolls over it. */
const MIN_GRID_SCALE = 1e-4;
/**
 * The smallest scale the world is ever shrunk to: the deal's (MIN_GRID_SCALE). After a join, a break, an undo
 * or a new viewport size the clusters are shrunk this far at most (assembly.ts settle), and only cards that do
 * not fit even here are left for the viewport to scroll to.
 */
export const SCALE_FLOOR = MIN_GRID_SCALE;
const EPSILON = 1e-6;
/** Card areas closer than this (square CSS pixels) count as equal when the deal orders the cards. */
const AREA_TOLERANCE = 1e-3;

const overlaps = (a: Box, b: Box, gap: number) =>
  a.minX < b.maxX + gap - EPSILON && b.minX < a.maxX + gap - EPSILON && a.minY < b.maxY + gap - EPSILON && b.minY < a.maxY + gap - EPSILON;

/** The card indices, the larger cards first; cards of the same area (to within AREA_TOLERANCE: measured sizes carry float noise) in the order given. */
function bySize(cards: readonly DealSize[]): number[] {
  const area = (index: number) => cards[index].width * cards[index].height;
  return cards.map((_, index) => index).sort((a, b) => Math.abs(area(b) - area(a)) > AREA_TOLERANCE ? area(b) - area(a) : a - b);
}

/**
 * Deal `cards` (full-size card sizes) into a viewport `width` x `height`: the largest scale up to `maxScale` (1
 * unless the build area's piece needs a smaller world, assembly.ts) at which every card fits, the deal as a whole
 * centred.
 */
export function dealCards(cards: readonly DealSize[], width: number, height: number, maxScale = 1): Deal {
  if (cards.length === 0) return { scale: Math.min(1, maxScale), centres: [], boxes: [] };
  const innerW = Math.max(0, width - 2 * DEAL_MARGIN);
  const innerH = Math.max(0, height - 2 * DEAL_MARGIN);
  // Bounds no deal can beat: the largest card must fit, and so must the cards' total area.
  const order = bySize(cards);
  const first = cards[order[0]];
  const area = cards.reduce((sum, card) => sum + card.width * card.height, 0);
  const largest = Math.min(1, maxScale,
    first.width > 0 ? innerW / first.width : 1,
    first.height > 0 ? innerH / first.height : 1,
    area > 0 ? Math.sqrt((innerW * innerH) / area) : 1);
  // At each scale both deals are tried, the ring first, then rows, before a smaller scale is: cards that fit
  // at full size in rows are never shrunk because the ring would not hold them.
  for (const scale of scalesFrom(largest, MIN_SCALE)) {
    const boxes = tryDeal(cards, order, width, height, scale);
    if (boxes) return centredDeal(scale, boxes, width, height);
    const grid = gridAt(cards, Math.max(0, innerW), scale);
    if (grid.width <= innerW + EPSILON && grid.height <= innerH + EPSILON) {
      return dealt(scale, grid.boxes, (width - grid.width) / 2, (height - grid.height) / 2);
    }
  }
  return gridDeal(cards, width, height, largest);
}

/**
 * The scales the world may take after a join, a break, an undo or a new viewport size (assembly.ts settle),
 * largest first: 1, then SHRINK times smaller each time, as the deal steps, down to SCALE_FLOOR. One fixed
 * ladder for shrinking and growing alike, so the scale a settle shrinks to is never one the next settle
 * would grow out of with the same cards.
 */
export const SCALE_STEPS: readonly number[] = Object.freeze(scalesFrom(1, SCALE_FLOOR));

/** The boxes moved together so that the box around all of them is centred in the viewport. */
function centredDeal(scale: number, boxes: readonly Box[], width: number, height: number): Deal {
  const minX = Math.min(...boxes.map(box => box.minX));
  const minY = Math.min(...boxes.map(box => box.minY));
  const maxX = Math.max(...boxes.map(box => box.maxX));
  const maxY = Math.max(...boxes.map(box => box.maxY));
  return dealt(scale, boxes, (width - minX - maxX) / 2, (height - minY - maxY) / 2);
}

/**
 * The scales to try from `largest` down: SHRINK times smaller each time, and `least` itself last, so that a
 * deal that fits only there is not missed by stepping past it.
 */
function scalesFrom(largest: number, least: number): number[] {
  const scales: number[] = [];
  let scale = largest;
  for (; scale >= least; scale *= SHRINK) scales.push(scale);
  if (largest >= least && scales[scales.length - 1] > least) scales.push(least);
  return scales;
}

/**
 * The fallback: the cards in the order given, left to right in rows, DEAL_GAP (scaled) apart; the whole grid
 * centred in the viewport, at the largest scale (up to `largest`) at which it fits. When it fits at no scale
 * (no room inside the margins), it is dealt at MIN_SCALE from the top-left margin, still row by row and never
 * overlapping, and the viewport scrolls over it.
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

/** Rows no wider than `rowWidth` (a card wider than that gets a row of its own), from (0, 0); with the grid's size. */
function gridAt(cards: readonly DealSize[], rowWidth: number, scale: number): { boxes: Box[]; width: number; height: number } {
  const gap = DEAL_GAP * scale;
  const boxes: Box[] = [];
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  let width = 0;
  for (const card of cards) {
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
  return { boxes, width, height: y + rowHeight };
}

/**
 * The ring at one scale: the first card of `order` at the viewport's centre, then each other card (in `order`)
 * at the spot nearest that centre at least the gap from every card placed, such that the box around all the
 * cards placed still fits inside the viewport's margins; or null when some card has no such spot. The caller
 * centres the result.
 */
function tryDeal(cards: readonly DealSize[], order: readonly number[], width: number, height: number, scale: number): Box[] | null {
  const gap = DEAL_GAP * scale;
  const innerW = width - 2 * DEAL_MARGIN;
  const innerH = height - 2 * DEAL_MARGIN;
  const boxes: Box[] = new Array(cards.length);
  const [firstIndex, ...rest] = order;
  const first = cards[firstIndex];
  const fw = first.width * scale;
  const fh = first.height * scale;
  if (fw > innerW + EPSILON || fh > innerH + EPSILON) return null;
  boxes[firstIndex] = { minX: (width - fw) / 2, minY: (height - fh) / 2, maxX: (width + fw) / 2, maxY: (height + fh) / 2 };
  const placed = [boxes[firstIndex]];
  const bounds = { ...boxes[firstIndex] };
  const cx = width / 2;
  const cy = height / 2;
  for (const index of rest) {
    const w = cards[index].width * scale;
    const h = cards[index].height * scale;
    // Where the card may go and keep the box around every card within the viewport's inner size.
    const lo = { x: bounds.maxX - innerW, y: bounds.maxY - innerH };
    const hi = { x: bounds.minX + innerW - w, y: bounds.minY + innerH - h };
    const fits = (x: number, y: number) => x >= lo.x - EPSILON && y >= lo.y - EPSILON && x <= hi.x + EPSILON && y <= hi.y + EPSILON;
    // Every spot touching a placed card (at the gap) on one of its sides, at either end or the middle, and
    // that spot moved to where the card may go.
    const spots: [number, number][] = [];
    for (const other of placed) {
      const xs = [other.minX, (other.minX + other.maxX - w) / 2, other.maxX - w];
      const ys = [other.minY, (other.minY + other.maxY - h) / 2, other.maxY - h];
      for (const y of ys) spots.push([other.maxX + gap, y], [other.minX - gap - w, y]);
      for (const x of xs) spots.push([x, other.maxY + gap], [x, other.minY - gap - h]);
    }
    let best: Box | null = null;
    let bestScore = Infinity;
    for (const [x, y] of spots) {
      for (const [bx, by] of [[x, y], [Math.min(Math.max(x, lo.x), hi.x), Math.min(Math.max(y, lo.y), hi.y)]]) {
        const box = { minX: bx, minY: by, maxX: bx + w, maxY: by + h };
        if (!fits(bx, by) || placed.some(other => overlaps(box, other, gap))) continue;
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
    bounds.minX = Math.min(bounds.minX, best.minX);
    bounds.minY = Math.min(bounds.minY, best.minY);
    bounds.maxX = Math.max(bounds.maxX, best.maxX);
    bounds.maxY = Math.max(bounds.maxY, best.maxY);
  }
  return boxes;
}
