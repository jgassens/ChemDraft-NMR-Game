/**
 * Mark Elliott's high-DPI dual ¹H spectrum renderer (renderDualSpectra), ported unchanged in look: the
 * 4,800-point Lorentzian traces, the 12 → 0 ppm scale bar, collision-avoiding peak labels, the target
 * trace gliding onto the predicted one when solved, and the hover crosshair. It draws the multiplets it
 * is given (multiplets.ts builds them from the ChemDraft predictor's peaks); a rule-estimate peak's
 * label starts with ≈.
 */
import { multipletLabel, type MarkMultiplet } from "./multiplets";

export interface SpectrumView {
  target: readonly MarkMultiplet[];
  predicted: readonly MarkMultiplet[];
  targetEmptyText: string;
  predictedEmptyText: string;
  overlayAnimProgress: number;
  glowPulsePhase: number;
  hoverPpm: number | null;
}

export const PPM_MAX = 12.0;
export const PPM_MIN = 0.0;
export const PAD_LEFT = 18;
export const PAD_RIGHT = 18;

/** The ppm under a canvas x, as his mousemove handler computes it. */
export function ppmAtX(x: number, width: number): number {
  const plotW = width - PAD_LEFT - PAD_RIGHT;
  return PPM_MAX - ((x - PAD_LEFT) / plotW) * (PPM_MAX - PPM_MIN);
}

