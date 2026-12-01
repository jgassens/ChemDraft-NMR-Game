import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DIASTEREOTOPIC_SPLIT_NOTE, nucleusLabel, type Nucleus } from "@nmr-game/core";
import { predictorForNucleus } from "@nmr-game/core/predictor";
import { CANVAS_OCCLUDER_ATTRIBUTE } from "../../initialPageView";
import { markGameDock } from "../gamePerformance";
import type { GameSnapshot } from "../gameSnapshot";
import {
  LABEL_HEIGHT, PLOT_HEIGHT, PLOT_PADDING, isEstimate, laneLayout, makeLanePlot, plotScale, ppmAxis, sampleLane,
  type LaneLabel, type PlotPeak
} from "./spectrumPlot";

const EMPTY_PEAKS: PlotPeak[] = [];
/** Per lane: trace ink, the light wash under the trace, and the peak-label ink. */
const LANE_INK = [
  { stroke: "#1d4ed8", fill: "rgb(37 99 235 / 8%)" },
  { stroke: "#047857", fill: "rgb(5 150 105 / 8%)" }
] as const;
export const LABEL_FONT = "500 9.5px \"JetBrains Mono\", ui-monospace, SFMono-Regular, Consolas, monospace";

/** The snapshot field the controller adds when the live predictor is not the one that made the target. */
export interface PredictorNote { target: string; live: string }
type DockSnapshot = GameSnapshot & { predictorNote?: PredictorNote };

const PREDICTOR_NAMES: Record<string, { live: string; target: string }> = {
  "gnn-0.4.0": { live: "the GNN model", target: "GNN model" },
  "hose-0.4.0": { live: "lookup tables", target: "lookup-table" },
  "hose-0.2.0": { live: "legacy lookup tables", target: "legacy lookup-table" }
};

/** A readable name for a predictor id; anything unrecognised (a mixed id, or text already readable) is shown as is. */
export function predictorName(id: string, role: "live" | "target"): string {
  return PREDICTOR_NAMES[id]?.[role] ?? id;
}

export function predictorNoteText(note: PredictorNote): string {
  return `Scored with ${predictorName(note.live, "live")} against a ${predictorName(note.target, "target")} target; ` +
    "the score may be lower, but Solved still checks your structure.";
}

