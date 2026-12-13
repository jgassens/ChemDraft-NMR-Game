/**
 * Mark Elliott's draw canvas around the molecules (his renderDrawingCanvas without the molecule): the
 * dotted grid, the empty-state prompt, the hover glow on a bond or atom, the amber stereocentre and purple
 * diastereotopic rings, and the dashed drag preview. The molecules themselves are ChemDraft's drawing, in
 * the layer above this canvas (moleculeLayer.ts).
 */
import { prepareCanvas } from "./canvasSetup";
import type { DrawingEditor } from "./drawEditor";
import type { Point } from "./molecule";

/** Canvas positions of the atoms the chemistry marks. */
export interface DrawingMarks {
  chiralCenters: readonly Point[];
  diastereotopic: readonly Point[];
}

export function renderDrawingCanvas(canvas: HTMLCanvasElement, editor: DrawingEditor, marks: DrawingMarks, spectrumPanelHeight: number): void {
  const prepared = prepareCanvas(canvas);
  if (!prepared) return;
  const { ctx, width, height } = prepared;
  const { activeTool, hover } = editor;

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

  if (editor.isEmpty && !editor.isDragging) {
    ctx.fillStyle = "#94a3b8";
    ctx.font = "500 14px 'Inter', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Click or drag anywhere here to start sketching your structure", width / 2, Math.max(120, drawAreaHeight * 0.48));
  }

  if (hover?.kind === "bond") {
    const a = editor.atomPosition(hover.objectId, hover.fromAtomId);
    const b = editor.atomPosition(hover.objectId, hover.toAtomId);
    if (a && b) {
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = activeTool === "erase" ? "rgba(244, 63, 94, 0.28)" : "rgba(37, 99, 235, 0.22)";
      ctx.lineWidth = 10;
      ctx.lineCap = "round";
      ctx.stroke();
    }
  }

  const ring = (point: Point, radius: number, fill: string) => {
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  };
  for (const point of marks.diastereotopic) ring(point, 13, "rgba(147, 51, 234, 0.12)");
  for (const point of marks.chiralCenters) ring(point, 13, "rgba(245, 158, 11, 0.14)");
  if (hover?.kind === "atom") {
    const point = editor.atomPosition(hover.objectId, hover.atomId);
    if (point) ring(point, 15, activeTool === "erase" ? "rgba(244, 63, 94, 0.22)" : "rgba(37, 99, 235, 0.16)");
  }

  if (editor.isDragging && editor.dragStart && editor.dragCurrentPos) {
    const start = editor.dragStart.point;
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(editor.dragCurrentPos.x, editor.dragCurrentPos.y);
    ctx.strokeStyle = "#2563eb";
    ctx.lineWidth = 2.2;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}
