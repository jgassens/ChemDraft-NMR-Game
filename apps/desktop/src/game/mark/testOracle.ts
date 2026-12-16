/**
 * Test helper (imported by tests only): the oracle for Fragments mode's assembled structure, built from the
 * fragments' SMILES text alone, independently of assembly.ts and assembledStructure.ts. The fragments of
 * the current piece are written side by side ('.'), each joined pair of open valences becomes one
 * ring-closure bond (the '*' of each side replaced by the same ring number, its bond symbol kept; both
 * '*' may be in one fragment, a ring closed within it), and each
 * remaining '*' becomes [H] atoms, one per unit of its bond order. OpenChemLib reads the result
 * (oracleMolecule).
 *
 * Fragments mode builds no stereochemistry, so neither does the oracle: every '/' and '\' is read as a plain
 * single bond and every '@' is dropped, before anything else. Isotope labels, [1H] and [2H] included, are
 * kept as written: the oracle adds no label of its own.
 *
 * A fragment's open valences are numbered as its ports are: by their '[*:k]' label (k = port index + 1)
 * where the text labels them (templateText writes a production template that way), else in text order.
 */
import * as OCL from "openchemlib";

interface Token {
  kind: "atom" | "bond" | "open" | "close" | "ring" | "dot";
  text: string;
  star?: boolean;
  /** Stable identity across edits. */
  uid: number;
}

let nextUid = 0;

function tokenize(smiles: string): Token[] {
  const tokens: Token[] = [];
  const push = (kind: Token["kind"], text: string, star = false) => tokens.push({ kind, text, ...(star ? { star } : {}), uid: nextUid++ });
  for (let i = 0; i < smiles.length;) {
    const ch = smiles[i];
    if (ch === "[") {
      const close = smiles.indexOf("]", i);
      const text = smiles.slice(i, close + 1).replace(/@+/g, "");
      push("atom", text, text.slice(1).startsWith("*"));
      i = close + 1;
    } else if (ch === "*") {
      push("atom", "*", true);
      i++;
    } else if (/[BCNOPSFI]/.test(ch) || /[bcnops]/.test(ch)) {
      const two = smiles.slice(i, i + 2);
      if (two === "Cl" || two === "Br") {
        push("atom", two);
        i += 2;
      } else {
        push("atom", ch);
        i++;
      }
    } else if ("-=#$:".includes(ch)) {
      push("bond", ch);
      i++;
    } else if (ch === "/" || ch === "\\") {
      // No configuration: a directional bond is a single bond.
      push("bond", "-");
      i++;
    } else if (ch === "(") {
      push("open", ch);
      i++;
    } else if (ch === ")") {
      push("close", ch);
      i++;
    } else if (ch === "%") {
      push("ring", smiles.slice(i, i + 3));
      i += 3;
    } else if (/\d/.test(ch)) {
      push("ring", ch);
      i++;
    } else if (ch === ".") {
      push("dot", ch);
      i++;
    } else {
      throw new Error(`Oracle cannot read '${ch}' in ${smiles}`);
    }
  }
  return tokens;
}

const ORDER: Record<string, number> = { "=": 2, "#": 3, $: 4 };

/** Index of the atom an open valence (at `starIndex`) is bonded to, and the segment of tokens the star occupies. */
function locate(tokens: Token[], starIndex: number): { host: number; from: number; to: number; bond: string } {
  const before = tokens[starIndex - 1];
  const leading = !before || before.kind === "dot";
  if (leading) {
    // "*C..." or "*=C...": the star's neighbour is the next atom.
    let next = starIndex + 1;
    let bond = "";
    if (tokens[next]?.kind === "bond") bond = tokens[next++].text;
    return { host: next, from: starIndex, to: next - 1, bond };
  }
  let from = starIndex;
  let bond = "";
  if (before.kind === "bond") {
    bond = before.text;
    from = starIndex - 1;
  }
  // A branch holding only the star goes with it.
  if (tokens[from - 1]?.kind === "open" && tokens[starIndex + 1]?.kind === "close") {
    from -= 1;
    const to = starIndex + 1;
    return { host: hostBefore(tokens, from), from, to, bond };
  }
  return { host: hostBefore(tokens, from), from, to: starIndex, bond };
}

