import { bridgeBondIndices } from "./bondGraph";
import type { ChemDraftDocument, MoleculeBond } from "./schemas";

/**
 * Recorded default sides (`display.doubleBondDefaultSide`) and rings.
 *
 * A recorded default matters only on an acyclic double bond: it lets an acyclic C=X draw centred
 * whatever side the app stored for it. A ring double bond is never centred by default, so a default
 * recorded on one changes nothing drawn. Ring bonds may carry one in memory (SMILES insertion and reaction-scheme
 * alignment record the sides they compute), and an edit never removes it: an edit changes
 * only the bonds it touches. The native writer drops them instead (`withoutRingDoubleBondDefaultSides`), so
 * a file with plain rings does not need the 1.2.4 reader for no visual benefit.
 *
 * - On a ring double bond, a left/right `doubleBondSide` with no `doubleBondSideSource` is the ring
 *   code's. Every writer of ring sides stores them that way: the benzene template and fused-ring
 *   templates, the Kekulé redraw (which clears any source), Clean Up and the ring-side repair
 *   (`reconcileRingDoubleBondSides`, which treats every sourceless ring side as its own to move, and
 *   drops "imported" when it does) and the Spin 3D flatten's ring interiors. A user's choice is stored
 *   with `doubleBondSideSource: "user"` and a file's with "imported", and both are kept.
 *   (A sourceless ring side in a file saved before sources were recorded is of unknown provenance; the
 *   ring code already treats it as its own and so does this.)
 * - When an edit turns such a ring double bond acyclic (erasing a ring bond or atom, breaking a bond),
 *   its sourceless side becomes a recorded default at that moment (`withRingDoubleBondDefaultSides`): the
 *   side was the app's, so an end relabelled O afterwards draws the C=O centred, as for a C=C drawn in a
 *   chain.
 */

/** Ids of the bonds that lie in a ring: every bond that is not a bridge of the molecule's bond graph. */
export function ringBondIds(bonds: readonly MoleculeBond[]): Set<string> {
  const bridges = bridgeBondIndices(bonds,
    (index, atomId) => bonds[index]!.fromAtomId === atomId ? bonds[index]!.toAtomId : bonds[index]!.fromAtomId,
    () => true);
  const result = new Set<string>();
  bonds.forEach((bond, index) => {
    if (bond.fromAtomId !== bond.toAtomId && !bridges.has(index)) result.add(bond.id);
  });
  return result;
}

const isLeftOrRight = (side: unknown): side is "left" | "right" => side === "left" || side === "right";

/**
 * `after`'s bonds with every double bond that was in a ring in `before` and is acyclic in `after`, still
 * with the sourceless left/right side it had there and no recorded default, given that side as its
 * default. Nothing else changes: a default already recorded is kept (on a ring bond too), and every other
 * bond is returned as it is. The same array when nothing changes.
 */
export function withRingDoubleBondDefaultSides(
  before: { readonly bonds: readonly MoleculeBond[] },
  after: { readonly bonds: readonly MoleculeBond[] }
): MoleculeBond[] {
  const bonds = after.bonds as MoleculeBond[];
  const previous = new Map(before.bonds.map(bond => [bond.id, bond]));
  const opened = (bond: MoleculeBond): boolean => {
    const side = bond.display?.doubleBondSide;
    if (bond.order !== "double" || !isLeftOrRight(side) || bond.display?.doubleBondSideSource !== undefined ||
        bond.display?.doubleBondDefaultSide !== undefined) return false;
    const was = previous.get(bond.id);
    return was?.order === "double" && was.display?.doubleBondSide === side && was.display?.doubleBondSideSource === undefined;
  };
  // Ring perception only when some bond could change.
  if (!bonds.some(opened)) return bonds;
  const ringNow = ringBondIds(bonds);
  let ringBefore: Set<string> | undefined;
  let result = bonds;
  bonds.forEach((bond, index) => {
    if (ringNow.has(bond.id) || !opened(bond) || !(ringBefore ??= ringBondIds(before.bonds)).has(bond.id)) return;
    if (result === bonds) result = [...bonds];
    result[index] = { ...bond, display: { ...bond.display, doubleBondDefaultSide: bond.display!.doubleBondSide as "left" | "right" } };
  });
  return result;
}

/** `bonds` with no recorded default on a bond in a ring; the same array when none carries one. */
export function withoutRingDoubleBondDefaultSideBonds(bonds: readonly MoleculeBond[]): MoleculeBond[] {
  const input = bonds as MoleculeBond[];
  if (!input.some(bond => bond.display?.doubleBondDefaultSide !== undefined)) return input;
  const ring = ringBondIds(input);
  let result = input;
  input.forEach((bond, index) => {
    if (!ring.has(bond.id) || bond.display?.doubleBondDefaultSide === undefined) return;
    const { doubleBondDefaultSide: _default, ...rest } = bond.display;
    const next: MoleculeBond = { ...bond, display: rest };
    if (!Object.keys(rest).length) delete next.display;
    if (result === input) result = [...input];
    result[index] = next;
  });
  return result;
}

/**
 * `document` with no recorded default on a ring bond, for the native writer only (editing keeps them): a
 * file whose only defaults would be on ring bonds stays readable by readers before 1.2.4. The same document
 * when nothing changes.
 */
export function withoutRingDoubleBondDefaultSides(document: ChemDraftDocument): ChemDraftDocument {
  let changed = false;
  const pages = document.pages.map(page => {
    let pageChanged = false;
    const objects = page.objects.map(object => {
      if (object.type !== "molecule") return object;
      const bonds = withoutRingDoubleBondDefaultSideBonds(object.bonds);
      if (bonds === object.bonds) return object;
      pageChanged = true;
      return { ...object, bonds };
    });
    if (!pageChanged) return page;
    changed = true;
    return { ...page, objects };
  });
  return changed ? { ...document, pages } : document;
}
