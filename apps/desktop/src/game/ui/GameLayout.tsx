import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ChemDraftDocument, DocumentHistory, MoleculeObject } from "@chemdraft/chem-core";
import { useGame } from "../useGame";
import type { GameController } from "../GameController";
import type { EditorNotice } from "../gameNotice";
import { markEditorBridge, type AppendDrawingResult, type AppendDrawingSource, type DrawingViewRequest } from "../mark/editorBridge";
import { Celebration } from "./Celebration";
import { GameDialog, HowToPlay, LoadingCard } from "./GameDialog";
import { GameHeader, type TeacherAction } from "./GameHeader";
import { SpectrumDock } from "./SpectrumDock";

type Dialog = Exclude<TeacherAction, "reset"> | "help";
type TeacherCode = Awaited<ReturnType<GameController["makePuzzleCodeFromDrawing"]>>;

function LoadPuzzle({ error, onLoad, onClose }: {
  error?: string;
  onLoad: (text: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [submitted, setSubmitted] = useState(false);
  return <GameDialog title="Load a puzzle code or peak list" onDismiss={busy ? undefined : onClose}>
    <form onSubmit={async event => {
      event.preventDefault();
      setSubmitted(true);
      setBusy(true);
      if (await onLoad(text)) onClose();
      else setBusy(false);
    }}>
      <label>Paste your code or list
        <textarea data-initial-focus value={text} onChange={event => setText(event.target.value)} rows={5} readOnly={busy}
          placeholder={"Example peak: 1.25, t, 3, 7.1"} />
      </label>
      {submitted && error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className="sm-primary" disabled={busy}>{busy ? "Loading…" : "Load"}</button>
      </footer>
    </form>
  </GameDialog>;
}

interface GameLayoutProps {
  document: ChemDraftDocument;
  /**
   * The document as committed: `document` without a label still being typed (an open inline draft), which
   * NMR Match reads and scores only once it is committed. Left out, `document`.
   */
  committedDocument?: ChemDraftDocument;
  tabId: string;
  onDockReady: () => void;
  clearDrawing: () => ChemDraftDocument;
  /** NMR Match's new problem: clearDrawing on a fresh history (no undo back into the previous problem). */
  newDrawing?: () => ChemDraftDocument;
  focusDrawing?: () => void;
  pane?: HTMLElement | null;
  /** A refusal from the drawing editor, whose own status row the game hides. */
  editorNotice?: EditorNotice;
  /** NMR Match's Fragments -> Draw carry: the active page replaced by the molecule as one undoable edit. */
  replaceDrawing?: (molecule: MoleculeObject, undoLabel: string) => boolean;
  /** The problem-set builder's imports: molecules added beside the drawing as one undoable edit. */
  appendDrawing?: (source: AppendDrawingSource, undoLabel: string) => AppendDrawingResult;
  /** The problem-set builder's multi-touch guard: the drawing and its history now, and a return to them. */
  captureDrawing?: () => DocumentHistory;
  restoreDrawing?: (history: DocumentHistory) => void;
  /** Runs `listener` before every write to the drawing or step through its history, until unsubscribed. */
  watchDrawingWrites?: (listener: () => void) => () => void;
  drawingViewScale?: () => number;
  placeDrawingView?: (request: DrawingViewRequest) => void;
  initialViewPending?: () => boolean;
  placeInitialDrawingView?: () => void;
}

/**
 * The game's layout around MainWindow. On the classic page it is the classic game (header, spectrum
 * dock, dialogs); on NMR Match's page (markEditorBridge.hosted) Mark's page is the layout, so this only
 * hands it what MainWindow passes here (MarkEditorEndpoint).
 */
export function GameLayout(props: GameLayoutProps) {
  return markEditorBridge.hosted ? <MarkEditorEndpoint {...props} /> : <ClassicGameLayout {...props} />;
}

/**
 * NMR Match's Draw mode: publish MainWindow's document and game actions to Mark's page, and render
 * nothing. MainWindow owns the starting view; the dock-ready callback lets it place it after this
 * endpoint has published.
 */
function MarkEditorEndpoint({ document, committedDocument, onDockReady, clearDrawing, newDrawing, editorNotice, replaceDrawing, appendDrawing, captureDrawing, restoreDrawing, watchDrawingWrites, drawingViewScale, placeDrawingView, initialViewPending, placeInitialDrawingView }: GameLayoutProps) {
  // Mark's page reads and scores committed edits only: a label being typed reaches it once committed.
  const published = committedDocument ?? document;
  const startProblem = newDrawing ?? clearDrawing;
  useLayoutEffect(() => {
    markEditorBridge.publishEditor({ document: published, newDrawing: startProblem, editorNotice, replaceDrawing, appendDrawing, captureDrawing, restoreDrawing, watchDrawingWrites, drawingViewScale, placeDrawingView, initialViewPending, placeInitialDrawingView });
  }, [published, startProblem, editorNotice, replaceDrawing, appendDrawing, captureDrawing, restoreDrawing, watchDrawingWrites, drawingViewScale, placeDrawingView, initialViewPending, placeInitialDrawingView]);
  useLayoutEffect(() => () => markEditorBridge.publishEditor(undefined), []);
  const onDockReadyRef = useRef(onDockReady);
  onDockReadyRef.current = onDockReady;
  useEffect(() => onDockReadyRef.current(), []);
  return null;
}

function ClassicGameLayout({ document, tabId, onDockReady, clearDrawing, focusDrawing, pane, editorNotice }: GameLayoutProps) {
  const { snapshot, actions } = useGame(document, tabId, clearDrawing);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [code, setCode] = useState<TeacherCode | undefined>();
  const codeRequest = useRef(0);
  const [round, setRound] = useState(0);
  const [loadingDismissed, setLoadingDismissed] = useState(false);
  const modelLoading = snapshot.modelLoadState === "loading" || snapshot.modelLoadState === "idle";
  const puzzleReady = snapshot.puzzle !== null || snapshot.errors.puzzle !== undefined;
  const ready = !modelLoading && puzzleReady;
  const showLoading = !loadingDismissed && !ready;
  useEffect(() => { if (ready) setLoadingDismissed(true); }, [ready]);
  const activeDialog = showLoading ? null : snapshot.showIntro ? "help" : dialog;
  const closeDialog = () => setDialog(null);
  const resetRound = async () => {
    if (await actions.resetProgress()) {
      setRound(value => value + 1);
      closeDialog();
    }
  };

  const onTeacher = (item: TeacherAction) => {
    if (item === "reset") {
      void resetRound();
      return;
    }
    setDialog(item);
    if (item === "giveUp") actions.giveUp();
    if (item === "make") {
      const request = ++codeRequest.current;
      setCode(undefined);
      void actions.makePuzzleCodeFromDrawing().then(result => {
        if (request === codeRequest.current) setCode(result);
      });
    }
  };

  const paneContents = <>
    <div className="sm-workspace-hint">
      <p>Click with the bond tool to start · Drag from an atom to add a bond</p>
      {/* Always present, so assistive technology announces each refusal as it arrives. */}
      <p className="sm-editor-notice" role="status" aria-live="polite">
        {editorNotice && <span key={editorNotice.id}>{editorNotice.message}</span>}
      </p>
      {snapshot.modelLoadState === "unavailable" && <>
        <span role="status">Model unavailable, using lookup tables</span>
        <button type="button" onClick={() => { actions.retryModel(); focusDrawing?.(); }}>Retry</button>
      </>}
    </div>
    <SpectrumDock snapshot={snapshot} onReady={onDockReady} />
    <Celebration key={round} snapshot={snapshot} onNext={() => void actions.next()} onReplay={() => void resetRound()} />
  </>;

  return <>
    <GameHeader snapshot={snapshot} actions={actions}
      onHelp={() => setDialog("help")}
      showModelProgress={!showLoading}
      onTeacher={onTeacher} />
    {pane === undefined ? paneContents : pane && createPortal(paneContents, pane)}
    {showLoading && <LoadingCard stage={modelLoading ? "model" : "puzzle"} progress={snapshot.modelProgress}
      onStart={() => setLoadingDismissed(true)} fallbackFocus={focusDrawing} />}
    {activeDialog === "help" && <HowToPlay onClose={() => { actions.dismissIntro(); closeDialog(); }} fallbackFocus={focusDrawing} />}
    {activeDialog === "load" && <LoadPuzzle error={snapshot.errors.puzzle} onLoad={actions.loadFromText} onClose={closeDialog} />}
    {activeDialog === "make" && <GameDialog title="Make a puzzle code" onDismiss={closeDialog}>
      {code === undefined && <p role="status">Making puzzle code…</p>}
      {code === null && <p role="alert">{snapshot.errors.teacher ?? "The drawing changed before the code was ready. Try again."}</p>}
      {code && <>
        <label>Puzzle code to share
          <textarea readOnly value={code.code} onFocus={event => event.currentTarget.select()} rows={5} />
        </label>
        {code.warnings.length > 0 && <p>{code.warnings.map(warning => warning.message).join(" · ")}</p>}
      </>}
      <footer><button type="button" data-initial-focus onClick={closeDialog}>Done</button></footer>
    </GameDialog>}
    {activeDialog === "giveUp" && <GameDialog title="Give up" onDismiss={closeDialog}>
      <p>{snapshot.puzzle?.formulaHint ? `Molecular formula: ${snapshot.puzzle.formulaHint}` : "This problem has no formula hint."}</p>
      <footer><button type="button" data-initial-focus onClick={closeDialog}>Done</button></footer>
    </GameDialog>}
  </>;
}
