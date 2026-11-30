import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { GameSnapshot } from "../gameSnapshot";

const MOTION_PREFERENCE = "(prefers-reduced-motion: reduce)";
export const NEXT_DELAY_MS = 1500;
export const CONFETTI_MS = 2800;
/** Pieces stay fully opaque this long, then fade out by CONFETTI_MS. */
const CONFETTI_FADE_START_MS = 1500;
const CONFETTI_COLORS = ["#10b981", "#3b82f6", "#6366f1", "#f59e0b", "#ec4899", "#14b8a6"];

function motionQuery() { return window.matchMedia?.(MOTION_PREFERENCE); }
function prefersReducedMotion() { return motionQuery()?.matches ?? false; }
function subscribeToMotion(listener: () => void) {
  const query = motionQuery();
  query?.addEventListener("change", listener);
  return () => query?.removeEventListener("change", listener);
}

/** One burst from behind the card: pieces fly outward, slow in the air, fall, spin and fade. */
function Confetti() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const pieces = Array.from({ length: 96 }, (_, i) => {
      const heading = Math.random() * Math.PI * 2;
      const speed = 180 + Math.random() * 520;
      return {
        vx: Math.cos(heading) * speed,
        vy: Math.sin(heading) * speed - 150,
        length: 5 + Math.random() * 5,
        angle: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 14,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length]
      };
    });
    const gravity = 800;
    const drag = 1.1;
    const start = performance.now();
    let frame: number;
    const draw = (now: number) => {
      const elapsed = now - start;
      const seconds = elapsed / 1000;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const ratio = window.devicePixelRatio || 1;
      const pixelsWide = Math.round(width * ratio);
      const pixelsHigh = Math.round(height * ratio);
      if (canvas.width !== pixelsWide || canvas.height !== pixelsHigh) {
        canvas.width = pixelsWide;
        canvas.height = pixelsHigh;
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      if (elapsed >= CONFETTI_MS) return;
      // Closed form of motion with linear drag, so the burst looks the same at any frame rate.
      const slowed = (1 - Math.exp(-drag * seconds)) / drag;
      const fall = gravity / drag * (seconds - slowed);
      context.globalAlpha = Math.min(1, Math.max(0, (CONFETTI_MS - elapsed) / (CONFETTI_MS - CONFETTI_FADE_START_MS)));
      const originX = width / 2;
      const originY = height / 3;
      for (const piece of pieces) {
        context.save();
        context.translate(originX + piece.vx * slowed, originY + piece.vy * slowed + fall);
        context.rotate(piece.angle + piece.spin * seconds);
        context.fillStyle = piece.color;
        context.fillRect(-piece.length / 2, -piece.length / 4, piece.length, piece.length / 2);
        context.restore();
      }
      context.globalAlpha = 1;
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);
  return <canvas className="sm-confetti" ref={ref} aria-hidden="true" />;
}

function CheckMark() {
  return <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2.5"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="4.5 12.5 9.5 17.5 19.5 6.5" />
  </svg>;
}

/**
 * The solved card. `celebrate` plays the entrance, the shimmer and the confetti and holds the next
 * action back briefly; without it the card is shown at rest with its action ready.
 */
function SolvedCard({ name, moves, nextLabel, onNext, celebrate }: {
  name?: string;
  moves: number;
  nextLabel: string;
  onNext: () => void;
  celebrate: boolean;
}) {
  const reducedMotion = useSyncExternalStore(subscribeToMotion, prefersReducedMotion, () => false);
  const [nextVisible, setNextVisible] = useState(!celebrate);
  const [confettiVisible, setConfettiVisible] = useState(celebrate);
  useEffect(() => {
    if (!celebrate) return;
    const next = setTimeout(() => setNextVisible(true), NEXT_DELAY_MS);
    const confetti = setTimeout(() => setConfettiVisible(false), CONFETTI_MS);
    return () => { clearTimeout(next); clearTimeout(confetti); };
  }, [celebrate]);
  const animated = celebrate && !reducedMotion;

  return <div className="sm-celebration">
    {animated && confettiVisible && <Confetti />}
    <section className={`sm-solved-card${animated ? " sm-solved-enter" : ""}`} aria-label="Puzzle solved">
      <div role="status">
        <span className="sm-check" aria-hidden="true"><CheckMark /></span>
        <h2>Congratulations!</h2>
        <p>{name || `Spectrum matched in ${moves} ${moves === 1 ? "move" : "moves"}`}</p>
      </div>
      {nextVisible && <div className="sm-solved-next">
        <button type="button" className="sm-primary" onClick={onNext}>{nextLabel}</button>
      </div>}
    </section>
  </div>;
}

/**
 * Shown whenever the current puzzle is solved. The confetti and entrance play the first time each
 * puzzle is solved in a round; if the drawing stops verifying (an edit, or a rescore after the
 * predictor changes) and verifies again, the card comes back at rest with its action ready.
 */
export function Celebration({ snapshot, onNext, onReplay }: {
  snapshot: GameSnapshot;
  onNext: () => void;
  onReplay: () => void;
}) {
  const { puzzle, solved } = snapshot;
  const key = puzzle && (puzzle.id ?? (puzzle.index == null ? puzzle.label : `starter-${puzzle.index}`));
  const showing = Boolean(key && solved);
  const [celebrated, setCelebrated] = useState<ReadonlySet<string>>(() => new Set());
  // The puzzle whose current solved spell is celebrating; cleared when that spell ends.
  const [celebrating, setCelebrating] = useState<string | null>(null);
  if (showing && key && !celebrated.has(key)) {
    setCelebrated(new Set(celebrated).add(key));
    setCelebrating(key);
  } else if (celebrating !== null && (!showing || celebrating !== key)) {
    setCelebrating(null);
  }
  if (!puzzle || !key || !showing) return null;
  const finalProblem = puzzle.index === puzzle.total - 1;
  const nextLabel = finalProblem ? "Play again" : puzzle.endsLevel ? "Next level →" : "Next Problem →";
  const celebrate = celebrating === key;
  return <SolvedCard key={`${key}:${celebrate ? "celebrate" : "rest"}`} name={puzzle.name}
    moves={snapshot.solvedInMoves ?? snapshot.moves} celebrate={celebrate}
    nextLabel={nextLabel} onNext={finalProblem ? onReplay : onNext} />;
}
