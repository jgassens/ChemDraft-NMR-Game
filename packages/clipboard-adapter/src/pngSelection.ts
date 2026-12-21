import { MAX_IMAGE_OBJECT_BYTES, validatePngImage } from "@chemdraft/chem-core";

/** Uncompressed UTF-8 iTXt: the same versioned JSON as the private clipboard flavor. */
export const CHEMDRAFT_PNG_SELECTION_KEYWORD = "application/x-chemdraft-selection+json";

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Keep pixels/density untouched; replace only ChemDraft's own metadata before IEND. */
export function pngWithChemDraftSelection(png: Uint8Array, selectionJson: string): Uint8Array {
  const validation = validatePngImage(png);
  if (validation.error) throw new Error(`Clipboard PNG failed validation: ${validation.error}`);
  const encoder = new TextEncoder();
  const keyword = encoder.encode(CHEMDRAFT_PNG_SELECTION_KEYWORD);
  // Keyword terminator, compression flag/method, empty language and translated keyword.
  const prefix = encoder.encode(`${CHEMDRAFT_PNG_SELECTION_KEYWORD}\0\0\0\0\0`);
  const text = encoder.encode(selectionJson);
  const chunkLength = 12 + prefix.length + text.length;
  if (chunkLength + png.length > MAX_IMAGE_OBJECT_BYTES) {
    throw new Error("Clipboard PNG with editable selection data exceeds the 25 MB picture limit.");
  }
  const chunk = new Uint8Array(chunkLength);
  const chunkView = new DataView(chunk.buffer);
  chunkView.setUint32(0, prefix.length + text.length);
  chunk.set(encoder.encode("iTXt"), 4);
  chunk.set(prefix, 8);
  chunk.set(text, 8 + prefix.length);
  chunkView.setUint32(chunk.length - 4, crc32(chunk.subarray(4, -4)));

  const parts = [png.subarray(0, 8)];
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  for (let offset = 8; offset + 12 <= png.length;) {
    const length = view.getUint32(offset);
    const end = offset + 12 + length;
    const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8));
    const ownMetadata = ["iTXt", "tEXt", "zTXt"].includes(type)
      && length > keyword.length && png[offset + 8 + keyword.length] === 0
      && keyword.every((byte, index) => byte === png[offset + 8 + index]);
    if (type === "IEND") parts.push(chunk);
    if (!ownMetadata) parts.push(png.subarray(offset, end));
    if (type === "IEND") break;
    offset = end;
  }
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.length; }
  return result;
}

/** The largest selection JSON the reader accepts from a PNG (the builder's import bound). */
export const MAX_PNG_SELECTION_JSON_BYTES = 5 * 1024 * 1024;
/** The most chunks the reader walks before giving up (a real clipboard PNG has a handful). */
export const MAX_PNG_CHUNKS = 10_000;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export type PngSelectionRead =
  /** The exact selection JSON ChemDraft embedded (pngWithChemDraftSelection's inverse). */
  | { status: "found"; json: string }
  /** A well-formed PNG with no ChemDraft selection in it (an image another program or a browser wrote). */
  | { status: "absent" }
  /** Not a PNG, a damaged one, or a selection chunk that cannot be read; nothing is returned from it. */
  | { status: "invalid"; error: string };

/**
 * Read the ChemDraft selection JSON from a clipboard PNG: the inverse of pngWithChemDraftSelection. Bounded:
 * the PNG may be at most the 25 MB picture limit, the walk stops after MAX_PNG_CHUNKS chunks or at IEND, and
 * the JSON may be at most MAX_PNG_SELECTION_JSON_BYTES. The selection is returned only from a well-framed picture:
 * - its first chunk is IHDR, 13 bytes long with a correct CRC, and it has no other IHDR;
 * - every IDAT has a correct CRC, and at least one IDAT is not empty;
 * - IEND (length 0, correct CRC) is reached, every chunk lies inside the picture, and IEND is the last thing in it;
 * - the selection is the one ChemDraft selection in it.
 * Only ChemDraft's own uncompressed UTF-8 iTXt chunk with a correct CRC is read; a compressed one, a bad CRC, a
 * chunk running past the end, or text that is not UTF-8 is `invalid`, never guessed at. Never throws.
 */
