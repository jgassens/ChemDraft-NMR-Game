import { useEffect, useRef, type ReactNode } from "react";
import type { GameSnapshot } from "../gameSnapshot";
import type { GameController } from "../GameController";
import { downloadPercent } from "./GameDialog";

type HeaderActions = Pick<GameController, "previous" | "next">;
export type TeacherAction = "make" | "load" | "giveUp" | "reset";

function Menu({ label, children }: {
  label: string;
  children: (select: (action: () => void) => void) => ReactNode;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = menu.current;
    if (!element) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !element.contains(event.target)) element.open = false;
    };
    element.ownerDocument.addEventListener("pointerdown", onPointerDown);
    return () => element.ownerDocument.removeEventListener("pointerdown", onPointerDown);
  }, []);
  const close = () => {
    if (menu.current) menu.current.open = false;
    summary.current?.focus();
  };
  return <details ref={menu} className="sm-menu" onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
  }} onKeyDown={event => {
    if (event.key !== "Escape" || !event.currentTarget.open) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }}>
    <summary ref={summary}>{label} <span aria-hidden="true">▾</span></summary>
    <div className="sm-menu-items">{children(action => { close(); action(); })}</div>
  </details>;
}

export function GameHeader({ snapshot, actions, onHelp, onTeacher, showModelProgress = true }: {
  snapshot: GameSnapshot;
  actions: HeaderActions;
  onHelp: () => void;
  onTeacher: (action: TeacherAction) => void;
  showModelProgress?: boolean;
}) {
  const { puzzle } = snapshot;
  const index = puzzle?.index;
  const level = puzzle?.level === undefined ? puzzle?.levelName : `Level ${puzzle.level}`;
  const position = !puzzle || index == null ? puzzle?.label ?? "Loading problem…" :
    `${level ? `${level} · ` : "Problem "}${(puzzle.levelPosition?.index ?? index) + 1} / ${puzzle.levelPosition?.total ?? puzzle.total}`;
  const percent = downloadPercent(snapshot.modelProgress);
  const preparing = snapshot.modelProgress?.finished;
  return <header className="sm-header">
    <div className="sm-brand"><span className="sm-mark" aria-hidden="true">CD</span><h1>Spectrum Match</h1></div>
    <span className="sm-divider" aria-hidden="true" />
    <nav className="sm-stepper" aria-label="Problems">
      <button type="button" aria-label="Previous problem" disabled={!puzzle || index === 0}
        onClick={() => void actions.previous()}>‹</button>
      <div className="sm-stepper-display">
        <span className="sm-stepper-position" title={puzzle?.levelName} aria-live="polite">{position}</span>
        {puzzle?.formulaHint && <span className="sm-formula" title="Molecular formula hint">{puzzle.formulaHint}</span>}
      </div>
      <button type="button" aria-label="Next problem" disabled={!puzzle || index === puzzle.total - 1}
        onClick={() => void actions.next()}>›</button>
    </nav>
    <div className="sm-scoreboard" aria-label="Score and moves">
      <span className="sm-score" aria-label={snapshot.score ? `Score ${snapshot.score.score} out of 100` : "No score yet"}>
        {snapshot.score?.score ?? "—"} / 100
      </span>
      <span className="sm-moves">{snapshot.moves} {snapshot.moves === 1 ? "move" : "moves"}</span>
    </div>
    <div className="sm-legend" aria-label="Spectrum legend">
      <span className="sm-target">Target</span>
      <span className="sm-predicted">Predicted</span>
      {puzzle?.kind !== "measured" && <span className="sm-conditions"
        title="Reference display conditions. Simulated splitting uses 400 MHz.">400 MHz · CDCl₃</span>}
    </div>
    <div className="sm-header-actions">
      {showModelProgress && snapshot.modelLoadState === "loading" &&
        <span className="sm-model-chip" title={preparing ? "Preparing the NMR model" : "Downloading the NMR model"}>
          {preparing ? "Preparing model…" : percent === undefined ? "Loading model…" : `Model ${percent}%`}
          {!preparing && <progress className="sm-sr-only" max={100} value={percent}
            aria-label="NMR model download" aria-valuenow={percent} />}
        </span>}
      <button type="button" onClick={event => { event.currentTarget.focus(); onHelp(); }}>How to play</button>
      <Menu label="Teacher">{select => <>
        <button type="button" onClick={() => select(() => onTeacher("make"))}>Make a puzzle code from my drawing</button>
        <button type="button" onClick={() => select(() => onTeacher("load"))}>Load a puzzle code or peak list</button>
        <button type="button" disabled={!puzzle || snapshot.givenUp}
          onClick={() => select(() => onTeacher("giveUp"))}>Give up</button>
        <button type="button" onClick={() => select(() => onTeacher("reset"))}>Reset progress</button>
      </>}</Menu>
    </div>
  </header>;
}
