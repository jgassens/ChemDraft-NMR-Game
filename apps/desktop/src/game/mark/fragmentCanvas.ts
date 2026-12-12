/**
 * Mark Elliott's fragment canvas renderer from v7 (renderDrawCanvas, drawBondSegment,
 * drawFragmentStructure): the laboratory grid, one container box per connected cluster (indigo for the
 * primary cluster), joined bonds (with scissors in Break a Bond mode), fragment bonds, open valences as
 * '*' badges (dashed rose bonds), and atom labels with their hydrogens.
 */
import { CLUSTER_PAD, type FragmentAssembly, type JoinedBondRef, type PlacedFragment, type PortRef } from "./assembly";
import { ATOM_COLORS, type Point } from "./drawing";
import { OPEN_VALENCE } from "./fragments";

export interface FragmentCanvasState {
  selectedPort: PortRef | null;
  hoverPort: PortRef | null;
  breakBondMode: boolean;
  hoverJoinedBond: JoinedBondRef | null;
}

const samePort = (a: PortRef | null, fragmentId: number, portId: string) => !!a && a.fragmentId === fragmentId && a.portId === portId;

function drawBondSegment(ctx: CanvasRenderingContext2D, p1: Point, p2: Point, order: number, color: string): void {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  ctx.beginPath();
  if (order === 1) {
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
  } else if (order === 2) {
    const off = 3.4;
    ctx.moveTo(p1.x + nx * off, p1.y + ny * off);
    ctx.lineTo(p2.x + nx * off, p2.y + ny * off);
    ctx.moveTo(p1.x - nx * off, p1.y - ny * off);
    ctx.lineTo(p2.x - nx * off, p2.y - ny * off);
  } else {
    const off = 4.6;
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.moveTo(p1.x + nx * off, p1.y + ny * off);
    ctx.lineTo(p2.x + nx * off, p2.y + ny * off);
    ctx.moveTo(p1.x - nx * off, p1.y - ny * off);
    ctx.lineTo(p2.x - nx * off, p2.y - ny * off);
  }
  ctx.stroke();
  ctx.restore();
}

function drawFragmentStructure(
  ctx: CanvasRenderingContext2D, assembly: FragmentAssembly, frag: PlacedFragment, isInPrimary: boolean, state: FragmentCanvasState
): void {
  const worldAtoms = frag.atoms.map((_, idx) => assembly.worldPos(frag, idx));
  for (const b of frag.bonds) {
    const a1 = frag.atoms[b.a1];
    const a2 = frag.atoms[b.a2];
    if (a1.element === OPEN_VALENCE || a2.element === OPEN_VALENCE) {
      const starIdx = a1.element === OPEN_VALENCE ? b.a1 : b.a2;
      const port = frag.ports.find(p => p.starAtomIdx === starIdx);
      if (port && port.connectedTo) continue;
      ctx.save();
      ctx.setLineDash([4, 3]);
      drawBondSegment(ctx, worldAtoms[b.a1], worldAtoms[b.a2], b.order, "#e11d48");
      ctx.restore();
      continue;
    }
    drawBondSegment(ctx, worldAtoms[b.a1], worldAtoms[b.a2], b.order, "#1e293b");
  }

  // His labels count every bond, open valences included, so *C* reads CH2.
  const degrees = frag.atoms.map(() => 0);
  for (const b of frag.bonds) {
    degrees[b.a1]++;
    degrees[b.a2]++;
  }

  frag.atoms.forEach((a, idx) => {
    const pt = worldAtoms[idx];
    if (a.element === OPEN_VALENCE) {
      const port = frag.ports.find(p => p.starAtomIdx === idx);
      if (!port || port.connectedTo) return;
      const isSelected = samePort(state.selectedPort, frag.id, port.id);
      const isHovered = samePort(state.hoverPort, frag.id, port.id);
      ctx.save();
      if (isSelected || isHovered) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, isSelected ? 17 : 15, 0, Math.PI * 2);
        ctx.fillStyle = isSelected ? "rgba(37, 99, 235, 0.22)" : "rgba(225, 29, 72, 0.18)";
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 11, 0, Math.PI * 2);
      ctx.fillStyle = isSelected ? "#2563eb" : "#ffe4e6";
      ctx.fill();
      ctx.strokeStyle = isSelected ? "#1d4ed8" : "#e11d48";
      ctx.lineWidth = isSelected ? 2.4 : 1.8;
      ctx.stroke();
      ctx.fillStyle = isSelected ? "#ffffff" : "#be123c";
      ctx.font = "700 14px 'JetBrains Mono', monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("*", pt.x, pt.y + 1.5);
      ctx.restore();
      return;
    }

    const showLabel = a.element !== "C" || degrees[idx] <= 1 || Boolean(a.mass);
    if (showLabel) {
      const hCount = a.hCount;
      // An isotope label is written before the element as a superscript mass number, e.g. ¹³CH3.
      const isotope = a.mass ? superscriptDigits(a.mass) : "";
      const baseText = `${isotope}${hCount > 0 ? `${a.element}H` : a.element}`;
      const subText = hCount > 1 ? String(hCount) : "";
      ctx.font = "700 13px 'Inter', sans-serif";
      const baseW = ctx.measureText(baseText).width;
      ctx.font = "700 9.5px 'Inter', sans-serif";
      const subW = subText ? ctx.measureText(subText).width : 0;
      const totalW = baseW + subW;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, Math.max(10, totalW / 2 + 4.5), 0, Math.PI * 2);
      ctx.fillStyle = isInPrimary ? "#eef2ff" : "#ffffff";
      ctx.fill();
      ctx.fillStyle = ATOM_COLORS[a.element] || "#0f172a";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const startX = pt.x - totalW / 2;
      ctx.font = "700 13px 'Inter', sans-serif";
      ctx.fillText(baseText, startX, pt.y + 0.5);
      if (subText) {
        ctx.font = "700 9.5px 'Inter', sans-serif";
        ctx.fillText(subText, startX + baseW, pt.y + 4.5);
      }
    } else {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 3, 0, Math.PI * 2);
      ctx.fillStyle = "#334155";
      ctx.fill();
    }
  });
}

