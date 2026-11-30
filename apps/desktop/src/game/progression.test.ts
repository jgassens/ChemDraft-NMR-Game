import { createReplayOrder, listLevels, puzzlesInLevel, STARTER_PUZZLES } from "@nmr-game/core";
import { describe, expect, it } from "vitest";
import { buildPlayOrder, isPlaySeed, newPlaySeed, playPosition, stepPlayOrder } from "./progression";

const count = STARTER_PUZZLES.codes.length;

describe("play order", () => {
  it("plays levels in difficulty order, each in its seeded replay order", () => {
    const order = buildPlayOrder(count, true, 1234);
    expect([...order.sequence].sort((a, b) => a - b)).toEqual([...Array(count).keys()]);
    expect(order.levels).toEqual(listLevels().flatMap(({ level }) => puzzlesInLevel(level).map(() => level)));
    for (const { level } of listLevels()) {
      const start = order.levels.indexOf(level);
      const size = puzzlesInLevel(level).length;
      expect(order.sequence.slice(start, start + size)).toEqual(order.orders[level]);
      expect([...order.orders[level]].sort((a, b) => a - b)).toEqual(puzzlesInLevel(level).map(entry => entry.index));
    }
    expect(buildPlayOrder(count, true, 1234)).toEqual(order);
    expect(buildPlayOrder(count, true, 4321).sequence).not.toEqual(order.sequence);
    // One seed must not give every equally sized level the same shuffle pattern.
    const patterns = listLevels().map(({ level }) =>
      order.orders[level].map(index => puzzlesInLevel(level).findIndex(entry => entry.index === index)).join());
    expect(new Set(patterns).size).toBeGreaterThan(1);
  });

  it("reuses valid saved orders and rebuilds invalid ones", () => {
    const saved = { ...buildPlayOrder(count, true, 7).orders };
    const reversed = [...saved[2]].reverse();
    const reused = buildPlayOrder(count, true, 99, JSON.parse(JSON.stringify({ ...saved, 2: reversed })));
    expect(reused.orders[2]).toEqual(reversed);
    expect(reused.orders[1]).toEqual(saved[1]);
    const rebuilt = buildPlayOrder(count, true, 7, { 1: [0, 0, 0], 2: "nonsense" });
    expect(rebuilt.orders).toEqual(saved);
    expect(buildPlayOrder(count, true, 7, "nonsense").orders).toEqual(saved);
    expect(createReplayOrder(1, 5)).toHaveLength(puzzlesInLevel(1).length);
  });

  it("uses the flat order for a starter list without bundled metadata", () => {
    expect(buildPlayOrder(3, false, 1)).toEqual({ sequence: [0, 1, 2], levels: [undefined, undefined, undefined], orders: {} });
    expect(buildPlayOrder(5, true, 1).sequence).toEqual([0, 1, 2, 3, 4]);
  });

  it("reports positions, level ends and wrapping steps", () => {
    const order = buildPlayOrder(count, true, 42);
    const [first] = order.sequence;
    const lastOfLevel1 = order.orders[1].at(-1)!;
    const last = order.sequence.at(-1)!;
    expect(playPosition(order, first)).toEqual({ position: 0, levelPosition: { index: 0, total: 8 }, endsLevel: false });
    expect(playPosition(order, lastOfLevel1)).toEqual({ position: 7, levelPosition: { index: 7, total: 8 }, endsLevel: true });
    expect(playPosition(order, last)).toMatchObject({ position: count - 1, endsLevel: true });
    expect(playPosition(order, -1)).toBeUndefined();
    expect(stepPlayOrder(order, lastOfLevel1, 1)).toBe(order.orders[2][0]);
    expect(stepPlayOrder(order, last, 1)).toBe(first);
    expect(stepPlayOrder(order, first, -1)).toBe(last);
    const flat = buildPlayOrder(3, false, 0);
    expect(playPosition(flat, 2)).toEqual({ position: 2, levelPosition: undefined, endsLevel: false });
  });

  it("makes 32-bit seeds", () => {
    expect(newPlaySeed(() => 0)).toBe(0);
    expect(newPlaySeed(() => 0.999999999999)).toBe(0xffffffff);
    expect(isPlaySeed(newPlaySeed())).toBe(true);
    expect([-1, 1.5, 2 ** 32, "1", undefined].some(isPlaySeed)).toBe(false);
  });
});
