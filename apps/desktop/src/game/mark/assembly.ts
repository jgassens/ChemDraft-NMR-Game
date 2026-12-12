/**
 * The fragment-assembly state of Mark Elliott's v7 page (section 5): fragments placed on the canvas, their
 * open valences ("ports"), click-to-join, bond cleavage and undo, ported from his joinTwoPorts,
 * breakJoinedBond, getConnectedCluster and buildCombinedAssembledGraph. Fragment 1 is fixed (the primary
 * fragment); only the cluster joined to it is the assembled structure, and its open valences become H.
 *
 * Additions to his logic: a ring-closing join between two fragments already in one cluster (his page
 * refused it, which left rings such as 1,4-dioxane unbuildable from one-atom fragments), dragging a
 * cluster, and non-overlapping placement of new fragments and of a cluster split off by a break.
 */
import { OPEN_VALENCE, type FragmentAtom, type FragmentBond, type FragmentTemplate } from "./fragments";
import type { DrawAtom, DrawBond, DrawGraph } from "./molecule";
import type { Point } from "./drawing";

export interface PortRef {
  fragmentId: number;
  portId: string;
}

export interface Port {
  id: string;
  fragmentId: number;
  starAtomIdx: number;
  hostAtomIdx: number;
  bondOrder: number;
  connectedTo: PortRef | null;
}

export interface PlacedFragment {
  id: number;
  name: string;
  smiles: string;
  isFixed: boolean;
  x: number;
  y: number;
  angle: number;
  atoms: FragmentAtom[];
  bonds: FragmentBond[];
  ports: Port[];
}

export interface JoinedBondRef {
  fragAId: number;
  portAId: string;
  fragBId: number;
  portBId: string;
}

/** The free part of the canvas, in canvas pixels: fragments are placed inside it. */
export interface LayoutArea {
  width: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Padding of his cluster container box around the atoms. */
export const CLUSTER_PAD = 28;
/** Distance at which his join docks the moving host atom from the anchor host atom. */
const JOIN_DISTANCE = 50;
const PLACEMENT_GAP = 10;
const UNDO_LIMIT = 30;

/** His layout when the canvas has no size yet (rect.width || 960, rect.height || 660, 320 for the spectrum). */
export function defaultLayoutArea(width = 0, height = 0, spectrumHeight = 0, toolbarRight = 0): LayoutArea {
  const w = Math.max(680, width || 960);
  const bottom = Math.max(240, (height || 660) - (spectrumHeight > 0 ? spectrumHeight + 16 : 320));
  return { width: w, left: Math.max(12, toolbarRight + 8), top: 56, right: w - 12, bottom };
}

function cloneFragment(fragment: PlacedFragment): PlacedFragment {
  return {
    ...fragment,
    atoms: fragment.atoms.map(atom => ({ ...atom })),
    bonds: fragment.bonds.map(bond => ({ ...bond })),
    ports: fragment.ports.map(port => ({ ...port, connectedTo: port.connectedTo ? { ...port.connectedTo } : null }))
  };
}

function boxesOverlap(a: Box, b: Box, gap = 0): boolean {
  return a.minX < b.maxX + gap && b.minX < a.maxX + gap && a.minY < b.maxY + gap && b.minY < a.maxY + gap;
}

function overlapArea(a: Box, b: Box): number {
  const w = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const h = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  return w > 0 && h > 0 ? w * h : 0;
}

function translateBox(box: Box, dx: number, dy: number): Box {
  return { minX: box.minX + dx, minY: box.minY + dy, maxX: box.maxX + dx, maxY: box.maxY + dy };
}

/**
 * Find where to put a box (given at its current position) so that it overlaps none of `occupied`:
 * scanning rows top to bottom, each row from `preferX` rightwards and then from the area's left edge.
 * Returns the offset to apply, or the least-overlapping offset when nothing is free.
 */
export function findFreeOffset(box: Box, occupied: readonly Box[], area: LayoutArea, preferX = area.left, preferY = area.top): Point {
  const width = box.maxX - box.minX;
  const height = box.maxY - box.minY;
  const step = 10;
  const xs: number[] = [];
  for (let x = Math.max(area.left, Math.min(preferX, area.right - width)); x + width <= area.right; x += step) xs.push(x);
  for (let x = area.left; x < preferX && x + width <= area.right; x += step) xs.push(x);
  if (xs.length === 0) xs.push(area.left);
  const ys: number[] = [];
  for (let y = Math.max(area.top, Math.min(preferY, area.bottom - height)); y + height <= area.bottom; y += step) ys.push(y);
  for (let y = area.top; y < preferY && y + height <= area.bottom; y += step) ys.push(y);
  if (ys.length === 0) ys.push(area.top);
  let best: Point = { x: xs[0] - box.minX, y: ys[0] - box.minY };
  let bestOverlap = Infinity;
  for (const y of ys) {
    for (const x of xs) {
      const candidate = { minX: x, minY: y, maxX: x + width, maxY: y + height };
      if (!occupied.some(other => boxesOverlap(candidate, other, PLACEMENT_GAP))) return { x: x - box.minX, y: y - box.minY };
      const overlap = occupied.reduce((sum, other) => sum + overlapArea(candidate, other), 0);
      if (overlap < bestOverlap) {
        bestOverlap = overlap;
        best = { x: x - box.minX, y: y - box.minY };
      }
    }
  }
  return best;
}

export class FragmentAssembly {
  fragments: PlacedFragment[] = [];
  undoStack: PlacedFragment[][] = [];

