import { crc32 } from "node:zlib";
import { Resvg } from "@resvg/resvg-js";
import { describe, expect, it } from "vitest";
import { MAX_IMAGE_OBJECT_BYTES, readPngInfo } from "@chemdraft/chem-core";
import {
  CHEMDRAFT_PNG_SELECTION_KEYWORD, MAX_PNG_CHUNKS, MAX_PNG_SELECTION_JSON_BYTES, pngWithChemDraftSelection, readChemDraftSelectionFromPng
} from "./pngSelection";

function chunks(png: Uint8Array) {
  const buffer = Buffer.from(png);
  const result: { type: string; data: Buffer; bytes: Buffer }[] = [];
  for (let offset = 8; offset < buffer.length;) {
    const end = offset + buffer.readUInt32BE(offset) + 12;
    result.push({ type: buffer.toString("ascii", offset + 4, offset + 8),
      data: buffer.subarray(offset + 8, end - 4), bytes: buffer.subarray(offset, end) });
    offset = end;
  }
  return result;
}

describe("PNG selection carrier", () => {
  const png = new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><path d="M1 1L19 9" stroke="black"/></svg>').render().asPng();
  it("embeds exact UTF-8 JSON in a standard CRC-checked iTXt chunk, preserving every image chunk", () => {
    const json = JSON.stringify({ kind: "chemdraft-selection", version: 1, text: "Δ Na⁺ 日本語" });
    const result = pngWithChemDraftSelection(png, json);
    const output = chunks(result);
    const metadata = output.find(chunk => chunk.type === "iTXt")!;
    expect(metadata.data.toString("utf8")).toBe(`${CHEMDRAFT_PNG_SELECTION_KEYWORD}\0\0\0\0\0${json}`);
    expect(metadata.bytes.readUInt32BE(metadata.bytes.length - 4)).toBe(crc32(metadata.bytes.subarray(4, -4)));
    expect(output.filter(chunk => chunk !== metadata)).toEqual(chunks(png));
    expect(output.at(-2)).toBe(metadata);
    expect(readPngInfo(result)).toEqual(readPngInfo(png));
    const replaced = chunks(pngWithChemDraftSelection(result, "{}"));
    expect(replaced.filter(chunk => chunk.type === "iTXt")).toHaveLength(1);
    expect(replaced.find(chunk => chunk.type === "iTXt")!.data.toString().endsWith("{}")).toBe(true);
  });
  it("refuses malformed PNG and over-limit carriers before writing the clipboard", () => {
    expect(() => pngWithChemDraftSelection(png.subarray(0, 33), "{}")).toThrow("PNG failed validation");
    expect(() => pngWithChemDraftSelection(png, "x".repeat(MAX_IMAGE_OBJECT_BYTES))).toThrow("25 MB picture limit");
  });
});

