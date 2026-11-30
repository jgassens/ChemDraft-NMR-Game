/** Test doubles: a mocked PluginCommandContext and a mocked predictor. */
import type {
  PluginAskRequest,
  PluginAskResult,
  PluginCommandContext,
  PluginCommandInput,
  PluginPanelReport,
  PluginSelectedMolecule
} from "@chemdraft/plugin-api";
import { PluginAskRequestSchema, PluginPanelReportSchema } from "@chemdraft/plugin-api";
import type {
  NmrPredictionRequest,
  NmrPredictionResult,
  NmrPredictor,
  NmrResonance
} from "@chemdraft/plugin-nmr-predictor/src/domain/contracts";

import type { Spectrum } from "../domain/spectrum";

export function molecule(structure: string, overrides: Partial<PluginSelectedMolecule> = {}): PluginSelectedMolecule {
  return {
    objectId: overrides.objectId ?? "m1",
    documentId: "doc1",
    pageId: "p1",
    structureFormat: "smiles",
    structure,
    sourceFingerprint: `fp-${structure}`,
    ...overrides
  };
}

export interface Harness {
  context: PluginCommandContext;
  reports: { panelId: string; report: PluginPanelReport }[];
  storage: Map<string, unknown>;
  /** Every question box asked (only with the `ask` option), with how many reports had been shown by then. */
  asks: { request: PluginAskRequest; reportsBefore: number }[];
  setMolecules(molecules: PluginSelectedMolecule[]): void;
  setInput(text: string | undefined): void;
}

export function makeHarness(
  options: {
    molecules?: PluginSelectedMolecule[];
    selection?: PluginSelectedMolecule[];
    canonicalSmiles?: (structure: string) => string | undefined;
    formula?: string;
    /** Give the context PluginDialogsAPI.ask (API 0.1.29), answering with this. Without it there is no `dialogs`. */
    ask?: (request: PluginAskRequest) => Promise<PluginAskResult>;
  } = {}
): Harness {
  let molecules = options.molecules ?? [];
  let input: PluginCommandInput | undefined;
  const reports: Harness["reports"] = [];
  const storage = new Map<string, unknown>();
  const asks: Harness["asks"] = [];
  const context = {
    get input() {
      return input;
    },
    plugin: { id: "org.chemdraft.nmr.game", name: "Spectrum Match", version: "0.1.0", permissions: [] },
    documents: {
      getActiveDocument: async () => undefined,
      getMolecules: async () => molecules,
      proposePatch: async () => {
        throw new Error("the game never proposes patches");
      }
    },
    storage: {
      get: async (key: string) => structuredClone(storage.get(key)),
      set: async (key: string, value: unknown) => {
        storage.set(key, structuredClone(value));
      },
      delete: async (key: string) => {
        storage.delete(key);
      },
      listKeys: async () => [...storage.keys()]
    },
    ...(options.selection
      ? { selection: { getSelection: async () => ({ objectIds: options.selection!.map((m) => m.objectId), molecules: options.selection! }) } }
      : {}),
    chemistry: {
      isotopeEnvelope: async () => ({ available: false, reason: "test" }),
      ...(options.canonicalSmiles
        ? {
            inspectStructure: async (request: { source: { structure: string } }) => {
              const smiles = options.canonicalSmiles!(request.source.structure);
              return smiles
                ? {
                    ok: true,
                    value: { source: request.source, canonicalIsomericSmiles: smiles, formula: "x", stereochemistry: [], heavyAtoms: 1, warnings: [] }
                  }
                : { ok: false, error: { code: "chemistry", message: "cannot parse" } };
            }
          }
        : {}),
      ...(options.formula
        ? {
            properties: async () => ({
              available: true,
              formula: options.formula!,
              averageMass: 1,
              monoisotopicMass: 1,
              formalCharge: 0,
              isotopeLabelled: false,
              method: { engine: "RDKit", version: "test", conventions: [] }
            })
          }
        : {})
    },
    ...(options.ask
      ? {
          dialogs: {
            promptText: async () => ({ status: "cancelled" }),
            ask: async (request: PluginAskRequest) => {
              // Every question must pass the host's own schema (limits included).
              const parsed = PluginAskRequestSchema.safeParse(request);
              if (!parsed.success) throw new Error(`invalid question: ${parsed.error.message}`);
              asks.push({ request, reportsBefore: reports.length });
              return options.ask!(request);
            }
          }
        }
      : {}),
    panels: {
      showReport: async (panelId: string, report: PluginPanelReport) => {
        // Every report must pass the host's own schema, including the 0.1.19 size limits.
        const parsed = PluginPanelReportSchema.safeParse(report);
        if (!parsed.success) throw new Error(`invalid report: ${parsed.error.message}`);
        reports.push({ panelId, report });
      }
    },
    hasPermission: () => true,
    requirePermission: () => undefined
  } as unknown as PluginCommandContext;
  return {
    context,
    reports,
    storage,
    asks,
    setMolecules: (next) => {
      molecules = next;
    },
    setInput: (text) => {
      input =
        text === undefined
          ? undefined
          : { source: "panel", panelId: "panel.nmrGame.board", sectionId: "load-puzzle", control: "prompt", text };
    }
  };
}

