import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";

/**
 * Looping mini-demos for the How to play cards 3-6. Each demo is a self-contained SVG: the
 * drawing is skeletal (lines for bonds, text for heteroatoms), the cursor is a small arrow and
 * key presses are key caps. The animation is a <style> inside the SVG whose class and keyframe
 * names carry a per-demo prefix. The demos are pictures only: they never read or change the
 * real drawing, document or game state.
 *
 * With reducedMotion the SVG holds only the final frame (no <style>, no animation classes,
 * no cursor, no transient key caps or click pulses).
 *
 * An animated demo loops until paused: `createTutorialDemoToggle` makes the Pause/Play button
 * that sets `data-paused` on the SVG, and the demo's own <style> then sets
 * animation-play-state to paused on every animated part.
 */
export type TutorialDemoId = "draw" | "ketone" | "elements" | "fragments";

export interface TutorialDemoOptions {
  platform: ShortcutPlatform;
  reducedMotion: boolean;
  /** A touch player: no key cap is drawn, and the labels say tap rather than click or press. */
  coarsePointer?: boolean;
}

const NS = "http://www.w3.org/2000/svg";
const WIDTH = 260;
const HEIGHT = 120;
const INK = "#334155";
const PANEL = "#f8fafc";
const PANEL_EDGE = "#e2e8f0";
const CARD_EDGE = "#cbd5e1";
const ACCENT = "#2563eb";
const ACCENT_FILL = "#dbeafe";
const OPEN = "#e11d48";
const OPEN_FILL = "#fff1f2";
const KEY_EDGE = "#94a3b8";
const FONT = "system-ui, -apple-system, 'Segoe UI', sans-serif";
const START: P = [228, 108];

type P = readonly [number, number];
type Attrs = Record<string, string | number>;

const LAYER = { back: 0, bond: 1, label: 2, overlay: 3, key: 4 } as const;
type Layer = typeof LAYER[keyof typeof LAYER];

interface Track { node: SVGElement; from: number; to: number; layer: Layer; transient: boolean }

const mid = (a: P, b: P): P => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const fmt = (n: number) => String(Math.round(n * 100) / 100);

class DemoBuilder {
  private readonly tracks: Track[] = [];
  private readonly path: { t: number; p: P }[] = [];

  constructor(private readonly doc: Document, readonly id: TutorialDemoId, readonly duration: number, private readonly coarse = false) {}

