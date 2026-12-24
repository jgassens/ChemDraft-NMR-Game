/**
 * Mark Elliott's high-DPI dual ¹H spectrum renderer (v17.7 renderNmrSpectrum): his tracks, margins, ppm
 * grid and amber hover line, the target trace gliding onto the predicted one when solved, and his
 * assignment pills. The traces are 4,800-point Lorentzians of the multiplets it is given (multiplets.ts
 * builds them from the ChemDraft predictor's peaks); a zoomed window also samples every visible stick exactly
 * and normalizes by the whole spectrum. ChemDraft's collision-avoiding peak labels (a rule-estimate peak's
 * label starts with ≈), its empty-track texts and its aligned badge follow the same window. With the ¹³C
 * toggle (nucleus.ts) the same tracks show proton-decoupled ¹³C singlets on a 220-0 ppm axis. At another
 * magnet field (options.ts) both traces are drawn from sticks rebuilt at that field with ¹H lines of the same
 * width in Hz; above 400 MHz a line is narrower than the 4,800-point grid, so every stick is sampled exactly
 * there too, in the full view as when zoomed; below 400 MHz a ¹H label looks for its peak's height over a ppm
 * width scaled by 400 / field and, zoomed, at least as wide as its own multiplet.
 */
import type { PeakAssignment } from "./assignments";
import { multipletCount, multipletLabel, multipletsAtField, SPECTROMETER_MHZ, type MarkMultiplet } from "./multiplets";
import { spectrumAxis, type Nucleus, type SpectrumAxis } from "./nucleus";
import {
  formatSpectrumGridPpm, isFullSpectrumWindow, spectrumGridStep, type SpectrumWindow
} from "./spectrumWindow";

