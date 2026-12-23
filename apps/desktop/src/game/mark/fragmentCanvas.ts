/**
 * Mark Elliott's fragment canvas from v7 around the molecules, in two layers either side of ChemDraft's
 * drawing of the clusters (moleculeLayer.ts):
 * - below it (renderFragmentCanvas): the laboratory grid, in build mode the build area's panel and the two
 *   titles with the line under the build area's (buildArea.ts), one container box per connected cluster, the
 *   suggested-start border and pill while nothing is joined (never in build mode), and, in Break a Bond mode,
 *   the rose glow along each joined bond;
 * - above it (renderFragmentOverlay): his red circled '*' badge on every open valence (blue when
 *   selected, a halo on hover) and, in Break a Bond mode, the scissors on each joined bond.
 * The grid covers the whole workspace, as on his page; everything else is in fragment-world coordinates,
 * drawn through the viewport (`frame`: where the viewport is on the workspace and how far it is scrolled)
 * and clipped to it, so it moves with the world when the player scrolls or drags it.
 */
import { type Box, type FragmentAssembly, type JoinedBondRef, type PortRef, SCISSORS_RADIUS } from "./assembly";
import { BUILD_AREA_TITLE, buildAreaLine, type BuildZones, TRAY_TITLE } from "./buildArea";
import { prepareCanvas } from "./canvasSetup";
import type { Point } from "./molecule";


/** The viewport's box on the canvas, and the world point at its top-left corner. */
export interface ViewportFrame {
  viewport: Box;
  /** The viewport's client area, inside any scrollbars; its layout box when either is 0 (jsdom). */
  clientWidth?: number;
  clientHeight?: number;
  scroll: Point;
}

export interface FragmentCanvasState {
  selectedPort: PortRef | null;
  hoverPort: PortRef | null;
  breakBondMode: boolean;
  hoverJoinedBond: JoinedBondRef | null;
  problemSolved?: boolean;
  /**
   * Build mode: whether the build piece already is the answer. While nothing has scored it
   * (assembly.awaitingFirstAction) the line under the build area's title asks the player to tap it.
   */
  buildPieceIsAnswer?: boolean;
}

const SUGGESTED_START_INDIGO = "#4f46e5";
const SUGGESTED_START_TEXT = "Start here";
const SUGGESTED_START_FONT_SIZE = 11;
const SUGGESTED_START_PILL_HEIGHT = 16;
const BUILD_PANEL_FILL = "rgba(99, 102, 241, 0.07)";
const BUILD_PANEL_RADIUS = 14;
const TITLE_FONT = "700 12px 'Inter', sans-serif";
const LINE_FONT = "500 11px 'Inter', sans-serif";

const samePort = (a: PortRef | null, fragmentId: number, portId: string) => !!a && a.fragmentId === fragmentId && a.portId === portId;

function joinedBondSegments(assembly: FragmentAssembly, state: FragmentCanvasState) {
  return assembly.joinedBonds().flatMap(({ fragment, port, other, otherPort }) => {
    const a = assembly.atomPosition(port.hostAtomId);
    const b = assembly.atomPosition(otherPort.hostAtomId);
    if (!a || !b) return [];
    const hover = state.hoverJoinedBond;
    const isHoverBreak = state.breakBondMode && !!hover &&
      ((hover.fragAId === fragment.id && hover.portAId === port.id) || (hover.fragAId === other.id && hover.portAId === otherPort.id));
    return [{ a, b, isHoverBreak }];
  });
}

/**
 * The build area's panel (a light indigo tint inside a solid indigo outline) with its title at its top left and the
 * line under it, and the tray's title; each title in its own strip, which no card enters (assembly.ts).
 */