  node(tag: string, attrs: Attrs, ...children: (SVGElement | string)[]): SVGElement {
    const el = this.doc.createElementNS(NS, tag) as SVGElement;
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, typeof value === "number" ? fmt(value) : value);
    el.append(...children);
    return el;
  }

  /** Shows `node` from `from` to `to` seconds into the loop; `to` at the loop length means "until the end". */
  add(layer: Layer, node: SVGElement, from = 0, to = this.duration, transient = false) {
    this.tracks.push({ node, from, to, layer, transient });
    return node;
  }

  private line(a: P, b: P, stroke = INK, width = 2) {
    return this.node("line", { x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke, "stroke-width": width, "stroke-linecap": "round" });
  }

  bond(a: P, b: P, from = 0, to = this.duration) {
    return this.add(LAYER.bond, this.line(a, b), from, to);
  }

  doubleBond(a: P, b: P, from = 0, to = this.duration) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const nx = -(b[1] - a[1]) / length * 2.6;
    const ny = (b[0] - a[0]) / length * 2.6;
    return this.add(LAYER.bond, this.node("g", {},
      this.line([a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny]),
      this.line([a[0] - nx, a[1] - ny], [b[0] - nx, b[1] - ny])), from, to);
  }

  /** A heteroatom label on a small disc of the background colour, which hides the bond end. */
  label(p: P, text: string, background: string, from = 0, to = this.duration) {
    return this.add(LAYER.label, this.node("g", { "data-atom-label": text },
      this.node("circle", { cx: p[0], cy: p[1], r: text.length > 1 ? 9 : 7.5, fill: background }),
      this.node("text", { x: p[0], y: p[1] + 4.3, "text-anchor": "middle", "font-family": FONT, "font-size": 12, "font-weight": 600, fill: INK }, text)), from, to);
  }

  /** A key cap centred on `p`. Transient key caps are left out of the reduced-motion frame. */
  key(p: P, text: string, from: number, to = from + 0.8, transient = true) {
    // A touch player has no keyboard: the demo shows only the atom change the key makes.
    if (this.coarse) return undefined;
    const width = Math.max(18, text.length * 6 + 10);
    return this.add(LAYER.key, this.node("g", { "data-keycap": text },
      this.node("rect", { x: p[0] - width / 2, y: p[1] - 8, width, height: 18, rx: 4, fill: KEY_EDGE }),
      this.node("rect", { x: p[0] - width / 2, y: p[1] - 9, width, height: 17, rx: 4, fill: "#ffffff", stroke: KEY_EDGE, "stroke-width": 1 }),
      this.node("text", { x: p[0], y: p[1] + 3.2, "text-anchor": "middle", "font-family": FONT, "font-size": 10, "font-weight": 600, fill: INK }, text)), from, to, transient);
  }

  /** A short blue ring where the cursor clicks. */
  click(p: P, t: number) {
    return this.add(LAYER.overlay, this.node("circle", { cx: p[0], cy: p[1], r: 8, fill: "none", stroke: ACCENT, "stroke-width": 2, opacity: 0.8 }), t, t + 0.35, true);
  }

  /** Cursor waypoints: the cursor tip is at `p` at time `t`, moving smoothly in between. */
  cursor(...waypoints: [number, P][]) {
    for (const [t, p] of waypoints) this.path.push({ t, p });
  }

  build(ariaLabel: string, reducedMotion: boolean): SVGSVGElement {
    const prefix = `smtd-${this.id}`;
    const pct = (t: number) => `${(Math.min(Math.max(t / this.duration, 0), 1) * 100).toFixed(3)}%`;
    const svg = this.node("svg", {
      viewBox: `0 0 ${WIDTH} ${HEIGHT}`, width: WIDTH, height: HEIGHT, role: "img", "aria-label": ariaLabel,
      focusable: "false", "data-tutorial-demo": this.id, "data-motion": reducedMotion ? "static" : "animated"
    }) as SVGSVGElement;
    svg.style.cssText = "display:block;width:100%;height:auto;max-height:inherit;";
    svg.append(this.node("rect", { x: 0.5, y: 0.5, width: WIDTH - 1, height: HEIGHT - 1, rx: 10, fill: PANEL, stroke: PANEL_EDGE }));
    const css: string[] = [];
    const ordered = this.tracks.map((track, index) => ({ track, index })).sort((a, b) => a.track.layer - b.track.layer || a.index - b.index);
    for (const [i, { track }] of ordered.entries()) {
      const toEnd = track.to >= this.duration;
      if (reducedMotion) {
        if (toEnd && !track.transient) svg.append(track.node);
        continue;
      }
      if (track.from > 0 || !toEnd) {
        const name = `${prefix}-a${i}`;
        track.node.setAttribute("class", name);
        const frames = [`0%{opacity:${track.from > 0 ? 0 : 1}}`];
        if (track.from > 0) frames.push(`${pct(track.from)}{opacity:1}`);
        if (!toEnd) frames.push(`${pct(track.to)}{opacity:0}`);
        frames.push(`100%{opacity:${toEnd ? 1 : 0}}`);
        css.push(`.${name}{animation:${name} ${this.duration}s step-end infinite}@keyframes ${name}{${frames.join("")}}`);
      }
      svg.append(track.node);
    }
    if (!reducedMotion && this.path.length) {
      const name = `${prefix}-cursor`;
      const cursor = this.node("g", { class: name, "data-cursor": "" },
        this.node("path", { d: "M0 0 L0 14 L3.6 10.6 L6.4 16.6 L8.8 15.5 L6.1 9.7 L11 9.7 Z", fill: "#0f172a", stroke: "#ffffff", "stroke-width": 1.2, "stroke-linejoin": "round" }));
      const points = [...this.path].sort((a, b) => a.t - b.t);
      const first = points[0];
      const last = points[points.length - 1];
      const at = (p: P) => `{transform:translate(${fmt(p[0])}px,${fmt(p[1])}px)}`;
      const frames = [`0%${at(first.p)}`, ...points.map(({ t, p }) => `${pct(t)}${at(p)}`), `100%${at(last.p)}`];
      css.push(`.${name}{animation:${name} ${this.duration}s ease-in-out infinite}@keyframes ${name}{${frames.join("")}}`);
      svg.append(cursor);
    }
    if (css.length) {
      // Pausing: data-paused on the SVG stops every animated part where it is. The selector
      // outranks the single-class animation rules, so their shorthand cannot reset it.
      css.push(`[data-tutorial-demo="${this.id}"][data-paused] [class^="${prefix}-"]{animation-play-state:paused}`);
      svg.prepend(this.node("style", {}, css.join("\n")));
    }
    return svg;
  }
}

