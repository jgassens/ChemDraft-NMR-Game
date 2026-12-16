/**
 * Reading a question bank (Mark Elliott's, written by his fragment generator) as data, in each of his
 * formats:
 * - v17 JSON (structures.js or .json, generator v14): `{ "defaultTimeLimit", "gracePeriod", "levels": [...] }`;
 * - the same object assigned in JavaScript: `window.NMR_STRUCTURES = {...};` or `const NMR_STRUCTURES = {...};`;
 * - the v9 format: `const LEVELS = [...]` with optional DEFAULT_PROBLEM_TIME_SEC and TIMER_GRACE_PERIOD_SEC.
 * His page ran the JavaScript with `new Function`; here nothing in a file is ever executed. JSON is read by
 * JSON.parse; anything else must be a list of `const|let|var NAME = <literal>;` declarations and
 * `window.NAME = <literal>;` assignments with comments, where a literal is an object, array, string,
 * number or boolean literal. Anything else (a call, an identifier used as a value, a template string, an
 * operator, a regular expression) is rejected with its line and column.
 *
 * A file whose shape is wrong (no levels) is refused. A bad entry in it is reported in `notices`, each
 * naming its level and problem, and never changed:
 * - a target is read with the strictness of ChemDraft's own SMILES import (depictSmiles2D, which refuses a
 *   SMILES whose reading would add a hydrogen or an unpaired electron, after a check that its brackets and
 *   branches close, since OpenChemLib reads 'CC(' as ethane); a problem whose target is refused, that has
 *   no name or no SMILES, that is null, or that gives a property twice is left out;
 * - a target of several separate molecules (C.C) cannot be built from fragments: it is Draw-only;
 * - a problem whose fragments cannot be read (a null fragment is skipped; one without a SMILES flags the
 *   problem), or cannot be assembled into its target (fragmentCheck.ts), keeps its fragments as written,
 *   flagged with `fragmentsError`, and is played in Draw mode only;
 * - a time setting that is not a positive number of seconds is ignored (as Mark's page ignores it).
 * A file is read in bounded time: at most MAX_PROBLEMS entries (each counts, read or refused), no target of
 * more than MAX_TARGET_HEAVY_ATOMS heavy atoms, MAX_TARGET_ATOMS atoms written (hydrogens included) or
 * MAX_TARGET_PARTS separate molecules (each counted from the SMILES text before any reading), fragment
 * checks that share one node budget (TOTAL_CHECK_NODES), and target readings and fragment checks that share
 * one time budget (TOTAL_CHECK_MS). A target the time budget leaves unread is read when its problem is dealt
 * (validateBeforeDeal), and a fragment check that does not fit is made then too (checkBeforeDeal).
 */
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import * as OCL from "openchemlib";
import { checkFragmentsWithin, NODE_BUDGET } from "./fragmentCheck";
import { fragmentsSupportTarget, smilesStructureError, templateFromSmiles, type FragmentDefinition, type FragmentTemplate } from "./fragments";
import type { MarkLevel, MarkProblem } from "./levels";

export type LiteralValue = string | number | boolean | null | LiteralValue[] | { [key: string]: LiteralValue };

/** Property names an object literal gave more than once (the last value is kept, and the entry left out). */
const duplicates = new WeakMap<object, string[]>();
export const duplicateKeys = (value: LiteralValue | undefined): string[] =>
  (typeof value === "object" && value !== null ? duplicates.get(value) ?? [] : []);

export class StructuresFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StructuresFileError";
  }
}

export const MAX_FILE_CHARS = 2_000_000;
/** A file's size in bytes before it is decoded may be at most this: UTF-8 spends up to 4 bytes a character. */
export const MAX_FILE_BYTES = 4 * MAX_FILE_CHARS;
/** At most this many problem entries (read or refused) are read from one file; the rest are left out with a notice. */
export const MAX_PROBLEMS = 300;
/** A target may have at most this many heavy atoms (a teaching molecule has a few dozen at most). */
export const MAX_TARGET_HEAVY_ATOMS = 100;
/** A target's SMILES may write at most this many atoms, hydrogens ([H], [2H]) included. */
export const MAX_TARGET_ATOMS = 150;
/** A target may be at most this many separate ('.'-separated) molecules. */
export const MAX_TARGET_PARTS = 4;
/** The fragment checks of one file share this many search nodes; a problem past it is checked when dealt. */
export const TOTAL_CHECK_NODES = 1_000_000;
/**
 * Reading a file's targets (ChemDraft's SMILES import lays each out) and checking its fragments share this
 * much time, ms; what does not fit is done when its problem is dealt.
 */