export interface SpectrumView {
  target: readonly MarkMultiplet[];
  predicted: readonly MarkMultiplet[];
  targetEmptyText: string;
  predictedEmptyText: string;
  overlayAnimProgress: number;
  glowPulsePhase: number;
  hoverPpm: number | null;
  /** His v17.7 second stage once solved (0-1): the upper track grows to hold the structure card. */
  expandAnimProgress?: number;
  /** Traces give room to the card only when it is actually drawn. */
  structureCardDrawn?: boolean;
  /** The target peaks' assignments (assignments.ts), drawn as his labelled pills above the peaks once solved. */
  assignments?: readonly (PeakAssignment | null)[];
  /** The target peak under the pointer (his hoveredMultipletIdx), highlighted. */
  hoveredMultiplet?: number | null;
  /** The nucleus both traces show (its ppm axis and line widths, nucleus.ts); absent means ¹H. */
  nucleus?: Nucleus;
  /** Phones: both traces on one axis, target behind the prediction, instead of two stacked tracks. */
  sharedAxis?: boolean;
  /** The visible ppm window; absent or the nucleus's full axis keeps the original renderer path. */
  axisWindow?: SpectrumWindow;
  /** The magnet's ¹H field, MHz (options.ts); absent means SPECTROMETER_MHZ, drawn exactly as before. */
  fieldMhz?: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where the pills were drawn (his assignedPeakHitTargets), by target multiplet. */
export interface SpectrumHits {
  peaks: { multiplet: number; box: Box }[];
}

export const PPM_MAX = 12.0;
export const PPM_MIN = 0.0;
/** His v17.7 plot margins, CSS px. */
export const PAD_LEFT = 24;
export const PAD_RIGHT = 24;
/**
 * The smallest the lower (predicted) track is made by his expansion, CSS px: on a short canvas the divider
 * stops moving down there, so the merged spectrum and its pills keep this much room (the structure card
 * gets what is left, or is not shown).
 */
export const MIN_LOWER_TRACK_H = 56;

export interface SpectrumGeometry {
  padLeft: number;
  padRight: number;
  plotW: number;
  /** The divider between the tracks. */
  midY: number;
  /** Peak room of the upper (target) and lower (predicted) tracks, never negative. */
  topTrackH: number;
  botTrackH: number;
  /** The upper track's baseline (his midY - 6) and the lower one's (his h - 24). */
  topBaseY: number;
  bottomBaseY: number;
}

/**
 * His v17.7 tracks on a canvas `width` x `height` CSS px: the divider at 48% of the height, moving to 64%
 * as the panel expands (midRatio 0.48 + 0.16 x expand) to give the upper track to the structure card; the
 * upper track's peaks rise from midY - 6 by up to midY - 26, the lower one's from h - 24 by up to
 * h - midY - 30. The expansion never takes the lower track below MIN_LOWER_TRACK_H (or below what it had
 * before), and no height is ever negative.
 */
export function spectrumGeometry(width: number, height: number, expand = 0): SpectrumGeometry {
  const e = Math.max(0, Math.min(1, expand));
  const base = height * 0.48;
  const midY = Math.min(height * (0.48 + 0.16 * e), Math.max(base, height - 30 - MIN_LOWER_TRACK_H));
  return {
    padLeft: PAD_LEFT, padRight: PAD_RIGHT, plotW: Math.max(0, width - PAD_LEFT - PAD_RIGHT), midY,
    topTrackH: Math.max(0, midY - 26), botTrackH: Math.max(0, height - midY - 30),
    topBaseY: midY - 6, bottomBaseY: height - 24
  };
}

/** The ppm axis labels' font, and the least room between two of them, CSS px. */
const AXIS_LABEL_FONT = "600 10px 'JetBrains Mono', monospace";
const AXIS_LABEL_GAP = 4;

/** Width of `text` in the monospace font at `size` px when no canvas can measure it (JetBrains Mono: 0.6 em). */
export const monoWidth = (text: string, size: number) => [...text].length * size * 0.6;

/** Two empty-track messages closer than this (CSS px, about one 11 px line) are moved apart or merged. */
const EMPTY_TEXT_LINE = 15;
/** The least room between two peak shift labels, CSS px. */
export const SHIFT_LABEL_GAP = 3;

export interface ShiftLabel {
  /** The peak's x and its label's width, CSS px. */
  x: number;
  width: number;
  /** How tall the peak is drawn: when not every label fits, the smaller peaks' labels are the ones left out. */
  height: number;
}

/**
 * Where each peak's shift label is centred, in one row between `left` and `right`, or null for a label left
 * out. No two labels drawn ever come closer than SHIFT_LABEL_GAP, however many crowd together: labels that
 * would touch are joined into a block placed as near their peaks as the block allows (each pushed the least
 * it can, then the block kept inside the plot), and blocks are joined again until none touch (pool adjacent
 * violators, so it ends after at most one merge per label). When the labels cannot all fit side by side,
 * the label of the smaller of the two closest peaks is left out, again until the rest fit; its peak is still
 * drawn, and is still read out on hover and lettered once solved.
 */
export function placeShiftLabels(labels: readonly ShiftLabel[], left: number, right: number, gap = SHIFT_LABEL_GAP): (number | null)[] {
  const order = labels.map((_, index) => index).sort((a, b) => labels[a].x - labels[b].x || a - b);
  const kept = order.filter(index => labels[index].width <= right - left);
  const needed = () => kept.reduce((sum, index) => sum + labels[index].width, 0) + gap * Math.max(0, kept.length - 1);
  while (kept.length > 1 && needed() > right - left) {
    let closest = 1;
    for (let i = 2; i < kept.length; i++) {
      if (labels[kept[i]].x - labels[kept[i - 1]].x < labels[kept[closest]].x - labels[kept[closest - 1]].x) closest = i;
    }
    const [a, b] = [kept[closest - 1], kept[closest]];
    const drop = labels[a].height < labels[b].height || (labels[a].height === labels[b].height && a > b) ? closest - 1 : closest;
    kept.splice(drop, 1);
  }
  // Each block: its members (in x order), their offsets from its left edge, and its width.
  interface Block { members: number[]; offsets: number[]; width: number; leftX: number }
  const place = (block: Block) => {
    const mean = block.members.reduce((sum, index, i) => sum + labels[index].x - labels[index].width / 2 - block.offsets[i], 0) / block.members.length;
    block.leftX = Math.max(left, Math.min(right - block.width, mean));
  };
  const blocks: Block[] = [];
  for (const index of kept) {
    let block: Block = { members: [index], offsets: [0], width: labels[index].width, leftX: 0 };
    place(block);
    while (blocks.length > 0) {
      const prev = blocks[blocks.length - 1];
      if (prev.leftX + prev.width + gap <= block.leftX) break;
      blocks.pop();
      const shift = prev.width + gap;
      block = {
        members: [...prev.members, ...block.members], offsets: [...prev.offsets, ...block.offsets.map(offset => offset + shift)],
        width: prev.width + gap + block.width, leftX: 0
      };
      place(block);
    }
    blocks.push(block);
  }
  const centres: (number | null)[] = labels.map(() => null);
  for (const block of blocks) {
    block.members.forEach((index, i) => { centres[index] = block.leftX + block.offsets[i] + labels[index].width / 2; });
  }
  return centres;
}

export interface PillItem {
  multiplet: number;
  assignment: PeakAssignment;
  mx: number;
  text: string;
  pw: number;
  x: number;
  y: number;
  tier: number;
}

/** His pill height and gaps, CSS px. */
export const PILL_H = 18;
const PILL_GAP = 6;
const ROW_STEP = 23;
/** Rows of pills are never closer than this (a pill's height and 2 px), so two rows never overlap. */
const MIN_ROW_STEP = PILL_H + 2;

/**
 * His v17.7 pill placement: each assigned peak's pill "Ha · 2H (q)" over its peak in a base row, moved
 * sideways (up to 42 px) or up a tier to keep clear of the others, then relaxed back towards its peak. His
 * compression of the tiers under the upper track could stack two tiers on one another; here tiers are
 * never closer than MIN_ROW_STEP. When the tiers his 42 px rule makes would not fit between the base row
 * and `rows.minTopY`, pills move sideways as far as it takes instead (his leader lines join each pill to
 * its peak), so fewer rows are needed, and the base row moves down (no lower than `rows.maxBaseRowY`) to
 * make room for them under the divider. Only when even that does not fit do the top rows rise above
 * `rows.minTopY`. No two pills ever overlap; each stays inside the plot when it is narrower than the plot.
 */
export function layoutPeakPills(
  assignments: readonly (PeakAssignment | null)[], multiplets: readonly MarkMultiplet[], width: number,
  ppmToX: (ppm: number) => number, rows: PillRows, measure: (text: string) => number,
  include: (multiplet: MarkMultiplet, index: number) => boolean = () => true
): PillItem[] {
  const { minTopY } = rows;
  let baseRowY = rows.baseRowY;
  const left = PAD_LEFT + 2;
  const right = width - PAD_RIGHT - 2;
  const ideal = (item: PillItem) => Math.max(left, Math.min(right - item.pw, item.mx - item.pw / 2));
  const items: PillItem[] = assignments.flatMap((assignment, index) => {
    const multiplet = multiplets[index];
    if (!assignment || !multiplet || !include(multiplet, index)) return [];
    const mx = ppmToX(multiplet.shift);
    // A ¹³C line is a decoupled singlet: "Ca · 2C", its carbon count and no multiplicity. Once solved the
    // shift labels give way to the pills, and on a phone neither the legend nor the hover readout shows, so
    // a rule-estimate carbon's pill carries the ≈ itself: "≈Ca · 1C".
    const text = multiplet.nucleus === "13C"
      ? `${multiplet.isEstimate ? "≈" : ""}${assignment.label} · ${multipletCount(multiplet)}`
      : `${assignment.label} · ${multiplet.integration}H (${multiplet.multiplicity})`;
    const pw = measure(text) + 14;
    const item = { multiplet: index, assignment, mx, text, pw, x: 0, y: baseRowY - PILL_H / 2, tier: 0 };
    item.x = ideal(item);
    return [item];
  }).sort((a, b) => a.mx - b.mx || a.multiplet - b.multiplet);

  /**
   * Rows filled in peak order up to the plot's width, each row's pills then placed as near their peaks as
   * the row allows (pushed right past their neighbours, then back left from the plot's right edge).
   */
  const packTiers = (): PillItem[][] => {
    const tiers: PillItem[][] = [];
    let used = Infinity;
    for (const item of items) {
      if (used + PILL_GAP + item.pw > right - left || tiers.length === 0) {
        tiers.push([]);
        used = -PILL_GAP;
      }
      item.tier = tiers.length - 1;
      tiers[tiers.length - 1].push(item);
      used += PILL_GAP + item.pw;
    }
    for (const row of tiers) {
      row.forEach((item, i) => {
        item.x = i === 0 ? ideal(item) : Math.max(ideal(item), row[i - 1].x + row[i - 1].pw + PILL_GAP);
      });
      for (let i = row.length - 1; i >= 0; i--) {
        const limit = i === row.length - 1 ? right - row[i].pw : row[i + 1].x - PILL_GAP - row[i].pw;
        row[i].x = Math.max(left, Math.min(row[i].x, limit));
      }
    }
    return tiers;
  };
  const assignTiers = (maxShift: number): PillItem[][] => {
    const tiers: PillItem[][] = [];
    for (const item of items) {
      item.x = ideal(item);
      const tier = tiers.findIndex(row => {
        const prev = row[row.length - 1];
        const minAllowedX = prev.x + prev.pw + PILL_GAP;
        return minAllowedX <= item.x + maxShift && minAllowedX + item.pw <= right;
      });
      if (tier >= 0) {
        const row = tiers[tier];
        const prev = row[row.length - 1];
        item.x = Math.max(item.x, prev.x + prev.pw + PILL_GAP);
        item.tier = tier;
        row.push(item);
      } else {
        item.tier = tiers.length;
        tiers.push([item]);
      }
    }
    return tiers;
  };
  const fitting = (base: number) => 1 + Math.floor(Math.max(0, base - PILL_H / 2 - minTopY) / MIN_ROW_STEP);
  let tiers = assignTiers(42);
  if (tiers.length > fitting(baseRowY)) {
    const packed = packTiers();
    if (packed.length < tiers.length) tiers = packed;
    else tiers = assignTiers(42);
  }
  if (tiers.length > fitting(baseRowY)) {
    // Lower the base row (over the peaks' tops) just far enough for the rows, never past maxBaseRowY.
    baseRowY = Math.max(baseRowY, Math.min(rows.maxBaseRowY ?? baseRowY, minTopY + PILL_H / 2 + (tiers.length - 1) * MIN_ROW_STEP));
  }
  const span = Math.max(0, baseRowY - PILL_H / 2 - minTopY);
  // His backward relaxation: each pill as near its peak as its neighbours in the row allow.
  for (const row of tiers) {
    for (let i = row.length - 1; i >= 0; i--) {
      const cur = row[i];
      const maxRightX = i === row.length - 1 ? right - cur.pw : row[i + 1].x - cur.pw - PILL_GAP;
      const minLeftX = i === 0 ? left : row[i - 1].x + row[i - 1].pw + PILL_GAP;
      cur.x = Math.max(minLeftX, Math.min(maxRightX, ideal(cur)));
    }
  }
  const maxTier = tiers.length - 1;
  const stepY = maxTier > 0 ? Math.max(MIN_ROW_STEP, Math.min(ROW_STEP, span / maxTier)) : ROW_STEP;
  for (const item of items) item.y = baseRowY - PILL_H / 2 - item.tier * stepY;
  return items;
}

/** The ppm under a canvas x, as his mousemove handler computes it (on the ¹H axis unless another is given). */
export function ppmAtX(x: number, width: number, axis: Pick<SpectrumAxis, "ppmMax" | "ppmMin"> = { ppmMax: PPM_MAX, ppmMin: PPM_MIN }): number {
  const plotW = width - PAD_LEFT - PAD_RIGHT;
  return axis.ppmMax - ((x - PAD_LEFT) / plotW) * (axis.ppmMax - axis.ppmMin);
}

/** Canvas x of a ppm (his ppmToX), on the ¹H axis unless another is given. */
export function xAtPpm(ppm: number, width: number, axis: Pick<SpectrumAxis, "ppmMax" | "ppmMin"> = { ppmMax: PPM_MAX, ppmMin: PPM_MIN }): number {
  const plotW = width - PAD_LEFT - PAD_RIGHT;
  return PAD_LEFT + ((axis.ppmMax - ppm) / (axis.ppmMax - axis.ppmMin)) * plotW;
}

const traceMaximumCache = new WeakMap<readonly MarkMultiplet[], { axis: SpectrumAxis; maximum: number }>();

/** The highest value of the complete sum of Lorentzians, including merged maxima between stick centres. */
function wholeTraceMaximum(multiplets: readonly MarkMultiplet[], axis: SpectrumAxis): number {
  const cached = traceMaximumCache.get(multiplets);
  if (cached?.axis === axis) return cached.maximum;
  const intensityAt = (ppm: number) => {
    let val = 0;
    for (const m of multiplets) {
      const gamma = m.isExchangeable ? axis.broadGamma : axis.gamma;
      const gammaSq = gamma * gamma;
      const normFactor = gamma / Math.PI;
      for (const stick of m.sticks) {
        const diff = ppm - stick.ppm;
        if (Math.abs(diff) < axis.window) val += stick.intensity * (normFactor / (diff * diff + gammaSq));
      }
    }
    return val;
  };
  const derivativeAt = (ppm: number) => {
    let value = 0;
    for (const m of multiplets) {
      const gamma = m.isExchangeable ? axis.broadGamma : axis.gamma;
      const gammaSq = gamma * gamma;
      for (const stick of m.sticks) {
        const diff = ppm - stick.ppm;
        if (Math.abs(diff) < axis.window) {
          value -= 2 * stick.intensity * (gamma / Math.PI) * diff / ((diff * diff + gammaSq) ** 2);
        }
      }
    }
    return value;
  };
  const N = 4800;
  let maximum = 0;
  for (let i = 0; i < N; i++) {
    maximum = Math.max(maximum, intensityAt(axis.ppmMax - (i / (N - 1)) * (axis.ppmMax - axis.ppmMin)));
  }
  const centres = [...new Set(multiplets.flatMap(multiplet => multiplet.sticks.map(stick => stick.ppm)))].sort((a, b) => a - b);
  for (const centre of centres) maximum = Math.max(maximum, intensityAt(centre));
  for (let index = 1; index < centres.length; index++) {
    const left = centres[index - 1];
    const right = centres[index];
    for (let part = 0; part < 4; part++) {
      let low = left + (right - left) * part / 4;
      let high = left + (right - left) * (part + 1) / 4;
      maximum = Math.max(maximum, intensityAt((low + high) / 2));
      if (derivativeAt(low) < 0 || derivativeAt(high) > 0) continue;
      for (let iteration = 0; iteration < 32; iteration++) {
        const mid = (low + high) / 2;
        if (derivativeAt(mid) > 0) low = mid;
        else high = mid;
      }
      maximum = Math.max(maximum, intensityAt((low + high) / 2));
    }
  }
  traceMaximumCache.set(multiplets, { axis, maximum });
  return maximum;
}

export interface PillRows {
  /** His base row's centre (bottomBaseY - 0.9 x the lower track). */
  baseRowY: number;
  /** The highest a pill may sit: 4 px under the divider. */
  minTopY: number;
  /** The lowest the base row's centre may move to make room for more rows (just above the baseline). */
  maxBaseRowY?: number;
}

/** Where his pills go on a canvas of this size (spectrumGeometry). */
export function pillRows(width: number, height: number, expand: number): PillRows {
  const { midY, botTrackH, bottomBaseY } = spectrumGeometry(width, height, expand);
  const baseRowY = bottomBaseY - botTrackH * 0.9;
  return { baseRowY, minTopY: midY + 4, maxBaseRowY: Math.max(baseRowY, bottomBaseY - PILL_H / 2 - 4) };
}

export interface SharedAxisGeometry {
  topY: number;
  bottomBaseY: number;
  traceHeight: number;
}

/** The shared plot below its empty-message lines and, while solved, below the structure card. */
export function sharedAxisGeometry(height: number, expand: number, messageLines: number): SharedAxisGeometry {
  const { midY, bottomBaseY } = spectrumGeometry(0, height, expand);
  const messageTop = messageLines > 0 ? 13 + Math.max(0, Math.min(2, messageLines)) * EMPTY_TEXT_LINE : 10;
  const topY = Math.max(messageTop, expand > 0 ? midY + 4 : 10);
  return { topY, bottomBaseY, traceHeight: Math.max(0, bottomBaseY - topY) };
}

export function renderDualSpectra(canvas: HTMLCanvasElement, view: SpectrumView): SpectrumHits {
  const hits: SpectrumHits = { peaks: [] };
  const ctx = canvas.getContext("2d");
  if (!ctx) return hits;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return hits;
  if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
  }
  const { overlayAnimProgress, glowPulsePhase, hoverPpm } = view;
  const fieldMhz = view.fieldMhz ?? SPECTROMETER_MHZ;
  // Both traces at the same field, whenever either prediction arrived.
  const target = multipletsAtField(view.target, fieldMhz);
  const predicted = multipletsAtField(view.predicted, fieldMhz);

