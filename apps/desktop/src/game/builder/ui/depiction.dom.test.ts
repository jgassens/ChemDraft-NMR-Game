// @vitest-environment jsdom
/**
 * The tiles' structure drawing: every bond of the cut target drawn between its own verified atoms, a tap target
 * on every bond at least 24 px across, cut marks on exactly the cut bonds, Start here on the heaviest piece,
 * and an honest "not drawn" state with the cuts as text.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as OCL from "openchemlib";
import { describe, expect, it } from "vitest";
import { cutTarget, defaultCuts, fragmentsForCuts, fragmentsStartingAtAtom } from "../core/cuts";
import { ATOM_HIT_BOND_SHARE, ATOM_HIT_RADIUS_PX, BOND_HIT_PX, depictTargetSmiles, drawnShapes, drawTile, MAX_ZOOM, MAX_ZOOM_BOND_PX, NOT_DRAWN, segmentDistance, START_LABEL_BOX_HEIGHT, START_LABEL_BOX_WIDTH, START_LABEL_OBSTACLE_CLEARANCE, startLabelPosition, startLabelSpotLimit, ZOOM_CLEARANCE_PX, ZOOM_HIT_INSET, zoomScale, type DrawnShape, type StartLabelSpot } from "./depiction";

const canonical = (smiles: string) => OCL.Molecule.fromSmiles(smiles).toIsomericSmiles();

function ringAttachmentCut(molecule: OCL.Molecule): number[] {
  const bond = Array.from({ length: molecule.getAllBonds() }, (_, index) => index).find(index => {
    const from = molecule.getBondAtom(0, index);
    const to = molecule.getBondAtom(1, index);
    return molecule.getBondOrder(index) === 1 && molecule.isAromaticAtom(from) !== molecule.isAromaticAtom(to);
  });
  if (bond === undefined) throw new Error("ring attachment bond not found");
  return [bond];
}

/** The topmost target at a drawing coordinate, using the SVG's circle and butt-capped line geometry. */
function targetAt(svg: Element, x: number, y: number, scale: number): { kind: "atom" | "bond"; index: number } | undefined {
  const hits = [...svg.querySelectorAll<SVGElement>(".b-atom-hit, .b-bond-hit")];
  for (const hit of hits.reverse()) {
    if (hit.hasAttribute("data-atom")) {
      const inside = Math.hypot(x - Number(hit.getAttribute("cx")), y - Number(hit.getAttribute("cy"))) <= Number(hit.getAttribute("r")) + 1e-9;
      if (inside) return { kind: "atom", index: Number(hit.getAttribute("data-atom")) };
      continue;
    }
    const x1 = Number(hit.getAttribute("x1"));
    const y1 = Number(hit.getAttribute("y1"));
    const dx = Number(hit.getAttribute("x2")) - x1;
    const dy = Number(hit.getAttribute("y2")) - y1;
    const lengthSquared = dx * dx + dy * dy;
    const along = ((x - x1) * dx + (y - y1) * dy) / lengthSquared;
    if (along < 0 || along > 1) continue;
    const across = Math.abs((x - x1) * dy - (y - y1) * dx) / Math.sqrt(lengthSquared);
    if (across <= BOND_HIT_PX / (2 * scale) + 1e-9) return { kind: "bond", index: Number(hit.getAttribute("data-bond")) };
  }
  return undefined;
}

interface TestBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const labelBoxAt = (x: number, y: number): TestBox => ({
  left: x - START_LABEL_BOX_WIDTH / 2, right: x + START_LABEL_BOX_WIDTH / 2, top: y - START_LABEL_BOX_HEIGHT / 2, bottom: y + START_LABEL_BOX_HEIGHT / 2
});

function distanceToBox(x: number, y: number, box: TestBox): number {
  return Math.hypot(Math.max(box.left - x, x - box.right, 0), Math.max(box.top - y, y - box.bottom, 0));
}

/**
 * The clear space between a box and a shape's painted edge (negative: overlap). Worked out separately from
 * depiction.ts: the distance from a point moving along a line to a box is convex, so a ternary search finds it.
 */
function clearance(shape: DrawnShape, box: TestBox): number {
  if (shape.kind === "circle") return distanceToBox(shape.cx, shape.cy, box) - shape.r - shape.strokeWidth / 2;
  if (shape.kind === "text") {
    return Math.hypot(Math.max(shape.box.left - box.right, box.left - shape.box.right, 0), Math.max(shape.box.top - box.bottom, box.top - shape.box.bottom, 0));
  }
  const at = (t: number) => distanceToBox(shape.x1 + (shape.x2 - shape.x1) * t, shape.y1 + (shape.y2 - shape.y1) * t, box);
  let low = 0;
  let high = 1;
  for (let step = 0; step < 60; step++) {
    const third = (high - low) / 3;
    if (at(low + third) <= at(high - third)) high -= third;
    else low += third;
  }
  return Math.min(at(0), at(1), at((low + high) / 2)) - shape.strokeWidth / 2;
}