describe("reading the PNG selection back", () => {
  const png = new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><path d="M1 1L19 9" stroke="black"/></svg>').render().asPng();
  const json = JSON.stringify({ kind: "chemdraft-selection", version: 1, text: "Δ Na⁺ 日本語" });

  /** A copy of a PNG with one chunk's bytes replaced (CRC recomputed unless `keepCrc`). */
  function withChunk(source: Uint8Array, type: string, data: Uint8Array, keepCrc = false): Uint8Array {
    const parts = chunks(source).filter(chunk => chunk.type !== "IEND").map(chunk => chunk.bytes);
    const chunk = Buffer.alloc(12 + data.length);
    chunk.writeUInt32BE(data.length, 0);
    chunk.write(type, 4, "ascii");
    Buffer.from(data).copy(chunk, 8);
    chunk.writeUInt32BE(keepCrc ? 0 : crc32(chunk.subarray(4, -4)), chunk.length - 4);
    const iend = chunks(source).find(entry => entry.type === "IEND")!.bytes;
    return new Uint8Array(Buffer.concat([Buffer.from(source.subarray(0, 8)), ...parts, chunk, iend]));
  }

  it("returns the exact JSON the writer embedded", () => {
    expect(readChemDraftSelectionFromPng(pngWithChemDraftSelection(png, json))).toEqual({ status: "found", json });
  });

  it("finds nothing in a PNG without it (a browser that re-encoded the picture)", () => {
    expect(readChemDraftSelectionFromPng(png)).toEqual({ status: "absent" });
  });

  it("fails safely on input that is not a PNG, is truncated, or has a chunk running past its end", () => {
    expect(readChemDraftSelectionFromPng(new Uint8Array([1, 2, 3]))).toMatchObject({ status: "invalid" });
    expect(readChemDraftSelectionFromPng(new TextEncoder().encode("GIF89a" + "x".repeat(40)))).toMatchObject({ status: "invalid" });
    const carrier = pngWithChemDraftSelection(png, json);
    expect(readChemDraftSelectionFromPng(carrier.subarray(0, carrier.length - 20))).toMatchObject({ status: "invalid" });
    const lying = new Uint8Array(png);
    new DataView(lying.buffer).setUint32(8, 0x7fffffff);
    expect(readChemDraftSelectionFromPng(lying)).toEqual({ status: "invalid", error: "a PNG chunk runs past the end of the picture" });
    expect(readChemDraftSelectionFromPng(new Uint8Array(MAX_IMAGE_OBJECT_BYTES + 1))).toMatchObject({ status: "invalid" });
  });

  it("refuses its own chunk when damaged, compressed, in another chunk type, not UTF-8, or over 5 MB", () => {
    const keyword = Buffer.from(`${CHEMDRAFT_PNG_SELECTION_KEYWORD}\0`, "latin1");
    const itxt = (flag: number, text: Buffer) => Buffer.concat([keyword, Buffer.from([flag, 0, 0, 0]), text]);
    expect(readChemDraftSelectionFromPng(withChunk(png, "iTXt", itxt(0, Buffer.from(json)), true))).toMatchObject({ status: "invalid", error: expect.stringMatching(/CRC/) });
    expect(readChemDraftSelectionFromPng(withChunk(png, "iTXt", itxt(1, Buffer.from(json))))).toMatchObject({ status: "invalid", error: expect.stringMatching(/compressed/) });
    expect(readChemDraftSelectionFromPng(withChunk(png, "tEXt", Buffer.concat([keyword, Buffer.from(json)])))).toMatchObject({ status: "invalid", error: expect.stringMatching(/tEXt/) });
    expect(readChemDraftSelectionFromPng(withChunk(png, "iTXt", itxt(0, Buffer.from([0xff, 0xfe]))))).toMatchObject({ status: "invalid", error: expect.stringMatching(/UTF-8/) });
    expect(readChemDraftSelectionFromPng(withChunk(png, "iTXt", Buffer.concat([keyword, Buffer.from([0])])))).toMatchObject({ status: "invalid", error: expect.stringMatching(/truncated/) });
    const huge = Buffer.alloc(MAX_PNG_SELECTION_JSON_BYTES + 1, 0x20);
    expect(readChemDraftSelectionFromPng(withChunk(png, "iTXt", itxt(0, huge)))).toMatchObject({ status: "invalid", error: expect.stringMatching(/5 MB/) });
  });

  it("returns the selection only after validating the framing through IEND", () => {
    const carrier = pngWithChemDraftSelection(png, json);
    const parts = chunks(carrier);
    const withoutIend = Buffer.concat([Buffer.from(carrier.subarray(0, 8)), ...parts.filter(chunk => chunk.type !== "IEND").map(chunk => chunk.bytes)]);
    expect(readChemDraftSelectionFromPng(new Uint8Array(withoutIend))).toEqual({ status: "invalid", error: "the PNG ends before its IEND chunk" });
    const badIend = new Uint8Array(carrier);
    badIend[badIend.length - 1] ^= 0xff;
    expect(readChemDraftSelectionFromPng(badIend)).toEqual({ status: "invalid", error: "the PNG's IEND chunk is damaged" });
    // A chunk after the selection that runs past the end.
    const lyingTail = Buffer.concat([withoutIend, Buffer.from([0, 0, 1, 0, 0x74, 0x45, 0x58, 0x74])]);
    expect(readChemDraftSelectionFromPng(new Uint8Array(lyingTail))).toMatchObject({ status: "invalid" });
    const itxt = parts.find(chunk => chunk.type === "iTXt")!.bytes;
    const twice = Buffer.concat([Buffer.from(carrier.subarray(0, 8)), ...parts.filter(chunk => chunk.type !== "IEND").map(chunk => chunk.bytes), itxt, parts.at(-1)!.bytes]);
    expect(readChemDraftSelectionFromPng(new Uint8Array(twice))).toEqual({ status: "invalid", error: "the PNG holds more than one ChemDraft selection" });
  });

  it("returns a selection only from a picture that starts with IHDR and has image data (IDAT)", () => {
    const carrier = pngWithChemDraftSelection(png, json);
    const parts = chunks(carrier);
    const rebuilt = (list: typeof parts) => new Uint8Array(Buffer.concat([Buffer.from(carrier.subarray(0, 8)), ...list.map(chunk => chunk.bytes)]));
    expect(parts[0].type).toBe("IHDR");
    expect(parts.some(chunk => chunk.type === "IDAT")).toBe(true);
    // IHDR moved after the selection: framing otherwise intact.
    const itxtIndex = parts.findIndex(chunk => chunk.type === "iTXt");
    const ihdrLate = [parts[itxtIndex], ...parts.filter((_, index) => index !== itxtIndex)];
    expect(readChemDraftSelectionFromPng(rebuilt(ihdrLate))).toEqual({ status: "invalid", error: "the PNG does not start with its IHDR chunk" });
    expect(readChemDraftSelectionFromPng(rebuilt(parts.filter(chunk => chunk.type !== "IHDR")))).toEqual({ status: "invalid", error: "the PNG does not start with its IHDR chunk" });
    // Every IDAT removed: a well-framed carrier with no picture in it.
    expect(readChemDraftSelectionFromPng(rebuilt(parts.filter(chunk => chunk.type !== "IDAT")))).toEqual({ status: "invalid", error: "the PNG has no image data (IDAT chunk)" });
    expect(readChemDraftSelectionFromPng(rebuilt(chunks(png).filter(chunk => chunk.type !== "IDAT")))).toEqual({ status: "invalid", error: "the PNG has no image data (IDAT chunk)" });
    expect(readChemDraftSelectionFromPng(carrier)).toEqual({ status: "found", json });
  });

  /** A chunk's bytes: length, type, data, CRC (correct unless `crc` is given). */
  function chunkBytes(type: string, data: Uint8Array, crc?: number): Buffer {
    const chunk = Buffer.alloc(12 + data.length);
    chunk.writeUInt32BE(data.length, 0);
    chunk.write(type, 4, "ascii");
    Buffer.from(data).copy(chunk, 8);
    chunk.writeUInt32BE(crc ?? crc32(chunk.subarray(4, -4)), chunk.length - 4);
    return chunk;
  }

  it("requires exactly one IHDR, first, 13 bytes long, with a correct CRC", () => {
    const carrier = pngWithChemDraftSelection(png, json);
    const parts = chunks(carrier);
    const rebuilt = (list: Buffer[]) => new Uint8Array(Buffer.concat([Buffer.from(carrier.subarray(0, 8)), ...list]));
    const rest = parts.slice(1).map(chunk => chunk.bytes);
    expect(parts[0].data.length).toBe(13);
    // A zero-length IHDR (with a correct CRC) carrying a selection.
    expect(readChemDraftSelectionFromPng(rebuilt([chunkBytes("IHDR", new Uint8Array()), ...rest]))).toEqual({ status: "invalid", error: "the PNG's IHDR chunk is damaged" });
    expect(readChemDraftSelectionFromPng(rebuilt([chunkBytes("IHDR", new Uint8Array(14)), ...rest]))).toEqual({ status: "invalid", error: "the PNG's IHDR chunk is damaged" });
    expect(readChemDraftSelectionFromPng(rebuilt([chunkBytes("IHDR", parts[0].data, 0), ...rest]))).toEqual({ status: "invalid", error: "the PNG's IHDR chunk is damaged" });
    expect(readChemDraftSelectionFromPng(rebuilt([parts[0].bytes, parts[0].bytes, ...rest]))).toEqual({ status: "invalid", error: "the PNG has more than one IHDR chunk" });
  });

  it("requires a non-empty IDAT, and a correct CRC on every IDAT", () => {
    const carrier = pngWithChemDraftSelection(png, json);
    const parts = chunks(carrier);
    const rebuilt = (list: Buffer[]) => new Uint8Array(Buffer.concat([Buffer.from(carrier.subarray(0, 8)), ...list]));
    // A carrier whose only image data is zero-length IDAT chunks (with correct CRCs).
    const emptyIdat = chunkBytes("IDAT", new Uint8Array());
    const onlyEmpty = parts.flatMap(chunk => (chunk.type === "IDAT" ? [emptyIdat, emptyIdat] : [chunk.bytes]));
    expect(readChemDraftSelectionFromPng(rebuilt(onlyEmpty))).toEqual({ status: "invalid", error: "the PNG has no image data (IDAT chunk)" });
    // An empty IDAT beside real ones is allowed.
    const withEmpty = parts.flatMap(chunk => (chunk.type === "IDAT" ? [emptyIdat, chunk.bytes] : [chunk.bytes]));
    expect(readChemDraftSelectionFromPng(rebuilt(withEmpty))).toEqual({ status: "found", json });
    const damaged = parts.map(chunk => (chunk.type === "IDAT" ? chunkBytes("IDAT", chunk.data, 0) : chunk.bytes));
    expect(readChemDraftSelectionFromPng(rebuilt(damaged))).toEqual({ status: "invalid", error: "a PNG image data (IDAT) chunk is damaged (bad CRC)" });
  });

  it("requires IEND to be the last thing in the picture", () => {
    const carrier = pngWithChemDraftSelection(png, json);
    const trailing = new Uint8Array(Buffer.concat([Buffer.from(carrier), Buffer.from([0, 0, 0, 0])]));
    expect(readChemDraftSelectionFromPng(trailing)).toEqual({ status: "invalid", error: "the PNG goes on after its IEND chunk" });
    const iend = chunks(carrier).at(-1)!.bytes;
    expect(readChemDraftSelectionFromPng(new Uint8Array(Buffer.concat([Buffer.from(carrier), iend])))).toEqual({ status: "invalid", error: "the PNG goes on after its IEND chunk" });
  });

  it("stops after a bounded number of chunks", () => {
    const empty = Buffer.alloc(12);
    empty.write("teXt", 4, "ascii");
    empty.writeUInt32BE(crc32(empty.subarray(4, 8)), 8);
    const parts = chunks(png);
    const many = Buffer.concat([Buffer.from(png.subarray(0, 8)), parts[0].bytes, ...Array(MAX_PNG_CHUNKS).fill(empty), ...parts.slice(1).map(chunk => chunk.bytes)]);
    expect(readChemDraftSelectionFromPng(new Uint8Array(many))).toEqual({ status: "invalid", error: "the PNG has too many chunks" });
  });
});
