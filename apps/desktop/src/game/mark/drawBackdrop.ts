/**
 * What Mark's draw canvas shows under ChemDraft's editor (his renderDrawingCanvas without the drawing):
 * the dotted grid, the empty-state prompt, and the amber stereocentre and purple diastereotopic rings at
 * the atoms the chemistry marks. The canvas takes no pointer events; the editor above it takes them all,
 * and draws the molecules and its own hover and drag previews.
 */
import { prepareCanvas } from "./canvasSetup";
import type { Point } from "./molecule";

/** Positions on the canvas (CSS pixels) of the atoms the chemistry marks. */
export interface DrawingMarks {
  chiralCenters: readonly Point[];
  diastereotopic: readonly Point[];
}

export function renderDrawBackdrop(canvas: HTMLCanvasElement, empty: boolean, marks: DrawingMarks, spectrumPanelHeight: number): void {
  const prepared = prepareCanvas(canvas);
  if (!prepared) return;
  const { ctx, width, height } = prepared;

  const drawAreaHeight = height - (spectrumPanelHeight + 16);
  ctx.fillStyle = "rgba(148, 163, 184, 0.22)";
  const gridStep = 28;
  for (let gx = gridStep; gx < width; gx += gridStep) {
    for (let gy = gridStep; gy < drawAreaHeight; gy += gridStep) {
      ctx.beginPath();
      ctx.arc(gx, gy, 1, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (empty) {
    ctx.fillStyle = "#94a3b8";
    ctx.font = "500 14px 'Inter', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Click or drag anywhere here to start sketching your structure", width / 2, Math.max(120, drawAreaHeight * 0.48));
  }

  const ring = (point: Point, radius: number, fill: string) => {
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  };
  for (const point of marks.diastereotopic) ring(point, 13, "rgba(147, 51, 234, 0.12)");
  for (const point of marks.chiralCenters) ring(point, 13, "rgba(245, 158, 11, 0.14)");
}