function paintBuildArea(ctx: CanvasRenderingContext2D, assembly: FragmentAssembly, zones: BuildZones, state: FragmentCanvasState): void {
  const { panel, trayTitle, buildTitle } = zones;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(panel.minX, panel.minY, panel.maxX - panel.minX, panel.maxY - panel.minY, BUILD_PANEL_RADIUS);
  ctx.fillStyle = BUILD_PANEL_FILL;
  ctx.fill();
  ctx.strokeStyle = SUGGESTED_START_INDIGO;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = TITLE_FONT;
  ctx.fillStyle = "#64748b";
  ctx.fillText(TRAY_TITLE, trayTitle.minX + 4, trayTitle.minY + 12, Math.max(0, trayTitle.maxX - trayTitle.minX - 8));
  const inside = Math.max(0, buildTitle.maxX - buildTitle.minX - 24);
  ctx.fillStyle = "#4338ca";
  ctx.fillText(BUILD_AREA_TITLE, buildTitle.minX + 12, buildTitle.minY + 13, inside);
  const line = buildAreaLine({
    pieceHasJoin: assembly.currentHasJoin(),
    pieceHasOpenValence: assembly.openValencesOnCurrent() > 0,
    answerWaiting: assembly.awaitingFirstAction && !!state.buildPieceIsAnswer
  });
  if (line) {
    ctx.font = LINE_FONT;
    ctx.fillStyle = "#475569";
    ctx.fillText(line, buildTitle.minX + 12, buildTitle.minY + 29, inside);
  }
  ctx.restore();
}

function paintSuggestedStartPill(
  ctx: CanvasRenderingContext2D, assembly: FragmentAssembly, box: Box, otherCards: readonly Box[], viewport: Box, scroll: Point
): void {
  const scale = assembly.scale;
  const fontSize = SUGGESTED_START_FONT_SIZE * scale;
  const height = SUGGESTED_START_PILL_HEIGHT * scale;
  const top = box.minY - height / 2;
  if (fontSize < 9) return;
  ctx.save();
  ctx.font = `700 ${fontSize}px 'Inter', sans-serif`;
  const width = ctx.measureText(SUGGESTED_START_TEXT).width + 12 * scale;
  const pill = { minX: (box.minX + box.maxX - width) / 2, minY: top, maxX: (box.minX + box.maxX + width) / 2, maxY: top + height };
  const visible = {
    minX: scroll.x,
    minY: scroll.y,
    maxX: scroll.x + viewport.maxX - viewport.minX,
    maxY: scroll.y + viewport.maxY - viewport.minY
  };
  if (pill.minX < visible.minX || pill.maxX > visible.maxX || pill.minY < visible.minY || pill.maxY > visible.maxY) {
    ctx.restore();
    return;
  }
  const overlapsAnotherCard = otherCards.some(other =>
    pill.minX < other.maxX && other.minX < pill.maxX && pill.minY < other.maxY && other.minY < pill.maxY);
  if (overlapsAnotherCard) {
    ctx.restore();
    return;
  }
  ctx.beginPath();
  ctx.roundRect(pill.minX, pill.minY, width, height, height / 2);
  ctx.fillStyle = SUGGESTED_START_INDIGO;
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(SUGGESTED_START_TEXT, (pill.minX + pill.maxX) / 2, pill.minY + height / 2);
  ctx.restore();
}