  ctx.save();
  ctx.scale(dpr, dpr);
  const W = rect.width;
  const H = rect.height;
  ctx.clearRect(0, 0, W, H);

  const expand = view.structureCardDrawn === false ? 0 : view.expandAnimProgress ?? 0;
  const sharedAxis = view.sharedAxis === true;
  // His v17.7 tracks (spectrumGeometry): the target over midY, the prediction over h - 24.
  const { padLeft, plotW, midY, topTrackH, botTrackH, topBaseY, bottomBaseY } = spectrumGeometry(W, H, expand);
  const assigned = (view.assignments ?? []).some(assignment => assignment !== null);
  const showPills = assigned && overlayAnimProgress > 0.45;
  const axis = spectrumAxis(view.nucleus, fieldMhz);
  const zoomed = view.axisWindow !== undefined && !isFullSpectrumWindow(view.axisWindow, axis);
  // Every stick sampled at its own ppm and the height normalized by the whole trace: zoomed, or lines narrower than the grid.
  const exactSticks = zoomed || (view.nucleus !== "13C" && fieldMhz > SPECTROMETER_MHZ);
  // A label's peak height is looked for within 18 grid points of its shift; below 400 MHz a ¹H multiplet spreads
  // over 400 / field times the ppm, and so does that search.
  const labelReach = 18 * (view.nucleus !== "13C" && fieldMhz < SPECTROMETER_MHZ ? SPECTROMETER_MHZ / fieldMhz : 1);
  const ppmMax = view.axisWindow?.ppmMax ?? axis.ppmMax;
  const ppmMin = view.axisWindow?.ppmMin ?? axis.ppmMin;
  const ppmToX = (ppm: number) => padLeft + ((ppmMax - ppm) / (ppmMax - ppmMin)) * plotW;
  const inWindow = (multiplet: MarkMultiplet) => !zoomed || (multiplet.shift >= ppmMin && multiplet.shift <= ppmMax);