  /** His loadProblem fragment set-up, with new fragments placed so that no two overlap. */
  load(templates: readonly FragmentTemplate[], area: LayoutArea): void {
    this.undoStack = [];
    this.fragments = templates.map((template, idx) => {
      const atoms = template.atoms.map(atom => ({ ...atom }));
      const bonds = template.bonds.map(bond => ({ ...bond }));
      const ports: Port[] = [];
      atoms.forEach((atom, aIdx) => {
        if (atom.element !== OPEN_VALENCE) return;
        const incBond = bonds.find(bond => bond.a1 === aIdx || bond.a2 === aIdx);
        if (!incBond) return;
        ports.push({
          id: `port-${idx}-${ports.length}`,
          fragmentId: idx,
          starAtomIdx: aIdx,
          hostAtomIdx: incBond.a1 === aIdx ? incBond.a2 : incBond.a1,
          bondOrder: incBond.order,
          connectedTo: null
        });
      });
      return { id: idx, name: template.name, smiles: template.smiles, isFixed: idx === 0, x: 0, y: 0, angle: 0, atoms, bonds, ports };
    });
    this.layoutNewFragments(area);
  }

  private layoutNewFragments(area: LayoutArea): void {
    const occupied: Box[] = [];
    const availH = area.bottom;
    // His fixed position for fragment 1: x = 34% of the width, y = max(135, 56% of the free height).
    const fixedX = area.width * 0.34;
    const fixedY = Math.max(135, availH * 0.56);
    this.fragments.forEach((fragment, idx) => {
      const box = this.fragmentBox(fragment, CLUSTER_PAD);
      if (idx === 0) {
        fragment.x = fixedX;
        fragment.y = fixedY;
        const placed = translateBox(box, fixedX, fixedY);
        const inside = {
          x: Math.max(0, area.left - placed.minX) - Math.max(0, placed.maxX - area.right),
          y: Math.max(0, area.top - placed.minY) - Math.max(0, placed.maxY - area.bottom)
        };
        fragment.x += inside.x;
        fragment.y += inside.y;
        occupied.push(translateBox(placed, inside.x, inside.y));
        return;
      }
      // The others start in the right part of the canvas, as his column at 68% of the width does.
      const offset = findFreeOffset(box, occupied, area, area.width * 0.55, area.top);
      fragment.x = offset.x;
      fragment.y = offset.y;
      occupied.push(translateBox(box, offset.x, offset.y));
    });
  }

  fragment(id: number): PlacedFragment | undefined {
    return this.fragments.find(fragment => fragment.id === id);
  }

  port(ref: PortRef): Port | undefined {
    return this.fragment(ref.fragmentId)?.ports.find(port => port.id === ref.portId);
  }

  worldPos(fragment: PlacedFragment, atomIdx: number): Point {
    const atom = fragment.atoms[atomIdx];
    const cos = Math.cos(fragment.angle);
    const sin = Math.sin(fragment.angle);
    return { x: fragment.x + atom.lx * cos - atom.ly * sin, y: fragment.y + atom.lx * sin + atom.ly * cos };
  }

  cluster(startFragId: number): Set<number> {
    const cluster = new Set([startFragId]);
    const queue = [startFragId];
    while (queue.length > 0) {
      const fragment = this.fragment(queue.shift()!);
      if (!fragment) continue;
      for (const port of fragment.ports) {
        if (port.connectedTo && !cluster.has(port.connectedTo.fragmentId)) {
          cluster.add(port.connectedTo.fragmentId);
          queue.push(port.connectedTo.fragmentId);
        }
      }
    }
    return cluster;
  }