/** Card 3: the single bond tool, an atom key and bond cycling. */
function drawDemo(doc: Document, reduced: boolean, coarse: boolean) {
  const d = new DemoBuilder(doc, "draw", 7, coarse);
  const a: P = [104, 74], b: P = [130, 59], c: P = [156, 74];
  d.cursor([0, START], [0.8, a], [1.75, b], [2.6, c], [3.7, c], [4.3, mid(a, b)], [7, mid(a, b)]);
  d.click(a, 0.95);
  d.bond(a, b, 1, 4.5);
  d.doubleBond(a, b, 4.5);
  d.click(b, 1.9);
  d.bond(b, c, 1.95);
  d.key([c[0] + 18, c[1] + 26], "o", 2.8, 3.6);
  d.label(c, "O", PANEL, 3.1);
  d.click(mid(a, b), 4.4);
  if (coarse) return d.build("Animation: tapping empty canvas draws a C-C bond; tapping its end atom adds a bonded carbon; the new end atom changes to O; tapping a bond turns it from single to double.", reduced);
  return d.build("Animation: clicking empty canvas draws a C-C bond; clicking its end atom adds a bonded carbon; pointing at the new end atom and pressing o changes it to O; clicking a bond turns it from single to double.", reduced);
}

/** Card 4: building the ketone C-C(=O)-C. */
function ketoneDemo(doc: Document, reduced: boolean, coarse: boolean) {
  const d = new DemoBuilder(doc, "ketone", 7.5, coarse);
  const a: P = [100, 86], b: P = [126, 71], c: P = [152, 86], o: P = [126, 41];
  d.cursor([0, START], [0.8, a], [1.6, b], [2.1, [136, 82]], [2.45, b], [3.2, o], [4.2, o], [4.6, mid(b, o)], [7.5, mid(b, o)]);
  d.click(a, 0.95);
  d.bond(a, b, 1);
  d.click(b, 1.75);
  d.bond(b, c, 1.8);
  d.click(b, 2.55);
  d.bond(b, o, 2.6, 4.8);
  d.doubleBond(b, o, 4.8);
  d.key([o[0] + 18, o[1] + 26], "o", 3.4, 4.2);
  d.label(o, "O", PANEL, 3.7);
  d.click(mid(b, o), 4.75);
  if (coarse) return d.build("Animation: tapping empty canvas draws one bond, tapping the right carbon adds a second, tapping the middle carbon adds a branch, the branch end changes to O, and tapping the C-O bond makes it C=O, giving the ketone C-C(=O)-C.", reduced);
  return d.build("Animation: clicking empty canvas draws one bond, clicking the right carbon adds a second, clicking the middle carbon adds a branch, pressing o on the branch end makes it O, and clicking the C-O bond makes it C=O, giving the ketone C-C(=O)-C.", reduced);
}