  ctx.font = AXIS_LABEL_FONT;
  if (!zoomed) {
    // His grid: a line per ppm (¹³C: per 10 ppm) from 10 px to h - 22, labelled at h - 8. The labels are
    // whole numbers, and only every 2nd, 3rd or 4th line where the lines are too close for each to have its
    // own (a phone).
    const gridLines = Math.round((ppmMax - ppmMin) / axis.gridStep);
    const gridPpm = (line: number) => ppmMin + line * axis.gridStep;
    const lineGap = Math.abs(ppmToX(ppmMin) - ppmToX(ppmMin + axis.gridStep));
    const labelWidth = Math.max(...Array.from({ length: gridLines + 1 }, (_, line) => ctx.measureText(String(gridPpm(line))).width));
    let labelEvery = 1;
    while (labelEvery < axis.maxLabelEvery && lineGap * labelEvery < labelWidth + AXIS_LABEL_GAP) labelEvery++;
    for (let line = 0; line <= gridLines; line++) {
      const ppm = gridPpm(line);
      const gx = ppmToX(ppm);
      ctx.beginPath();
      ctx.moveTo(gx, 10);
      ctx.lineTo(gx, H - 22);
      ctx.strokeStyle = line % 2 === 0 ? "rgba(203, 213, 225, 0.55)" : "rgba(226, 232, 240, 0.45)";
      ctx.lineWidth = 1;
      ctx.stroke();
      if (line % labelEvery !== 0) continue;
      ctx.fillStyle = "#64748b";
      ctx.font = AXIS_LABEL_FONT;
      ctx.textAlign = "center";
      ctx.fillText(String(ppm), gx, H - 8);
    }
  } else {
    const gridStep = Math.min(axis.gridStep, spectrumGridStep(view.axisWindow!, plotW, step => {
      const first = Math.ceil(ppmMin / step) * step;
      let widest = 0;
      for (let ppm = first; ppm <= ppmMax + step * 1e-6; ppm += step) {
        widest = Math.max(widest, ctx.measureText(formatSpectrumGridPpm(ppm, step)).width);
      }
      return widest;
    }));
    const first = Math.ceil(ppmMin / gridStep - 1e-9) * gridStep;
    const gridPpms: number[] = [];
    for (let ppm = first; ppm <= ppmMax + gridStep * 1e-6; ppm += gridStep) gridPpms.push(ppm);
    const labelWidth = Math.max(0, ...gridPpms.map(ppm => ctx.measureText(formatSpectrumGridPpm(ppm, gridStep)).width));
    const lineGap = plotW * gridStep / (ppmMax - ppmMin);
    let labelEvery = 1;
    while (labelEvery < axis.maxLabelEvery && lineGap * labelEvery < labelWidth + AXIS_LABEL_GAP) labelEvery++;
    gridPpms.forEach((ppm, line) => {
      const gx = ppmToX(ppm);
      ctx.beginPath();
      ctx.moveTo(gx, 10);
      ctx.lineTo(gx, H - 22);
      ctx.strokeStyle = line % 2 === 0 ? "rgba(203, 213, 225, 0.55)" : "rgba(226, 232, 240, 0.45)";
      ctx.lineWidth = 1;
      ctx.stroke();
      if (Math.round(ppm / gridStep) % labelEvery !== 0) return;
      const text = formatSpectrumGridPpm(ppm, gridStep);
      const halfWidth = ctx.measureText(text).width / 2;
      if (gx - halfWidth < padLeft || gx + halfWidth > padLeft + plotW) return;
      ctx.fillStyle = "#64748b";
      ctx.font = AXIS_LABEL_FONT;
      ctx.textAlign = "center";
      ctx.fillText(text, gx, H - 8);
    });
  }

