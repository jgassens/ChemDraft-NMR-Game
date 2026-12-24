import { describe, expect, it } from "vitest";
import {
  BUILD_AREA_CHECK_PILL, BUILD_AREA_CHECK_PROMPT, BUILD_AREA_DROP_HINT, BUILD_AREA_FIRST_STEP, BUILD_AREA_GAP,
  BUILD_AREA_JOIN_NOTICE, BUILD_AREA_TITLE, BUILD_MARGIN, buildAreaLine, buildZones, pointInBox, TRAY_TITLE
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
  });

  it("shows the first step until the build piece has a join, and asks for a tap while it already is the answer", () => {
    const tray = { trayHasOpenValence: true };
    expect(buildAreaLine({ pieceHasJoin: false, pieceHasOpenValence: true, ...tray })).toBe(BUILD_AREA_FIRST_STEP);
    expect(buildAreaLine({ pieceHasJoin: true, pieceHasOpenValence: true, ...tray })).toBeNull();
    expect(buildAreaLine({ pieceHasJoin: false, pieceHasOpenValence: false, ...tray })).toBeNull();
    expect(buildAreaLine({ pieceHasJoin: false, pieceHasOpenValence: false, answerWaiting: true, ...tray })).toBe(BUILD_AREA_CHECK_PROMPT);
    expect(buildAreaLine({ pieceHasJoin: true, pieceHasOpenValence: false, answerWaiting: true, ...tray })).toBe(BUILD_AREA_CHECK_PROMPT);
    expect(BUILD_AREA_CHECK_PILL).toBe("Tap to check");
  });

  it("asks for no join that cannot be made: none with no open valence in the tray, nor once the problem is solved", () => {
    expect(buildAreaLine({ pieceHasJoin: false, pieceHasOpenValence: true, trayHasOpenValence: false })).toBeNull();
    expect(buildAreaLine({ pieceHasJoin: false, pieceHasOpenValence: true, trayHasOpenValence: true, solved: true })).toBeNull();
    expect(buildAreaLine({ pieceHasJoin: false, pieceHasOpenValence: false, trayHasOpenValence: false, answerWaiting: true })).toBe(BUILD_AREA_CHECK_PROMPT);
  });
});