/** A predictor double that returns fixed spectra per input structure. */
export class FakePredictor implements NmrPredictor {
  readonly calls: { request: NmrPredictionRequest; signal?: AbortSignal }[] = [];
  /** When set, predict() waits on this before answering. */
  gate: Promise<void> | undefined;
  onPredict: (() => void) | undefined;
  /** Answer as GnnShiftPredictor does when its model could not load. */
  modelUnavailable = false;
  /** Per-nucleus outcome, shaped like GnnShiftPredictor v0.4.0's (see fakeResult). */
  sources: FakeSources | undefined;

  constructor(private readonly table: Record<string, Spectrum[]>) {}

  getCapabilities() {
    return {
      id: "fake",
      version: "0",
      execution: "worker-js" as const,
      nuclei: ["1H", "13C"] as const,
      supportsAtomAssignments: true,
      supportsUncertainty: false,
      supportsCouplings: true,
      supportsSolvent: false,
      supportsConformers: false,
      supportsStereochemistry: false
    };
  }

  async predict(request: NmrPredictionRequest, signal?: AbortSignal): Promise<NmrPredictionResult> {
    this.calls.push({ request, signal });
    this.onPredict?.();
    if (this.gate) await this.gate;
    const spectra = this.table[request.structure.value];
    if (!spectra) throw new Error(`no fake prediction for ${request.structure.value}`);
    return fakeResult(
      spectra.filter((spectrum) => request.nuclei.includes(spectrum.nucleus)),
      [],
      { modelUnavailable: this.modelUnavailable, sources: this.sources }
    );
  }
}

/**
 * A result shaped like GnnShiftPredictor v0.4.0's. The first resonance of each nucleus is a HOSE
 * fallback rule estimate (the GNN declined it); every other one is a GNN prediction whose `reference`
 * (the HOSE lookup value for the same atoms) is the spectrum peak's `alternativePpm`, when set.
 * With `modelUnavailable`, every resonance is a HOSE lookup value (estimates included) and the result
 * carries NMR_GNN_MODEL_UNAVAILABLE, as when the model cannot load.
 */
/**
 * What made each nucleus, as GnnShiftPredictor v0.4.0 reports it: `gnn` (default: the first resonance a
 * declined rule estimate, the rest GNN values), `model-unavailable` / `inference-failed` (every
 * resonance a HOSE value plus that nucleus's NMR_GNN_MODEL_UNAVAILABLE / NMR_GNN_INFERENCE_FAILED
 * warning, with details.nucleus), `model-declined` (every resonance HOSE, no warning of either kind).
 */
export type FakeSources = Partial<Record<"1H" | "13C", "gnn" | "model-unavailable" | "inference-failed" | "model-declined">>;

