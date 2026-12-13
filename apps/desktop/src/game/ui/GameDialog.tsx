import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import type { ModelDownloadProgress } from "@nmr-game/core/predictor";
import { markEditorBridge } from "../mark/editorBridge";
import "./game.css";

export function GameDialog({ title, children, onDismiss, fallbackFocus }: {
  title: string;
  children: ReactNode;
  onDismiss?: () => void;
  fallbackFocus?: () => void;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const previous = dialog.ownerDocument.activeElement;
    dialog.showModal();
    (dialog.querySelector<HTMLElement>("[data-initial-focus]:not(:disabled)") ?? dialog).focus();
    return () => {
      if (dialog.open) dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected && previous !== dialog.ownerDocument.body) {
        previous.focus({ preventScroll: true });
      } else fallbackFocus?.();
    };
  }, [fallbackFocus]);

  return <dialog ref={ref} className="sm-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}
    onCancel={event => {
      event.preventDefault();
      onDismiss?.();
    }}
    onKeyDown={event => {
      if (event.key === "Escape") {
        event.stopPropagation();
        // Let the native cancel event handle dismissal.
        return;
      }
      if (event.key !== "Tab") return;
      const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
        "button:not(:disabled), textarea:not(:disabled)"
      ));
      const index = controls.indexOf(event.currentTarget.ownerDocument.activeElement as HTMLElement);
      if (index < 0 || (event.shiftKey ? index === 0 : index === controls.length - 1)) {
        event.preventDefault();
        (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
      }
      event.stopPropagation();
    }}>
    <h2 id={titleId}>{title}</h2>
    {children}
  </dialog>;
}

export function HowToPlay({ onClose, fallbackFocus }: { onClose: () => void; fallbackFocus?: () => void }) {
  return <GameDialog title="How to play" onDismiss={onClose} fallbackFocus={fallbackFocus}>
    <ol>
      <li>Draw one molecule with the drawing toolbar. Hover over an atom and type its element symbol to change it.</li>
      <li>Compare its predicted spectrum with the target. Edit your drawing to bring the peaks closer together.</li>
      <li>Match the structure to solve a puzzle. For a measured peak list, the score measures how closely the peaks agree.</li>
    </ol>
    <p>Splitting and coupling values in predicted spectra are first-order estimates.</p>
    <footer><button type="button" className="sm-primary" data-initial-focus onClick={onClose}>Got it</button></footer>
  </GameDialog>;
}

export function downloadPercent(progress?: ModelDownloadProgress): number | undefined {
  return progress?.totalBytes ? Math.min(100, Math.round(100 * progress.downloadedBytes / progress.totalBytes)) : undefined;
}

export function LoadingCard({ stage, progress, onStart, fallbackFocus }: {
  stage: "tools" | "model" | "puzzle";
  progress?: ModelDownloadProgress;
  onStart?: () => void;
  fallbackFocus?: () => void;
}) {
  // NMR Match's page has its own splash screen; MainWindow shows this card while it loads the game layout.
  if (markEditorBridge.hosted) return null;
  const downloading = stage === "model" && !progress?.finished;
  const value = downloadPercent(progress);
  const progressText = progress?.totalBytes
    ? `Downloading the NMR model, ${(progress.downloadedBytes / 1e6).toFixed(1)} of ${Math.round(progress.totalBytes / 1e6)} MB`
    : "Downloading the NMR model…";
  const message = {
    tools: "Loading the drawing tools…",
    model: downloading ? progressText : "Preparing the NMR model…",
    puzzle: "Preparing the first puzzle…"
  }[stage];
  return <GameDialog title="Spectrum Match" onDismiss={onStart} fallbackFocus={fallbackFocus}>
    <p role="status">{message}</p>
    {downloading && <progress className="sm-download-progress" max={100} value={value}
      aria-label="NMR model download" aria-valuenow={value} />}
    <footer>
      <button type="button" className="sm-primary" data-initial-focus disabled={!onStart}
        onClick={onStart}>Start drawing</button>
    </footer>
  </GameDialog>;
}