/** The atom a token at `index` is attached to: walk back over ring closures and whole branches. */
function hostBefore(tokens: Token[], index: number): number {
  let j = index - 1;
  while (j >= 0) {
    const token = tokens[j];
    if (token.kind === "atom") return j;
    if (token.kind === "close") {
      let depth = 0;
      for (; j >= 0; j--) {
        if (tokens[j].kind === "close") depth++;
        else if (tokens[j].kind === "open" && --depth === 0) break;
      }
    }
    j--;
  }
  throw new Error("Oracle: an open valence with no atom");
}

/** Where to insert after an atom: past its ring closures (with their bond symbols). */
function afterAtom(tokens: Token[], atom: number): number {
  let i = atom + 1;
  while (i < tokens.length && (tokens[i].kind === "ring" || (tokens[i].kind === "bond" && tokens[i + 1]?.kind === "ring"))) i++;
  return i;
}

function replaceStar(tokens: Token[], starUid: number, replacement: (bond: string) => Token[]): void {
  const starIndex = tokens.findIndex(token => token.uid === starUid);
  const { host, from, to, bond } = locate(tokens, starIndex);
  const hostUid = tokens[host].uid;
  tokens.splice(from, to - from + 1);
  const hostIndex = tokens.findIndex(token => token.uid === hostUid);
  tokens.splice(afterAtom(tokens, hostIndex), 0, ...replacement(bond));
}

const tok = (kind: Token["kind"], text: string): Token => ({ kind, text, uid: nextUid++ });

/** A fragment's open valences (token uids) in port order: by '[*:k]' label where labelled, else in text order. */
function starsInPortOrder(tokens: readonly Token[]): number[] {
  const stars = tokens.filter(token => token.star);
  const label = (token: Token) => Number(/^\[\*:(\d+)\]$/.exec(token.text)?.[1] ?? NaN);
  if (stars.length > 0 && stars.every(token => Number.isInteger(label(token)))) stars.sort((a, b) => label(a) - label(b));
  return stars.map(token => token.uid);
}

/**
 * The oracle SMILES of a piece (the current one): `fragments` (by fragment id) in the cluster, `joins` as pairs of
 * [fragment id, port index of the '*' in that fragment].
 */
export function oracleSmiles(
  fragments: ReadonlyMap<number, string>, joins: readonly (readonly [readonly [number, number], readonly [number, number]])[]
): string {
  const tokenized = new Map([...fragments].map(([id, smiles]) => [id, tokenize(smiles)]));
  const stars = new Map([...tokenized].map(([id, tokens]) => [id, starsInPortOrder(tokens)]));
  const used = new Set<number>();
  joins.forEach(([[fragA, starA], [fragB, starB]], index) => {
    const ring = `%${50 + index}`;
    for (const [fragment, star] of [[fragA, starA], [fragB, starB]] as const) {
      const uid = stars.get(fragment)![star];
      used.add(uid);
      replaceStar(tokenized.get(fragment)!, uid, bond => [...(bond ? [tok("bond", bond)] : []), tok("ring", ring)]);
    }
  });
  for (const [fragment, uids] of stars) {
    for (const uid of uids) {
      if (used.has(uid)) continue;
      replaceStar(tokenized.get(fragment)!, uid, bond => Array.from({ length: ORDER[bond] ?? 1 }, () => [
        tok("open", "("), tok("atom", "[H]"), tok("close", ")")
      ]).flat());
    }
  }
  return [...tokenized.values()].map(tokens => tokens.map(token => token.text).join("")).join(".");
}