function SpectrumPlot({ nucleus, axis, target, prediction, message, shift, onShift }: {
  nucleus: Nucleus;
  axis: ReturnType<typeof ppmAxis>;
  target: PlotPeak[];
  prediction: PlotPeak[];
  message?: string;
  shift: number | null;
  onShift: (shift: number | null) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const figureRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ width: 768, height: PLOT_HEIGHT, ratio: 1 });
  const scale = useMemo(() => plotScale(viewport.width, axis), [viewport.width, axis]);
  const layout = useMemo(() => laneLayout(viewport.height), [viewport.height]);

  useLayoutEffect(() => {
    const figure = figureRef.current;
    if (!figure) return;
    const measure = () => {
      const width = figure.clientWidth || 768;
      const height = figure.clientHeight || PLOT_HEIGHT;
      const ratio = window.devicePixelRatio || 1;
      setViewport(previous => previous.width === width && previous.height === height && previous.ratio === ratio
        ? previous : { width, height, ratio });
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(figure);
    window.addEventListener("resize", measure);
    return () => { observer?.disconnect(); window.removeEventListener("resize", measure); };
  }, []);

  const [labels, setLabels] = useState<LaneLabel[][]>([]);
  useLayoutEffect(() => {
    const context = canvasRef.current?.getContext("2d");
    if (!context) return;
    const { width, height, ratio } = viewport;
    const [targetBaseline, predictedBaseline] = layout.baselines;
    const sampled = [sampleLane(target, nucleus, scale), sampleLane(prediction, nucleus, scale)];
    const max = Math.max(Number.EPSILON, ...sampled.map(lane => lane.maximum));
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.font = LABEL_FONT;
    const lanes = sampled.map((lane, index) => makeLanePlot(
      lane, nucleus, scale, layout.baselines[index], max, text => context.measureText(text).width,
      { traceHeight: layout.traceHeight, laneTop: layout.tops[index] }
    ));
    const pixel = (x: number) => Math.round(x) + 0.5;

    // Vertical grid: faint minor divisions, slightly darker at each labelled shift.
    context.lineWidth = 1;
    for (const major of [false, true]) {
      context.strokeStyle = major ? "#e2e8f0" : "#f8fafc";
      context.beginPath();
      for (const tick of axis.minor) {
        if (tick.major !== major) continue;
        context.moveTo(pixel(scale.xAt(tick.ppm)), 4);
        context.lineTo(pixel(scale.xAt(tick.ppm)), predictedBaseline);
      }
      context.stroke();
    }
    // Baselines: the lower one, which carries the axis, is a shade darker.
    [targetBaseline, predictedBaseline].forEach((baseline, index) => {
      context.strokeStyle = index === 0 ? "#cbd5e1" : "#94a3b8";
      context.beginPath();
      context.moveTo(PLOT_PADDING, baseline);
      context.lineTo(width - PLOT_PADDING, baseline);
      context.stroke();
    });
    // Axis ticks hang below the lower baseline.
    for (const major of [false, true]) {
      context.strokeStyle = major ? "#64748b" : "#cbd5e1";
      context.beginPath();
      for (const tick of axis.minor) {
        if (tick.major !== major) continue;
        context.moveTo(pixel(scale.xAt(tick.ppm)), predictedBaseline);
        context.lineTo(pixel(scale.xAt(tick.ppm)), predictedBaseline + (major ? 5 : 2));
      }
      context.stroke();
    }
    // Traces: a light wash under each curve, then the curve itself.
    lanes.forEach(({ samples, step, yAt }, index) => {
      if (!sampled[index].maximum) return;
      const baseline = layout.baselines[index];
      const trace = () => {
        for (let i = 0; i < samples.length; i++) {
          const x = PLOT_PADDING + i * step;
          if (i === 0) context.moveTo(x, yAt(samples[i]));
          else context.lineTo(x, yAt(samples[i]));
        }
      };
      context.beginPath();
      trace();
      context.lineTo(width - PLOT_PADDING, baseline);
      context.lineTo(PLOT_PADDING, baseline);
      context.closePath();
      context.fillStyle = LANE_INK[index].fill;
      context.fill();
      context.beginPath();
      trace();
      context.strokeStyle = LANE_INK[index].stroke;
      context.lineWidth = 1.25;
      context.lineJoin = "round";
      context.lineCap = "round";
      context.stroke();
      context.lineWidth = 1;
    });
    // Short leader ticks from each shown label down to its peak.
    context.strokeStyle = "rgb(148 163 184 / 55%)";
    context.lineWidth = 0.8;
    context.beginPath();
    for (const label of lanes.flatMap(lane => lane.labels)) {
      if (!label.fits || label.peakTop - 1 <= label.top + LABEL_HEIGHT + 1) continue;
      context.moveTo(pixel(label.x), label.peakTop - 1);
      context.lineTo(pixel(label.x), label.top + LABEL_HEIGHT + 1);
    }
    context.stroke();
    context.lineWidth = 1;
    setLabels(lanes.map(lane => lane.labels));
  }, [target, prediction, nucleus, scale, axis, viewport, layout]);

  const label = nucleusLabel(nucleus);
  const predictedBaseline = layout.baselines[1];
  const laneHeight = layout.tops[1];
  return <div ref={figureRef} className="sm-plot"
    onPointerMove={event => {
      const rect = event.currentTarget.getBoundingClientRect();
      const x = event.clientX - rect.left;
      onShift(x >= PLOT_PADDING && x <= viewport.width - PLOT_PADDING ? scale.ppmAt(x) : null);
    }}
    onPointerLeave={() => onShift(null)}>
    <canvas ref={canvasRef} width={Math.round(viewport.width * viewport.ratio)}
      height={Math.round(viewport.height * viewport.ratio)} aria-hidden="true" />
    {([["sm-target", `Target ${label}`], ["sm-predicted", `Your molecule · predicted ${label}`]] as const)
      .map(([className, name], lane) => <div key={className} className={`sm-lane ${className}`} role="group" aria-label={name}>
        {lane === 1 && message && <p className="sm-lane-message" style={{ top: laneHeight + laneHeight / 2 - 14 }}>{message}</p>}
        {labels[lane]?.map((peak, index) => <span key={index} title={peak.text}
          className={peak.fits ? "sm-peak-label" : "sm-sr-only"}
          style={peak.fits ? { left: peak.left, top: peak.top, width: peak.width } : undefined}>{peak.text}</span>)}
      </div>)}
    <div aria-hidden="true" className="sm-axis">
      {axis.ticks.map(tick => <span key={tick} style={{ left: scale.xAt(tick), top: predictedBaseline + 6 }}>{tick}</span>)}
      <span className="sm-ppm">δ (ppm)</span>
    </div>
    {shift !== null && <div className="sm-crosshair" aria-hidden="true"
      style={{ left: Math.round(scale.xAt(shift)), top: 4, height: predictedBaseline - 4 }} />}
  </div>;
}