/** Card 5: element keys, the benzene tool, the eraser and undo. */
function elementsDemo(doc: Document, reduced: boolean, platform: ShortcutPlatform, coarse: boolean) {
  const d = new DemoBuilder(doc, "elements", 7.5, coarse);
  const undo = platform === "macos" ? "Cmd+Z" : "Ctrl+Z";
  const hexButton: P = [21, 37], eraserButton: P = [21, 67];
  const p: P = [62, 86], q: P = [88, 71];
  const center: P = [180, 62];
  const ring: P[] = Array.from({ length: 6 }, (_, k) => {
    const angle = (-90 + 60 * k) * Math.PI / 180;
    return [center[0] + 24 * Math.cos(angle), center[1] + 24 * Math.sin(angle)] as const;
  });
  const inner = (from: P, to: P): [P, P] => {
    const shrink = (v: P): P => [center[0] + (v[0] - center[0]) * 0.78, center[1] + (v[1] - center[1]) * 0.78];
    const s = shrink(from), e = shrink(to);
    const trim = (u: P, w: P): P => [u[0] + (w[0] - u[0]) * 0.1, u[1] + (w[1] - u[1]) * 0.1];
    return [trim(s, e), trim(e, s)];
  };
  // Toolbar: a hexagon button and an eraser button, each lit while selected.
  d.add(LAYER.back, d.node("rect", { x: 6, y: 22, width: 30, height: 60, rx: 6, fill: "#ffffff", stroke: PANEL_EDGE }));
  const button = (at: P) => d.node("rect", { x: at[0] - 11, y: at[1] - 11, width: 22, height: 22, rx: 4, fill: ACCENT_FILL, stroke: ACCENT, "stroke-width": 1.2 });
  d.add(LAYER.back, button(hexButton), 2.6, 4.4);
  d.add(LAYER.back, button(eraserButton), 4.4);
  const hexIcon = Array.from({ length: 6 }, (_, k) => {
    const angle = (-90 + 60 * k) * Math.PI / 180;
    return `${fmt(hexButton[0] + 7 * Math.cos(angle))},${fmt(hexButton[1] + 7 * Math.sin(angle))}`;
  }).join(" ");
  d.add(LAYER.back, d.node("polygon", { points: hexIcon, fill: "none", stroke: INK, "stroke-width": 1.4 }));
  d.add(LAYER.back, d.node("polygon", { points: "14,69 21,62 28,69 22,75 17,75", fill: "#fecdd3", stroke: INK, "stroke-width": 1.4, "stroke-linejoin": "round" }));
  d.add(LAYER.back, d.node("line", { x1: 17.5, y1: 65.5, x2: 24.5, y2: 72.5, stroke: INK, "stroke-width": 1.2 }));

  // The cursor rests on each target from just before its click until after the click's
  // visible result (button lit, ring placed, bond erased), then moves on.
  const erased = mid(ring[1], ring[2]);
  d.cursor([0, START], [0.5, q], [2, q], [2.45, hexButton], [3, hexButton], [3.45, center], [3.8, center],
    [4.25, eraserButton], [4.8, eraserButton], [5.25, erased], [7.5, erased]);
  d.bond(p, q);
  d.key([q[0] + 18, q[1] + 24], "n", 0.7, 1.4);
  d.label(q, "N", PANEL, 0.9, 1.65);
  d.key([q[0] + 18, q[1] + 24], "l", 1.45, 2.1);
  d.label(q, "Cl", PANEL, 1.65);
  d.click(hexButton, 2.55);
  d.click(center, 3.5);
  for (let k = 0; k < 6; k++) {
    const from = ring[k], to = ring[(k + 1) % 6];
    if (k === 1) {
      // The bond the eraser removes, and the same bond restored by undo.
      d.bond(from, to, 3.55, 5.4);
      d.bond(from, to, 6);
    } else {
      d.bond(from, to, 3.55);
    }
    if (k % 2 === 0) {
      const [s, e] = inner(from, to);
      d.bond(s, e, 3.55);
    }
  }
  d.click(eraserButton, 4.35);
  d.click(erased, 5.35);
  d.key([226, 92], undo, 5.7, 7.5, false);
  if (coarse) return d.build("Animation: an atom changes to N, then to Cl; the hexagon tool places a benzene ring; the eraser removes a ring bond; undo brings it back.", reduced);
  return d.build(`Animation: pointing at an atom and pressing n makes it N, then l makes it Cl; the hexagon tool places a benzene ring; the eraser removes a ring bond; ${undo} brings it back.`, reduced);
}