/** OpenChemLib's reading of an oracle SMILES. */
export function oracleMolecule(smiles: string): OCL.Molecule {
  return OCL.Molecule.fromSmiles(smiles);
}

/** The graph of a fragment as production holds it (fragments.ts FragmentTemplate), for templateText. */
export interface TemplateGraph {
  atoms: readonly { element: string; charge: number; mass?: number; hCount: number }[];
  bonds: readonly { a1: number; a2: number; order: number }[];
}

/**
 * A production template's own graph written as SMILES text for the oracle, without its `smiles`: every
 * atom a bracket atom with its exact hydrogen count, every open valence '[*:k]' numbered by port (the k-th
 * open-valence atom of the template, as assembly.ts numbers ports), Kekulé orders, ring closures for the
 * bonds a depth-first walk from the first real atom does not take. Open valences are leaves, so each is a
 * branch or the last atom of its chain, which is how the oracle finds its host.
 */
export function templateText(template: TemplateGraph): string {
  const { atoms, bonds } = template;
  const isStar = (atom: number) => atoms[atom].element === "*";
  const portOf = new Map(atoms.map((_, index) => index).filter(isStar).map((atom, port) => [atom, port]));
  const symbol = (order: number) => ["", "", "=", "#"][order];
  const label = (atom: number) => {
    if (isStar(atom)) return `[*:${portOf.get(atom)! + 1}]`;
    const { element, charge, mass, hCount } = atoms[atom];
    const sign = charge === 0 ? "" : `${charge > 0 ? "+" : "-"}${Math.abs(charge) > 1 ? Math.abs(charge) : ""}`;
    return `[${mass ?? ""}${element}${hCount > 0 ? `H${hCount > 1 ? hCount : ""}` : ""}${sign}]`;
  };
  const seen = new Set<number>();
  const treeBonds = new Set<number>();
  const order: number[] = [];
  const walk = (atom: number) => {
    seen.add(atom);
    order.push(atom);
    bonds.forEach((bond, index) => {
      const other = bond.a1 === atom ? bond.a2 : bond.a2 === atom ? bond.a1 : -1;
      if (other < 0 || seen.has(other)) return;
      treeBonds.add(index);
      walk(other);
    });
  };
  const start = atoms.findIndex((_, index) => !isStar(index));
  walk(start);
  if (seen.size !== atoms.length) throw new Error("templateText: a disconnected template");
  // Ring closures: every bond the walk did not take, numbered 1, 2, ... on both of its atoms.
  const ringsAt = new Map<number, string[]>();
  let closures = 0;
  bonds.forEach((bond, index) => {
    if (treeBonds.has(index)) return;
    closures++;
    if (closures >= 50) throw new Error("templateText: ring numbers would meet the oracle's join numbers");
    const n = closures < 10 ? String(closures) : `%${closures}`;
    const first = order.indexOf(bond.a1) < order.indexOf(bond.a2) ? bond.a1 : bond.a2;
    const second = first === bond.a1 ? bond.a2 : bond.a1;
    ringsAt.set(first, [...(ringsAt.get(first) ?? []), `${symbol(bond.order)}${n}`]);
    ringsAt.set(second, [...(ringsAt.get(second) ?? []), `${n}`]);
  });
  const write = (atom: number, from: number): string => {
    const children = bonds.flatMap((bond, index) => {
      if (!treeBonds.has(index) || (bond.a1 !== atom && bond.a2 !== atom)) return [];
      const other = bond.a1 === atom ? bond.a2 : bond.a1;
      return other === from ? [] : [{ other, order: bond.order }];
    });
    const parts = children.map(child => `${symbol(child.order)}${write(child.other, atom)}`);
    return label(atom) + (ringsAt.get(atom) ?? []).join("") + parts.map((part, index) => (index < parts.length - 1 ? `(${part})` : part)).join("");
  };
  return write(start, -1);
}