export function SpectrumDock({ snapshot, onReady }: { snapshot: GameSnapshot; onReady?: () => void }) {
  const [collapsed, setCollapsed] = useState(false);
  const [selected, setSelected] = useState<Nucleus>("1H");
  const [shift, setShift] = useState<number | null>(null);
  const bodyId = useId();
  useLayoutEffect(() => { onReady?.(); }, [onReady]);
  useLayoutEffect(() => {
    if (!collapsed && snapshot.prediction) markGameDock(snapshot.prediction);
  }, [collapsed, snapshot.prediction]);
  const targets = snapshot.puzzle?.target;
  const hasCarbon = targets?.some(spectrum => spectrum.nucleus === "13C");
  const hasProton = targets?.some(spectrum => spectrum.nucleus === "1H");
  const nucleus = hasCarbon && (!hasProton || selected === "13C") ? "13C" : "1H";
  const target = targets?.find(spectrum => spectrum.nucleus === nucleus)?.peaks ?? EMPTY_PEAKS;
  const spectrum = snapshot.prediction?.spectra.find(item => item.nucleus === nucleus);
  // Widened to string so a peak or spectrum from a newer snapshot (`rule`) is read rather than rejected.
  const spectrumProvenance: string | undefined = spectrum?.provenance;
  const prediction = useMemo(() => spectrum?.peaks.map((peak): PlotPeak => {
    const provenance: string = peak.provenance;
    return { ...peak, provenance, fallback: provenance === "lookup" && spectrumProvenance === "model" };
  }) ?? EMPTY_PEAKS, [spectrum, spectrumProvenance]);
  const axis = useMemo(() => ppmAxis(nucleus, [...target, ...prediction]), [nucleus, target, prediction]);
  const predicted = prediction.length > 0 || (snapshot.puzzle?.kind === "code" && target.length > 0);
  const lookupCaption = snapshot.modelLoadState === "loading" ? "lookup tables (model loading)" : "lookup tables";
  const lookupMarked = prediction.some(peak => peak.fallback && peak.provenance !== "rule");
  const provenance = spectrumProvenance === "lookup" ? lookupCaption :
    spectrumProvenance === "model" ? (lookupMarked ? "model + lookup" : "model") :
    spectrumProvenance === "rule" ? "estimates" : undefined;
  const predictorNote = (snapshot as DockSnapshot).predictorNote;
  const notes = [
    ...(predicted && nucleus === "1H" ? ["Predicted splitting and J values are first-order estimates."] : []),
    ...([...target, ...prediction].some(isEstimate) ? ["≈ estimate"] : []),
    ...(lookupMarked ? ["† lookup tables"] : []),
    // A split CH2 in either lane (a code's target carries its own) says its gap is a rule of thumb, once.
    ...([...target, ...prediction].some(peak => peak.diastereotopic || peak.note === DIASTEREOTOPIC_SPLIT_NOTE)
      ? [DIASTEREOTOPIC_SPLIT_NOTE] : []),
    ...(snapshot.prediction?.warnings.map(warning => warning.message) ?? [])
  ];
  const message = {
    starting: "Loading spectrum…",
    pending: "Updating spectrum…",
    empty: "Draw a molecule to see its predicted spectrum",
    tooMany: "Keep just one molecule on the page",
    unsupported: snapshot.errors.drawing ?? "This drawing could not be predicted",
    predictionFailed: snapshot.errors.drawing ?? "Prediction failed",
    scored: prediction.length ? undefined : `No predicted ${nucleusLabel(nucleus)} peaks`
  }[snapshot.status];
  const label = nucleusLabel(nucleus);
  const targetKind = snapshot.puzzle?.kind;
  // A code's target names the predictor that made it for this nucleus (model or lookup tables).
  const targetPredictor = targetKind === "code" && snapshot.puzzle?.predictorId
    ? predictorForNucleus(snapshot.puzzle.predictorId, nucleus) : undefined;
  const targetSource = targetKind === "measured" ? "measured" :
    targetPredictor ? `predicted with ${predictorName(targetPredictor, "live")}` : "predicted";
  const shownShift = shift !== null && shift <= axis.high && shift >= axis.low ? shift : null;
  const protonCount = prediction.reduce((count, peak) => count + (peak.nH ?? 0), 0);
  const choose = (value: Nucleus) => { setSelected(value); setShift(null); };

  return <section className="sm-dock" aria-label="Spectrum" {...{ [CANVAS_OCCLUDER_ATTRIBUTE]: "bottom" }}>
    <header className="sm-dock-bar">
      <h2 className={collapsed ? undefined : "sm-sr-only"}>Spectrum</h2>
      {!collapsed && <div className="sm-captions">
        <h3 className="sm-caption sm-target">Target {label} NMR{targetKind && <small> · {targetSource}</small>}</h3>
        <h3 className="sm-caption sm-predicted">Predicted {label} NMR{provenance && <small> · {provenance}</small>}</h3>
      </div>}
      <div className="sm-dock-tools">
        {!collapsed && <div className="sm-readouts">
          <span className={`sm-shift${shownShift === null ? " sm-idle" : ""}`}>
            δ {shownShift === null ? "—" : shownShift.toFixed(nucleus === "1H" ? 2 : 1)} ppm
          </span>
          {nucleus === "1H" && <span>{protonCount} H predicted</span>}
        </div>}
        {hasCarbon && !collapsed && <div className="sm-nuclei" role="group" aria-label="Nucleus">
          <button type="button" aria-pressed={nucleus === "1H"} disabled={!hasProton}
            onClick={() => choose("1H")}>¹H</button>
          <button type="button" aria-pressed={nucleus === "13C"} onClick={() => choose("13C")}>¹³C</button>
        </div>}
        <button type="button" className="sm-collapse" aria-expanded={!collapsed} aria-controls={bodyId}
          onClick={() => setCollapsed(value => !value)}>{collapsed ? "Expand spectrum ⌃" : "Collapse spectrum ⌄"}</button>
      </div>
    </header>
    <div id={bodyId} hidden={collapsed}>
      {!collapsed && <>
        <SpectrumPlot key={nucleus} nucleus={nucleus} axis={axis} target={target} prediction={prediction}
          message={message} shift={shownShift} onShift={setShift} />
        {predictorNote && <p className="sm-predictor-note" role="note">{predictorNoteText(predictorNote)}</p>}
        {notes.length > 0 && <p className="sm-spectrum-notes" role="status">{[...new Set(notes)].join(" · ")}</p>}
      </>}
    </div>
  </section>;
}
