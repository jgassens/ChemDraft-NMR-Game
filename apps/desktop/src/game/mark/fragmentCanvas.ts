/**
 * Mark Elliott's fragment canvas from v7 around the molecules, in two layers either side of ChemDraft's
 * drawing of the clusters (moleculeLayer.ts):
 * - below it (renderFragmentCanvas): the laboratory grid, the build zone (a soft dashed panel labelled
 *   'Build here' around the primary cluster, while the problem is not matched and other cards are left), one
 *   container box
 *   per connected cluster (indigo for the primary cluster) and, in Break a Bond mode, the rose glow along each joined bond;
 * - above it (renderFragmentOverlay): his red circled '*' badge on every open valence (blue when
 *   selected, a halo on hover) and, in Break a Bond mode, the scissors on each joined bond.
 * The grid covers the whole workspace, as on his page; everything else is in fragment-world coordinates,
 * drawn through the viewport (`frame`: where the viewport is on the workspace and how far it is scrolled)
 * and clipped to it, so it moves with the world when the player scrolls or drags it.
 */
import { type Box, type FragmentAssembly, type JoinedBondRef, type PortRef, SCISSORS_RADIUS } from "./assembly";
import { prepareCanvas } from "./canvasSetup";
import { BUILD_ZONE_LABEL_GAP, buildZoneLabelSize, buildZonePad } from "./fragmentDeal";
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
  /** The current problem is matched (app.ts): the build zone is not drawn. */
  matched: boolean;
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
  // The part of the world the viewport's client area shows, inside any scrollbars.
  const visible = {
    minX: scroll.x, minY: scroll.y,
    maxX: scroll.x + (frame.clientWidth || viewport.maxX - viewport.minX),
    maxY: scroll.y + (frame.clientHeight || viewport.maxY - viewport.minY)
  };
  const zoneLabel = state.matched ? null : drawBuildZone(ctx, assembly, clusters, visible);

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
  // The zone's label over the cards, so a label that had to go inside the panel is not hidden by the card.
  if (zoneLabel) {
    ctx.save();
    ctx.fillStyle = "#6366f1";
    ctx.font = zoneLabel.font;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(BUILD_ZONE_LABEL, zoneLabel.x, zoneLabel.y);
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

export const BUILD_ZONE_LABEL = "Build here";
/**
 * The build zone's least padding, CSS pixels, once the player has moved anything: a card brought right up to the
 * primary card (or over it) leaves the panel this much, under the cards. A fresh deal caps the padding at half
 * the way to the nearest other card instead, however small that is.
 */
const MIN_ZONE_PAD = 2;
/** The zone's dashed edge, CSS pixels: the panel stays this far inside the visible viewport. */
const ZONE_LINE_WIDTH = 1.4;

const boxesOverlap = (a: Box, b: Box) => a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
const within = (a: Box, b: Box) => a.minX >= b.minX && a.minY >= b.minY && a.maxX <= b.maxX && a.maxY <= b.maxY;
/** How far apart two boxes are: the largest padding either can take without reaching the other (negative when they overlap). */
const clearance = (a: Box, b: Box) => Math.max(b.minX - a.maxX, a.minX - b.maxX, b.minY - a.maxY, a.minY - b.maxY);

/**
 * The build zone's panel, in world coordinates, with what its label and padding were worked out from; null when
 * there is none to draw (no other cluster left, no anchored cluster, no room for any padding). The page's click
 * notice (app.ts placeClickNotice) reads it too, to stay off the panel.
 */
function buildZoneGeometry(assembly: FragmentAssembly, clusters: readonly Set<number>[], visible: Box):
  { zone: Box; card: Box; others: Box[]; pad: number } | null {
  if (clusters.length < 2) return null;
  const primary = clusters.find(cluster => assembly.isAnchored(cluster));
  if (!primary) return null;
  const card = assembly.cardBox(primary);
  const others = clusters.filter(cluster => cluster !== primary).map(cluster => assembly.cardBox(cluster));
  const scale = assembly.scale;
  const room = Math.min(...others.map(other => clearance(card, other) / 2));
  const pad = Math.min(buildZonePad(scale), assembly.untouched ? room : Math.max(MIN_ZONE_PAD, room));
  if (!(pad > 0)) return null;
  // Clamped into the visible part of the world, but never into the card.
  const edge = ZONE_LINE_WIDTH / 2;
  const zone = {
    minX: Math.max(card.minX - pad, Math.min(card.minX, visible.minX + edge)),
    minY: Math.max(card.minY - pad, Math.min(card.minY, visible.minY + edge)),
    maxX: Math.min(card.maxX + pad, Math.max(card.maxX, visible.maxX - edge)),
    maxY: Math.min(card.maxY + pad, Math.max(card.maxY, visible.maxY - edge))
  };
  return { zone, card, others, pad };
}

/** The build zone's panel as drawn through `visible` (the part of the world seen), or null (see buildZoneGeometry). */
export function buildZoneBox(assembly: FragmentAssembly, clusters: readonly Set<number>[], visible: Box): Box | null {
  return buildZoneGeometry(assembly, clusters, visible)?.zone ?? null;
}

/**
 * The build zone: a soft indigo panel, dashed at its edge, a little larger than the primary cluster's card
 * and following it as it grows or moves, with 'Build here' above it. The caller draws it only while the problem
 * is not matched; here it is drawn whenever some other cluster is left (none once everything is one molecule),
 * whether or not the primary cluster has an open valence left, under every card; it is paint only, so it takes
 * no part in hit-testing. Its padding (fragmentDeal.ts buildZonePad) reaches no further than half the way to
 * the nearest other card, but once the player has moved anything never less than MIN_ZONE_PAD, so the panel
 * stays while a card is brought over to attach. The panel stays inside the `visible` part of the world unless
 * the card itself runs past it, and the label goes above the panel, else below it, else inside the panel's top
 * (moved into view), wherever it is seen whole and clear of every card, the primary's included, else not at all; it is returned
 * (world coordinates, top-left) for the caller to draw over the cards.
 */
function drawBuildZone(ctx: CanvasRenderingContext2D, assembly: FragmentAssembly, clusters: readonly Set<number>[],
  visible: Box): { x: number; y: number; font: string } | null {
  const geometry = buildZoneGeometry(assembly, clusters, visible);
  if (!geometry) return null;
  const { zone, card, others, pad } = geometry;
  const scale = assembly.scale;
  const radius = 18 * scale + pad;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(zone.minX, zone.minY, zone.maxX - zone.minX, zone.maxY - zone.minY, radius);
  ctx.fillStyle = "rgba(224, 231, 255, 0.55)";
  ctx.fill();
  ctx.setLineDash([6, 5]);
  ctx.strokeStyle = "rgba(129, 140, 248, 0.85)";
  ctx.lineWidth = ZONE_LINE_WIDTH;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
  // No label for a zone scrolled out of view.
  if (!boxesOverlap(zone, visible)) return null;

  const size = buildZoneLabelSize(scale);
  const font = `600 ${size.toFixed(1)}px 'Inter', sans-serif`;
  ctx.save();
  ctx.font = font;
  const width = ctx.measureText(BUILD_ZONE_LABEL).width;
  ctx.restore();
  const inset = 2;
  const x = Math.max(visible.minX + inset, Math.min(zone.minX + Math.min(radius, (zone.maxX - zone.minX) / 4), visible.maxX - inset - width));
  const at = (y: number): Box => ({ minX: x, minY: y, maxX: x + width, maxY: y + size });
  // Never over a card, the primary's own included (a short panel's inside would put it on the structure).
  const clear = (box: Box) => within(box, visible) && !boxesOverlap(box, card) && !others.some(other => boxesOverlap(box, other));
  const above = at(zone.minY - BUILD_ZONE_LABEL_GAP - size);
  const below = at(zone.maxY + BUILD_ZONE_LABEL_GAP);
  // Inside the panel's top, moved up into view should the panel's top be below it.
  const insideY = Math.max(zone.minY, visible.minY) + Math.min(BUILD_ZONE_LABEL_GAP, Math.max(0, zone.maxY - zone.minY - size) / 2);
  const inside = at(Math.max(visible.minY + inset, Math.min(insideY, visible.maxY - inset - size)));
  const placed = [above, below, inside].find(clear);
  return placed ? { x, y: placed.minY, font } : null;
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