  /** The connected clusters, each in fragment order, starting with the primary one. */
  clusters(): Set<number>[] {
    const seen = new Set<number>();
    const clusters: Set<number>[] = [];
    for (const fragment of this.fragments) {
      if (seen.has(fragment.id)) continue;
      const cluster = this.cluster(fragment.id);
      cluster.forEach(id => seen.add(id));
      clusters.push(cluster);
    }
    return clusters;
  }

  isAnchored(cluster: ReadonlySet<number>): boolean {
    return [...cluster].some(id => this.fragment(id)?.isFixed);
  }

  hasJoinedBonds(): boolean {
    return this.fragments.some(fragment => fragment.ports.some(port => port.connectedTo !== null));
  }

  private saveUndoSnapshot(): void {
    this.undoStack.push(this.fragments.map(cloneFragment));
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
  }

  /** Restore the state before the last join or break. */
  undo(): boolean {
    const previous = this.undoStack.pop();
    if (!previous) return false;
    this.fragments = previous;
    return true;
  }

  /**
   * His joinTwoPorts: join two open valences of equal bond order on different fragments and dock the
   * unanchored cluster (rotating a lone fragment so that its open valence faces the anchor's). Two
   * fragments already in one cluster are joined in place (ring closure). Returns whether they joined.
   */
  join(refA: PortRef, refB: PortRef): boolean {
    const portA = this.port(refA);
    const portB = this.port(refB);
    if (!portA || !portB) return false;
    if (portA.fragmentId === portB.fragmentId) return false;
    if (portA.connectedTo || portB.connectedTo) return false;
    if (portA.bondOrder !== portB.bondOrder) return false;

    const clusterA = this.cluster(portA.fragmentId);
    this.saveUndoSnapshot();
    if (clusterA.has(portB.fragmentId)) {
      portA.connectedTo = { fragmentId: portB.fragmentId, portId: portB.id };
      portB.connectedTo = { fragmentId: portA.fragmentId, portId: portA.id };
      return true;
    }
    const clusterB = this.cluster(portB.fragmentId);
    let anchorPort = portA;
    let movingPort = portB;
    if (!this.isAnchored(clusterA) && this.isAnchored(clusterB)) {
      anchorPort = portB;
      movingPort = portA;
    }
    const anchorFrag = this.fragment(anchorPort.fragmentId)!;
    const movingFrag = this.fragment(movingPort.fragmentId)!;
    const movingCluster = this.cluster(movingFrag.id);

    const aHostPos = this.worldPos(anchorFrag, anchorPort.hostAtomIdx);
    const aStarPos = this.worldPos(anchorFrag, anchorPort.starAtomIdx);
    const dirX = aStarPos.x - aHostPos.x;
    const dirY = aStarPos.y - aHostPos.y;
    const dirLen = Math.hypot(dirX, dirY) || 1;
    const ux = dirX / dirLen;
    const uy = dirY / dirLen;

    if (movingCluster.size === 1) {
      const mHostLocal = movingFrag.atoms[movingPort.hostAtomIdx];
      const mStarLocal = movingFrag.atoms[movingPort.starAtomIdx];
      const localAng = Math.atan2(mStarLocal.ly - mHostLocal.ly, mStarLocal.lx - mHostLocal.lx);
      const targetAng = Math.atan2(-uy, -ux);
      movingFrag.angle = targetAng - localAng;
    }
    const mHostAfterRot = this.worldPos(movingFrag, movingPort.hostAtomIdx);
    const dx = aHostPos.x + ux * JOIN_DISTANCE - mHostAfterRot.x;
    const dy = aHostPos.y + uy * JOIN_DISTANCE - mHostAfterRot.y;
    this.moveCluster(movingFrag.id, dx, dy);

    anchorPort.connectedTo = { fragmentId: movingFrag.id, portId: movingPort.id };
    movingPort.connectedTo = { fragmentId: anchorFrag.id, portId: anchorPort.id };
    return true;
  }

