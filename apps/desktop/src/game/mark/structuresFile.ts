/**
 * Reading a structures.js question bank (Mark Elliott's format, written by his fragment generator) as data.
 * His page ran the file with `new Function`; here nothing in it is ever executed. The file must be a list
 * of `const|let|var NAME = <literal>;` declarations and comments, where a literal is an object, array,
 * string, number or boolean literal. Anything else (a call, an identifier used as a value, a template
 * string, an operator, a regular expression) is rejected with its line and column.
 */
import * as OCL from "openchemlib";
import { templateFromSmiles, type FragmentDefinition } from "./fragments";
import type { MarkLevel, MarkProblem } from "./levels";

export type LiteralValue = string | number | boolean | LiteralValue[] | { [key: string]: LiteralValue };

export class StructuresFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StructuresFileError";
  }
}

const MAX_FILE_CHARS = 2_000_000;
const MAX_DEPTH = 32;
const DECLARATION_KEYWORDS = new Set(["const", "let", "var"]);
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
    if ("{}[],:;=-".includes(ch)) {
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

/** Parse a structures.js text into its declared literals. Throws StructuresFileError on anything else. */
export function parseDeclarations(source: string): Map<string, LiteralValue> {
  if (source.length > MAX_FILE_CHARS) throw new StructuresFileError(`file is larger than ${MAX_FILE_CHARS / 1e6} MB`);
  const tokens = tokenize(source);
  let pos = 0;
  const peek = () => tokens[pos];
  const fail = (token: Token, message: string): never => {
    throw new StructuresFileError(`line ${token.line}, column ${token.column}: ${message}`);
  };
  const describe = (token: Token) => (token.kind === "eof" ? "end of file" : `'${token.text}'`);
  const literalsOnly = "only declarations of object, array, string, number and boolean literals are allowed";
  const expectPunct = (text: string) => {
    const token = tokens[pos];
    if (token.kind !== "punct" || token.text !== text) fail(token, `expected '${text}', found ${describe(token)}`);
    pos++;
  };
  const isPunct = (text: string) => peek().kind === "punct" && peek().text === text;

  const parseValue = (depth: number): LiteralValue => {
    if (depth > MAX_DEPTH) fail(peek(), "literals are nested too deeply");
    const token = tokens[pos];
    if (token.kind === "string") {
      pos++;
      return token.value as string;
    }
    if (token.kind === "number") {
      pos++;
      return token.value as number;
    }
    if (token.kind === "punct" && token.text === "-") {
      const next = tokens[pos + 1];
      if (next.kind !== "number") fail(next, `expected a number after '-', found ${describe(next)}`);
      pos += 2;
      return -(next.value as number);
    }
    if (token.kind === "ident") {
      if (token.text === "true" || token.text === "false") {
        pos++;
        return token.text === "true";
      }
      return fail(token, `unexpected ${describe(token)}: only object, array, string, number and boolean literals are allowed, not identifiers, calls or expressions`);
    }
    if (token.kind === "punct" && token.text === "[") {
      pos++;
      const items: LiteralValue[] = [];
      while (!isPunct("]")) {
        items.push(parseValue(depth + 1));
        if (isPunct(",")) pos++;
        else if (!isPunct("]")) fail(peek(), `expected ',' or ']', found ${describe(peek())} (${literalsOnly})`);
      }
      pos++;
      return items;
    }
    if (token.kind === "punct" && token.text === "{") {
      pos++;
      const object: { [key: string]: LiteralValue } = Object.create(null) as { [key: string]: LiteralValue };
      while (!isPunct("}")) {
        const keyToken = tokens[pos];
        if (keyToken.kind !== "ident" && keyToken.kind !== "string") fail(keyToken, `expected a property name, found ${describe(keyToken)}`);
        const key = keyToken.kind === "string" ? (keyToken.value as string) : keyToken.text;
        if (FORBIDDEN_KEYS.has(key)) fail(keyToken, `property name '${key}' is not allowed`);
        if (Object.prototype.hasOwnProperty.call(object, key)) fail(keyToken, `duplicate property '${key}'`);
        pos++;
        expectPunct(":");
        object[key] = parseValue(depth + 1);
        if (isPunct(",")) pos++;
        else if (!isPunct("}")) fail(peek(), `expected ',' or '}', found ${describe(peek())} (${literalsOnly})`);
      }
      pos++;
      return object;
    }
    return fail(token, `expected a literal, found ${describe(token)} (${literalsOnly})`);
  };

  const declarations = new Map<string, LiteralValue>();
  while (peek().kind !== "eof") {
    if (isPunct(";")) {
      pos++;
      continue;
    }
    const keyword = peek();
    if (keyword.kind !== "ident" || !DECLARATION_KEYWORDS.has(keyword.text)) {
      fail(keyword, `expected a const, let or var declaration, found ${describe(keyword)} (${literalsOnly})`);
    }
    pos++;
    const name = peek();
    if (name.kind !== "ident" || DECLARATION_KEYWORDS.has(name.text)) fail(name, `expected a name after '${keyword.text}', found ${describe(name)}`);
    if (declarations.has(name.text)) fail(name, `'${name.text}' is declared twice`);
    pos++;
    expectPunct("=");
    declarations.set(name.text, parseValue(0));
    if (isPunct(";")) pos++;
    // Without a ';' the next declaration must start on a new line (JavaScript's automatic semicolon).
    else if (peek().kind !== "eof" && !(peek().kind === "ident" && DECLARATION_KEYWORDS.has(peek().text) && peek().line > tokens[pos - 1].line)) {
      fail(peek(), `expected ';' after the value of ${name.text}, found ${describe(peek())}`);
    }
  }
  return declarations;
}

export interface StructuresBank {
  levels: MarkLevel[];
  defaultTimeSec?: number;
  gracePeriodSec?: number;
}

const isObject = (value: LiteralValue | undefined): value is { [key: string]: LiteralValue } =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function positiveNumber(value: LiteralValue | undefined, what: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new StructuresFileError(`${what} must be a positive number`);
  return value;
}

function text(value: LiteralValue | undefined, what: string, required: boolean): string | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string" || (required && value.trim() === "")) throw new StructuresFileError(`${what} must be ${required ? "a non-empty" : "a"} string`);
  return value;
}

