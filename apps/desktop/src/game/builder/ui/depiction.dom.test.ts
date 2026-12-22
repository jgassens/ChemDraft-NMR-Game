// @vitest-environment jsdom
/**
 * The tiles' structure drawing: every bond of the cut target drawn between its own verified atoms, a tap target
 * on every bond at least 24 px across, cut marks on exactly the cut bonds, Start here on the heaviest piece,
 * and an honest "not drawn" state with the cuts as text.
 */
import * as OCL from "openchemlib";
import { describe, expect, it } from "vitest";
import { cutTarget, defaultCuts, fragmentsForCuts, fragmentsStartingAtAtom } from "../core/cuts";
import { ATOM_HIT_BOND_SHARE, ATOM_HIT_RADIUS_PX, BOND_HIT_PX, depictTargetSmiles, drawTile, MAX_ZOOM, MAX_ZOOM_BOND_PX, NOT_DRAWN, segmentDistance, START_LABEL_BOX_HEIGHT, START_LABEL_BOX_WIDTH, ZOOM_CLEARANCE_PX, ZOOM_HIT_INSET, zoomScale } from "./depiction";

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

function segmentIntersectsBox(line: Element, box: TestBox): boolean {
  const x1 = Number(line.getAttribute("x1"));
  const y1 = Number(line.getAttribute("y1"));
  const dx = Number(line.getAttribute("x2")) - x1;
  const dy = Number(line.getAttribute("y2")) - y1;
  let enter = 0;
  let leave = 1;
  for (const [origin, delta, minimum, maximum] of [[x1, dx, box.left, box.right], [y1, dy, box.top, box.bottom]] as const) {
    if (delta === 0) {
      if (origin < minimum || origin > maximum) return false;
      continue;
    }
    const a = (minimum - origin) / delta;
    const b = (maximum - origin) / delta;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
    if (enter > leave) return false;
  }
  return true;
}

function boxesIntersect(a: TestBox, b: TestBox): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function distanceToBox(x: number, y: number, box: TestBox): number {
  const nearestX = Math.min(Math.max(x, box.left), box.right);
  const nearestY = Math.min(Math.max(y, box.top), box.bottom);
  return Math.hypot(x - nearestX, y - nearestY);
}