  /**
   * His breakJoinedBond: cut a joined bond and move the unanchored part to the right (x at least 72% of
   * the width, alternate fragments 24 px up and down), then off any cluster it would overlap.
   */
  breakBond(fragAId: number, portAId: string, area: LayoutArea): boolean {
    const portA = this.port({ fragmentId: fragAId, portId: portAId });
    if (!portA || !portA.connectedTo) return false;
    const portB = this.port(portA.connectedTo);
    this.saveUndoSnapshot();
    portA.connectedTo = null;
    if (portB) portB.connectedTo = null;

    const clusterA = this.cluster(fragAId);
    const clusterB = portB ? this.cluster(portB.fragmentId) : new Set<number>();
    if (portB && clusterA.has(portB.fragmentId)) return true; // a ring bond: nothing comes apart
    const movable = !this.isAnchored(clusterA) ? clusterA : (!this.isAnchored(clusterB) ? clusterB : null);
    if (movable) {
      const defaultRightX = Math.max(460, area.width * 0.72);
      let idxOffset = 0;
      for (const id of movable) {
        const fragment = this.fragment(id);
        if (fragment && !fragment.isFixed) {
          fragment.x = Math.min(area.width - 90, Math.max(fragment.x + 55, defaultRightX));
          fragment.y += idxOffset % 2 === 0 ? -24 : 24;
          idxOffset++;
        }
      }
      this.moveOffOthers(movable, area);
    }
    return true;
  }

  /** Move a cluster to the nearest free place when it overlaps another cluster. */
  private moveOffOthers(cluster: ReadonlySet<number>, area: LayoutArea): void {
    const box = this.clusterBox(cluster, CLUSTER_PAD);
    const others = this.clusters().filter(other => !other.has([...cluster][0])).map(other => this.clusterBox(other, CLUSTER_PAD));
    if (!others.some(other => boxesOverlap(box, other, PLACEMENT_GAP))) return;
    const offset = findFreeOffset(box, others, area, box.minX, box.minY);
    for (const id of cluster) {
      const fragment = this.fragment(id)!;
      fragment.x += offset.x;
      fragment.y += offset.y;
    }
  }

  /** Move every fragment of the cluster holding `fragmentId`. */
  moveCluster(fragmentId: number, dx: number, dy: number): void {
    for (const id of this.cluster(fragmentId)) {
      const fragment = this.fragment(id);
      if (!fragment) continue;
      fragment.x += dx;
      fragment.y += dy;
    }
  }

  /** Bounding box of a fragment's drawn atoms (joined open valences are not drawn), padded. */
  fragmentBox(fragment: PlacedFragment, pad = 0): Box {
    const box: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    fragment.atoms.forEach((atom, idx) => {
      if (atom.element === OPEN_VALENCE) {
        const port = fragment.ports.find(p => p.starAtomIdx === idx);
        if (port?.connectedTo) return;
      }
      const pt = this.worldPos(fragment, idx);
      box.minX = Math.min(box.minX, pt.x);
      box.maxX = Math.max(box.maxX, pt.x);
      box.minY = Math.min(box.minY, pt.y);
      box.maxY = Math.max(box.maxY, pt.y);
    });
    if (box.minX === Infinity) {
      box.minX = box.maxX = fragment.x;
      box.minY = box.maxY = fragment.y;
    }
    return { minX: box.minX - pad, minY: box.minY - pad, maxX: box.maxX + pad, maxY: box.maxY + pad };
  }

  /** His cluster container box (the drawn rounded rectangle is this box with CLUSTER_PAD). */
  clusterBox(cluster: ReadonlySet<number>, pad = 0): Box {
    const boxes = [...cluster].map(id => this.fragment(id)).filter((f): f is PlacedFragment => !!f).map(f => this.fragmentBox(f, pad));
    return {
      minX: Math.min(...boxes.map(box => box.minX)),
      minY: Math.min(...boxes.map(box => box.minY)),
      maxX: Math.max(...boxes.map(box => box.maxX)),
      maxY: Math.max(...boxes.map(box => box.maxY))
    };
  }

  /** His joined bonds, each once, as [fragment, port, other fragment, other port]. */
  joinedBonds(): { fragment: PlacedFragment; port: Port; other: PlacedFragment; otherPort: Port }[] {
    const seen = new Set<string>();
    const joined: { fragment: PlacedFragment; port: Port; other: PlacedFragment; otherPort: Port }[] = [];
    for (const fragment of this.fragments) {
      for (const port of fragment.ports) {
        if (!port.connectedTo) continue;
        const key = [`${fragment.id}:${port.id}`, `${port.connectedTo.fragmentId}:${port.connectedTo.portId}`].sort().join("<->");
        if (seen.has(key)) continue;
        seen.add(key);
        const other = this.fragment(port.connectedTo.fragmentId);
        const otherPort = other?.ports.find(p => p.id === port.connectedTo!.portId);
        if (other && otherPort) joined.push({ fragment, port, other, otherPort });
      }
    }
    return joined;
  }

