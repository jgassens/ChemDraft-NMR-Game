/**
 * Mark Elliott's fragment canvas from v7 around the molecules, in two layers either side of ChemDraft's
 * drawing of the clusters (moleculeLayer.ts):
 * - below it (renderFragmentCanvas): the laboratory grid, the build zone (a soft dashed panel labelled
 *   'Build here' around the primary cluster, while other cards are left to join to it), one container box
 *   per connected cluster (indigo for the primary cluster) and, in Break a Bond mode, the rose glow along each joined bond;
 * - above it (renderFragmentOverlay): his red circled '*' badge on every open valence (blue when
 *   selected, a halo on hover) and, in Break a Bond mode, the scissors on each joined bond.
 * The grid covers the whole workspace, as on his page; everything else is in fragment-world coordinates,
 * drawn through the viewport (`frame`: where the viewport is on the workspace and how far it is scrolled)
 * and clipped to it, so it moves with the world when the player scrolls or drags it.
 */
import { type Box, type FragmentAssembly, type JoinedBondRef, type PortRef, SCISSORS_RADIUS } from "./assembly";
import { prepareCanvas } from "./canvasSetup";
import type { Point } from "./molecule";

/** The viewport's box on the canvas, and the world point at its top-left corner. */
export interface ViewportFrame {
  viewport: Box;
  scroll: Point;
}

export interface FragmentCanvasState {
  selectedPort: PortRef | null;
  hoverPort: PortRef | null;
  breakBondMode: boolean;
  hoverJoinedBond: JoinedBondRef | null;
}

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

  const clusters = assembly.clusters();
  drawBuildZone(ctx, assembly, clusters);

  // One container box per connected cluster (joined pieces read as one fragment)
  for (const cluster of clusters) {
    // The card holds every atom and every atom label with room to spare (assembly.containerBox).
    const box = assembly.cardBox(cluster);
    const isPrimary = assembly.isAnchored(cluster);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(box.minX, box.minY, box.maxX - box.minX, box.maxY - box.minY, 18 * assembly.scale);
    if (isPrimary) {
      ctx.fillStyle = "rgba(238, 242, 255, 0.72)";
      ctx.strokeStyle = "#818cf8";
      ctx.lineWidth = 1.8;
    } else {
      ctx.fillStyle = "rgba(255, 255, 255, 0.86)";
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = 1.4;
    }
    ctx.fill();
    ctx.stroke();
    ctx.restore();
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

/** How far the build zone reaches beyond the primary card at full size, CSS pixels (inside fragmentDeal's PRIMARY_MARGIN). */
const BUILD_ZONE_PAD = 14;

/**
 * The build zone: a soft indigo panel, dashed at its edge, a little larger than the primary cluster's card
 * and following it as it grows or moves, with 'Build here' above it. Drawn only while some other cluster is
 * left to join (none once everything is one molecule), under every card; it is paint only, so it takes no
 * part in hit-testing.
 */
function drawBuildZone(ctx: CanvasRenderingContext2D, assembly: FragmentAssembly, clusters: readonly Set<number>[]): void {
  if (clusters.length < 2) return;
  const primary = clusters.find(cluster => assembly.isAnchored(cluster));
  if (!primary) return;
  const card = assembly.cardBox(primary);
  const scale = assembly.scale;
  const pad = Math.max(6, BUILD_ZONE_PAD * scale);
  const zone = { minX: card.minX - pad, minY: card.minY - pad, maxX: card.maxX + pad, maxY: card.maxY + pad };
  const radius = 18 * scale + pad;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(zone.minX, zone.minY, zone.maxX - zone.minX, zone.maxY - zone.minY, radius);
  ctx.fillStyle = "rgba(224, 231, 255, 0.55)";
  ctx.fill();
  ctx.setLineDash([6, 5]);
  ctx.strokeStyle = "rgba(129, 140, 248, 0.85)";
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = "#6366f1";
  ctx.font = `600 ${Math.max(9, 12 * scale).toFixed(1)}px 'Inter', sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "bottom";
  ctx.fillText("Build here", zone.minX + Math.min(radius, (zone.maxX - zone.minX) / 4), zone.minY - 3);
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