export function renderFragmentCanvas(canvas: HTMLCanvasElement, assembly: FragmentAssembly, state: FragmentCanvasState, frame: ViewportFrame): void {
  const prepared = prepareCanvas(canvas);
  if (!prepared) return;
  const { ctx, width, height } = prepared;

  // Subtle laboratory grid
  ctx.strokeStyle = "rgba(203, 213, 225, 0.35)";
  ctx.lineWidth = 1;
  const step = 28;
  for (let gx = 0; gx < width; gx += step) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, height);
    ctx.stroke();
  }
  for (let gy = 0; gy < height; gy += step) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(width, gy);
    ctx.stroke();
  }

  // The world, seen through the viewport.
  const { viewport, scroll } = frame;
  ctx.save();
  ctx.beginPath();
  ctx.rect(viewport.minX, viewport.minY, viewport.maxX - viewport.minX, viewport.maxY - viewport.minY);
  ctx.clip();
  ctx.translate(viewport.minX - scroll.x, viewport.minY - scroll.y);

  const zones = assembly.buildAreaZones();
  if (zones) paintBuildArea(ctx, assembly, zones, state);

  // One container box per connected cluster (joined pieces read as one fragment).
  const clusters = assembly.clusters();
  const suggestedStart = zones || state.problemSolved || assembly.hasJoinedBonds() ? null : assembly.suggestedStart;
  let suggestedBox: Box | null = null;
  for (const cluster of clusters) {
    // The card holds every atom and every atom label with room to spare (assembly.containerBox).
    const box = assembly.cardBox(cluster);
    const suggested = suggestedStart !== null && cluster.has(suggestedStart);
    if (suggested) suggestedBox = box;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(box.minX, box.minY, box.maxX - box.minX, box.maxY - box.minY, 18 * assembly.scale);
    ctx.fillStyle = "rgba(255, 255, 255, 0.86)";
    ctx.strokeStyle = suggested ? SUGGESTED_START_INDIGO : "#cbd5e1";
    ctx.lineWidth = suggested ? 2.4 : 1.4;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  // At most half the pill is above the card. The card's 16 px label padding and 28 px atom padding keep
  // the other half clear of its labels, atoms and open-valence badges at every scale.
  if (suggestedBox) {
    const otherCards = clusters.flatMap(cluster => suggestedStart !== null && cluster.has(suggestedStart) ? [] : [assembly.cardBox(cluster)]);
    paintSuggestedStartPill(ctx, assembly, suggestedBox, otherCards, viewport, scroll);
  }

  // Break a Bond: the glow along each joined bond, under ChemDraft's drawing of the bond
  if (state.breakBondMode) {
    // The glow is as wide as the scissors on it, at every scale.
    const glow = assembly.scissorsRadius / SCISSORS_RADIUS;
    for (const { a, b, isHoverBreak } of joinedBondSegments(assembly, state)) {
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = isHoverBreak ? "rgba(244, 63, 94, 0.5)" : "rgba(244, 63, 94, 0.25)";
      ctx.lineWidth = (isHoverBreak ? 14 : 10) * glow;
      ctx.lineCap = "round";
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** The overlay canvas covers the viewport exactly; `scroll` is the world point at its top-left corner. */
export function renderFragmentOverlay(canvas: HTMLCanvasElement, assembly: FragmentAssembly, state: FragmentCanvasState, scroll: Point): void {
  const prepared = prepareCanvas(canvas);
  if (!prepared) return;
  const { ctx } = prepared;
  ctx.translate(-scroll.x, -scroll.y);

  if (state.breakBondMode) {
    // The scissors at the world's scale (assembly.scissorsRadius), the same circle a click hits
    // (assembly.hitTestJoinedBond).
    const radius = assembly.scissorsRadius;
    const k = radius / SCISSORS_RADIUS;
    for (const { a, b, isHoverBreak } of joinedBondSegments(assembly, state)) {
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      ctx.beginPath();
      ctx.arc(mx, my, radius, 0, Math.PI * 2);
      ctx.fillStyle = isHoverBreak ? "#e11d48" : "#fff1f2";
      ctx.fill();
      ctx.strokeStyle = "#e11d48";
      ctx.lineWidth = 1.6 * k;
      ctx.stroke();
      ctx.fillStyle = isHoverBreak ? "#ffffff" : "#be123c";
      ctx.font = `700 ${(11 * k).toFixed(1)}px 'Inter', sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("✂", mx, my + 0.5 * k);
    }
  }

  // His badge (radius 11 px: assembly.badgeRadius) and its label.
  const scale = assembly.badgeRadius / 11;
  for (const fragment of assembly.fragments) {
    for (const port of fragment.ports) {
      if (port.connectedTo) continue;
      const pt = assembly.atomPosition(port.starAtomId);
      if (!pt) continue;
      const isSelected = samePort(state.selectedPort, fragment.id, port.id);
      const isHovered = samePort(state.hoverPort, fragment.id, port.id);
      ctx.save();
      if (isSelected || isHovered) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, (isSelected ? 17 : 15) * scale, 0, Math.PI * 2);
        ctx.fillStyle = isSelected ? "rgba(37, 99, 235, 0.22)" : "rgba(225, 29, 72, 0.18)";
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, assembly.badgeRadius, 0, Math.PI * 2);
      ctx.fillStyle = isSelected ? "#2563eb" : "#ffe4e6";
      ctx.fill();
      ctx.strokeStyle = isSelected ? "#1d4ed8" : "#e11d48";
      ctx.lineWidth = isSelected ? 2.4 : 1.8;
      ctx.stroke();
      ctx.fillStyle = isSelected ? "#ffffff" : "#be123c";
      ctx.font = `700 ${(14 * scale).toFixed(1)}px 'JetBrains Mono', monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("*", pt.x, pt.y + 1.5 * scale);
      ctx.restore();
    }
  }
}