  /** His hitTestOpenPort: the nearest open valence within 20 px. */
  hitTestOpenPort(mx: number, my: number): PortRef | null {
    let best: PortRef | null = null;
    let bestDist = 20;
    for (const fragment of this.fragments) {
      for (const port of fragment.ports) {
        if (port.connectedTo) continue;
        const pt = this.worldPos(fragment, port.starAtomIdx);
        const d = Math.hypot(mx - pt.x, my - pt.y);
        if (d <= bestDist) {
          bestDist = d;
          best = { fragmentId: fragment.id, portId: port.id };
        }
      }
    }
    return best;
  }

  /** His hitTestJoinedBond: the nearest joined bond within 16 px. */
  hitTestJoinedBond(mx: number, my: number): JoinedBondRef | null {
    let best: JoinedBondRef | null = null;
    let bestDist = 16;
    for (const { fragment, port, other, otherPort } of this.joinedBonds()) {
      const posA = this.worldPos(fragment, port.hostAtomIdx);
      const posB = this.worldPos(other, otherPort.hostAtomIdx);
      const dx = posB.x - posA.x;
      const dy = posB.y - posA.y;
      const lenSq = dx * dx + dy * dy;
      if (!lenSq) continue;
      const t = Math.max(0, Math.min(1, ((mx - posA.x) * dx + (my - posA.y) * dy) / lenSq));
      const d = Math.hypot(mx - (posA.x + t * dx), my - (posA.y + t * dy));
      if (d < bestDist) {
        bestDist = d;
        best = { fragAId: fragment.id, portAId: port.id, fragBId: other.id, portBId: otherPort.id };
      }
    }
    return best;
  }

  /** The fragment whose cluster box (as drawn) contains the point; the topmost drawn cluster wins. */
  hitTestCluster(mx: number, my: number): number | null {
    const clusters = this.clusters();
    for (let i = clusters.length - 1; i >= 0; i--) {
      const box = this.clusterBox(clusters[i], CLUSTER_PAD);
      if (mx >= box.minX && mx <= box.maxX && my >= box.minY && my <= box.maxY) return [...clusters[i]][0];
    }
    return null;
  }

  /** Open valences left on the primary cluster (they count as H). */
  openValencesOnPrimary(): number {
    return [...this.cluster(0)].reduce((sum, id) => sum + (this.fragment(id)?.ports.filter(port => !port.connectedTo).length ?? 0), 0);
  }

  /** Fragments that are not part of the primary cluster (his "distractor fragments unused"). */
  unusedFragments(): number {
    return this.fragments.length - this.cluster(0).size;
  }

  /**
   * His buildCombinedAssembledGraph: the primary cluster's real atoms (world positions), their bonds and
   * the joined bonds. Open valences are left out, so OpenChemLib fills each with an implicit H.
   */
  primaryGraph(): DrawGraph {
    const atoms: DrawAtom[] = [];
    const bonds: DrawBond[] = [];
    const index = new Map<string, number>();
    const primary = this.fragments.filter(fragment => this.cluster(0).has(fragment.id));
    for (const fragment of primary) {
      fragment.atoms.forEach((atom, idx) => {
        if (atom.element === OPEN_VALENCE) return;
        index.set(`${fragment.id}:${idx}`, atoms.length);
        const pt = this.worldPos(fragment, idx);
        atoms.push({
          id: atoms.length, element: atom.element, x: pt.x, y: pt.y,
          ...(atom.charge ? { charge: atom.charge } : {}), ...(atom.mass ? { mass: atom.mass } : {})
        });
      });
    }
    for (const fragment of primary) {
      for (const bond of fragment.bonds) {
        const a1 = index.get(`${fragment.id}:${bond.a1}`);
        const a2 = index.get(`${fragment.id}:${bond.a2}`);
        if (a1 !== undefined && a2 !== undefined) bonds.push({ id: bonds.length, a1, a2, order: bond.order });
      }
    }
    for (const { fragment, port, other, otherPort } of this.joinedBonds()) {
      const a1 = index.get(`${fragment.id}:${port.hostAtomIdx}`);
      const a2 = index.get(`${other.id}:${otherPort.hostAtomIdx}`);
      if (a1 !== undefined && a2 !== undefined) bonds.push({ id: bonds.length, a1, a2, order: port.bondOrder });
    }
    return { atoms, bonds };
  }

  /** His debug summaries: `name: smiles (open * = n)` per fragment. */
  summaries(): string[] {
    return this.fragments.map(fragment => `${fragment.name}: ${fragment.smiles} (open * = ${fragment.ports.filter(port => !port.connectedTo).length})`);
  }
}