type Drawn = Extract<ReturnType<typeof depictTargetSmiles>, { status: "drawn" }>;

function drawn(smiles: string): Drawn {
  const depiction = depictTargetSmiles(smiles);
  if (depiction.status !== "drawn") throw new Error("not drawn");
  return depiction;
}

interface PlacedLabel {
  depiction: Drawn;
  piece: Set<number>;
  shapes: DrawnShape[];
  spot: StartLabelSpot;
  /** The label's box as drawn, the same in the tile and in Zoom. */
  box: TestBox;
}

/**
 * Place the label for these cuts and this chosen atom, as a desktop tile and in Zoom on a 375 px phone, and check
 * what every path owes: the label is there, inside the SVG's own viewBox, at least START_LABEL_OBSTACLE_CLEARANCE
 * from every drawn shape (the chosen marker included), found within the bounded search, and beside its piece unless
 * it says "closest", which is allowed only when no clear spot of an independent sweep is beside the piece.
 */
function placeLabel(smiles: string, cuts: number[] | undefined, startAtom: number): PlacedLabel {
  const depiction = drawn(smiles);
  const fragments = fragmentsStartingAtAtom(cuts ? fragmentsForCuts(smiles, cuts) : defaultCuts(smiles)!.fragments, startAtom);
  const piece = new Set(fragments.templates[0]!.atoms.flatMap(atom => atom.source === undefined ? [] : [atom.source]));
  expect(piece.has(startAtom)).toBe(true);
  const cutSet = new Set(fragments.cuts);
  const shapes = drawnShapes(depiction, cutSet, true, startAtom);
  const spot = startLabelPosition(depiction, piece, cutSet, shapes);
  expect(spot.evaluated).toBeLessThanOrEqual(startLabelSpotLimit(depiction.atoms.length));
  const box = labelBoxAt(spot.x, spot.y);
  for (const [view, options] of [
    ["desktop tile", { startAtom }],
    ["375 px Zoom", { scale: zoomScale(depiction, { width: 335, height: 600 }), hitInset: ZOOM_HIT_INSET, startAtom }]
  ] as const) {
    const { element } = drawTile(document, smiles, fragments, "label", options);
    const labels = element.querySelectorAll(".b-start-label");
    expect(labels, view).toHaveLength(1);
    expect([Number(labels[0]!.getAttribute("x")), Number(labels[0]!.getAttribute("y"))], view).toEqual([spot.x, spot.y]);
    expect(element.querySelectorAll(".b-cut-mark"), view).toHaveLength(fragments.cuts.length);
    expectDrawnAs(element, shapes);
    const [left, top, width, height] = element.getAttribute("viewBox")!.split(" ").map(Number) as [number, number, number, number];
    expect([left, top], view).toEqual([0, 0]);
    expect(box.left, view).toBeGreaterThanOrEqual(left);
    expect(box.top, view).toBeGreaterThanOrEqual(top);
    expect(box.right, view).toBeLessThanOrEqual(left + width);
    expect(box.bottom, view).toBeLessThanOrEqual(top + height);
  }
  expect(shapes.filter(shape => shape.className.includes("b-atom-target-chosen"))).toHaveLength(1);
  for (const shape of shapes) expect(clearance(shape, box), JSON.stringify(shape)).toBeGreaterThanOrEqual(START_LABEL_OBSTACLE_CLEARANCE);
  if (spot.by === "closest") expect(besideSpots(depiction, piece, shapes, 4)).toEqual([]);
  else expect(isBeside(depiction, piece, box)).toBe(true);
  return { depiction, piece, shapes, spot, box };
}

const pieceDistance = (depiction: Drawn, piece: ReadonlySet<number>, box: TestBox) =>
  Math.min(...depiction.atoms.filter((_, atom) => piece.has(atom)).map(atom => distanceToBox(atom.x, atom.y, box)));
const otherDistance = (depiction: Drawn, piece: ReadonlySet<number>, box: TestBox) =>
  Math.min(...depiction.atoms.filter((_, atom) => !piece.has(atom)).map(atom => distanceToBox(atom.x, atom.y, box)));

const isBeside = (depiction: Drawn, piece: ReadonlySet<number>, box: TestBox) => pieceDistance(depiction, piece, box) < otherDistance(depiction, piece, box);