  if (!sharedAxis) {
    ctx.beginPath();
    ctx.moveTo(padLeft, midY);
    ctx.lineTo(padLeft + plotW, midY);
    ctx.strokeStyle = `rgba(203, 213, 225, ${Math.max(0.15, 1 - overlayAnimProgress * 0.85)})`;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  interface LabelBox { minX: number; maxX: number; minY: number; maxY: number }
  interface LabelOptions { avoid?: LabelBox[]; record?: LabelBox[]; color?: string }
  const labelsOverlap = (a: LabelBox, b: LabelBox) =>
    a.minX < b.maxX + SHIFT_LABEL_GAP && b.minX < a.maxX + SHIFT_LABEL_GAP &&
    a.minY < b.maxY && b.minY < a.maxY;

  /** One trace rising from `baseY` by at most `maxHeight` (his 82% of it for the tallest peak). */
  const drawSingleTrace = (
    multiplets: readonly MarkMultiplet[], baseY: number, maxHeight: number, strokeColor: string, fillGradTop: string,
    emptyText: string, glowIntensity = 0, hideLabels = false, emptyTextY = baseY - Math.max(0, maxHeight) / 2 + 4,
    labelOptions: LabelOptions = {}
  ) => {
    const height = Math.max(0, maxHeight);
    const topY = baseY - height;
    if (multiplets.length === 0) {
      if (!emptyText) return;
      ctx.fillStyle = "#94a3b8";
      ctx.font = "500 11px 'Inter', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(emptyText, padLeft + plotW / 2, emptyTextY);
      return;
    }

    const N = 4800;
    const intensityAt = (ppm: number) => {
      let val = 0;
      for (const m of multiplets) {
        const gamma = m.isExchangeable ? axis.broadGamma : axis.gamma;
        const gammaSq = gamma * gamma;
        const normFactor = gamma / Math.PI;
        for (const stick of m.sticks) {
          const diff = ppm - stick.ppm;
          if (Math.abs(diff) < axis.window) val += stick.intensity * (normFactor / (diff * diff + gammaSq));
        }
      }
      return val;
    };
    // Zoomed sampling includes every visible stick exactly: a narrow line cannot miss the grid and lose height.
    // Its normalization is always measured over the whole spectrum, independently of the visible window.
    const samples = exactSticks
      ? [...Array.from({ length: N }, (_, i) => ppmMax - (i / (N - 1)) * (ppmMax - ppmMin)),
        ...multiplets.flatMap(m => m.sticks.filter(stick => stick.ppm >= ppmMin && stick.ppm <= ppmMax).map(stick => stick.ppm))]
        .sort((a, b) => b - a)
      : Array.from({ length: N }, (_, i) => ppmMax - (i / (N - 1)) * (ppmMax - ppmMin));
    const intensities = new Float64Array(samples.length);
    let globalMax = exactSticks ? wholeTraceMaximum(multiplets, axis) : 0;
    for (let i = 0; i < samples.length; i++) {
      const val = intensityAt(samples[i]);
      intensities[i] = val;
      if (!exactSticks && val > globalMax) globalMax = val;
    }
    const scaleY = globalMax > 0 ? (height * 0.82) / globalMax : 0;

    ctx.beginPath();
    ctx.moveTo(padLeft, baseY);
    for (let i = 0; i < samples.length; i++) {
      const x = exactSticks ? ppmToX(samples[i]) : padLeft + (i / (N - 1)) * plotW;
      ctx.lineTo(x, baseY - intensities[i] * scaleY);
    }
    ctx.lineTo(padLeft + plotW, baseY);
    const grad = ctx.createLinearGradient(0, topY, 0, Math.max(topY + 1, baseY));
    grad.addColorStop(0, fillGradTop);
    grad.addColorStop(1, "rgba(255, 255, 255, 0.0)");
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.save();
    if (glowIntensity > 0) {
      ctx.shadowColor = "rgba(16, 185, 129, 0.92)";
      ctx.shadowBlur = 12 * glowIntensity;
    }
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = glowIntensity > 0 ? 1.7 + 0.95 * glowIntensity : 1.7;
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.restore();

    if (hideLabels) return;

    ctx.font = "600 10px 'JetBrains Mono', monospace";
    const labels = multiplets.filter(inWindow).map(m => {
      const x = ppmToX(m.shift);
      let localMaxVal = 0;
      if (exactSticks) {
        // Zoomed, the search also reaches the multiplet's outermost line, so its label stands above all of them.
        const spread = zoomed ? Math.max(0, ...m.sticks.map(stick => Math.abs(stick.ppm - m.shift))) : 0;
        const radius = Math.max(labelReach * (ppmMax - ppmMin) / (N - 1), spread);
        for (let k = 0; k < samples.length; k++) {
          if (Math.abs(samples[k] - m.shift) <= radius && intensities[k] > localMaxVal) localMaxVal = intensities[k];
        }
        localMaxVal = Math.max(localMaxVal, intensityAt(m.shift));
      } else {
        const idxCenter = Math.max(0, Math.min(N - 1, Math.round(((ppmMax - m.shift) / (ppmMax - ppmMin)) * (N - 1))));
        for (let k = Math.max(0, Math.ceil(idxCenter - labelReach)); k <= Math.min(N - 1, Math.floor(idxCenter + labelReach)); k++) {
          if (intensities[k] > localMaxVal) localMaxVal = intensities[k];
        }
      }
      const peakTopY = baseY - localMaxVal * scaleY;
      const text = multipletLabel(m);
      const width = ctx.measureText(text).width + 6;
      return { x, drawX: x, peakTopY, text, width, isDiastereo: m.isDiastereotopic };
    });
    labels.sort((a, b) => a.x - b.x);
    // Every label clear of every other (placeShiftLabels): crowded ones slide aside on a leader line, and
    // where even that cannot fit them all, the smaller peaks' labels are left out (their lines still drawn).
    const placed = placeShiftLabels(labels.map(lbl => ({ x: lbl.x, width: lbl.width, height: baseY - lbl.peakTopY })), padLeft, padLeft + plotW);
    labels.forEach((lbl, index) => { lbl.drawX = placed[index] ?? NaN; });
    for (const lbl of labels) {
      if (Number.isNaN(lbl.drawX)) continue;
      const labelY = Math.max(topY + 2, lbl.peakTopY - 5);
      const labelBox = {
        minX: lbl.drawX - lbl.width / 2, maxX: lbl.drawX + lbl.width / 2,
        minY: labelY - 10, maxY: labelY + 2
      };
      if (labelOptions.avoid?.some(other => labelsOverlap(labelBox, other))) continue;
      labelOptions.record?.push(labelBox);
      if (Math.abs(lbl.drawX - lbl.x) > 3) {
        ctx.beginPath();
        ctx.moveTo(lbl.x, lbl.peakTopY - 1);
        ctx.lineTo(lbl.drawX, labelY + 2);
        ctx.strokeStyle = "rgba(100, 116, 139, 0.45)";
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
      ctx.fillStyle = lbl.isDiastereo ? "#9333ea" : labelOptions.color ?? strokeColor;
      ctx.textAlign = "center";
      ctx.fillText(lbl.text, lbl.drawX, labelY);
    }
  };

  if (zoomed) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(padLeft, 0, plotW, H - 22);
    ctx.clip();
  }
  const pulse = overlayAnimProgress > 0.85 ? 0.75 + 0.25 * Math.sin(glowPulsePhase) : overlayAnimProgress;
  if (sharedAxis) {
    let targetEmptyText = target.length === 0 ? view.targetEmptyText : "";
    const predictedEmptyText = predicted.length === 0 ? view.predictedEmptyText : "";
    if (targetEmptyText === predictedEmptyText) targetEmptyText = "";
    const messageLines = Number(!!targetEmptyText) + Number(!!predictedEmptyText);
    const shared = sharedAxisGeometry(H, expand, messageLines);
    const targetEmptyY = 16;
    const predictedEmptyY = messageLines === 2 ? 31 : 16;
    const targetLabels: LabelBox[] = [];
    drawSingleTrace(
      target, shared.bottomBaseY, shared.traceHeight, "rgba(147, 197, 253, 0.72)", "rgba(147, 197, 253, 0.16)",
      targetEmptyText, 0, showPills, targetEmptyY, { record: targetLabels, color: "#2563eb" }
    );
    drawSingleTrace(
      predicted, shared.bottomBaseY, shared.traceHeight, "#059669",
      overlayAnimProgress > 0.6 ? "rgba(16, 185, 129, 0.24)" : "rgba(16, 185, 129, 0.16)",
      predictedEmptyText, pulse * 0.5, showPills, predictedEmptyY, { avoid: targetLabels }
    );
  } else {
    // The target glides from the upper track onto the lower one (his baseline midY - 6 -> h - 24).
    const targetBaseY = topBaseY + (bottomBaseY - topBaseY) * overlayAnimProgress;
    const targetHeight = topTrackH + (botTrackH - topTrackH) * overlayAnimProgress;
    // Two empty messages that meet are kept a line apart; the same message is written once.
    let targetEmptyY = targetBaseY - targetHeight / 2 + 4;
    let targetEmptyText = view.targetEmptyText;
    const predictedEmptyY = bottomBaseY - botTrackH / 2 + 4;
    if (target.length === 0 && predicted.length === 0 && view.predictedEmptyText && Math.abs(targetEmptyY - predictedEmptyY) < EMPTY_TEXT_LINE) {
      if (targetEmptyText === view.predictedEmptyText) targetEmptyText = "";
      else targetEmptyY = Math.min(targetEmptyY, predictedEmptyY - EMPTY_TEXT_LINE);
    }
    drawSingleTrace(
      predicted, bottomBaseY, botTrackH, "#059669",
      overlayAnimProgress > 0.6 ? "rgba(16, 185, 129, 0.24)" : "rgba(16, 185, 129, 0.16)",
      view.predictedEmptyText, pulse * 0.5, showPills, predictedEmptyY
    );

    const r = Math.round(37 + (16 - 37) * overlayAnimProgress);
    const g = Math.round(99 + (185 - 99) * overlayAnimProgress);
    const b = Math.round(235 + (129 - 235) * overlayAnimProgress);
    const targetStroke = overlayAnimProgress > 0.92 ? "#10b981" : `rgb(${r}, ${g}, ${b})`;
    const targetFill = overlayAnimProgress > 0.5 ? `rgba(250, 204, 21, ${(0.22 * pulse).toFixed(3)})` : "rgba(37, 99, 235, 0.14)";
    drawSingleTrace(target, targetBaseY, targetHeight, targetStroke, targetFill, targetEmptyText, pulse, overlayAnimProgress > 0.55, targetEmptyY);
  }

  if (showPills) {
    // His assignment pills over the merged peaks, with elbow leader lines down to each peak.
    const badgeAlpha = Math.min(1, (overlayAnimProgress - 0.45) / 0.4);
    ctx.save();
    ctx.globalAlpha = badgeAlpha;
    ctx.font = "700 10px 'JetBrains Mono', monospace";
    const shared = sharedAxis ? sharedAxisGeometry(H, expand, 0) : null;
    const rows = shared
      ? {
        baseRowY: shared.bottomBaseY - shared.traceHeight * 0.9,
        minTopY: shared.topY,
        maxBaseRowY: Math.max(shared.bottomBaseY - shared.traceHeight * 0.9, shared.bottomBaseY - PILL_H / 2 - 4)
      }
      : pillRows(W, H, expand);
    const items = layoutPeakPills(view.assignments!, target, W, ppmToX, rows, text => ctx.measureText(text).width, inWindow);
    const hovered = view.hoveredMultiplet ?? null;
    const peakAnchorY = shared ? shared.bottomBaseY - shared.traceHeight * 0.72 : bottomBaseY - botTrackH * 0.72;
    for (const item of [...items].sort((a, b) => Number(a.multiplet === hovered) - Number(b.multiplet === hovered))) {
      const highlighted = item.multiplet === hovered;
      const color = item.assignment.color;
      const ph = PILL_H;
      const centreX = item.x + item.pw / 2;
      const bottomY = item.y + ph;
      ctx.beginPath();
      ctx.moveTo(item.mx, peakAnchorY);
      if (Math.abs(centreX - item.mx) > 2) {
        const elbowY = bottomY + Math.min(8, Math.max(4, (peakAnchorY - bottomY) * 0.35));
        ctx.lineTo(item.mx, elbowY);
        ctx.lineTo(centreX, elbowY);
        ctx.lineTo(centreX, bottomY);
      } else {
        ctx.lineTo(item.mx, bottomY);
      }
      ctx.strokeStyle = color;
      ctx.globalAlpha = badgeAlpha * (highlighted ? 0.92 : 0.45);
      ctx.lineWidth = highlighted ? 2 : 1.25;
      ctx.setLineDash(highlighted ? [] : [3, 2]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = badgeAlpha;
      ctx.beginPath();
      ctx.roundRect(item.x, item.y, item.pw, ph, 6);
      ctx.fillStyle = highlighted ? color : "#ffffff";
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = highlighted ? 2 : 1.5;
      ctx.stroke();
      ctx.fillStyle = highlighted ? "#ffffff" : color;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(item.text, centreX, item.y + ph / 2 + 0.5);
      hits.peaks.push({ multiplet: item.multiplet, box: { x: item.x, y: item.y, w: item.pw, h: ph } });
    }
    ctx.restore();
  }

  // ChemDraft's aligned badge (from his free-draw page), until v17.7's structure card takes the upper track.
  const cardAlpha = expand > 0.12 ? Math.min(1, (expand - 0.12) / 0.65) : 0;
  if (overlayAnimProgress > 0.85 && cardAlpha < 1) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, (overlayAnimProgress - 0.85) / 0.15) * (1 - cardAlpha);
    const badgeText = "✓ TARGET & PREDICTED SPECTRA ALIGNED";
    ctx.font = "700 10px 'Inter', sans-serif";
    const bw = ctx.measureText(badgeText).width + 18;
    const bx = padLeft + plotW / 2 - bw / 2;
    const by = midY * 0.42;
    ctx.fillStyle = "rgba(236, 253, 245, 0.95)";
    ctx.strokeStyle = "#10b981";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, 20, 999);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#047857";
    ctx.textAlign = "center";
    ctx.fillText(badgeText, padLeft + plotW / 2, by + 13.5);
    ctx.restore();
  }

  if (zoomed) ctx.restore();

  // His hover line: amber, dashed, from 10 px to h - 22 (the header reads the ppm out).
  if (hoverPpm !== null && hoverPpm >= ppmMin && hoverPpm <= ppmMax) {
    const hx = ppmToX(hoverPpm);
    ctx.beginPath();
    ctx.moveTo(hx, 10);
    ctx.lineTo(hx, H - 22);
    ctx.strokeStyle = "rgba(245, 158, 11, 0.85)";
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
  return hits;
}
