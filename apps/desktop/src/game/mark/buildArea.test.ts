import { describe, expect, it } from "vitest";
import {
  BUILD_AREA_CHECK_PROMPT, BUILD_AREA_DROP_HINT, BUILD_AREA_FIRST_STEP, BUILD_AREA_GAP, BUILD_AREA_JOIN_NOTICE, BUILD_AREA_NARROW_REASON,
  BUILD_AREA_TITLE, BUILD_MARGIN, buildAreaLine, buildAreaOffer, buildZones, pointInBox, TRAY_TITLE
} from "./buildArea";
import type { Box } from "./assembly";

const inside = (box: Box, area: Box) => box.minX >= area.minX && box.minY >= area.minY && box.maxX <= area.maxX && box.maxY <= area.maxY;
const apart = (a: Box, b: Box) => a.maxX <= b.minX || b.maxX <= a.minX || a.maxY <= b.minY || b.maxY <= a.minY;

describe("the build area's zones", () => {
  it("splits the view into a tray on the left half and the build area's panel on the right, with a gap between", () => {
    const zones = buildZones({ width: 1104, height: 341 });
    expect(zones.tray.minX).toBe(BUILD_MARGIN);
    expect(zones.tray.maxX).toBe(552 - BUILD_AREA_GAP / 2);
    expect(zones.panel.minX).toBe(552 + BUILD_AREA_GAP / 2);
    expect(zones.panel.maxX).toBe(1104 - BUILD_MARGIN);
    expect(zones.panel.maxY).toBe(341 - BUILD_MARGIN);
    expect(zones.tray.maxY).toBe(341 - BUILD_MARGIN);
    expect(inside(zones.build, zones.panel)).toBe(true);
    expect(inside(zones.buildTitle, zones.panel)).toBe(true);
    // Each title has a strip of its own that no card's zone enters.
    expect(apart(zones.trayTitle, zones.tray)).toBe(true);
    expect(apart(zones.buildTitle, zones.build)).toBe(true);
    expect(apart(zones.tray, zones.panel)).toBe(true);
    expect(zones.trayTitle.minY).toBe(zones.buildTitle.minY);
  });

  it("gives a view too small for them empty zones, never inverted ones", () => {
    for (const view of [{ width: 0, height: 0 }, { width: 20, height: 10 }, { width: 400, height: 30 }]) {
      const zones = buildZones(view);
      for (const box of Object.values(zones)) {
        expect(box.maxX).toBeGreaterThanOrEqual(box.minX);
        expect(box.maxY).toBeGreaterThanOrEqual(box.minY);
      }
    }
    const tall = buildZones({ width: 400, height: Infinity });
    expect(tall.build.maxY).toBe(Infinity);
    expect(tall.build.minY).toBe(buildZones({ width: 400, height: 400 }).build.minY);
  });

  it("finds a point in a box, edges included", () => {
    const box = { minX: 0, minY: 0, maxX: 10, maxY: 10 };
    expect(pointInBox({ x: 10, y: 0 }, box)).toBe(true);
    expect(pointInBox({ x: 10.5, y: 5 }, box)).toBe(false);
  });
});

describe("the build area's texts", () => {
  it("are the design's words", () => {
    expect(TRAY_TITLE).toBe("Fragments");
    expect(BUILD_AREA_TITLE).toBe("Build area");
    expect(BUILD_AREA_JOIN_NOTICE).toBe("Join onto the piece in the build area: one of the two open bonds must be on it.");
    expect(BUILD_AREA_DROP_HINT).toBe("To add a piece, click a red * on it and one in the build area.");
    expect(BUILD_AREA_FIRST_STEP).toBe("Click a red * here, then a red * on a fragment.");
    expect(BUILD_AREA_CHECK_PROMPT).toBe("Tap this piece to check it.");
    expect(BUILD_AREA_NARROW_REASON).toBe("Needs a window at least 1200 px wide");
  });

  it("shows the first step until the build piece has a join, and asks for a tap while it already is the answer", () => {
    expect(buildAreaLine({ pieceHasJoin: false, pieceHasOpenValence: true })).toBe(BUILD_AREA_FIRST_STEP);
    expect(buildAreaLine({ pieceHasJoin: true, pieceHasOpenValence: true })).toBeNull();
    expect(buildAreaLine({ pieceHasJoin: false, pieceHasOpenValence: false })).toBeNull();
    expect(buildAreaLine({ pieceHasJoin: false, pieceHasOpenValence: false, answerWaiting: true })).toBe(BUILD_AREA_CHECK_PROMPT);
    expect(buildAreaLine({ pieceHasJoin: true, pieceHasOpenValence: false, answerWaiting: true })).toBe(BUILD_AREA_CHECK_PROMPT);
  });
});

describe("where the build area is offered", () => {
  const computer = { coarsePointer: false, platform: "MacIntel", maxTouchPoints: 0, windowWidth: 1440 };
  it("is offered on a computer whose window is at least 1200 px wide", () => {
    expect(buildAreaOffer(computer)).toEqual({ shown: true, enabled: true, reason: null });
    expect(buildAreaOffer({ ...computer, platform: "Win32", windowWidth: 1200 })).toEqual({ shown: true, enabled: true, reason: null });
  });

  it("is shown disabled, saying why, in a narrower window", () => {
    expect(buildAreaOffer({ ...computer, windowWidth: 1199 })).toEqual({ shown: true, enabled: false, reason: BUILD_AREA_NARROW_REASON });
  });

  it("is not shown on phones and tablets, an iPad included", () => {
    expect(buildAreaOffer({ ...computer, coarsePointer: true }).shown).toBe(false);
    expect(buildAreaOffer({ ...computer, maxTouchPoints: 5 }).shown).toBe(false);
    expect(buildAreaOffer({ ...computer, platform: "Win32", maxTouchPoints: 10 }).shown).toBe(true);
  });
});