/** The clear spots beside the piece on a lattice over the frame, `step` units apart. */
function besideSpots(depiction: Drawn, piece: ReadonlySet<number>, shapes: readonly DrawnShape[], step: number): { x: number; y: number }[] {
  const spots: { x: number; y: number }[] = [];
  for (let x = START_LABEL_BOX_WIDTH / 2; x <= depiction.width - START_LABEL_BOX_WIDTH / 2; x += step) {
    for (let y = START_LABEL_BOX_HEIGHT / 2; y <= depiction.height - START_LABEL_BOX_HEIGHT / 2; y += step) {
      const box = labelBoxAt(x, y);
      if (isBeside(depiction, piece, box) && shapes.every(shape => clearance(shape, box) >= START_LABEL_OBSTACLE_CLEARANCE)) spots.push({ x, y });
    }
  }
  return spots;
}

/** The SVG draws exactly the shapes in the list: same elements, geometry, stroke widths and classes, in order. */
function expectDrawnAs(element: Element, shapes: readonly DrawnShape[]): void {
  const numbers = (node: Element, names: string[]) => names.map(name => Number(node.getAttribute(name)));
  const lines = shapes.flatMap(shape => shape.kind === "line" ? [[shape.className, shape.x1, shape.y1, shape.x2, shape.y2, shape.strokeWidth]] : []);
  expect([...element.querySelectorAll(".b-bonds line")].map(node => [node.getAttribute("class"), ...numbers(node, ["x1", "y1", "x2", "y2", "stroke-width"])])).toEqual(lines);
  for (const [group, role] of [[".b-atom-targets", "atom-marker"], [".b-atoms", "atom-background"]] as const) {
    const circles = shapes.flatMap(shape => shape.kind === "circle" && shape.role === role ? [[shape.className, shape.cx, shape.cy, shape.r, shape.strokeWidth]] : []);
    expect([...element.querySelectorAll(`${group} circle`)].map(node => [node.getAttribute("class"), ...numbers(node, ["cx", "cy", "r", "stroke-width"])])).toEqual(circles);
  }
  const texts = shapes.flatMap(shape => shape.kind === "text" ? [[shape.text, shape.x, shape.y]] : []);
  expect([...element.querySelectorAll(".b-atoms text")].map(node => [node.textContent, ...numbers(node, ["x", "y"])])).toEqual(texts);
}

const findAtom = (smiles: string, matches: (molecule: OCL.Molecule, atom: number) => boolean): number => {
  const molecule = cutTarget(smiles).molecule;
  const found = Array.from({ length: molecule.getAllAtoms() }, (_, atom) => atom).find(atom => matches(molecule, atom));
  if (found === undefined) throw new Error("atom not found");
  return found;
};

const centreOf = (depiction: Drawn, atoms: number[]) => ({
  x: atoms.reduce((sum, atom) => sum + depiction.atoms[atom]!.x, 0) / atoms.length,
  y: atoms.reduce((sum, atom) => sum + depiction.atoms[atom]!.y, 0) / atoms.length
});