export const TOTAL_CHECK_MS = 1500;
const MAX_DEPTH = 32;
const DECLARATION_KEYWORDS = new Set(["const", "let", "var"]);
const WINDOW = "window";
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** "other": a character no literal uses; the parser reports it where it meets it. */
type TokenKind = "ident" | "string" | "number" | "punct" | "other" | "eof";

interface Token {
  kind: TokenKind;
  text: string;
  value?: string | number;
  line: number;
  column: number;
}

const isIdentStart = (ch: string) => /[A-Za-z_$]/.test(ch);
const isIdentPart = (ch: string) => /[A-Za-z0-9_$]/.test(ch);

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  let lineStart = 0;
  const fail = (message: string, at = i): never => {
    throw new StructuresFileError(`line ${line}, column ${at - lineStart + 1}: ${message}`);
  };
  const advanceLines = (from: number, to: number) => {
    for (let k = from; k < to; k++) {
      if (source[k] === "\n") {
        line++;
        lineStart = k + 1;
      }
    }
  };
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\n" || ch === " " || ch === "\t" || ch === "\r" || ch === "﻿" || ch === " ") {
      advanceLines(i, i + 1);
      i++;
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      if (end < 0) fail("unclosed /* comment");
      advanceLines(i, end + 2);
      i = end + 2;
      continue;
    }
    const start = i;
    const column = i - lineStart + 1;
    if (isIdentStart(ch)) {
      while (i < source.length && isIdentPart(source[i])) i++;
      tokens.push({ kind: "ident", text: source.slice(start, i), line, column });
      continue;
    }
    if (ch === '"' || ch === "'") {
      let value = "";
      i++;
      for (;;) {
        if (i >= source.length || source[i] === "\n" || source[i] === "\r") fail("unterminated string", start);
        const c = source[i];
        if (c === ch) {
          i++;
          break;
        }
        if (c !== "\\") {
          value += c;
          i++;
          continue;
        }
        const e = source[i + 1];
        const simple: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", "0": "\0", "\\": "\\", "'": "'", '"': '"', "/": "/" };
        if (e !== undefined && e in simple && !(e === "0" && /[0-9]/.test(source[i + 2] ?? ""))) {
          value += simple[e];
          i += 2;
        } else if (e === "u" && /^[0-9a-fA-F]{4}$/.test(source.slice(i + 2, i + 6))) {
          value += String.fromCharCode(parseInt(source.slice(i + 2, i + 6), 16));
          i += 6;
        } else if (e === "x" && /^[0-9a-fA-F]{2}$/.test(source.slice(i + 2, i + 4))) {
          value += String.fromCharCode(parseInt(source.slice(i + 2, i + 4), 16));
          i += 4;
        } else {
          fail(`unsupported escape \\${e ?? ""} in string`);
        }
      }
      tokens.push({ kind: "string", text: source.slice(start, i), value, line, column });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(source[i + 1] ?? ""))) {
      const match = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(source.slice(i));
      const text = match![0];
      i += text.length;
      if (i < source.length && isIdentPart(source[i])) fail(`malformed number ${text}${source[i]}`, start);
      tokens.push({ kind: "number", text, value: Number(text), line, column });
      continue;
    }
    if ("{}[],:;=-.".includes(ch)) {
      i++;
      tokens.push({ kind: "punct", text: ch, line, column });
      continue;
    }
    i++;
    tokens.push({ kind: "other", text: ch, line, column });
  }
  tokens.push({ kind: "eof", text: "end of file", line, column: i - lineStart + 1 });
  return tokens;
}

/** Reads literals from tokens (see the module comment). */
class LiteralParser {
  pos = 0;
  constructor(private readonly tokens: Token[]) {}

  peek(): Token {
    return this.tokens[this.pos];
  }

  fail(token: Token, message: string): never {
    throw new StructuresFileError(`line ${token.line}, column ${token.column}: ${message}`);
  }

  describe(token: Token): string {
    return token.kind === "eof" ? "end of file" : `'${token.text}'`;
  }

  expectPunct(text: string): void {
    const token = this.tokens[this.pos];
    if (token.kind !== "punct" || token.text !== text) this.fail(token, `expected '${text}', found ${this.describe(token)}`);
    this.pos++;
  }

  /** The line of the token before the current one. */
  previousLine(): number {
    return this.tokens[this.pos - 1].line;
  }

  isPunct(text: string): boolean {
    return this.peek().kind === "punct" && this.peek().text === text;
  }