export function fakeResult(
  spectra: Spectrum[],
  warnings: string[] = [],
  options: { modelUnavailable?: boolean; sources?: FakeSources } = {}
): NmrPredictionResult {
  let atom = 0;
  const resonances: NmrResonance[] = [];
  const sourceWarnings: NmrPredictionResult["warnings"][number][] = [];
  for (const spectrum of spectra) {
    const source = options.sources?.[spectrum.nucleus] ?? "gnn";
    const label = spectrum.nucleus === "1H" ? "¹H" : "¹³C";
    if (source === "model-unavailable") {
      sourceWarnings.push({
        code: "NMR_GNN_MODEL_UNAVAILABLE",
        message: `The ${label} GNN model is unavailable (load-failed); ${label} shifts are HOSE lookup values.`,
        severity: "warning",
        details: { nucleus: spectrum.nucleus, reason: "load-failed" }
      });
    } else if (source === "inference-failed") {
      sourceWarnings.push({
        code: "NMR_GNN_INFERENCE_FAILED",
        message: `GNN inference failed for ${label}; ${label} shifts are HOSE lookup values.`,
        severity: "warning",
        details: { nucleus: spectrum.nucleus }
      });
    }
    spectrum.peaks.forEach((peak, index) => {
      const atomIndex = atom++;
      const estimate = index === 0;
      const gnn = !estimate && !options.modelUnavailable && source === "gnn";
      resonances.push({
        id: `${spectrum.nucleus}-${index}`,
        nucleus: spectrum.nucleus,
        deltaPpm: peak.ppm,
        atomRefs: [{ sourceAtomIndex: atomIndex, element: "C" }],
        equivalentNuclei: spectrum.nucleus === "1H" ? peak.nH : (peak.nC ?? 1),
        ...(gnn
          ? {
              source: "model" as const,
              method: "GNN prediction" as const,
              tier: "high" as const,
              evidence: { method: "gnn" as const },
              ...(peak.alternativePpm !== undefined
                ? { reference: { method: "HOSE lookup" as const, deltaPpm: peak.alternativePpm, matchedSphere: 3, sampleCount: 20 } }
                : {})
            }
          : estimate
            ? { source: "rule-estimate" as const, method: "HOSE lookup" as const, evidence: { method: "rule-estimated" as const } }
            : {
                source: "lookup" as const,
                method: "HOSE lookup" as const,
                evidence: { method: "hose-fragment" as const, matchedSphere: 3, sampleCount: 20 }
              }),
        ...(spectrum.nucleus === "1H"
          ? {
              multiplet: {
                label: peak.multiplicity ?? "s",
                couplings: (peak.jHz ?? []).map((jHz) => ({ jHz, partnerCount: 2, kind: "vicinal" as const }))
              }
            }
          : {}),
        flags: []
      });
    });
  }
  return {
    schemaVersion: "1",
    sourceFingerprint: "fp",
    backend: { id: "fake", version: "0", method: "fake" },
    resonances,
    warnings: [
      ...(options.modelUnavailable
        ? [
            {
              code: "NMR_GNN_MODEL_UNAVAILABLE",
              message: "The ¹H GNN model is unavailable (load-failed); ¹H shifts are HOSE lookup values.",
              severity: "warning" as const
            }
          ]
        : []),
      ...sourceWarnings,
      ...warnings.map((message) => ({ code: "NMR_NO_FRAGMENT_MATCH", message, severity: "warning" as const }))
    ],
    generatedAt: "1970-01-01T00:00:00.000Z",
    depiction: {
      atoms: Array.from({ length: atom }, (_, index) => ({ index, x: index, y: 0, element: "C" })),
      bonds: []
    }
  };
}

export function sectionTexts(report: PluginPanelReport): string {
  return report.sections
    .map((section) => {
      if (section.kind === "text") return `${section.title ?? ""}\n${section.body}`;
      if (section.kind === "keyValue") return section.rows.map((row) => `${row.label}: ${row.value}`).join("\n");
      if (section.kind === "linkedFigure") return section.title ?? "";
      return "";
    })
    .join("\n");
}

export function keyValue(report: PluginPanelReport, label: string): string | undefined {
  for (const section of report.sections) {
    if (section.kind !== "keyValue") continue;
    const row = section.rows.find((candidate) => candidate.label === label);
    if (row) return row.value;
  }
  return undefined;
}
