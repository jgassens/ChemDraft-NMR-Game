/** Guidance derived from the verified target atoms and the predicted multiplet. */
import * as OCL from "openchemlib";
import type { PeakAssignment } from "./assignments";
import type { MarkMultiplet } from "./multiplets";
export interface PeakExplanation { header: string; protons: string; shift: string; splitting: string }
type Group = "aromatic-next-n" | "aromatic-ch" | "aromatic-quaternary" | "ketone" | "aldehyde" | "carboxylate" | "carboxylic acid" | "ester" | "amide" | "carbamate" | "urea" | "carbonate" | "acid chloride" | "anhydride" | "thioester" | "carbonyl" | "imine" | "thiocarbonyl" | "nitrile" | "alkyne" | "alkene" | "attached-o" | "attached-n" | "attached-halogen" | "alkyl-ch3" | "alkyl-ch2" | "alkyl-ch" | "alkyl-quaternary" | "other";
const adjacentTo = (mol: OCL.Molecule, atom: number) => Array.from({ length: mol.getConnAtoms(atom) }, (_, i) => {
  const bond = mol.getConnBond(atom, i);
  return { atom: mol.getConnAtom(atom, i), order: mol.getBondOrder(bond), aromatic: mol.isAromaticBond(bond) };
});
const elementOf = (mol: OCL.Molecule, atom: number) => mol.getAtomLabel(atom);
const carbonylGroups: ReadonlySet<Group> = new Set(["ketone", "aldehyde", "carboxylate", "carboxylic acid", "ester", "amide", "carbamate", "urea", "carbonate", "acid chloride", "anhydride", "thioester", "carbonyl"]);
/** Classify carbon environments once for both nuclei. Call after preparing OCL ring helpers. */
function classifyAtom(mol: OCL.Molecule, atom: number): Group {
  if (elementOf(mol, atom) !== "C") return "other";
  const ns = adjacentTo(mol, atom);
  if (mol.isAromaticAtom(atom)) {
    if (ns.some(n => n.aromatic && elementOf(mol, n.atom) === "N")) return "aromatic-next-n";
    return mol.getAllHydrogens(atom) ? "aromatic-ch" : "aromatic-quaternary";
  }
  const has = (el: string, order: number) => ns.some(n => !n.aromatic && n.order === order && elementOf(mol, n.atom) === el);
  if (has("O", 2)) {
    if (has("S", 1)) {
      const sulfur = ns.find(n => n.order === 1 && elementOf(mol, n.atom) === "S")!;
      if (mol.getAllHydrogens(sulfur.atom)) return "carbonyl";
      return "thioester";
    }
    const oxygen = ns.filter(n => n.order === 1 && elementOf(mol, n.atom) === "O");
    const nitrogen = ns.filter(n => n.order === 1 && elementOf(mol, n.atom) === "N");
    if (nitrogen.length >= 2) return "urea";
    if (nitrogen.length && oxygen.length) return "carbamate";
    if (oxygen.length >= 2) return "carbonate";
    if (nitrogen.length) return "amide";
    if (oxygen.length) {
      if (oxygen.some(n => mol.getAtomCharge(n.atom) < 0)) return "carboxylate";
      const o = oxygen[0].atom;
      if (mol.getAllHydrogens(o)) return "carboxylic acid";
      if (adjacentTo(mol, o).some(n => n.atom !== atom && elementOf(mol, n.atom) === "C" && adjacentTo(mol, n.atom).some(b => !b.aromatic && b.order === 2 && elementOf(mol, b.atom) === "O"))) return "anhydride";
      return "ester";
    }
    if (has("Cl", 1)) return "acid chloride";
    if (["F", "Br", "I"].some(e => has(e, 1))) return "carbonyl";
    return mol.getAllHydrogens(atom) ? "aldehyde" : "ketone";
  }
  if (has("N", 2)) return "imine";
  if (has("S", 2)) return "thiocarbonyl";
  if (has("N", 3)) return "nitrile";
  if (has("C", 3)) return "alkyne";
  if (has("C", 2)) return "alkene";
  if (has("O", 1)) return "attached-o";
  if (has("N", 1)) return "attached-n";
  if (["F", "Cl", "Br", "I"].some(e => has(e, 1))) return "attached-halogen";
  const h = mol.getAllHydrogens(atom);
  return h === 3 ? "alkyl-ch3" : h === 2 ? "alkyl-ch2" : h === 1 ? "alkyl-ch" : h === 0 ? "alkyl-quaternary" : "other";
}
function methylInEthyl(mol: OCL.Molecule, atom: number): boolean {
  if (mol.getAllHydrogens(atom) !== 3) return false;
  for (let i = 0; i < mol.getConnAtoms(atom); i++) {
    const next = mol.getConnAtom(atom, i);
    if (mol.getAtomLabel(next) !== "C" || mol.getAllHydrogens(next) !== 2 || mol.getBondOrder(mol.getConnBond(atom, i)) !== 1) continue;
    for (let j = 0; j < mol.getConnAtoms(next); j++) {
      const other = mol.getConnAtom(next, j);
      if (other === atom) continue;
      if (mol.getAtomLabel(other) !== "C" || mol.isAromaticAtom(other) ||
          Array.from({ length: mol.getConnAtoms(other) }, (_, k) => mol.getBondOrder(mol.getConnBond(other, k))).some(order => order > 1)) return true;
    }
  }
  return false;
}
/** Carbon assignments describe the carbon environment, not proton integration or splitting. */
export function explainCarbonPeak(mol: OCL.Molecule, assignment: PeakAssignment, peak: MarkMultiplet): PeakExplanation {
  mol.ensureHelperArrays(OCL.Molecule.cHelperRings);
  const atom = assignment.atoms[0];
  const neighbors = (a: number) => Array.from({ length: mol.getConnAtoms(a) }, (_, i) => ({
    atom: mol.getConnAtom(a, i), order: mol.getBondOrder(mol.getConnBond(a, i))
  }));
  const element = (a: number) => mol.getAtomLabel(a);
  const adjacent = neighbors(atom);
  const hydrogens = mol.getAllHydrogens(atom);
  const type = classifyAtom(mol, atom);
  const hetero = adjacent.filter(n => n.order === 1 && ["O", "N", "F", "Cl", "Br", "I"].includes(element(n.atom)));
  let description: string;
  let guidance: string;
  if (carbonylGroups.has(type)) {
    description = type === "carbonyl" ? "a carbonyl carbon" : `the ${type} C=O carbon`;
    guidance = type === "carboxylate" ? "Carboxylate carbonyl carbons generally occur around 170–185 ppm." : type === "thioester" ? "Thioester carbonyl carbons generally occur around 190–200 ppm." : ["urea", "carbamate", "carbonate"].includes(type) ? "Carbamate, urea and carbonate carbonyl carbons typically occur around 150–160 ppm." : ["ketone", "aldehyde"].includes(type) ? "Ketone and aldehyde carbonyl carbons typically occur around 190–220 ppm." : "Acid derivatives such as esters and amides typically have carbonyl shifts around 160–185 ppm.";
  } else if (type === "imine") {
    description = "the imine or oxime C=N carbon";
    guidance = "Imine and oxime C=N carbons generally occur around 150–170 ppm.";
  } else if (type === "thiocarbonyl") {
    description = "the thiocarbonyl C=S carbon";
    guidance = "Thiocarbonyl C=S carbons generally occur around 190–210 ppm.";
  } else if (type === "nitrile") {
    description = "the nitrile carbon (C≡N)";
    guidance = "Nitrile carbons typically occur around 110–130 ppm.";
  } else if (type.startsWith("aromatic")) {
    description = type === "aromatic-next-n" ? "an aromatic carbon next to the ring N" : hydrogens ? "an aromatic CH" : "a quaternary aromatic carbon";
    guidance = "Aromatic sp2 carbons typically occur around 110–160 ppm; substituents affect their shifts.";
  } else if (type === "alkyne") {
    description = hydrogens ? "an alkyne CH carbon" : "a substituted alkyne carbon";
    guidance = "Alkyne sp carbons typically occur around 65–90 ppm.";
  } else if (type === "alkene") {
    description = hydrogens ? `an alkene CH${hydrogens > 1 ? hydrogens : ""} carbon` : "a substituted alkene carbon";
    guidance = "Alkene sp2 carbons typically occur around 100–150 ppm.";
  } else if (type === "other") {
    description = "a carbon";
    guidance = "The surrounding atoms affect the chemical shift.";
  } else {
    const group = hydrogens ? `CH${hydrogens > 1 ? hydrogens : ""}` : "quaternary carbon";
    const chainEnd = hydrogens === 3 && adjacent.some(n => element(n.atom) === "C" && mol.getAllHydrogens(n.atom) === 2);
    description = methylInEthyl(mol, atom) ? `the ${group} of an ethyl group` : chainEnd ? "the chain-end CH3" : hydrogens ? `a ${group} carbon` : "a quaternary carbon";
    const attached = hetero.map(n => element(n.atom));
    guidance = attached.length ? `A carbon attached to ${[...new Set(attached)].join(" or ")} is often shifted downfield; typical ranges vary widely with the group (roughly 30–90 ppm).` : "Alkyl sp3 carbons typically occur around 0–50 ppm.";
  }
  return {
    header: `Predicted ${assignment.label}: δ ${peak.isEstimate ? "≈" : ""}${peak.shift.toFixed(1)} ppm, singlet (proton-decoupled), ${peak.integration} equivalent carbon${peak.integration === 1 ? "" : "s"}`,
    protons: `Which carbon${peak.integration === 1 ? "" : "s"}: ${description}${assignment.atoms.length > 1 ? " (equivalent positions)" : ""}. Line height represents equivalent carbons.`,
    shift: `General guidance (typical textbook ranges, not a prediction): ${guidance}`,
    splitting: ""
  };
}
export function explainPeak(mol: OCL.Molecule, assignment: PeakAssignment, peak: MarkMultiplet): PeakExplanation {
  mol.ensureHelperArrays(OCL.Molecule.cHelperSymmetrySimple);
  const atom = assignment.atoms[0];
  const neighbors = (a: number) => Array.from({ length: mol.getConnAtoms(a) }, (_, i) => { const bond = mol.getConnBond(a, i); return { atom: mol.getConnAtom(a, i), order: mol.getBondOrder(bond), aromatic: mol.isAromaticBond(bond) }; });
  const element = (a: number) => mol.getAtomLabel(a);
  const group = (a: number) => `${element(a)}${mol.getAllHydrogens(a) ? `H${mol.getAllHydrogens(a) > 1 ? mol.getAllHydrogens(a) : ""}` : ""}`;
  const adjacent = neighbors(atom);
  const reasons = new Set<string>();
  const carbonyl = (a: number) => carbonylGroups.has(classifyAtom(mol, a));
  const kind = (a: number) => classifyAtom(mol, a);
  const list = (items: string[]) => items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  const neighborName = (a: number): string => {
    const el = element(a);
    if (carbonyl(a)) return "carbonyl";
    if (el === "N") {
      const ns = neighbors(a);
      if (mol.isAromaticAtom(a)) return "aromatic ring N";
      if (ns.some(n => n.order === 3 && element(n.atom) === "C")) return "nitrile N";
      if (ns.some(n => n.order === 2 && !n.aromatic && element(n.atom) === "C")) return "imine/oxime N";
      if (ns.filter(n => element(n.atom) === "O").length >= 2) return "nitro N";
      if (ns.some(n => carbonyl(n.atom) || classifyAtom(mol, n.atom) === "thiocarbonyl")) {
        const carbonylType = ns.map(n => classifyAtom(mol, n.atom)).find(type => ["urea", "carbamate"].includes(type));
        return carbonylType ? `${carbonylType} NH` : "amide N";
      }
      return ns.every(n => n.order === 1 && ["C", "H"].includes(element(n.atom))) ? "amine N" : "N";
    }
    if (mol.isAromaticAtom(a) && el === "C") return "aromatic ring";
    if (el === "O") {
      if (neighbors(a).some(n => n.order === 2 && carbonyl(n.atom))) return "carbonyl O";
      if (mol.getAllHydrogens(a)) return neighbors(a).some(n => carbonyl(n.atom)) ? "carboxylic acid OH" : neighbors(a).some(n => mol.isAromaticAtom(n.atom) && element(n.atom) === "C") ? "phenol OH" : neighbors(a).some(n => element(n.atom) === "C") ? "alcohol OH" : "O";
      const carbonylNeighbor = neighbors(a).find(n => carbonyl(n.atom));
      if (carbonylNeighbor) {
        const type = kind(carbonylNeighbor.atom);
        return ["ester", "carbonate", "carbamate", "anhydride"].includes(type) ? `${type} O` : "O";
      }
      return neighbors(a).length === 2 && neighbors(a).every(n => element(n.atom) === "C" && n.order === 1) ? "ether O" : "O";
    }
    if (el === "C" && !mol.getAllHydrogens(a)) return "carbon";
    return group(a);
  };
  if (carbonyl(atom) && mol.getAllHydrogens(atom)) reasons.add(kind(atom) === "aldehyde" ? "An aldehyde H is directly on a carbonyl." : "This H is directly on a carbonyl.");
  for (const n of adjacent) {
    const el = element(n.atom);
    if (["O", "N", "F", "Cl", "Br", "I"].includes(el)) reasons.add(`The H-bearing atom is next to the ${neighborName(n.atom)}, which deshields it (moves it downfield).`);
    if (carbonyl(n.atom)) { const name = kind(n.atom); const firstWord = name.trim().split(/\s+/)[0]; const consonantSound = /^(?:urea|uracil|one|unit)\b/i.test(firstWord); reasons.add(name === "carbonyl" ? "It is next to an acyl halide carbonyl (C=O)." : `It is next to ${/^[aeiou]/i.test(firstWord) && !consonantSound ? "an" : "a"} ${name} carbonyl (C=O).`); }
    if (!mol.isAromaticAtom(atom) && mol.isAromaticAtom(n.atom) && element(atom) === "C") reasons.add(adjacent.every(b => b.order === 1) ? "It is next to an aromatic ring (benzylic)." : "It is next to an aromatic ring.");
    if (!mol.isAromaticAtom(atom) && !n.aromatic && n.order === 2 && el === "C") reasons.add("It is on a C=C bond.");
    if (n.order === 3 && el === "C") reasons.add("It is on a carbon triple bond.");
    if (!mol.isAromaticAtom(atom) && neighbors(n.atom).some(b => b.atom !== atom && !b.aromatic && element(b.atom) === "C" && b.order === 2)) reasons.add("It is next to a C=C bond.");
    if (neighbors(n.atom).some(b => b.atom !== atom && element(b.atom) === "C" && b.order === 3)) reasons.add("It is next to a carbon triple bond.");
  }
  if (mol.isAromaticAtom(atom)) { reasons.clear(); reasons.add(`${peak.integration === 1 ? "This H is" : "These H are"} on an aromatic ring.`); if (classifyAtom(mol, atom) === "aromatic-next-n") reasons.add("This is an aromatic carbon next to the ring N."); }
  if (peak.isExchangeable || ["O", "N"].includes(element(atom))) {
    const acid = element(atom) === "O" && adjacent.some(n => carbonyl(n.atom));
    const phenol = element(atom) === "O" && adjacent.some(n => mol.isAromaticAtom(n.atom));
    const type = acid ? "carboxylic acid OH" : phenol ? "phenol OH" : element(atom) === "O" && adjacent.some(n => element(n.atom) === "C") ? "alcohol OH" : element(atom) === "N" ? neighborName(atom) : "exchangeable";
    const count = peak.integration;
    const singular = Number.isInteger(count) && count > 0 && Math.round(count) === 1;
    const name = `${type[0].toUpperCase()}${type.slice(1)}`;
    reasons.add(`${name} ${singular ? "proton" : "protons"}: exchangeable with other OH/NH protons, so coupling is usually not seen, the peak is often broad, and its shift varies with concentration.`);
  }
  const partners = adjacent.filter(n => !assignment.atoms.includes(n.atom) && element(n.atom) === "C" && mol.getAllHydrogens(n.atom) > 0);
  const count = partners.reduce((sum, n) => sum + mol.getAllHydrogens(n.atom), 0);
  const simple = ["s", "d", "t", "q", "quint", "sext", "sept"][count];
  const grouped = (names: string[]) => {
    const counts = new Map<string, number>();
    for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
    const words = ["", "", "two", "three", "four", "five", "six"];
    return list([...counts].sort(([a], [b]) => a.localeCompare(b)).map(([name, n]) => n === 1 ? `the ${name}` : `${words[n] ?? n} ${name} groups`));
  };
  const neighborText = count ? `There ${count === 1 ? "is" : "are"} ${count} neighbouring carbon-bound H (${grouped(partners.map(n => group(n.atom)))}).` : "There are no H on neighbouring atoms.";
  const nonEquivalent = new Set(partners.map(n => mol.getSymmetryRank(n.atom))).size > 1 || partners.some(n => n.order === 2 && mol.getAllHydrogens(n.atom) > 1);
  const geminal = mol.getAllHydrogens(atom) > 1;
  const possibilities = [nonEquivalent ? "non-equivalent neighbouring H coupling with different strengths" : "", geminal ? "geminal couplings" : "", "long-range couplings"].filter(Boolean).join(", or ");
  let splitting = peak.isExchangeable ? `${peak.integration === 1 ? "An exchangeable proton usually shows" : "Exchangeable protons usually show"} no coupling.` : mol.isAromaticAtom(atom) ? "Aromatic splitting patterns can be complex." :
    peak.multiplicity.trim().toLowerCase() !== simple ? `${neighborText} The n+1 rule gives ${count + 1} lines when these neighbours are equivalent.${count === 9 && !nonEquivalent ? " The nine equivalent methyl H give 10 lines, usually seen as a multiplet." : ""} The predicted pattern can be more complex because of ${possibilities}; other couplings can affect it too.` :
    count === 0 ? "There are no H on neighbouring atoms, so a singlet is expected from these neighbours." : `${count} neighbouring H on ${grouped(partners.map(n => group(n.atom)))}, so n+1 = ${count + 1} lines: a ${["singlet", "doublet", "triplet", "quartet", "quintet", "sextet", "septet"][count]}, as predicted.`;
  if (assignment.atoms.length > 1) splitting += " The predictor groups the assigned protons as equivalent.";
  if (peak.isDiastereotopic) splitting += " These protons are diastereotopic and can have different environments and couplings.";
  const js = [...new Set(peak.jCouplings)];
  return { header: `Predicted ${assignment.label}: δ ${peak.isEstimate ? "≈" : ""}${peak.shift.toFixed(2)} ppm, ${peak.multiplicity}, ${peak.integration}H${js.length ? `, J = ${js.join(", ")} Hz` : ""}`,
    protons: `Which ${peak.integration === 1 ? "proton" : "protons"}: the ${group(atom)} ${peak.integration === 1 ? "proton" : "protons"}${assignment.atoms.length > 1 ? " on equivalent atoms" : ""}${mol.isAromaticAtom(atom) ? ", on the aromatic ring" : adjacent.length ? `, on the ${element(atom) === "C" ? "carbon" : element(atom)} bonded to ${grouped(adjacent.map(n => neighborName(n.atom)))}` : ""}.`,
    shift: `General guidance: ${[...reasons].sort().join(" ") || "The surrounding groups affect the chemical shift."}`,
    splitting: `General guidance: ${splitting}` };
}