  value(depth = 0): LiteralValue {
    const literalsOnly = "only declarations of object, array, string, number, boolean and null literals are allowed";
    if (depth > MAX_DEPTH) this.fail(this.peek(), "literals are nested too deeply");
    const token = this.tokens[this.pos];
    if (token.kind === "string") {
      this.pos++;
      return token.value as string;
    }
    if (token.kind === "number") {
      this.pos++;
      return token.value as number;
    }
    if (token.kind === "punct" && token.text === "-") {
      const next = this.tokens[this.pos + 1];
      if (next.kind !== "number") this.fail(next, `expected a number after '-', found ${this.describe(next)}`);
      this.pos += 2;
      return -(next.value as number);
    }
    if (token.kind === "ident") {
      if (token.text === "true" || token.text === "false") {
        this.pos++;
        return token.text === "true";
      }
      if (token.text === "null") {
        this.pos++;
        return null;
      }
      return this.fail(token, `unexpected ${this.describe(token)}: only object, array, string, number, boolean and null literals are allowed, not identifiers, calls or expressions`);
    }
    if (token.kind === "punct" && token.text === "[") {
      this.pos++;
      const items: LiteralValue[] = [];
      while (!this.isPunct("]")) {
        items.push(this.value(depth + 1));
        if (this.isPunct(",")) this.pos++;
        else if (!this.isPunct("]")) this.fail(this.peek(), `expected ',' or ']', found ${this.describe(this.peek())} (${literalsOnly})`);
      }
      this.pos++;
      return items;
    }
    if (token.kind === "punct" && token.text === "{") {
      this.pos++;
      const object: { [key: string]: LiteralValue } = Object.create(null) as { [key: string]: LiteralValue };
      while (!this.isPunct("}")) {
        const keyToken = this.tokens[this.pos];
        if (keyToken.kind !== "ident" && keyToken.kind !== "string") this.fail(keyToken, `expected a property name, found ${this.describe(keyToken)}`);
        const key = keyToken.kind === "string" ? (keyToken.value as string) : keyToken.text;
        if (FORBIDDEN_KEYS.has(key)) this.fail(keyToken, `property name '${key}' is not allowed`);
        if (Object.prototype.hasOwnProperty.call(object, key)) duplicates.set(object, [...(duplicates.get(object) ?? []), key]);
        this.pos++;
        this.expectPunct(":");
        object[key] = this.value(depth + 1);
        if (this.isPunct(",")) this.pos++;
        else if (!this.isPunct("}")) this.fail(this.peek(), `expected ',' or '}', found ${this.describe(this.peek())} (${literalsOnly})`);
      }
      this.pos++;
      return object;
    }
    return this.fail(token, `expected a literal, found ${this.describe(token)} (${literalsOnly})`);
  }
}

/**
 * Parse a structures.js text into its declared literals, by name (`window.NAME` for a window property
 * assignment). Throws StructuresFileError on anything else.
 */
export function parseDeclarations(source: string): Map<string, LiteralValue> {
  if (source.length > MAX_FILE_CHARS) throw new StructuresFileError(`file is larger than ${MAX_FILE_CHARS / 1e6} MB`);
  const parser = new LiteralParser(tokenize(source));
  const literalsOnly = "only declarations of object, array, string, number, boolean and null literals are allowed";
  const declarations = new Map<string, LiteralValue>();
  while (parser.peek().kind !== "eof") {
    if (parser.isPunct(";")) {
      parser.pos++;
      continue;
    }
    const keyword = parser.peek();
    const startsStatement = (token: Token) => token.kind === "ident" && (DECLARATION_KEYWORDS.has(token.text) || token.text === WINDOW);
    if (!startsStatement(keyword)) {
      parser.fail(keyword, `expected a const, let or var declaration or a window.NAME assignment, found ${parser.describe(keyword)} (${literalsOnly})`);
    }
    parser.pos++;
    // Mark's v17 generator writes `window.NMR_STRUCTURES = {...};`: an assignment of a literal to a window property.
    const isWindow = keyword.text === WINDOW;
    if (isWindow) parser.expectPunct(".");
    const name = parser.peek();
    if (name.kind !== "ident" || DECLARATION_KEYWORDS.has(name.text)) {
      parser.fail(name, isWindow ? `expected a property name after 'window.', found ${parser.describe(name)}` : `expected a name after '${keyword.text}', found ${parser.describe(name)}`);
    }
    if (FORBIDDEN_KEYS.has(name.text)) parser.fail(name, `property name '${name.text}' is not allowed`);
    const key = isWindow ? `${WINDOW}.${name.text}` : name.text;
    if (declarations.has(key)) parser.fail(name, `'${key}' is declared twice`);
    parser.pos++;
    parser.expectPunct("=");
    declarations.set(key, parser.value());
    if (parser.isPunct(";")) parser.pos++;
    // Without a ';' the next statement must start on a new line (JavaScript's automatic semicolon).
    else if (parser.peek().kind !== "eof" && !(startsStatement(parser.peek()) && parser.peek().line > parser.previousLine())) {
      parser.fail(parser.peek(), `expected ';' after the value of ${key}, found ${parser.describe(parser.peek())}`);
    }
  }
  return declarations;
}