export function readChemDraftSelectionFromPng(png: Uint8Array): PngSelectionRead {
  if (png.length > MAX_IMAGE_OBJECT_BYTES) return { status: "invalid", error: "the picture is larger than the 25 MB limit" };
  if (png.length < 8 + 12 || PNG_SIGNATURE.some((byte, index) => png[index] !== byte)) return { status: "invalid", error: "it is not a PNG picture" };
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const keyword = new TextEncoder().encode(CHEMDRAFT_PNG_SELECTION_KEYWORD);
  let offset = 8;
  // The selection is returned only once the walk has reached a well-formed IEND: a selection in a picture whose
  // framing breaks after it (no IEND, a chunk running past the end) is not trusted.
  let found: string | undefined;
  let sawImageData = false;
  const crcOk = (start: number, end: number) => crc32(png.subarray(start + 4, end - 4)) === view.getUint32(end - 4);
  for (let count = 0; count < MAX_PNG_CHUNKS; count++) {
    if (offset + 12 > png.length) return { status: "invalid", error: "the PNG ends before its IEND chunk" };
    const length = view.getUint32(offset);
    const end = offset + 12 + length;
    if (end > png.length) return { status: "invalid", error: "a PNG chunk runs past the end of the picture" };
    const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8));
    if (count === 0 && type !== "IHDR") return { status: "invalid", error: "the PNG does not start with its IHDR chunk" };
    if (type === "IHDR") {
      if (count !== 0) return { status: "invalid", error: "the PNG has more than one IHDR chunk" };
      if (length !== 13 || !crcOk(offset, end)) return { status: "invalid", error: "the PNG's IHDR chunk is damaged" };
    }
    if (type === "IDAT") {
      if (!crcOk(offset, end)) return { status: "invalid", error: "a PNG image data (IDAT) chunk is damaged (bad CRC)" };
      if (length > 0) sawImageData = true;
    }
    if (type === "IEND") {
      if (length !== 0 || !crcOk(offset, end)) {
        return { status: "invalid", error: "the PNG's IEND chunk is damaged" };
      }
      if (end !== png.length) return { status: "invalid", error: "the PNG goes on after its IEND chunk" };
      if (!sawImageData) return { status: "invalid", error: "the PNG has no image data (IDAT chunk)" };
      return found === undefined ? { status: "absent" } : { status: "found", json: found };
    }
    const data = png.subarray(offset + 8, offset + 8 + length);
    const ours = ["iTXt", "tEXt", "zTXt"].includes(type) && data.length > keyword.length && data[keyword.length] === 0 &&
      keyword.every((byte, index) => data[index] === byte);
    if (ours) {
      if (found !== undefined) return { status: "invalid", error: "the PNG holds more than one ChemDraft selection" };
      if (type !== "iTXt") return { status: "invalid", error: `the ChemDraft selection is in a ${type} chunk, which ChemDraft never writes` };
      if (!crcOk(offset, end)) return { status: "invalid", error: "the ChemDraft selection chunk is damaged (bad CRC)" };
      // Keyword, NUL, compression flag, compression method, language tag NUL, translated keyword NUL, text.
      let at = keyword.length + 1;
      if (at + 2 > data.length) return { status: "invalid", error: "the ChemDraft selection chunk is truncated" };
      const compressed = data[at];
      at += 2;
      if (compressed !== 0) return { status: "invalid", error: "the ChemDraft selection chunk is compressed, which ChemDraft never writes" };
      for (let field = 0; field < 2; field++) {
        const nul = data.indexOf(0, at);
        if (nul < 0) return { status: "invalid", error: "the ChemDraft selection chunk is truncated" };
        at = nul + 1;
      }
      const text = data.subarray(at);
      if (text.length > MAX_PNG_SELECTION_JSON_BYTES) return { status: "invalid", error: "the ChemDraft selection is larger than 5 MB" };
      try {
        found = new TextDecoder("utf-8", { fatal: true }).decode(text);
      } catch {
        return { status: "invalid", error: "the ChemDraft selection is not UTF-8 text" };
      }
    }
    offset = end;
  }
  return { status: "invalid", error: "the PNG has too many chunks" };
}