export function renderDualSpectra(canvas: HTMLCanvasElement, view: SpectrumView): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;
  if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
  }
  const { overlayAnimProgress, glowPulsePhase, hoverPpm } = view;

  ctx.save();
  ctx.scale(dpr, dpr);
  const W = rect.width;
  const H = rect.height;
  ctx.clearRect(0, 0, W, H);

  const padLeft = PAD_LEFT;
  const axisH = 34;
  const plotW = W - padLeft - PAD_RIGHT;
  const halfH = (H - axisH) / 2;
  const ppmMax = PPM_MAX;
  const ppmMin = PPM_MIN;
  const ppmToX = (ppm: number) => padLeft + ((ppmMax - ppm) / (ppmMax - ppmMin)) * plotW;

  ctx.fillStyle = "rgba(239, 246, 255, 0.35)";
  ctx.fillRect(padLeft, 0, plotW, halfH);
  ctx.fillStyle = "rgba(236, 253, 245, 0.35)";
  ctx.fillRect(padLeft, halfH, plotW, halfH);

  const scaleTopY = H - axisH;
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(0, scaleTopY, W, axisH);
  ctx.beginPath();
  ctx.moveTo(0, scaleTopY);
  ctx.lineTo(W, scaleTopY);
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 1.2;
  ctx.stroke();

  for (let p = 0; p <= 120; p += 2) {
    const ppm = p / 10;
    const x = ppmToX(ppm);
    const isMajor = p % 10 === 0;
    const isHalf = p % 5 === 0 && !isMajor;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, scaleTopY);
    ctx.strokeStyle = isMajor ? "rgba(148, 163, 184, 0.34)" : "rgba(203, 213, 225, 0.20)";
    ctx.lineWidth = isMajor ? 1 : 0.75;
    ctx.stroke();
    const tickLen = isMajor ? 8 : isHalf ? 5 : 3;
    ctx.beginPath();
    ctx.moveTo(x, scaleTopY);
    ctx.lineTo(x, scaleTopY + tickLen);
    ctx.strokeStyle = isMajor ? "#475569" : "#94a3b8";
    ctx.lineWidth = isMajor ? 1.2 : 0.8;
    ctx.stroke();
    if (isMajor) {
      ctx.fillStyle = "#334155";
      ctx.font = "600 10.5px 'JetBrains Mono', monospace";
      ctx.textAlign = "center";
      ctx.fillText(ppm.toFixed(0), x, scaleTopY + 20);
    }
  }

  ctx.fillStyle = "#64748b";
  ctx.font = "600 9.5px 'Inter', sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("Chemical Shift  δ  (ppm)", padLeft + plotW / 2, H - 3);

  ctx.beginPath();
  ctx.moveTo(padLeft, halfH);
  ctx.lineTo(padLeft + plotW, halfH);
  ctx.strokeStyle = `rgba(203, 213, 225, ${Math.max(0.15, 1 - overlayAnimProgress * 0.85)})`;
  ctx.lineWidth = 1;
  ctx.stroke();

  const drawSingleTrace = (
    multiplets: readonly MarkMultiplet[], topY: number, height: number, strokeColor: string, fillGradTop: string,
    emptyText: string, glowIntensity = 0, hideLabels = false
  ) => {
    const baselineY = topY + height - 10;
    const maxPeakHeight = height - 34;
    ctx.beginPath();
    ctx.moveTo(padLeft, baselineY);
    ctx.lineTo(padLeft + plotW, baselineY);
    ctx.strokeStyle = "rgba(148, 163, 184, 0.5)";
    ctx.lineWidth = 1;
    ctx.stroke();

    if (multiplets.length === 0) {
      ctx.fillStyle = "#94a3b8";
      ctx.font = "500 11px 'Inter', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(emptyText, padLeft + plotW / 2, topY + height / 2 + 4);
      return;
    }

    const N = 4800;
    const intensities = new Float64Array(N);
    let globalMax = 0;
    for (let i = 0; i < N; i++) {
      const ppm = ppmMax - (i / (N - 1)) * (ppmMax - ppmMin);
      let val = 0;
      for (const m of multiplets) {
        const gamma = m.isExchangeable ? 0.018 : 0.0028;
        const gammaSq = gamma * gamma;
        const normFactor = gamma / Math.PI;
        for (const stick of m.sticks) {
          const diff = ppm - stick.ppm;
          if (Math.abs(diff) < 0.35) val += stick.intensity * (normFactor / (diff * diff + gammaSq));
        }
      }
      intensities[i] = val;
      if (val > globalMax) globalMax = val;
    }
    const scaleY = globalMax > 0 ? maxPeakHeight / globalMax : 1;

    ctx.beginPath();
    ctx.moveTo(padLeft, baselineY);
    for (let i = 0; i < N; i++) {
      ctx.lineTo(padLeft + (i / (N - 1)) * plotW, baselineY - intensities[i] * scaleY);
    }
    ctx.lineTo(padLeft + plotW, baselineY);
    const grad = ctx.createLinearGradient(0, topY + 12, 0, baselineY);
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
    ctx.lineWidth = glowIntensity > 0 ? 1.45 + 0.95 * glowIntensity : 1.45;
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.restore();

    if (hideLabels) return;

    ctx.font = "600 9.5px 'JetBrains Mono', monospace";
    const labels = multiplets.map(m => {
      const x = ppmToX(m.shift);
      const idxCenter = Math.max(0, Math.min(N - 1, Math.round(((ppmMax - m.shift) / (ppmMax - ppmMin)) * (N - 1))));
      let localMaxVal = 0;
      for (let k = Math.max(0, idxCenter - 18); k <= Math.min(N - 1, idxCenter + 18); k++) {
        if (intensities[k] > localMaxVal) localMaxVal = intensities[k];
      }
      const peakTopY = baselineY - localMaxVal * scaleY;
      const text = multipletLabel(m);
      const width = ctx.measureText(text).width + 6;
      return { x, drawX: x, peakTopY, text, width, isDiastereo: m.isDiastereotopic };
    });
    labels.sort((a, b) => a.x - b.x);
    for (let i = 1; i < labels.length; i++) {
      const prev = labels[i - 1];
      const curr = labels[i];
      const minGap = (prev.width + curr.width) / 2 + 3;
      if (curr.drawX - prev.drawX < minGap) {
        const shiftNeeded = minGap - (curr.drawX - prev.drawX);
        prev.drawX = Math.max(padLeft + prev.width / 2, prev.drawX - shiftNeeded * 0.45);
        curr.drawX = Math.min(padLeft + plotW - curr.width / 2, curr.drawX + shiftNeeded * 0.55);
      }
    }
    for (const lbl of labels) {
      const labelY = Math.max(topY + 12, lbl.peakTopY - 5);
      if (Math.abs(lbl.drawX - lbl.x) > 3) {
        ctx.beginPath();
        ctx.moveTo(lbl.x, lbl.peakTopY - 1);
        ctx.lineTo(lbl.drawX, labelY + 2);
        ctx.strokeStyle = "rgba(100, 116, 139, 0.45)";
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
      ctx.fillStyle = lbl.isDiastereo ? "#9333ea" : strokeColor;
      ctx.textAlign = "center";
      ctx.fillText(lbl.text, lbl.drawX, labelY);
    }
  };

  const pulse = overlayAnimProgress > 0.85 ? 0.75 + 0.25 * Math.sin(glowPulsePhase) : overlayAnimProgress;
  drawSingleTrace(
    view.predicted, halfH, halfH, "#059669",
    overlayAnimProgress > 0.6 ? "rgba(16, 185, 129, 0.24)" : "rgba(5, 150, 105, 0.14)",
    view.predictedEmptyText, pulse * 0.5, false
  );

  const targetTopY = halfH * overlayAnimProgress;
  const r = Math.round(37 + (16 - 37) * overlayAnimProgress);
  const g = Math.round(99 + (185 - 99) * overlayAnimProgress);
  const b = Math.round(235 + (129 - 235) * overlayAnimProgress);
  const targetStroke = overlayAnimProgress > 0.92 ? "#10b981" : `rgb(${r}, ${g}, ${b})`;
  const targetFill = overlayAnimProgress > 0.5 ? `rgba(250, 204, 21, ${(0.22 * pulse).toFixed(3)})` : "rgba(37, 99, 235, 0.14)";
  drawSingleTrace(view.target, targetTopY, halfH, targetStroke, targetFill, view.targetEmptyText, pulse, overlayAnimProgress > 0.55);

  if (overlayAnimProgress > 0.85) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, (overlayAnimProgress - 0.85) / 0.15);
    const badgeText = "✓ TARGET & PREDICTED SPECTRA ALIGNED";
    ctx.font = "700 10px 'Inter', sans-serif";
    const bw = ctx.measureText(badgeText).width + 18;
    const bx = padLeft + plotW / 2 - bw / 2;
    const by = halfH * 0.42;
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

  if (hoverPpm !== null && hoverPpm >= ppmMin && hoverPpm <= ppmMax) {
    const cx = ppmToX(hoverPpm);
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, scaleTopY);
    ctx.strokeStyle = "rgba(244, 63, 94, 0.75)";
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
    const pillText = `${hoverPpm.toFixed(2)} ppm`;
    ctx.font = "600 10px 'JetBrains Mono', monospace";
    const pw = ctx.measureText(pillText).width + 10;
    const px = Math.max(padLeft, Math.min(padLeft + plotW - pw, cx - pw / 2));
    ctx.fillStyle = "#f43f5e";
    ctx.beginPath();
    ctx.roundRect(px, scaleTopY + 4, pw, 17, 4);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.fillText(pillText, px + pw / 2, scaleTopY + 15.5);
  }
  ctx.restore();
}
