import { describe, expect, it } from "vitest";
import { createPhase4Document } from "../../documentWorkflow";
import { createMarkDrawDocument, markDrawPageSize } from "./drawPage";
import { DRAWING_ZOOM } from "./molecule";

const DEFAULT_PAGE = { width: 816, height: 1056 };
const environment = (windowWidth: number, windowHeight: number, phone: boolean, screenWidth = windowWidth, screenHeight = windowHeight) => ({
  windowWidth, windowHeight, screenWidth, screenHeight, phone
});

describe("NMR Match Draw page size", () => {
  it.each([
    [375, 812],
    [844, 390]
  ])("keeps ChemDraft's default page on a %i x %i phone", (width, height) => {
    expect(markDrawPageSize(environment(width, height, true), DEFAULT_PAGE)).toEqual(DEFAULT_PAGE);
  });

  it.each([
    [1024, 768],
    [1920, 1000]
  ])("uses a 2560px minimum long side off phones at %i x %i", (width, height) => {
    const side = 2560 * 1.25 / DRAWING_ZOOM;
    expect(markDrawPageSize(environment(width, height, false), DEFAULT_PAGE)).toEqual({ width: side, height: side });
  });

  it("uses the larger of the window and screen long sides", () => {
    const windowSide = 3840 * 1.25 / DRAWING_ZOOM;
    expect(markDrawPageSize(environment(3840, 2000, false), DEFAULT_PAGE))
      .toEqual({ width: windowSide, height: windowSide });

    const screenSide = 5120 * 1.25 / DRAWING_ZOOM;
    expect(markDrawPageSize(environment(1024, 768, false, 5120, 2880), DEFAULT_PAGE))
      .toEqual({ width: screenSide, height: screenSide });
  });

  it("changes only the page dimensions of MainWindow's fresh document", () => {
    const expected = createPhase4Document();
    const actual = createMarkDrawDocument(environment(1920, 1000, false));
    const size = markDrawPageSize(environment(1920, 1000, false), expected.pages[0]);
    expect(actual.pages).toEqual(expected.pages.map(page => ({
      ...page, ...size, layout: { ...page.layout, widthPx: size.width, heightPx: size.height }
    })));
    expect({ ...actual, pages: [] }).toEqual({ ...expected, pages: [] });
  });
});
