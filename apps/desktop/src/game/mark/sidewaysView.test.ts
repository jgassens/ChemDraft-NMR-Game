import { describe, expect, it } from "vitest";
import { PHONE_DRAWING_MIN_SCALE, phoneDrawingViewPlan } from "./phoneLayout";

const visible = { left: 65, top: 110, right: 375, bottom: 300 };
const centre = { x: 220, y: 205 };

describe("the phone drawing-view plan", () => {
  it("only scrolls when the drawing fits at the player's zoom", () => {
    const plan = phoneDrawingViewPlan({
      drawing: { left: 390, top: 90, right: 610, bottom: 220 },
      visible, scale: 1.75
    });
    expect(plan).toEqual({ scale: 1.75, clientCentre: centre });
  });

  it("leaves wholly visible ink alone when its padded frame crosses the edge", () => {
    for (const box of [visible, { ...visible, bottom: 295 }, { ...visible, bottom: 305 }]) {
      expect(phoneDrawingViewPlan({
        drawing: { left: 100, top: 130, right: 300, bottom: 302 },
        ink: { left: 105, top: 135, right: 295, bottom: 294 }, visible: box, scale: 1.75
      })).toBeUndefined();
    }
  });

  it("zooms out only enough to fit, and no farther than the tappable floor", () => {
    const drawing = { left: 400, top: 100, right: 900, bottom: 500 };
    const plan = phoneDrawingViewPlan({ drawing, visible, scale: 2 });
    // 294 x 174 after the 8px margin on each side: height decides.
    expect(plan).not.toBeUndefined();
    expect(plan!.scale).toBeCloseTo(174 / 400 * 2, 8);
    expect(plan!.scale).toBeLessThan(2);
    expect(plan!.clientCentre).toEqual(centre);

    const floor = phoneDrawingViewPlan({
      drawing: { left: 0, top: 0, right: 5000, bottom: 5000 }, visible, scale: 2
    });
    expect(floor!.scale).toBe(PHONE_DRAWING_MIN_SCALE);
    expect(floor!.clientCentre).toEqual(centre);
  });

  it("restores the remembered player zoom as soon as it fits again", () => {
    const drawing = { left: 100, top: 130, right: 300, bottom: 270 };
    expect(phoneDrawingViewPlan({ drawing, visible, scale: 0.8, preferredScale: 1.75 })).toBeUndefined();
    const roomy = { ...visible, right: 775, bottom: 600 };
    expect(phoneDrawingViewPlan({ drawing, visible: roomy, scale: 0.8, preferredScale: 1.75 }))
      .toEqual({ scale: 1.75, clientCentre: { x: 420, y: 355 } });
  });

  it("uses the visible box's centre even below the zoom floor", () => {
    const plan = phoneDrawingViewPlan({
      drawing: { left: -1000, top: 400, right: 1000, bottom: 900 }, visible, scale: 0.5
    });
    expect(plan!.scale).toBe(0.5);
    expect(plan!.clientCentre).toEqual(centre);
  });
});