function checkSmiles(smiles: string, what: string): void {
  try {
    if (OCL.Molecule.fromSmiles(smiles).getAllAtoms() === 0) throw new Error("no atoms");
  } catch (error) {
    throw new StructuresFileError(`${what} SMILES ${smiles} cannot be read: ${(error as Error).message}`);
  }
}

/**
 * Read a structures.js question bank: its LEVELS (each level a title and problems with name, smiles,
 * optional hint, timeLimit and fragments) and optional DEFAULT_PROBLEM_TIME_SEC and
 * TIMER_GRACE_PERIOD_SEC. Every target and fragment SMILES must be readable by OpenChemLib.
 */
export function parseStructuresFile(source: string): StructuresBank {
  const declarations = parseDeclarations(source);
  const rawLevels = declarations.get("LEVELS");
  if (!Array.isArray(rawLevels) || rawLevels.length === 0) throw new StructuresFileError("Could not find a non-empty LEVELS array in the file");
  const defaultTimeSec = positiveNumber(declarations.get("DEFAULT_PROBLEM_TIME_SEC"), "DEFAULT_PROBLEM_TIME_SEC");
  const gracePeriodSec = declarations.get("TIMER_GRACE_PERIOD_SEC");
  if (gracePeriodSec !== undefined && (typeof gracePeriodSec !== "number" || !Number.isFinite(gracePeriodSec) || gracePeriodSec < 0)) {
    throw new StructuresFileError("TIMER_GRACE_PERIOD_SEC must be a number of seconds");
  }
  const levels = rawLevels.map((rawLevel, levelIdx): MarkLevel => {
    const where = `LEVELS[${levelIdx}]`;
    if (!isObject(rawLevel)) throw new StructuresFileError(`${where} must be an object`);
    const title = text(rawLevel.title, `${where}.title`, true)!;
    const rawProblems = rawLevel.problems;
    if (!Array.isArray(rawProblems) || rawProblems.length === 0) throw new StructuresFileError(`${where}.problems must be a non-empty array`);
    const problems = rawProblems.map((rawProblem, problemIdx): MarkProblem => {
      const at = `${where}.problems[${problemIdx}]`;
      if (!isObject(rawProblem)) throw new StructuresFileError(`${at} must be an object`);
      const name = text(rawProblem.name, `${at}.name`, true)!;
      const smiles = text(rawProblem.smiles, `${at}.smiles`, true)!;
      checkSmiles(smiles, `${at} (${name})`);
      const hint = text(rawProblem.hint, `${at}.hint`, false) ?? "";
      const timeLimit = positiveNumber(rawProblem.timeLimit, `${at}.timeLimit`) ?? defaultTimeSec ?? 0;
      const problem: MarkProblem = { name, smiles, hint, timeLimit };
      if (rawProblem.fragments !== undefined) {
        if (!Array.isArray(rawProblem.fragments)) throw new StructuresFileError(`${at}.fragments must be an array`);
        problem.fragments = rawProblem.fragments.map((rawFragment, fragmentIdx): FragmentDefinition => {
          const fat = `${at}.fragments[${fragmentIdx}]`;
          if (!isObject(rawFragment)) throw new StructuresFileError(`${fat} must be an object`);
          const definition: FragmentDefinition = { smiles: text(rawFragment.smiles, `${fat}.smiles`, true)! };
          const fragmentName = text(rawFragment.name, `${fat}.name`, false);
          if (fragmentName) definition.name = fragmentName;
          try {
            templateFromSmiles(fragmentName ?? "", definition.smiles);
          } catch (error) {
            throw new StructuresFileError(`${fat} SMILES ${definition.smiles} cannot be read: ${(error as Error).message}`);
          }
          return definition;
        });
      }
      return problem;
    });
    return { title, problems };
  });
  return {
    levels,
    ...(defaultTimeSec !== undefined ? { defaultTimeSec } : {}),
    ...(typeof gracePeriodSec === "number" ? { gracePeriodSec } : {})
  };
}
