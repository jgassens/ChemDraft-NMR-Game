/**
 * The molecules on Mark's canvases are drawn by ChemDraft: the page's SVG from export-engine
 * (exportDocumentToSvg, which renders layout-engine's page plan: bond geometry, double and triple bond
 * placement, wedges, atom labels, strokes, in ChemDraft's default style), shown at the canvas's zoom in a
 * layer over his canvas. Only the SVG viewport is chosen here (the page's top-left corner, or a given
 * origin, at the zoom),
 * and the bonds to open valences are restyled as his dashed red stubs (Fragments mode); the drawing itself
 * is the export's, geometry unchanged.
 */
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { exportDocumentToSvg } from "@chemdraft/export-engine";
import { DRAWING_ZOOM } from "./molecule";

const number = (value: number) => Number(value.toFixed(3)).toString();

/** His open-valence stub colour and dash (canvas pixels). */
export const OPEN_VALENCE_STROKE = "#e11d48";
const OPEN_VALENCE_DASH = [4, 3] as const;

export interface MoleculeSvgOptions {
  /** Canvas pixels per page unit (DRAWING_ZOOM by default). */
  zoom?: number;
  /** Bonds drawn as his dashed red open-valence stubs. */
  openValenceBondIds?: ReadonlySet<string>;
  /** The page point at the SVG's top-left corner (the page's own corner by default). */
  origin?: { x: number; y: number };
}

/** Restyle the strokes of the given bonds' SVG elements: his colour, dashed. */
function withOpenValenceBonds(svg: string, bondIds: ReadonlySet<string>, zoom: number): string {
  if (bondIds.size === 0) return svg;
  const dash = OPEN_VALENCE_DASH.map(length => number(length / zoom)).join(" ");
  return svg.replace(/<(line|path|polyline|polygon)\b([^>]*)>/g, (element, tag: string, attributes: string) => {
    const id = /\bdata-bond-id="([^"]*)"/.exec(attributes)?.[1];
    if (id === undefined || !bondIds.has(id)) return element;
    const styled = attributes
      .replace(/\bstroke="[^"]*"/, `stroke="${OPEN_VALENCE_STROKE}"`)
      .replace(/\bstroke-dasharray="[^"]*"/, "")
      .replace(/\s*(\/?)$/, ` stroke-dasharray="${dash}" data-open-valence="true"$1`);
    return `<${tag}${styled}>`;
  });
}

/** ChemDraft's SVG of the document's page, `width` x `height` CSS pixels, page units at the zoom. */
export function moleculeSvg(document: ChemDraftDocument, width: number, height: number, options: MoleculeSvgOptions = {}): string {
  const zoom = options.zoom ?? DRAWING_ZOOM;
  const { contents } = exportDocumentToSvg(document, { background: "transparent", outputWidth: width, outputHeight: height });
  const origin = options.origin ?? { x: 0, y: 0 };
  const rooted = contents.replace(/<svg\b[^>]*>/, root => root
    .replace(/\bviewBox="[^"]*"/, `viewBox="${number(origin.x)} ${number(origin.y)} ${number(width / zoom)} ${number(height / zoom)}"`)
    .replace(/\brole="img"/, 'aria-hidden="true"'));
  return withOpenValenceBonds(rooted, options.openValenceBondIds ?? new Set(), zoom);
}

/** Keeps a host element's content in step with a document's SVG, rewriting it only when it changes. */
export class MoleculeLayer {
  private document: ChemDraftDocument | undefined;
  private width = 0;
  private height = 0;
  private key = "";

  constructor(readonly host: HTMLElement) {}

  render(document: ChemDraftDocument, width: number, height: number, options: MoleculeSvgOptions = {}): void {
    const key = `${options.zoom ?? DRAWING_ZOOM}|${options.origin ? `${options.origin.x},${options.origin.y}` : ""}|${[...(options.openValenceBondIds ?? [])].sort().join(",")}`;
    if (document === this.document && width === this.width && height === this.height && key === this.key) return;
    this.document = document;
    this.width = width;
    this.height = height;
    this.key = key;
    this.host.innerHTML = width > 0 && height > 0 ? moleculeSvg(document, width, height, options) : "";
  }
}