export interface StructuresBank {
  levels: MarkLevel[];
  defaultTimeSec?: number;
  gracePeriodSec?: number;
  /** One line per bad entry (left out, flagged or ignored), in file order. */
  notices: string[];
}

const isObject = (value: LiteralValue | undefined): value is { [key: string]: LiteralValue } =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A time setting, or undefined (with a notice) when it is not a usable number of seconds: Mark's page ignores one. */
function timeSetting(value: LiteralValue | undefined, what: string, allowZero: boolean, notices: string[]): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "number" && Number.isFinite(value) && (value > 0 || (allowZero && value === 0))) return value;
  notices.push(`${what} ${JSON.stringify(value)} is not ${allowZero ? "a number of seconds" : "a positive number of seconds"}; it is ignored.`);
  return undefined;
}

function parseJson(text: string): LiteralValue {
  try {
    JSON.parse(text);
  } catch (error) {
    throw new StructuresFileError(`the file starts like JSON but is not valid JSON (${(error as Error).message})`);
  }
  // Read again as literals: JSON.parse keeps only the last of two values given for one property.
  const parser = new LiteralParser(tokenize(text));
  const value = parser.value();
  if (parser.peek().kind !== "eof") parser.fail(parser.peek(), `expected the end of the JSON, found ${parser.describe(parser.peek())}`);
  if (value === null) throw new StructuresFileError("the file is JSON null, not a question bank");
  return value;
}

const SINGLE_PROBLEM = "this is a single problem (the fragment generator's Save Problem file), not a question bank: add it to a bank with the generator's Add to structures.js";

/** A short name for an entry in notices: "Level 2, problem 3 (Methyl Benzoate)". */
const entryName = (levelIdx: number, problemIdx: number, name?: string) =>
  `Level ${levelIdx + 1}, problem ${problemIdx + 1}${name ? ` (${name})` : ""}`;

/**
 * Why ChemDraft's own SMILES import would refuse a target, or undefined: its brackets and branches must
 * close, it may have no open valence, and depictSmiles2D (the importer's OpenChemLib route) must read it
 * without adding a hydrogen or an unpaired electron.
 */
export function targetSmilesRefusal(smiles: string): string | undefined {
  const quick = targetTextRefusal(smiles);
  if (quick) return quick;
  try {
    depictSmiles2D(smiles);
    if (OCL.Molecule.fromSmiles(smiles).getAllAtoms() === 0) return "it has no atoms";
  } catch (error) {
    return (error as Error).message;
  }
  return undefined;
}

/** The atoms a SMILES writes, counted from its text alone (see smilesAtomCounts). */
export interface SmilesAtomCounts {
  /** Every atom written: each bracket atom ([H], [2H] and [NH4+] among them) and each bare atom. */
  atoms: number;
  /** Those that are not hydrogen. */
  heavy: number;
  /** The '.'-separated parts (separate molecules) it writes. */
  parts: number;
}

/**
 * The atoms a SMILES writes, counted from its text alone, without reading or laying it out: each bracket
 * atom (a hydrogen too: [H], [2H], [H+]), and each atom of the organic subset (Cl and Br once); a bare H,
 * which no SMILES writes, is counted as an atom all the same. A hydrogen a bracket atom carries ([NH4+]) or
 * an atom gets implicitly is not written, so not counted.
 */
export function smilesAtomCounts(smiles: string): SmilesAtomCounts {
  let atoms = 0;
  let heavy = 0;
  let parts = smiles.length > 0 ? 1 : 0;
  for (let i = 0; i < smiles.length; i++) {
    const ch = smiles[i];
    if (ch === "[") {
      const close = smiles.indexOf("]", i);
      atoms++;
      if (!/^\d*H(?![a-z])/.test(smiles.slice(i + 1, close < 0 ? smiles.length : close))) heavy++;
      if (close < 0) break;
      i = close;
    } else if (ch === "%") {
      i += 2; // a two-digit ring closure
    } else if (ch === ".") {
      parts++;
    } else if (ch === "H") {
      atoms++;
    } else if ("BCNOPSFIbcnops".includes(ch)) {
      atoms++;
      heavy++;
      if ((ch === "C" && smiles[i + 1] === "l") || (ch === "B" && smiles[i + 1] === "r")) i++;
    }
  }
  return { atoms, heavy, parts };
}

/** The heavy (non-hydrogen) atoms a SMILES writes, counted from its text alone (smilesAtomCounts). */
export const smilesHeavyAtomCount = (smiles: string): number => smilesAtomCounts(smiles).heavy;

