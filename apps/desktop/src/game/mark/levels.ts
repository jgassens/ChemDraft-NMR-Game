/**
 * Mark Elliott's question bank from free-draw-version.html (5 levels x 12 problems): names, SMILES,
 * hints and per-problem time limits, unchanged except Diethyl Malonate, whose SMILES there was ethyl
 * methyl malonate (CCOC(=O)CC(=O)OC); its hint said "Mixed Malonate Diester" and now says
 * "Malonate Diester". Ethyl Acetate, Diethyl Ether and Methyl Salicylate carry the fragment lists of his
 * structures.js (Fragments mode); the other problems' fragments are generated from their SMILES
 * (fragments.ts).
 */
import type { FragmentDefinition } from "./fragments";

export interface MarkProblem {
  name: string;
  smiles: string;
  hint: string;
  timeLimit: number;
  /** Fragments mode: his fragment list (SMILES with '*' open valences); generated when absent. */
  fragments?: FragmentDefinition[];
  /** Fragments mode: the suggested place to start, as an index into the dealt fragments. */
  suggestedStart?: number;
  /**
   * Why a loaded bank's fragment list cannot be played (unreadable, or unable to give the target:
   * structuresFile.ts); the problem is then Draw-only, its fragments kept as written.
   */
  fragmentsError?: string;
  /**
   * A loaded bank's target the loader had no time left to read with ChemDraft's SMILES import
   * (structuresFile.ts): it is read before the problem is dealt (validateBeforeDeal), never dealt unread.
   */
  targetUnchecked?: boolean;
  /** Why such a target was refused when it came to be dealt: the problem is skipped, never dealt. */
  targetRefusal?: string;
  /**
   * Where a loaded bank's problem stands in its file ("Level 2, problem 3"), counting what was left out:
   * notices made when it is dealt name it as the loader's notices do.
   */
  entry?: string;
}

export interface MarkLevel {
  title: string;
  problems: MarkProblem[];
}

/** His v17.7 FALLBACK_DEFAULT_TIME_SEC and FALLBACK_GRACE_PERIOD_SEC. */
export const DEFAULT_PROBLEM_TIME_SEC = 25;
export const TIMER_GRACE_PERIOD_SEC = 10;