function circleIntersectsBox(circle: Element, box: TestBox): boolean {
  return distanceToBox(Number(circle.getAttribute("cx")), Number(circle.getAttribute("cy")), box) < Number(circle.getAttribute("r"));
}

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

  it.each([
    {
      name: "phthalic acid's hydroxyl oxygen",
      smiles: "O=C(O)c1ccccc1C(=O)O",
      start: (molecule: OCL.Molecule) => Array.from({ length: molecule.getAllAtoms() }, (_, atom) => atom).find(atom => molecule.getAtomLabel(atom) === "O" && molecule.getAllHydrogens(atom) > 0)
    },
    {
      name: "caffeine's non-ring nitrogen",
      smiles: "Cn1c(=O)c2c(ncn2C)n(C)c1=O",
      start: (molecule: OCL.Molecule) => Array.from({ length: molecule.getAllAtoms() }, (_, atom) => atom).find(atom => molecule.getAtomLabel(atom) === "N" && !molecule.isAromaticAtom(atom))
    },
    {
      name: "ethyl acetate's ester oxygen",
      smiles: "CCOC(C)=O",
      start: (molecule: OCL.Molecule) => Array.from({ length: molecule.getAllAtoms() }, (_, atom) => atom).find(atom => molecule.getAtomLabel(atom) === "O" && molecule.getConnAtoms(atom) === 2)
    },
    {
      name: "ethyl acetate's carbonyl carbon",
      smiles: "CCOC(C)=O",
      start: (molecule: OCL.Molecule) => Array.from({ length: molecule.getAllAtoms() }, (_, atom) => atom).find(atom => molecule.getAtomLabel(atom) === "C" && Array.from({ length: molecule.getAllBonds() }, (_, bond) => bond).some(bond => {
        if (molecule.getBondOrder(bond) !== 2) return false;
        const other = molecule.getBondAtom(0, bond) === atom ? molecule.getBondAtom(1, bond) : molecule.getBondAtom(1, bond) === atom ? molecule.getBondAtom(0, bond) : -1;
        return other >= 0 && molecule.getAtomLabel(other) === "O";
      }))
    },
    {
      name: "diethylamine's nitrogen",
      smiles: "CCNCC",
      start: (molecule: OCL.Molecule) => Array.from({ length: molecule.getAllAtoms() }, (_, atom) => atom).find(atom => molecule.getAtomLabel(atom) === "N")
    },
    {
      name: "acetophenone's phenyl ring",
      smiles: "CC(=O)c1ccccc1",
      start: (molecule: OCL.Molecule) => Array.from({ length: molecule.getAllAtoms() }, (_, atom) => atom).find(atom => molecule.isAromaticAtom(atom)),
      cut: ringAttachmentCut
    },
    {
      name: "acetophenone's non-ring piece",
      smiles: "CC(=O)c1ccccc1",
      start: (molecule: OCL.Molecule) => Array.from({ length: molecule.getAllAtoms() }, (_, atom) => atom).find(atom => molecule.getAtomLabel(atom) === "C" && molecule.getConnAtoms(atom) === 3),
      cut: ringAttachmentCut
    },
    {
      name: "ethylbenzene's phenyl ring",
      smiles: "CCc1ccccc1",
      start: (molecule: OCL.Molecule) => Array.from({ length: molecule.getAllAtoms() }, (_, atom) => atom).find(atom => molecule.isAromaticAtom(atom)),
      cut: ringAttachmentCut
    }
  ])("places Start here beside its own piece and clear of every drawn obstacle: $name", testCase => {
    const { smiles: raw, start } = testCase;
    const smiles = canonical(raw);
    const molecule = cutTarget(smiles).molecule;
    const startAtom = start(molecule);
    expect(startAtom).not.toBeUndefined();
    if (startAtom === undefined) throw new Error("atom not found");
    const depiction = depictTargetSmiles(smiles);
    if (depiction.status !== "drawn") throw new Error("not drawn");
    const cutFragments = "cut" in testCase && testCase.cut ? fragmentsForCuts(smiles, testCase.cut(molecule)) : defaultCuts(smiles)!.fragments;
    const fragments = fragmentsStartingAtAtom(cutFragments, startAtom);
    const startAtoms = new Set(fragments.templates[0]!.atoms.flatMap(atom => atom.source === undefined ? [] : [atom.source]));
    for (const view of ["desktop tile", "375 px Zoom"] as const) {
      const { element } = view === "desktop tile"
        ? drawTile(document, smiles, fragments, "label clearance", { startAtom })
        : drawTile(document, smiles, fragments, "label clearance", { scale: zoomScale(depiction, { width: 335, height: 600 }), hitInset: ZOOM_HIT_INSET, startAtom });
      const label = element.querySelector(".b-start-label");
      expect(label, view).not.toBeNull();
      expect(element.querySelectorAll(".b-cut-mark").length).toBeGreaterThan(0);
      const x = Number(label!.getAttribute("x"));
      const y = Number(label!.getAttribute("y"));
      const box = { left: x - START_LABEL_BOX_WIDTH / 2, right: x + START_LABEL_BOX_WIDTH / 2, top: y - START_LABEL_BOX_HEIGHT / 2, bottom: y + START_LABEL_BOX_HEIGHT / 2 };
      const nearest = depiction.atoms.reduce((best, atom, index) => {
        const distance = distanceToBox(atom.x, atom.y, box);
        return distance < best.distance ? { index, distance } : best;
      }, { index: -1, distance: Infinity });
      expect(startAtoms.has(nearest.index), `${view}: nearest atom ${nearest.index}`).toBe(true);
      expect(box.left, view).toBeGreaterThanOrEqual(0);
      expect(box.top, view).toBeGreaterThanOrEqual(0);
      expect(box.right, view).toBeLessThanOrEqual(depiction.width);
      expect(box.bottom, view).toBeLessThanOrEqual(depiction.height);
      for (const line of element.querySelectorAll(".b-bond, .b-cut-mark")) expect(segmentIntersectsBox(line, box), `${view}: ${line.outerHTML}`).toBe(false);
      for (const atomLabel of element.querySelectorAll(".b-atom-label")) {
        const atomX = Number(atomLabel.getAttribute("x"));
        const atomY = Number(atomLabel.getAttribute("y"));
        const halfWidth = Math.max(18, [...(atomLabel.textContent ?? "")].length * 7) / 2;
        const atomBox = { left: atomX - halfWidth, right: atomX + halfWidth, top: atomY - 8, bottom: atomY + 8 };
        expect(boxesIntersect(box, atomBox), `${view}: ${atomLabel.outerHTML}`).toBe(false);
      }
      for (const circle of element.querySelectorAll(".b-atom-bg, .b-atom-target")) expect(circleIntersectsBox(circle, box), `${view}: ${circle.outerHTML}`).toBe(false);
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