/** Why a target is refused from its text alone (cheap: no reading, no layout), or undefined. */
function targetTextRefusal(smiles: string): string | undefined {
  const structure = smilesStructureError(smiles);
  if (structure) return structure;
  if (smiles.includes("*")) return "a target cannot have an open valence (*)";
  const { atoms, heavy, parts } = smilesAtomCounts(smiles);
  if (heavy > MAX_TARGET_HEAVY_ATOMS) return `it has ${heavy} heavy atoms, more than the ${MAX_TARGET_HEAVY_ATOMS} a target may have`;
  if (atoms > MAX_TARGET_ATOMS) return `it writes ${atoms} atoms, hydrogens included, more than the ${MAX_TARGET_ATOMS} a target may have`;
  if (parts > MAX_TARGET_PARTS) return `it is ${parts} separate molecules, more than the ${MAX_TARGET_PARTS} a target may be`;
  return undefined;
}

const SEVERAL_MOLECULES = "its target is several separate molecules, which fragments cannot be assembled into";

/** How many separate molecules a (readable) target is. */
function componentCount(smiles: string): number {
  const molecule = OCL.Molecule.fromSmiles(smiles);
  return molecule.getAllAtoms() === 0 ? 0 : molecule.getFragmentNumbers(Array<number>(molecule.getAllAtoms()).fill(0), false, false);
}

/** What reading one file keeps track of: its notices, its default time, and its problem and check budgets. */
interface ReadContext {
  notices: string[];
  defaultTimeSec: number | undefined;
  /** Problem entries read so far, whether kept or refused. */
  problems: number;
  /** Problems beyond MAX_PROBLEMS, left out. */
  dropped: number;
  nodesLeft: number;
  /** The clock the file's time budget is kept by (performance.now(), or a test's). */
  now: () => number;
  /** When the file's target readings and checks must stop (`now` time). */
  deadline: number;
  /** Problems whose check did not fit in the file's budget (checked when dealt). */
  deferred: number;
  /** Problems whose target was not read in the file's time budget (read when dealt). */
  unchecked: number;
}

const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Why a problem's own fragment list cannot be played, or undefined; notices for what is only odd about it. */
function checkFragments(
  smiles: string, definitions: readonly FragmentDefinition[], declared: readonly { formula?: LiteralValue; openValencies?: LiteralValue }[],
  where: string, context: ReadContext
): string | undefined {
  const { notices } = context;
  const templates: FragmentTemplate[] = [];
  for (const [index, definition] of definitions.entries()) {
    try {
      templates.push(templateFromSmiles(definition.name ?? "", definition.smiles));
    } catch (error) {
      return `fragment ${index + 1} SMILES ${definition.smiles} cannot be read (${(error as Error).message})`;
    }
    const template = templates[index];
    const stated = declared[index];
    const opens = template.atoms.filter(atom => atom.element === "*").length;
    if (typeof stated.openValencies === "number" && stated.openValencies !== opens) {
      notices.push(`${where}: fragment ${index + 1} (${definition.smiles}) says ${stated.openValencies} open valencies; its SMILES has ${opens}, which is what is used.`);
    }
    if (typeof stated.formula === "string" && stated.formula.trim() !== "" && stated.formula.trim() !== template.formula) {
      notices.push(`${where}: fragment ${index + 1} (${definition.smiles}) says formula ${stated.formula}; its SMILES gives ${template.formula}, which is what is used.`);
    }
  }
  // No fragment is special, but a set of nothing but hydrogen has no structure to build.
  if (templates.length > 0 && templates.every(template => template.atoms.every(atom => atom.element === "*" || atom.element === "H"))) {
    return "its fragments have no atom but hydrogen";
  }
  // A target that states stereochemistry is Draw-only anyway (fragmentsSupportTarget): nothing to check.
  if (!fragmentsSupportTarget(smiles)) return undefined;
  const budget = Math.min(NODE_BUDGET, context.nodesLeft);
  const timeLeft = context.deadline - context.now();
  if (budget <= 0 || timeLeft <= 0) {
    context.deferred++;
    return undefined;
  }
  // The search keeps performance.now() time: the file's deadline, as that.
  const { check, nodes, timedOut } = checkFragmentsWithin(smiles, templates, budget, clock() + timeLeft);
  context.nodesLeft = Math.max(0, context.nodesLeft - nodes);
  if (check.status === "unbuildable") return `its fragments cannot be assembled into ${smiles}: ${check.reason}`;
  if (check.status === "undecided") {
    // Cut short by the file's budget: checked again, in full, when it is dealt.
    if (budget < NODE_BUDGET || timedOut) context.deferred++;
    else notices.push(`${where}: whether its fragments can be assembled into ${smiles} could not be settled in time; they are offered as written.`);
  }
  return undefined;
}