describe("the tile drawing", () => {
  it.each(["CCOC(C)=O", "COc1ccc(Br)cc1", "[O-][N+](=O)c1ccccc1", "[13CH3]C(=O)OC", "CC1CCCCC1", "C=CC#N"].map(canonical))("draws %s bond for bond", smiles => {
    const depiction = depictTargetSmiles(smiles);
    expect(depiction.status).toBe("drawn");
    if (depiction.status !== "drawn") return;
    const molecule = cutTarget(smiles).molecule;
    expect(depiction.bonds.map(bond => [bond.index, bond.from, bond.to, bond.order])).toEqual(
      Array.from({ length: molecule.getAllBonds() }, (_, bond) => [bond, molecule.getBondAtom(0, bond), molecule.getBondAtom(1, bond), molecule.getBondOrder(bond)]));
    const fragments = defaultCuts(smiles)!.fragments;
    const { element, editable } = drawTile(document, smiles, fragments, "x");
    expect(editable).toBe(true);
    const hits = [...element.querySelectorAll(".b-bond-hit")];
    expect(hits.map(hit => Number(hit.getAttribute("data-bond")))).toEqual(depiction.bonds.map(bond => bond.index));
    for (const hit of hits) {
      expect(Number(hit.getAttribute("stroke-width"))).toBeGreaterThanOrEqual(24);
      expect(hit.getAttribute("tabindex")).toBe("0");
      expect(hit.getAttribute("aria-pressed")).toBe(String(fragments.cuts.includes(Number(hit.getAttribute("data-bond")))));
    }
    expect(element.querySelectorAll(".b-cut-mark")).toHaveLength(fragments.cuts.length);
    expect(element.querySelectorAll(".b-start-label")).toHaveLength(fragments.startHere === null ? 0 : 1);
    const atomHits = [...element.querySelectorAll(".b-atom-hit")];
    expect(atomHits.map(hit => Number(hit.getAttribute("data-atom")))).toEqual(depiction.atoms.map((_, atom) => atom));
    expect(element.querySelectorAll(".b-atom-target")).toHaveLength(depiction.atoms.length);
    expect(ATOM_HIT_RADIUS_PX).toBe(22);
    for (const hit of atomHits) {
      expect(hit.tagName).toBe("circle");
      expect(Number(hit.getAttribute("r"))).toBeGreaterThan(0);
      expect(Number(hit.getAttribute("r"))).toBeLessThanOrEqual(ATOM_HIT_RADIUS_PX);
      expect(hit.getAttribute("tabindex")).toBe("0");
      expect(hit.getAttribute("role")).toBe("button");
      expect(hit.getAttribute("aria-label")).toContain("Start here");
    }
  });

  it("marks the atom chosen for Start here", () => {
    const smiles = canonical("CCNCC");
    const molecule = cutTarget(smiles).molecule;
    const nitrogen = Array.from({ length: molecule.getAllAtoms() }, (_, atom) => atom).find(atom => molecule.getAtomLabel(atom) === "N")!;
    const fragments = fragmentsStartingAtAtom(defaultCuts(smiles)!.fragments, nitrogen);
    const { element } = drawTile(document, smiles, fragments, "diethylamine", { startAtom: nitrogen });
    expect(element.querySelector(`[data-atom="${nitrogen}"]`)!.getAttribute("aria-pressed")).toBe("true");
    expect(element.querySelector(".b-atom-target-chosen")).not.toBeNull();
    expect(element.querySelectorAll("[data-atom][aria-pressed=\"true\"]")).toHaveLength(1);
    const markers = element.querySelector(".b-atom-targets")!;
    const labels = element.querySelector(".b-atoms")!;
    expect(markers.compareDocumentPosition(labels) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(labels.textContent).toContain("NH");
  });

  it.each([
    ["a 12-carbon chain on a 375 px phone", "C".repeat(12)],
    ["diethylamine", "CCNCC"]
  ])("keeps every bond midpoint on its bond and every atom centre on its atom: %s", (_name, raw) => {
    const smiles = canonical(raw);
    const depiction = depictTargetSmiles(smiles);
    if (depiction.status !== "drawn") throw new Error("not drawn");
    const { element } = drawTile(document, smiles, defaultCuts(smiles)!.fragments, "hit test");
    // The phone's 375 px page leaves the tile drawing about 335 px (the page test uses the same fit).
    const scale = Math.min(1, 335 / depiction.width);
    depiction.atoms.forEach((atom, index) => {
      const radius = Number(element.querySelector(`[data-atom="${index}"]`)!.getAttribute("r"));
      const shortest = Math.min(...depiction.bonds.filter(bond => bond.from === index || bond.to === index).map(bond => {
        const a = depiction.atoms[bond.from]!;
        const b = depiction.atoms[bond.to]!;
        return Math.hypot(b.x - a.x, b.y - a.y);
      }));
      expect(radius * scale).toBeLessThanOrEqual(ATOM_HIT_RADIUS_PX + 1e-9);
      expect(radius).toBeLessThanOrEqual(shortest * ATOM_HIT_BOND_SHARE + 1e-9);
      expect(targetAt(element, atom.x, atom.y, scale)).toEqual({ kind: "atom", index });
    });
    for (const bond of depiction.bonds) {
      const a = depiction.atoms[bond.from]!;
      const b = depiction.atoms[bond.to]!;
      const hit = element.querySelector(`[data-bond="${bond.index}"]`)!;
      const drawnLength = Math.hypot(b.x - a.x, b.y - a.y);
      const targetLength = Math.hypot(Number(hit.getAttribute("x2")) - Number(hit.getAttribute("x1")), Number(hit.getAttribute("y2")) - Number(hit.getAttribute("y1")));
      expect(targetLength / drawnLength).toBeGreaterThanOrEqual(0.4 - 1e-9);
      expect(targetAt(element, (a.x + b.x) / 2, (a.y + b.y) / 2, scale)).toEqual({ kind: "bond", index: bond.index });
    }
  });

  it("labels hetero atoms, isotopes and charges", () => {
    const depiction = depictTargetSmiles(canonical("[13CH3]C(=O)[O-]"));
    if (depiction.status !== "drawn") throw new Error("not drawn");
    const labels = depiction.atoms.map(atom => atom.label).filter(Boolean);
    expect(labels).toContain("¹³CH₃");
    expect(labels).toContain("O⁻");
  });

  it("has no Start here for one card", () => {
    const smiles = canonical("c1ccccc1");
    const fragments = fragmentsForCuts(smiles, []);
    expect(fragments.startHere).toBeNull();
    const { element } = drawTile(document, smiles, fragments, "benzene");
    expect(element.querySelector(".b-start-label")).toBeNull();
    expect(element.querySelector("[data-atom]")).toBeNull();
    expect(element.querySelector(".b-atom-target")).toBeNull();
    expect(element.getAttribute("aria-label")).not.toContain("atom to start");
  });

  it("keeps tap targets wide on screen when the drawing is scaled down", () => {
    expect(BOND_HIT_PX).toBeGreaterThanOrEqual(24);
  });

  it("says when a structure is not drawn, and lists the cuts as text", () => {
    expect(depictTargetSmiles("C(")).toEqual({ status: "declined", reason: NOT_DRAWN });
    const { element, editable } = drawTile(document, "C(", { cuts: [1, 3], templates: [], readBack: [], startHere: null }, "x");
    expect(editable).toBe(false);
    expect(element.textContent).toBe(`${NOT_DRAWN} Cut bonds (by number): 1, 3.`);
  });

  it.each([
    ["cyclopropane", "C1CC1"],
    ["cyclobutane", "C1CCC1"],
    ["fused cyclopropane and cyclobutane", "C1CC2CC12"]
  ])("keeps adjacent Zoom bond targets apart in %s", (_name, raw) => {
    const smiles = canonical(raw);
    const depiction = depictTargetSmiles(smiles);
    if (depiction.status !== "drawn") throw new Error("not drawn");
    const scale = zoomScale(depiction);
    const { element } = drawTile(document, smiles, defaultCuts(smiles)!.fragments, "small ring", { scale, hitInset: ZOOM_HIT_INSET });
    const segments = depiction.bonds.map(bond => {
      const hit = element.querySelector(`[data-bond="${bond.index}"]`)!;
      return { bond: bond.index, x1: Number(hit.getAttribute("x1")), y1: Number(hit.getAttribute("y1")), x2: Number(hit.getAttribute("x2")), y2: Number(hit.getAttribute("y2")) };
    });
    for (let i = 0; i < segments.length; i++) {
      for (let j = i + 1; j < segments.length; j++) {
        const a = depiction.bonds[i]!;
        const b = depiction.bonds[j]!;
        if (a.from !== b.from && a.from !== b.to && a.to !== b.from && a.to !== b.to) continue;
        expect(segmentDistance(segments[i]!, segments[j]!) * scale).toBeGreaterThanOrEqual(BOND_HIT_PX + ZOOM_CLEARANCE_PX - 1e-7);
      }
    }
  });

  it("enlarges a small molecule in the cut view to fill it, bonds capped at MAX_ZOOM_BOND_PX; a long chain keeps its parting scale", () => {
    const ethane = depictTargetSmiles("CC");
    if (ethane.status !== "drawn") throw new Error("not drawn");
    expect(zoomScale(ethane)).toBe(1);
    const filled = zoomScale(ethane, { width: 700, height: 500 });
    expect(filled).toBeCloseTo(MAX_ZOOM_BOND_PX / 46, 9);
    expect(ethane.width * filled).toBeLessThanOrEqual(700);
    // A narrow view: the drawing fills its width, no more.
    expect(zoomScale(ethane, { width: 150, height: 500 })).toBeCloseTo(150 / ethane.width, 9);
    const chain = depictTargetSmiles("C".repeat(40));
    if (chain.status !== "drawn") throw new Error("not drawn");
    expect(zoomScale(chain, { width: 335, height: 600 })).toBe(zoomScale(chain));
    expect(zoomScale(chain, { width: 335, height: 600 })).toBeLessThanOrEqual(MAX_ZOOM);
  });
});

describe("the Start here label", () => {
  it("has a frame 7 units taller above and below than the drawing's 26-unit margin, with no atom moved against another", () => {
    const smiles = canonical("CCOC(C)=O");
    const depiction = drawn(smiles);
    const ys = depiction.atoms.map(atom => atom.y);
    const xs = depiction.atoms.map(atom => atom.x);
    expect(Math.min(...ys)).toBe(33);
    expect(depiction.height - Math.max(...ys)).toBeCloseTo(33, 9);
    expect(Math.min(...xs)).toBe(26);
    expect(depiction.width - Math.max(...xs)).toBeCloseTo(26, 9);
    const copy = cutTarget(smiles).molecule.getCompactCopy();
    copy.inventCoordinates();
    const unit = 46 / copy.getAverageBondLength(false);
    depiction.atoms.forEach((atom, index) => {
      expect(atom.x - depiction.atoms[0]!.x).toBeCloseTo((copy.getAtomX(index) - copy.getAtomX(0)) * unit, 6);
      expect(atom.y - depiction.atoms[0]!.y).toBeCloseTo((copy.getAtomY(index) - copy.getAtomY(0)) * unit, 6);
    });
  });

  it("takes the drawn shapes' stroke widths and radii from depiction.ts, never from builder.css", () => {
    const css = readFileSync(join(import.meta.dirname, "builder.css"), "utf8");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => /\.b-(bond|bond-cut|cut-mark|atom-target|atom-target-chosen|atom-bg)(?![\w-])/.test(selector!));
    expect(rules.length).toBeGreaterThanOrEqual(6);
    for (const [, selector, body] of rules) expect(body, selector).not.toMatch(/(?:^|[;\s])(?:stroke-width|r|transform|scale)\s*:/);
  });

  // One-atom pieces: [x, y] of the label from its atom. Those marked "earlier" have not moved.
  it.each([
    ["phthalic acid's hydroxyl oxygen", "O=C(O)c1ccccc1C(=O)O", "earlier", [54.24, -10.79], (molecule: OCL.Molecule, atom: number) => molecule.getAtomLabel(atom) === "O" && molecule.getAllHydrogens(atom) > 0],
    ["caffeine's non-ring nitrogen", "Cn1c(=O)c2c(ncn2C)n(C)c1=O", "earlier", [-54.24, -10.79], (molecule: OCL.Molecule, atom: number) => molecule.getAtomLabel(atom) === "N" && !molecule.isAromaticAtom(atom)],
    ["ethyl acetate's CH2", "CCOC(C)=O", "earlier", [0, -32.5], (molecule: OCL.Molecule, atom: number) => molecule.getAllHydrogens(atom) === 2],
    // These two sat 10.81 from the atom, 0.19 inside the chosen marker (radius 11); they are now 15 from it.
    ["ethyl acetate's ester oxygen", "CCOC(C)=O", "beside", [39.36, 22.07], (molecule: OCL.Molecule, atom: number) => molecule.getAtomLabel(atom) === "O" && molecule.getConnAtoms(atom) === 2],
    ["diethylamine's nitrogen", "CCNCC", "beside", [39.36, 22.07], (molecule: OCL.Molecule, atom: number) => molecule.getAtomLabel(atom) === "N"]
  ] as const)("keeps a one-atom piece's label where it was, or moves it just clear: %s", (_name, raw, by, [x, y], matches) => {
    const smiles = canonical(raw);
    const startAtom = findAtom(smiles, matches);
    const { depiction, piece, spot, box } = placeLabel(smiles, undefined, startAtom);
    expect(piece.size).toBe(1);
    expect(spot.by).toBe(by);
    expect(spot.x - depiction.atoms[startAtom]!.x).toBeCloseTo(x, 1);
    expect(spot.y - depiction.atoms[startAtom]!.y).toBeCloseTo(y, 1);
    expect(pieceDistance(depiction, piece, box)).toBeLessThan(otherDistance(depiction, piece, box));
  });

  it("sits beside ethyl acetate's two-atom carbonyl piece (C=O, chosen by its carbon)", () => {
    const smiles = canonical("CCOC(C)=O");
    const { piece, spot } = placeLabel(smiles, undefined, findAtom(smiles, (molecule, atom) => molecule.getAtomLabel(atom) === "C" && molecule.getConnAtoms(atom) === 3));
    expect(piece.size).toBe(2);
    expect(spot.by).toBe("beside");
  });

  it.each([["acetophenone", "CC(=O)c1ccccc1"], ["ethylbenzene", "CCc1ccccc1"]])("sits in the uncut ring of %s, and beside its other piece", (_name, raw) => {
    const smiles = canonical(raw);
    const molecule = cutTarget(smiles).molecule;
    const cuts = ringAttachmentCut(molecule);
    const ring = placeLabel(smiles, cuts, findAtom(smiles, (target, atom) => target.isAromaticAtom(atom)));
    expect(ring.piece.size).toBe(6);
    expect(ring.spot.by).toBe("ring");
    const centre = centreOf(ring.depiction, [...ring.piece]);
    expect(ring.spot.x).toBeCloseTo(centre.x, 9);
    expect(ring.spot.y).toBeCloseTo(centre.y, 9);
    const other = placeLabel(smiles, cuts, findAtom(smiles, (target, atom) => !target.isAromaticAtom(atom)));
    expect(other.piece.size).toBe(molecule.getAllAtoms() - 6);
    expect(other.spot.by).toBe("beside");
  });

  it("clears the outer line of a triple bond", () => {
    const { piece, shapes, spot } = placeLabel("CCC#CC1C(C)CC1", [1, 3], 2);
    expect([...piece].sort()).toEqual([2, 3]);
    expect(shapes.filter(shape => shape.kind === "line" && shape.role === "bond" && shape.bond === 2)).toHaveLength(3);
    expect(spot.by).toBe("beside");
  });

  it("sits beside one atom of a cut-up ring", () => {
    expect(placeLabel("N#CC1CCCC1", [1, 2, 3, 5, 6], 4).spot.by).toBe("beside");
  });

  it("sits at the centre of an uncut eight-membered ring", () => {
    const { depiction, piece, spot } = placeLabel("CC1CCCCCCC1", [0], 1);
    expect(piece.size).toBe(8);
    expect(spot.by).toBe("ring");
    const centre = centreOf(depiction, [...piece]);
    expect(spot.x).toBeCloseTo(centre.x, 9);
    expect(spot.y).toBeCloseTo(centre.y, 9);
  });

  it("gives no priority to the centre of a cut ring", () => {
    const smiles = "CC1CCCCCCC1";
    // The methyl and one ring bond cut: the ring's atoms are still one piece, but no longer an uncut ring.
    const ringBond = drawn(smiles).bonds.find(bond => bond.from > 1 && bond.to > 1)!.index;
    const { depiction, piece, spot } = placeLabel(smiles, [0, ringBond], 1);
    expect(piece.size).toBe(8);
    expect(spot.by).toBe("beside");
    const centre = centreOf(depiction, [1, 2, 3, 4, 5, 6, 7, 8]);
    expect(Math.hypot(spot.x - centre.x, spot.y - centre.y)).toBeGreaterThan(10);
  });

  it("sits beside the C-O piece of isopropanol cut from both methyls", () => {
    const { piece, spot } = placeLabel("CC(C)O", [0, 2], 1);
    expect(piece.has(1)).toBe(true);
    expect(spot.by).toBe("beside");
  });

  it("looks at a bounded number of spots for a 39-atom piece of a 40-carbon chain", () => {
    const { piece, spot } = placeLabel("C".repeat(40), [0], 39);
    expect(piece.size).toBe(39);
    expect(spot.by).toBe("beside");
    expect(startLabelSpotLimit(40)).toBe(4041);
    // All 24 near spots around each atom, and nothing further out once one of them is clear.
    expect(spot.evaluated).toBe(39 * 24);
  });

  it("keeps 4 units clear of every drawn shape", () => {
    // The other tests measure against this constant, so its value is pinned here.
    expect(START_LABEL_OBSTACLE_CLEARANCE).toBe(4);
  });

  it("places the label on a 40-carbon chain 50 times in under 2 seconds", () => {
    const smiles = "C".repeat(40);
    const depiction = drawn(smiles);
    const cuts = new Set([0]);
    const piece = new Set(fragmentsStartingAtAtom(fragmentsForCuts(smiles, [0]), 39).templates[0]!.atoms.flatMap(atom => atom.source === undefined ? [] : [atom.source]));
    const shapes = drawnShapes(depiction, cuts, true, 39);
    // Coarse on purpose: 50 placements take about 50 ms, and the best of three runs rides out a busy machine.
    const runs = Array.from({ length: 3 }, () => {
      const start = performance.now();
      for (let placement = 0; placement < 50; placement++) startLabelPosition(depiction, piece, cuts, shapes);
      return performance.now() - start;
    });
    expect(Math.min(...runs)).toBeLessThan(2000);
  });

  it("prefers a grid spot beside the piece to a closer clear spot beside another piece", () => {
    // Laid out by hand: long bonds close above and below the piece keep the label away from it, and the row of atoms
    // at the bottom is nearer to every clear spot down there. Only above the top long bond is one beside the piece.
    const line = (y: number) => [{ x: 26, y }, { x: 374, y }];
    const depiction: Drawn = {
      status: "drawn", width: 400, height: 190, atomLabels: [],
      atoms: [{ x: 177, y: 90 }, { x: 223, y: 90 }, ...line(60), ...line(77), ...line(103), ...Array.from({ length: 9 }, (_, at) => ({ x: 40 + at * 40, y: 142 }))],
      bonds: [[0, 1], [2, 3], [4, 5], [6, 7]].map(([from, to], index) => ({ index, from: from!, to: to!, order: 1 }))
    };
    const piece = new Set([0, 1]);
    const shapes = drawnShapes(depiction, new Set(), true, 0);
    const isClear = (box: TestBox) => shapes.every(shape => clearance(shape, box) >= START_LABEL_OBSTACLE_CLEARANCE);
    const spot = startLabelPosition(depiction, piece, new Set(), shapes);
    const box = labelBoxAt(spot.x, spot.y);
    expect(spot.by).toBe("beside");
    // Past every spot around the two piece atoms (48 directions x 4 distances each): the grid found it.
    expect(spot.evaluated).toBeGreaterThan(2 * 48 * 4);
    expect(isClear(box)).toBe(true);
    expect(isBeside(depiction, piece, box)).toBe(true);
    const foreign = labelBoxAt(200, 118);
    expect(isClear(foreign)).toBe(true);
    expect(isBeside(depiction, piece, foreign)).toBe(false);
    expect(pieceDistance(depiction, piece, foreign)).toBeLessThan(pieceDistance(depiction, piece, box));
  });

  it("gives up a one-atom piece's earlier spot when another piece's atom is nearer to it", () => {
    // The earlier spots were 46 and 100 units from their atom, beside other pieces.
    for (const [smiles, cuts, atom, earlier] of [["CC1(C)C(C)(C)C1(C)C", [1], 2, 46], ["FS(F)(F)(F)(F)CC", [1], 2, 100]] as const) {
      const { depiction, piece, spot, box } = placeLabel(smiles, [...cuts], atom);
      expect(piece.size).toBe(1);
      expect(spot.by).not.toBe("earlier");
      expect(pieceDistance(depiction, piece, box)).toBeLessThan(earlier - 5);
    }
  });

  it("sits at the closest clear spot when none is beside its piece: sulfur hexafluoride's sulfur", () => {
    const { depiction, piece, shapes, spot, box } = placeLabel("FS(F)(F)(F)(F)F", [0, 1, 2, 3, 4, 5], 1);
    expect([...piece]).toEqual([1]);
    expect(spot.by).toBe("closest");
    // Every clear spot on a one-unit lattice over the frame: none is beside the sulfur, none is closer to it.
    let closest = Infinity;
    let beside = 0;
    for (let x = START_LABEL_BOX_WIDTH / 2; x <= depiction.width - START_LABEL_BOX_WIDTH / 2; x++) {
      for (let y = START_LABEL_BOX_HEIGHT / 2; y <= depiction.height - START_LABEL_BOX_HEIGHT / 2; y++) {
        const at = labelBoxAt(x, y);
        const distance = pieceDistance(depiction, piece, at);
        const nearest = distance < otherDistance(depiction, piece, at);
        if (distance >= closest && !nearest) continue;
        if (shapes.some(shape => clearance(shape, at) < START_LABEL_OBSTACLE_CLEARANCE)) continue;
        closest = Math.min(closest, distance);
        if (nearest) beside++;
      }
    }
    expect(beside).toBe(0);
    expect(pieceDistance(depiction, piece, box)).toBeLessThanOrEqual(closest + 1);
  });

  it.each([
    "CC", "C#CC", "CCC#CC1C(C)CC1", "CC(C)O", "[13CH3]C(=O)OC", "FS(F)(F)(F)(F)F", "O=C(O)c1ccccc1C(=O)O", "Cn1c(=O)c2c(ncn2C)n(C)c1=O",
    "CC(C)(C)C(C)(C)C", "OCC1OC(O)C(O)C(O)C1O", "C1CCCCCCCCCCC1C"
  ])("is always placed, and the grid's first row is always clear: every atom of %s, every single bond cut or just one", smiles => {
    const molecule = cutTarget(smiles).molecule;
    const single = drawn(smiles).bonds.filter(bond => bond.order === 1 && !molecule.isAromaticBond(bond.index)).map(bond => bond.index);
    for (const cuts of [single, single.slice(0, 1)]) {
      if (fragmentsForCuts(smiles, cuts).startHere === null) continue;
      drawn(smiles).atoms.forEach((_, atom) => {
        const { depiction, shapes } = placeLabel(smiles, cuts, atom);
        for (let column = 0; column < 16; column++) {
          const box = labelBoxAt(START_LABEL_BOX_WIDTH / 2 + (depiction.width - START_LABEL_BOX_WIDTH) * column / 15, START_LABEL_BOX_HEIGHT / 2);
          expect(Math.min(...shapes.map(shape => clearance(shape, box)))).toBeGreaterThanOrEqual(START_LABEL_OBSTACLE_CLEARANCE);
        }
      });
    }
  });
});
