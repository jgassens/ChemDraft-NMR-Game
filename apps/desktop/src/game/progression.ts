import { createReplayOrder, listLevels } from "@nmr-game/core";

/** Saved per-level replay orders, keyed by level number. */
export type ReplayOrders = Record<string, number[]>;

/** One playthrough: every starter's flat index in play order, levels in difficulty order. */
export interface PlayOrder {
  sequence: number[];
  /** The level of each entry in `sequence`; undefined for a starter without a level. */
  levels: (number | undefined)[];
  /** The per-level orders to save with progress, so a reload replays the same order. */
  orders: ReplayOrders;
}

/** A fresh 32-bit seed for a new playthrough. */
export function newPlaySeed(random: () => number = Math.random): number {
  return Math.floor(random() * 0x100000000) >>> 0;
}

export function isPlaySeed(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

// Every level has the same size, so one seed would shuffle each level into the same pattern.
const levelSeed = (seed: number, level: number) => (seed + Math.imul(level, 0x9e3779b9)) >>> 0;

function flatOrder(count: number): PlayOrder {
  const sequence = Array.from({ length: count }, (_, index) => index);
  return { sequence, levels: sequence.map(() => undefined), orders: {} };
}

/**
 * Build the play order. The bundled bank plays its levels in difficulty order, each level in its seeded
 * replay order from @nmr-game/core (a valid saved order is reused unchanged). Other starter lists, or a
 * bank whose metadata does not cover every starter exactly once, play in their flat order.
 */
export function buildPlayOrder(count: number, bundled: boolean, seed: number, saved?: unknown): PlayOrder {
  if (!bundled) return flatOrder(count);
  const savedOrders = saved && typeof saved === "object" ? saved as Record<string, unknown> : {};
  const sequence: number[] = [];
  const levels: number[] = [];
  const orders: ReplayOrders = {};
  for (const { level } of listLevels()) {
    const previous = savedOrders[String(level)];
    const order = createReplayOrder(level, levelSeed(seed, level), Array.isArray(previous) ? previous : undefined);
    orders[String(level)] = order;
    for (const index of order) {
      sequence.push(index);
      levels.push(level);
    }
  }
  const covered = new Set(sequence);
  const valid = sequence.length === count && covered.size === count &&
    sequence.every(index => Number.isInteger(index) && index >= 0 && index < count);
  return valid ? { sequence, levels, orders } : flatOrder(count);
}

/** Where one starter sits in the play order and in its level. */
export interface PlayPosition {
  /** Zero-based position in the playthrough. */
  position: number;
  levelPosition?: { index: number; total: number };
  /** The next starter in play order belongs to a different level, or this is the last starter. */
  endsLevel: boolean;
}

export function playPosition(order: PlayOrder, starterIndex: number): PlayPosition | undefined {
  const position = order.sequence.indexOf(starterIndex);
  if (position < 0) return undefined;
  const level = order.levels[position];
  const levelOrder = level === undefined ? undefined : order.orders[String(level)];
  const last = position === order.sequence.length - 1;
  return {
    position,
    levelPosition: levelOrder ? { index: levelOrder.indexOf(starterIndex), total: levelOrder.length } : undefined,
    endsLevel: level !== undefined && (last || order.levels[position + 1] !== level)
  };
}

/** The starter `step` places from `starterIndex` in play order, wrapping at either end. */
export function stepPlayOrder(order: PlayOrder, starterIndex: number, step: number): number {
  const { sequence } = order;
  const position = Math.max(0, sequence.indexOf(starterIndex));
  return sequence[(((position + step) % sequence.length) + sequence.length) % sequence.length];
}