/** One problem, or undefined (with a notice) when it cannot be played at all. */
function readProblem(raw: LiteralValue, levelIdx: number, problemIdx: number, context: ReadContext): MarkProblem | undefined {
  const { notices } = context;
  // Past the cap nothing more is read (each target costs a layout to validate). Every entry counts, read or
  // refused, so a file of refused targets costs no more than one of good ones.
  if (context.problems >= limits.problems) {
    context.dropped++;
    return undefined;
  }
  context.problems++;
  if (!isObject(raw)) {
    notices.push(`${entryName(levelIdx, problemIdx)}: ${raw === null ? "null" : "not an object"}; left out.`);
    return undefined;
  }
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  const where = entryName(levelIdx, problemIdx, name || undefined);
  const repeated = [...duplicateKeys(raw), ...(Array.isArray(raw.fragments) ? raw.fragments.flatMap(fragment => duplicateKeys(fragment)) : [])];
  if (repeated.length > 0) {
    notices.push(`${where}: gives ${[...new Set(repeated)].map(key => `'${key}'`).join(", ")} more than once, so which value is meant is unclear; left out.`);
    return undefined;
  }
  if (name === "") {
    notices.push(`${where}: no name; left out.`);
    return undefined;
  }
  const smiles = typeof raw.smiles === "string" ? raw.smiles.trim() : "";
  if (smiles === "") {
    notices.push(`${where}: no SMILES; left out.`);
    return undefined;
  }
  // What its text alone refuses (an oversize target among it) is refused before anything is laid out; the
  // rest is read in the file's time budget, or, past it, when the problem is dealt.
  const unchecked = context.now() >= context.deadline;
  const refusal = unchecked ? targetTextRefusal(smiles) : targetSmilesRefusal(smiles);
  if (refusal) {
    notices.push(`${where}: target SMILES ${smiles} cannot be read (${refusal}); left out.`);
    return undefined;
  }
  let hint = "";
  if (typeof raw.hint === "string") hint = raw.hint;
  else if (raw.hint !== undefined && raw.hint !== null) notices.push(`${where}: its hint is not text; no hint is shown.`);
  let timeLimit = context.defaultTimeSec ?? 0;
  if (typeof raw.timeLimit === "number" && Number.isFinite(raw.timeLimit) && raw.timeLimit > 0) timeLimit = raw.timeLimit;
  else if (raw.timeLimit !== undefined && raw.timeLimit !== null) notices.push(`${where}: timeLimit ${JSON.stringify(raw.timeLimit)} is not a positive number of seconds; the default time is used.`);
  const problem: MarkProblem = { name, smiles, hint, timeLimit, entry: entryName(levelIdx, problemIdx) };
  if (unchecked) {
    problem.targetUnchecked = true;
    context.unchecked++;
  } else if (componentCount(smiles) > 1) {
    // Fragments are joined into one molecule; Draw mode reads every molecule on the page as one structure.
    problem.fragmentsError = SEVERAL_MOLECULES;
  }
  if (raw.fragments !== undefined && raw.fragments !== null) {
    if (!Array.isArray(raw.fragments)) {
      problem.fragmentsError ??= "its fragments are not a list";
    } else if (raw.fragments.length > 0) {
      const definitions: FragmentDefinition[] = [];
      const declared: { formula?: LiteralValue; openValencies?: LiteralValue }[] = [];
      const missing: number[] = [];
      for (const [index, rawFragment] of raw.fragments.entries()) {
        if (rawFragment === null) {
          notices.push(`${where}: fragment ${index + 1} is null; skipped.`);
          continue;
        }
        if (!isObject(rawFragment) || typeof rawFragment.smiles !== "string" || rawFragment.smiles.trim() === "") {
          missing.push(index + 1);
          continue;
        }
        const definition: FragmentDefinition = { smiles: rawFragment.smiles.trim() };
        if (typeof rawFragment.name === "string" && rawFragment.name !== "") definition.name = rawFragment.name;
        // What it says it is, kept so that a fragment read only when its problem is dealt is still checked
        // against it (validateBeforeDeal).
        if (typeof rawFragment.formula === "string" && rawFragment.formula.trim() !== "") definition.formula = rawFragment.formula;
        if (typeof rawFragment.openValencies === "number") definition.openValencies = rawFragment.openValencies;
        definitions.push(definition);
        declared.push({ formula: rawFragment.formula ?? undefined, openValencies: rawFragment.openValencies ?? undefined });
      }
      problem.fragments = definitions;
      if (missing.length > 0) {
        problem.fragmentsError ??= `fragment${missing.length > 1 ? "s" : ""} ${missing.join(", ")} ${missing.length > 1 ? "have" : "has"} no SMILES`;
      } else if (definitions.length === 0) {
        problem.fragmentsError ??= "it has no fragments left once the null ones are skipped";
      }
      // An unread target's fragments are read with it, when it is dealt (validateBeforeDeal).
      if (!problem.fragmentsError && !unchecked) problem.fragmentsError = checkFragments(smiles, definitions, declared, where, context);
    }
  }
  if (problem.fragmentsError) notices.push(`${where}: ${problem.fragmentsError}; it can be solved in Draw mode only.`);
  return problem;
}