/** Card 6: joining two fragments by clicking their open bond ends. */
function fragmentsDemo(doc: Document, reduced: boolean, coarse: boolean) {
  const d = new DemoBuilder(doc, "fragments", 5.5);
  const join = 2.3;
  // Every card alike: no piece is special.
  const card = (x: number, width: number) => d.node("rect", {
    x, y: 18, width, height: 84, rx: 8, fill: "#ffffff", stroke: CARD_EDGE, "stroke-width": 1
  });
  const openEnd = (p: P, to: number) => d.add(LAYER.label, d.node("circle", {
    cx: p[0], cy: p[1], r: 5, fill: OPEN_FILL, stroke: OPEN, "stroke-width": 1.6, "data-open-end": ""
  }), 0, to);
  const halo = (p: P, from: number) => d.add(LAYER.overlay, d.node("circle", {
    cx: p[0], cy: p[1], r: 10, fill: "rgba(37,99,235,0.22)", stroke: ACCENT, "stroke-width": 1.6
  }), from, join);

  // Before: two pieces, C-C-* and *-C(=O)-C.
  const l1: P = [34, 63], l2: P = [60, 78], l3: P = [86, 63];
  const r0: P = [174, 78], r1: P = [200, 63], r2: P = [226, 78], ro: P = [200, 35];
  d.add(LAYER.back, card(14, 96), 0, join);
  d.add(LAYER.back, card(150, 96), 0, join);
  d.bond(l1, l2, 0, join);
  d.bond(l2, l3, 0, join);
  openEnd(l3, join);
  d.bond(r0, r1, 0, join);
  d.bond(r1, r2, 0, join);
  d.doubleBond(r1, ro, 0, join);
  d.label(ro, "O", "#ffffff", 0, join);
  openEnd(r0, join);

  // After: one joined piece, C-C-C(=O)-C.
  const j0: P = [91, 63], j1: P = [117, 78], j2: P = [143, 63], j3: P = [169, 78], jo: P = [143, 35];
  d.add(LAYER.back, card(64, 132), join);
  d.bond(j0, j1, join);
  d.bond(j1, j2, join);
  d.bond(j2, j3, join);
  d.doubleBond(j2, jo, join);
  d.label(jo, "O", "#ffffff", join);

  d.cursor([0, [130, 110]], [0.8, l3], [1.7, r0], [2.4, r0], [3.1, [236, 98]], [5.5, [236, 98]]);
  d.click(l3, 0.95);
  halo(l3, 1);
  d.click(r0, 1.85);
  halo(r0, 1.9);
  if (coarse) return d.build("Animation: in Fragments, tapping the red circled open bond end on one piece, then the red circled open bond end on the other piece, joins the two pieces into one.", reduced);
  return d.build("Animation: in Fragments, clicking the red circled open bond end on one piece, then the red circled open bond end on the other piece, joins the two pieces into one.", reduced);
}

/** Builds the demo SVG for one card; static (final frame only) when reduced motion is on. */
export function createTutorialDemo(doc: Document, id: TutorialDemoId, { platform, reducedMotion, coarsePointer = false }: TutorialDemoOptions): SVGSVGElement {
  switch (id) {
    case "draw": return drawDemo(doc, reducedMotion, coarsePointer);
    case "ketone": return ketoneDemo(doc, reducedMotion, coarsePointer);
    case "elements": return elementsDemo(doc, reducedMotion, platform, coarsePointer);
    case "fragments": return fragmentsDemo(doc, reducedMotion, coarsePointer);
  }
}

const PAUSE_LABEL = "Pause animation";
const PLAY_LABEL = "Play animation";

/** Pauses or resumes an animated demo where it is (see the data-paused rule in its <style>). */
export function setTutorialDemoPaused(svg: SVGSVGElement, paused: boolean) {
  if (paused) svg.setAttribute("data-paused", "");
  else svg.removeAttribute("data-paused");
}

/**
 * A small Pause/Play button for an animated demo. Its accessible name says what a press does
 * ("Pause animation" or "Play animation"); the glyph is hidden from assistive technology.
 * `onChange` hears the new paused state after each press.
 */
export function createTutorialDemoToggle(doc: Document, svg: SVGSVGElement, paused: boolean, onChange?: (paused: boolean) => void): HTMLButtonElement {
  const button = doc.createElement("button");
  button.type = "button";
  button.setAttribute("data-tutorial-demo-toggle", "");
  button.style.cssText = "flex:none;box-sizing:border-box;width:26px;height:26px;padding:0;border:1px solid #94a3b8;border-radius:6px;background:#fff;color:#1e293b;font:600 10px/1 system-ui,sans-serif;cursor:pointer;";
  const glyph = doc.createElement("span");
  glyph.setAttribute("aria-hidden", "true");
  button.append(glyph);
  const show = () => {
    setTutorialDemoPaused(svg, paused);
    const label = paused ? PLAY_LABEL : PAUSE_LABEL;
    button.setAttribute("aria-label", label);
    button.title = label;
    glyph.textContent = paused ? "\u25B6\uFE0E" : "\u275A\u275A";
  };
  show();
  button.addEventListener("click", () => {
    paused = !paused;
    show();
    onChange?.(paused);
  });
  return button;
}
