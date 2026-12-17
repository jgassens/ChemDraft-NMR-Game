import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { createPhase4Document } from "../../documentWorkflow";
import { DRAWING_ZOOM } from "./molecule";

export interface MarkDrawPageEnvironment {
  windowWidth: number;
  windowHeight: number;
  screenWidth?: number;
  screenHeight?: number;
  phone: boolean;
}

export function markDrawPageSize(
  environment: MarkDrawPageEnvironment,
  defaultPage: { width: number; height: number }
): { width: number; height: number } {
  const longSide = Math.max(
    environment.windowWidth,
    environment.windowHeight,
    environment.screenWidth ?? 0,
    environment.screenHeight ?? 0,
    environment.phone ? 0 : 2560
  );
  const side = longSide * 1.25 / DRAWING_ZOOM;
  if (side <= defaultPage.width && side <= defaultPage.height) {
    return { width: defaultPage.width, height: defaultPage.height };
  }
  return {
    width: Math.max(defaultPage.width, side),
    height: Math.max(defaultPage.height, side)
  };
}

export function createMarkDrawDocument(environment: MarkDrawPageEnvironment): ChemDraftDocument {
  const document = createPhase4Document();
  return {
    ...document,
    pages: document.pages.map(page => {
      const size = markDrawPageSize(environment, page);
      return { ...page, ...size, layout: { ...page.layout, widthPx: size.width, heightPx: size.height } };
    })
  };
}