function readLevels(rawLevels: LiteralValue | undefined, what: string, context: ReadContext): MarkLevel[] {
  const { notices } = context;
  if (!Array.isArray(rawLevels) || rawLevels.length === 0) throw new StructuresFileError(`the question bank must contain a non-empty ${what} array`);
  const levels: MarkLevel[] = [];
  rawLevels.forEach((rawLevel, levelIdx) => {
    if (!isObject(rawLevel)) {
      notices.push(`Level ${levelIdx + 1}: ${rawLevel === null ? "null" : "not an object"}; left out.`);
      return;
    }
    if (duplicateKeys(rawLevel).length > 0) {
      notices.push(`Level ${levelIdx + 1}: gives ${duplicateKeys(rawLevel).map(key => `'${key}'`).join(", ")} more than once; left out.`);
      return;
    }
    const title = typeof rawLevel.title === "string" && rawLevel.title.trim() !== "" ? rawLevel.title : `Level ${levelIdx + 1}`;
    if (title !== rawLevel.title) notices.push(`Level ${levelIdx + 1}: no title; called "${title}".`);
    if (!Array.isArray(rawLevel.problems) || rawLevel.problems.length === 0) {
      notices.push(`Level ${levelIdx + 1} (${title}): no problems; left out.`);
      return;
    }
    const droppedBefore = context.dropped;
    const problems = rawLevel.problems.flatMap((raw, problemIdx) => readProblem(raw, levelIdx, problemIdx, context) ?? []);
    if (problems.length === 0) {
      // A level the cap left out is counted in the cap's notice.
      if (context.dropped === droppedBefore) notices.push(`Level ${levelIdx + 1} (${title}): none of its problems can be played; left out.`);
      return;
    }
    levels.push({ title, problems });
  });
  if (context.dropped > 0) {
    notices.push(`The file has more than ${limits.problems} problems: only the first ${limits.problems} are used; ${context.dropped} more were left out.`);
  }
  if (context.unchecked > 0) {
    notices.push(`The targets of ${context.unchecked} problem${context.unchecked > 1 ? "s were" : " was"} not read when the file was read (it would take too long); each is read when it is dealt, and skipped then if it cannot be.`);
  }
  if (context.deferred > 0) {
    notices.push(`The fragments of ${context.deferred} problem${context.deferred > 1 ? "s were" : " was"} not checked when the file was read (it would take too long); each is checked when it is dealt.`);
  }
  if (levels.length === 0) throw new StructuresFileError(`no problem in the file can be played (${notices.slice(0, 3).join(" ")})`);
  return levels;
}

/** The bounds of reading one file (tests lower them). */
export interface ReadLimits {
  /** Problems read at most (MAX_PROBLEMS). */
  problems?: number;
  /** Fragment-check nodes shared by the file (TOTAL_CHECK_NODES). */
  checkNodes?: number;
  /** Time shared by the file's target readings and fragment checks, ms (TOTAL_CHECK_MS). */
  checkMs?: number;
  /** The clock that time is kept by, ms (performance.now(); tests use a fake one). */
  clock?: () => number;
}

let limits: Required<ReadLimits> = { problems: MAX_PROBLEMS, checkNodes: TOTAL_CHECK_NODES, checkMs: TOTAL_CHECK_MS, clock };

const newContext = (notices: string[], defaultTimeSec: number | undefined): ReadContext => ({
  notices, defaultTimeSec, problems: 0, dropped: 0, nodesLeft: limits.checkNodes,
  now: limits.clock, deadline: limits.clock() + limits.checkMs, deferred: 0, unchecked: 0
});

function bankOf(levels: MarkLevel[], notices: string[], defaultTimeSec: number | undefined, gracePeriodSec: number | undefined): StructuresBank {
  return {
    levels, notices,
    ...(defaultTimeSec !== undefined ? { defaultTimeSec } : {}),
    ...(gracePeriodSec !== undefined ? { gracePeriodSec } : {})
  };
}