export const LEVELS: readonly MarkLevel[] = [
  {
    title: "Level 1: Foundations & Functional Groups",
    problems: [
      {
        name: "Ethyl Acetate", smiles: "CCOC(=O)C", hint: "Target: Ester (IHD = 1)", timeLimit: 20,
        suggestedStart: 3,
        fragments: [
          { name: "CH3 (1 open valency)", smiles: "C*", formula: "CH3", openValencies: 1 },
          { name: "CH2 (2 open valencies)", smiles: "C(*)*", formula: "CH2", openValencies: 2 },
          { name: "O (2 open valencies)", smiles: "O(*)*", formula: "O", openValencies: 2 },
          { name: "CO (2 open valencies)", smiles: "C(*)(=O)*", formula: "CO", openValencies: 2 },
          { name: "CH3 (1 open valency)", smiles: "C*", formula: "CH3", openValencies: 1 }
        ]
      },
      {
        name: "Diethyl Ether", smiles: "CCOCC", hint: "Target: Symmetric Ether (IHD = 0)", timeLimit: 20,
        suggestedStart: 4,
        fragments: [
          { name: "CH3 (1 open valency)", smiles: "C*", formula: "CH3", openValencies: 1 },
          { name: "CH3 (1 open valency)", smiles: "C*", formula: "CH3", openValencies: 1 },
          { name: "CH2 (2 open valencies)", smiles: "C(*)*", formula: "CH2", openValencies: 2 },
          { name: "CH2 (2 open valencies)", smiles: "C(*)*", formula: "CH2", openValencies: 2 },
          { name: "O (2 open valencies)", smiles: "O(*)*", formula: "O", openValencies: 2 }
        ]
      },
      { name: "2-Butanone", smiles: "CCC(=O)C", hint: "Target: Simple Ketone (IHD = 1)", timeLimit: 20 },
      { name: "1-Propanol", smiles: "CCCO", hint: "Target: Primary Alcohol (IHD = 0)", timeLimit: 20 },
      { name: "2-Propanol", smiles: "CC(O)C", hint: "Target: Secondary Alcohol (IHD = 0)", timeLimit: 20 },
      { name: "Propanal", smiles: "CCC=O", hint: "Target: Aldehyde (IHD = 1)", timeLimit: 20 },
      { name: "1-Bromopropane", smiles: "CCCBr", hint: "Target: Primary Alkyl Bromide (IHD = 0)", timeLimit: 20 },
      { name: "2-Chloropropane", smiles: "CC(Cl)C", hint: "Target: Secondary Alkyl Chloride (IHD = 0)", timeLimit: 20 },
      { name: "Methyl Propanoate", smiles: "CCC(=O)OC", hint: "Target: Methyl Ester (IHD = 1)", timeLimit: 20 },
      { name: "1,4-Dioxane", smiles: "C1COCCO1", hint: "Target: Symmetric Cyclic Diether (IHD = 1)", timeLimit: 20 },
      { name: "Propanoic Acid", smiles: "CCC(=O)O", hint: "Target: Carboxylic Acid (IHD = 1)", timeLimit: 20 },
      { name: "tert-Butyl Methyl Ether", smiles: "COC(C)(C)C", hint: "Target: Branched Ether (IHD = 0)", timeLimit: 20 }
    ]
  },
  {
    title: "Level 2: Branched Isomers & Heteroatoms",
    problems: [
      { name: "Isopropyl Acetate", smiles: "CC(=O)OC(C)C", hint: "Target: Branched Ester (IHD = 1)", timeLimit: 25 },
      { name: "1-Bromo-2-methylpropane", smiles: "CC(C)CBr", hint: "Target: Isobutyl Bromide (IHD = 0)", timeLimit: 25 },
      { name: "3-Pentanone", smiles: "CCC(=O)CC", hint: "Target: Symmetric Ketone (IHD = 1)", timeLimit: 20 },
      { name: "2-Pentanone", smiles: "CCCC(=O)C", hint: "Target: Unsymmetrical Ketone (IHD = 1)", timeLimit: 25 },
      { name: "1,2-Dimethoxyethane", smiles: "COCCOC", hint: "Target: Symmetric Glycol Diether (IHD = 0)", timeLimit: 25 },
      { name: "1,1-Dimethoxyethane", smiles: "CC(OC)OC", hint: "Target: Acetal (IHD = 0)", timeLimit: 25 },
      { name: "2-Methyl-2-butanol", smiles: "CCC(C)(C)O", hint: "Target: Tertiary Alcohol (IHD = 0)", timeLimit: 25 },
      { name: "1-Chloro-3-methylbutane", smiles: "CC(C)CCCl", hint: "Target: Branched Haloalkane (IHD = 0)", timeLimit: 25 },
      { name: "Diethylamine", smiles: "CCNCC", hint: "Target: Symmetric Secondary Amine (IHD = 0)", timeLimit: 25 },
      { name: "N,N-Dimethylacetamide", smiles: "CC(=O)N(C)C", hint: "Target: Tertiary Amide (IHD = 1)", timeLimit: 25 },
      { name: "Ethyl 2-bromoacetate", smiles: "CCOC(=O)CBr", hint: "Target: α-Haloester (IHD = 1)", timeLimit: 25 },
      { name: "4-Methyl-2-pentanone", smiles: "CC(C)CC(=O)C", hint: "Target: Branched Ketone / MIBK (IHD = 1)", timeLimit: 25 }
    ]
  },
  {
    title: "Level 3: Alkenes, Alkynes & Aromatics",
    problems: [
      { name: "Ethylbenzene", smiles: "CCc1ccccc1", hint: "Target: Monosubstituted Arene (IHD = 4)", timeLimit: 25 },
      { name: "Acetophenone", smiles: "CC(=O)c1ccccc1", hint: "Target: Aryl Ketone (IHD = 5)", timeLimit: 25 },
      { name: "Benzyl Acetate", smiles: "CC(=O)OCc1ccccc1", hint: "Target: Benzylic Ester (IHD = 5)", timeLimit: 30 },
      { name: "4-Nitroanisole", smiles: "COc1ccc([N+](=O)[O-])cc1", hint: "Target: para-Disubstituted Arene (IHD = 4)", timeLimit: 30 },
      { name: "3-Methyl-1-butene", smiles: "CC(C)C=C", hint: "Target: Terminal Alkene (IHD = 1)", timeLimit: 25 },
      { name: "1-Butyne", smiles: "CCC#C", hint: "Target: Terminal Alkyne (IHD = 2)", timeLimit: 25 },
      { name: "Methyl Benzoate", smiles: "COC(=O)c1ccccc1", hint: "Target: Aromatic Ester (IHD = 5)", timeLimit: 30 },
      { name: "4-Chlorotoluene", smiles: "Cc1ccc(Cl)cc1", hint: "Target: para-Haloarene (IHD = 4)", timeLimit: 25 },
      { name: "4-Methoxybenzaldehyde", smiles: "COc1ccc(C=O)cc1", hint: "Target: para-Substituted Aldehyde (IHD = 5)", timeLimit: 30 },
      { name: "Allyl Acetate", smiles: "CC(=O)OCC=C", hint: "Target: Unsaturated Ester (IHD = 2)", timeLimit: 30 },
      { name: "Phenylacetone", smiles: "CC(=O)Cc1ccccc1", hint: "Target: Benzylic Ketone (IHD = 5)", timeLimit: 30 },
      { name: "1,4-Diethylbenzene", smiles: "CCc1ccc(CC)cc1", hint: "Target: Symmetric para-Dialkylarene (IHD = 4)", timeLimit: 25 }
    ]
  },
  {
    title: "Level 4: Chiral Centers & Diastereotopicity",
    problems: [
      { name: "2-Butanol", smiles: "CCC(O)C", hint: "Target: Chiral Secondary Alcohol (Diastereotopic CH₂)", timeLimit: 30 },
      { name: "2-Bromobutane", smiles: "CCC(Br)C", hint: "Target: Chiral Alkyl Bromide (Diastereotopic CH₂)", timeLimit: 30 },
      { name: "1-Phenylethanol", smiles: "CC(O)c1ccccc1", hint: "Target: Chiral Benzylic Alcohol (IHD = 4)", timeLimit: 30 },
      { name: "Methyl 2-chloropropanoate", smiles: "CC(Cl)C(=O)OC", hint: "Target: Chiral α-Chloroester (IHD = 1)", timeLimit: 30 },
      { name: "2-Methyl-1-butanol", smiles: "CCC(C)CO", hint: "Target: Chiral Primary Alcohol (Diastereotopic CH₂)", timeLimit: 35 },
      { name: "Ethyl Lactate", smiles: "CCOC(=O)C(C)O", hint: "Target: Chiral α-Hydroxyester (IHD = 1)", timeLimit: 35 },
      { name: "2-Phenylbutane", smiles: "CCC(C)c1ccccc1", hint: "Target: Chiral Benzylic Alkane (IHD = 4)", timeLimit: 35 },
      { name: "1-Bromo-2-methylbutane", smiles: "CCC(C)CBr", hint: "Target: Chiral Primary Bromide (Diastereotopic CH₂)", timeLimit: 35 },
      { name: "3-Methyl-2-pentanone", smiles: "CCC(C)C(=O)C", hint: "Target: Chiral Ketone (Diastereotopic CH₂)", timeLimit: 35 },
      { name: "1-Chloro-2-propanol", smiles: "CC(O)CCl", hint: "Target: Chiral Halohydrin (Diastereotopic CH₂Cl)", timeLimit: 35 },
      { name: "Ethyl 2-bromopropanoate", smiles: "CCOC(=O)C(C)Br", hint: "Target: Chiral α-Bromoester (Diastereotopic OCH₂)", timeLimit: 35 },
      { name: "2-Phenoxypropanoic Acid", smiles: "CC(Oc1ccccc1)C(=O)O", hint: "Target: Chiral Aryloxy Acid (IHD = 5)", timeLimit: 35 }
    ]
  },
  {
    title: "Level 5: Polyfunctional & Advanced Mastery",
    problems: [
      {
        name: "Methyl Salicylate", smiles: "COC(=O)c1ccccc1O", hint: "Target: ortho-Hydroxy Aryl Ester (IHD = 5)", timeLimit: 40,
        suggestedStart: 0,
        fragments: [
          { name: "C6H4 (2 open valencies)", smiles: "C1(*)=CC=CC=C1*", formula: "C6H4", openValencies: 2 },
          { name: "CH3 (1 open valency)", smiles: "C*", formula: "CH3", openValencies: 1 },
          { name: "O (2 open valencies)", smiles: "O(*)*", formula: "O", openValencies: 2 },
          { name: "CO (2 open valencies)", smiles: "C(*)(=O)*", formula: "CO", openValencies: 2 },
          { name: "HO (1 open valency)", smiles: "O*", formula: "HO", openValencies: 1 }
        ]
      },
      { name: "Phenacetin", smiles: "CCOc1ccc(NC(=O)C)cc1", hint: "Target: para-Alkoxy Anilide (IHD = 5)", timeLimit: 40 },
      { name: "Ibuprofen Methyl Ester", smiles: "COC(=O)C(C)c1ccc(CC(C)C)cc1", hint: "Target: Chiral para-Disubstituted Arene (IHD = 5)", timeLimit: 45 },
      { name: "Benzocaine", smiles: "CCOC(=O)c1ccc(N)cc1", hint: "Target: para-Amino Benzoate Ester (IHD = 5)", timeLimit: 35 },
      { name: "4-Hydroxy-4-methyl-2-pentanone", smiles: "CC(=O)CC(C)(C)O", hint: "Target: β-Hydroxy Ketone / Diacetone Alcohol (IHD = 1)", timeLimit: 35 },
      { name: "Diethyl Malonate", smiles: "CCOC(=O)CC(=O)OCC", hint: "Target: Malonate Diester (IHD = 2)", timeLimit: 35 },
      { name: "2-Ethoxyethyl Acetate", smiles: "CCOCCOC(=O)C", hint: "Target: Ether-Ester Solvent (IHD = 1)", timeLimit: 35 },
      { name: "3-Chloro-1-phenyl-1-propanone", smiles: "O=C(CCCl)c1ccccc1", hint: "Target: β-Chloro Aryl Ketone (IHD = 5)", timeLimit: 40 },
      { name: "Methyl 3-nitrobenzoate", smiles: "COC(=O)c1cccc([N+](=O)[O-])c1", hint: "Target: meta-Disubstituted Arene (IHD = 5)", timeLimit: 40 },
      { name: "Ethyl 3-oxobutanoate", smiles: "CCOC(=O)CC(=O)C", hint: "Target: β-Keto Ester (IHD = 2)", timeLimit: 35 },
      { name: "2-(4-Chlorophenoxy)-2-methylpropanoic Acid", smiles: "CC(C)(Oc1ccc(Cl)cc1)C(=O)O", hint: "Target: Clofibric Acid (IHD = 5)", timeLimit: 45 },
      { name: "1-(4-Methoxyphenyl)-2-propanone", smiles: "COc1ccc(CC(=O)C)cc1", hint: "Target: Anisylacetone (IHD = 5)", timeLimit: 40 }
    ]
  }
];

/** The time limit of a problem, as Mark's loadProblem reads it (a loaded structures.js may set the default). */
export function problemTimeLimit(problem: MarkProblem, defaultSec = DEFAULT_PROBLEM_TIME_SEC): number {
  return typeof problem.timeLimit === "number" && problem.timeLimit > 0 ? problem.timeLimit : defaultSec;
}