const SUPERSCRIPT_DIGITS = "⁰¹²³⁴⁵⁶⁷⁸⁹";
function superscriptDigits(value: number): string {
  return String(value).replace(/\d/g, digit => SUPERSCRIPT_DIGITS[Number(digit)]);
}

export function renderFragmentCanvas(canvas: HTMLCanvasElement, assembly: FragmentAssembly, state: FragmentCanvasState): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
  }
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, rect.width, rect.height);

  // Subtle laboratory grid
  ctx.strokeStyle = "rgba(203, 213, 225, 0.35)";
  ctx.lineWidth = 1;
  const step = 28;
  for (let gx = 0; gx < rect.width; gx += step) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, rect.height);
    ctx.stroke();
  }
  for (let gy = 0; gy < rect.height; gy += step) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(rect.width, gy);
    ctx.stroke();
  }

  // 1. One container box per connected cluster (joined pieces read as one fragment)
  for (const cluster of assembly.clusters()) {
    const box = assembly.clusterBox(cluster);
    const isPrimary = assembly.isAnchored(cluster);
    const pad = CLUSTER_PAD;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(box.minX - pad, box.minY - pad, box.maxX - box.minX + pad * 2, box.maxY - box.minY + pad * 2, 18);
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

  // 2. Joined inter-fragment bonds
  for (const { fragment, port, other, otherPort } of assembly.joinedBonds()) {
    const posA = assembly.worldPos(fragment, port.hostAtomIdx);
    const posB = assembly.worldPos(other, otherPort.hostAtomIdx);
    const hover = state.hoverJoinedBond;
    const isHoverBreak = state.breakBondMode && !!hover &&
      ((hover.fragAId === fragment.id && hover.portAId === port.id) || (hover.fragAId === other.id && hover.portAId === otherPort.id));
    ctx.save();
    if (state.breakBondMode || isHoverBreak) {
      ctx.beginPath();
      ctx.moveTo(posA.x, posA.y);
      ctx.lineTo(posB.x, posB.y);
      ctx.strokeStyle = isHoverBreak ? "rgba(244, 63, 94, 0.5)" : "rgba(244, 63, 94, 0.25)";
      ctx.lineWidth = isHoverBreak ? 14 : 10;
      ctx.lineCap = "round";
      ctx.stroke();
    }
    drawBondSegment(ctx, posA, posB, port.bondOrder, isHoverBreak ? "#e11d48" : "#1e293b");
    if (state.breakBondMode) {
      const mx = (posA.x + posB.x) / 2;
      const my = (posA.y + posB.y) / 2;
      ctx.beginPath();
      ctx.arc(mx, my, 10, 0, Math.PI * 2);
      ctx.fillStyle = isHoverBreak ? "#e11d48" : "#fff1f2";
      ctx.fill();
      ctx.strokeStyle = "#e11d48";
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = isHoverBreak ? "#ffffff" : "#be123c";
      ctx.font = "700 11px 'Inter', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("✂", mx, my + 0.5);
    }
    ctx.restore();
  }

  // 3. Internal bonds and atoms of each fragment
  for (const frag of assembly.fragments) {
    drawFragmentStructure(ctx, assembly, frag, assembly.isAnchored(assembly.cluster(frag.id)), state);
  }
  ctx.restore();
}