/** Mark's v17 bank object: levels, defaultTimeLimit and gracePeriod (his applyStructuresBankData). */
function readBankObject(data: LiteralValue): StructuresBank {
  if (!isObject(data)) throw new StructuresFileError("the question bank must be an object with a 'levels' array");
  if (data.levels === undefined && typeof data.smiles === "string") throw new StructuresFileError(SINGLE_PROBLEM);
  if (duplicateKeys(data).length > 0) {
    throw new StructuresFileError(`the question bank gives ${duplicateKeys(data).map(key => `'${key}'`).join(", ")} more than once`);
  }
  const notices: string[] = [];
  const defaultTimeSec = timeSetting(data.defaultTimeLimit, "defaultTimeLimit", false, notices);
  const gracePeriodSec = timeSetting(data.gracePeriod, "gracePeriod", true, notices);
  const levels = readLevels(data.levels ?? undefined, "'levels'", newContext(notices, defaultTimeSec));
  return bankOf(levels, notices, defaultTimeSec, gracePeriodSec);
}

/**
 * Read a question bank in any of Mark's formats (see the module comment). Every target must pass ChemDraft's
 * SMILES import, every fragment SMILES must be readable, and a problem's own fragments must be able to give
 * its target.
 */
export function parseStructuresFile(source: string, bounds: ReadLimits = {}): StructuresBank {
  const previous = limits;
  limits = {
    problems: bounds.problems ?? MAX_PROBLEMS, checkNodes: bounds.checkNodes ?? TOTAL_CHECK_NODES,
    checkMs: bounds.checkMs ?? TOTAL_CHECK_MS, clock: bounds.clock ?? clock
  };
  try {
    return parseBank(source);
  } finally {
    limits = previous;
  }
}

/** How notices name a loaded problem: by its place in the file, as the loader's notices do. */
export const problemEntryName = (problem: MarkProblem, levelIdx: number, problemIdx: number): string =>
  `${problem.entry ?? entryName(levelIdx, problemIdx)} (${problem.name})`;

/**
 * Read the target of a loaded problem the loader had no time for (targetUnchecked) as the loader would have,
 * before the problem is dealt: why it cannot be dealt (kept on the problem, so it is asked only once), or
 * undefined. Its fragments are read now too, and what is only odd about them (a formula or an open-valence
 * count that its SMILES does not give) is added to `notices`, as the loader would have; whether they give the
 * target is checked as they are dealt (checkBeforeDeal). Any other problem passes as it is.
 */
export function validateBeforeDeal(problem: MarkProblem, notices: string[] = []): string | undefined {
  if (problem.targetRefusal !== undefined) return problem.targetRefusal;
  if (!problem.targetUnchecked) return undefined;
  delete problem.targetUnchecked;
  const refusal = targetSmilesRefusal(problem.smiles);
  if (refusal) {
    problem.targetRefusal = `its target SMILES ${problem.smiles} cannot be read (${refusal})`;
    return problem.targetRefusal;
  }
  if (componentCount(problem.smiles) > 1) {
    problem.fragmentsError ??= SEVERAL_MOLECULES;
  } else if (!problem.fragmentsError && problem.fragments && problem.fragments.length > 0) {
    const context: ReadContext = {
      notices, defaultTimeSec: undefined, problems: 0, dropped: 0, nodesLeft: 0,
      now: clock, deadline: -Infinity, deferred: 0, unchecked: 0
    };
    const where = problem.entry ? `${problem.entry} (${problem.name})` : problem.name;
    problem.fragmentsError = checkFragments(problem.smiles, problem.fragments, problem.fragments, where, context);
  }
  return undefined;
}

function parseBank(source: string): StructuresBank {
  if (source.length > MAX_FILE_CHARS) throw new StructuresFileError(`file is larger than ${MAX_FILE_CHARS / 1e6} MB`);
  const text = source.replace(/^﻿/, "").trim();
  if (text.startsWith("{") || text.startsWith("[")) {
    const data = parseJson(text);
    if (Array.isArray(data)) throw new StructuresFileError("the question bank must be an object with a 'levels' array, not a bare array");
    return readBankObject(data);
  }
  const declarations = parseDeclarations(source);
  const bank = declarations.get(`${WINDOW}.NMR_STRUCTURES`) ?? declarations.get("NMR_STRUCTURES");
  if (bank !== undefined) return readBankObject(bank);
  if (!declarations.has("LEVELS")) {
    throw new StructuresFileError("Could not find a question bank in the file: window.NMR_STRUCTURES = { levels: [...] }, JSON, or a LEVELS array");
  }
  const notices: string[] = [];
  const defaultTimeSec = timeSetting(declarations.get("DEFAULT_PROBLEM_TIME_SEC"), "DEFAULT_PROBLEM_TIME_SEC", false, notices);
  const gracePeriodSec = timeSetting(declarations.get("TIMER_GRACE_PERIOD_SEC"), "TIMER_GRACE_PERIOD_SEC", true, notices);
  const levels = readLevels(declarations.get("LEVELS"), "LEVELS", newContext(notices, defaultTimeSec));
  return bankOf(levels, notices, defaultTimeSec, gracePeriodSec);
}
