/** Structures the game's own editor does not make, and drawings whose double-bond geometry a hydrogen fixes. */
import type { StructureSource } from "../puzzles/identity";

const atomLine = ([x, y, z, element]: readonly [number, number, number, string]) =>
  `${x.toFixed(4).padStart(10)}${y.toFixed(4).padStart(10)}${z.toFixed(4).padStart(10)} ${element.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`;

/** A V2000 molfile from atoms [x, y, z, element] and bond lines; `chiral` sets the chiral flag. */
export function v2000(atoms: readonly (readonly [number, number, number, string])[], bonds: readonly string[], chiral = false): StructureSource {
  const counts = `${String(atoms.length).padStart(3)}${String(bonds.length).padStart(3)}  0  0  ${chiral ? 1 : 0}  0  0  0  0  0999 V2000`;
  return { format: "molfile-v2000", value: ["", "  test", "", counts, ...atoms.map(atomLine), ...bonds, "M  END", ""].join("\n") };
}

/** X–C=Y–Z drawn flat with the two ends trans (E) or cis (Z): CH3–CH=N–H is ethanimine, CH3–CH=CH–CH3 2-butene. */
function across(end: "N" | "C", last: "H" | "C", e: boolean): StructureSource {
  return v2000(
    [[-0.75, 1.3, 0, "C"], [0, 0, 0, "C"], [1.5, 0, 0, end], [2.25, e ? -1.3 : 1.3, 0, last]],
    ["  1  2  1  0", "  2  3  2  0", "  3  4  1  0"]
  );
}

/** Ethanimine with the hydrogen drawn on nitrogen, E or Z. OpenChemLib perceives no stereo in either. */
export const ethanimine = (e: boolean) => across("N", "H", e);
export const butene = (e: boolean) => across("C", "C", e);

/** A 3D conformer of (S)-2-butanol with every hydrogen (OpenChemLib's ConformerGenerator, seed 7). */
const BUTANOL_3D_ATOMS = [
  [5.6061, -1.7181, -3.2743, "C"], [5.6702, -2.5291, -1.9538, "C"], [6.6675, -3.7106, -2.098, "C"],
  [6.6597, -4.5683, -0.806, "C"], [7.9935, -3.1894, -2.3309, "O"], [6.5692, -1.3186, -3.51, "H"],
  [5.2888, -2.3606, -4.0709, "H"], [4.9128, -0.9094, -3.1766, "H"], [5.9751, -1.8848, -1.1572, "H"],
  [4.6912, -2.9052, -1.7331, "H"], [6.3736, -4.3192, -2.9286, "H"], [7.3581, -5.376, -0.8978, "H"],
  [6.9334, -3.9595, 0.0309, "H"], [5.6794, -4.9692, -0.6427, "H"], [8.6193, -3.8984, -2.4965, "H"]
] as const;
const BUTANOL_3D_BONDS = [[1, 2], [2, 3], [3, 4], [3, 5], [1, 6], [1, 7], [1, 8], [2, 9], [2, 10], [3, 11], [4, 12], [4, 13], [4, 14], [5, 15]];

/** `wedge`: with a wedge and the chiral flag, as OpenChemLib writes it; without, as most 3D writers do. */
export function butanol3d(wedge: boolean): StructureSource {
  const bonds = BUTANOL_3D_BONDS.map(([from, to]) =>
    `${String(from).padStart(3)}${String(to).padStart(3)}  1  ${wedge && from === 3 && to === 5 ? 1 : 0}  0  0  0`);
  return v2000(BUTANOL_3D_ATOMS, bonds, wedge);
}

/** A 3D conformer of meso-2,4-pentanediol, V3000, with both stereocentres in one enhanced stereo OR group. */
export const PENTANEDIOL_3D_OR_GROUP: StructureSource = {
  format: "molfile-v3000",
  value: `
  test

  0  0  0  0  0  0              0 V3000
M  V30 BEGIN CTAB
M  V30 COUNTS 19 18 0 0 0
M  V30 BEGIN ATOM
M  V30 1 C 6.6597 -4.5683 -0.806 0
M  V30 2 C 6.6674 -3.7105 -2.098 0 CFG=2
M  V30 3 O 7.9934 -3.1894 -2.3308 0
M  V30 4 C 5.6701 -2.529 -1.9537 0
M  V30 5 C 5.5883 -1.7109 -3.2465 0 CFG=1
M  V30 6 C 6.9918 -1.1627 -3.6138 0
M  V30 7 O 5.0977 -2.5517 -4.3126 0
M  V30 8 H 7.358 -5.3759 -0.8977 0
M  V30 9 H 6.9333 -3.9595 0.0309 0
M  V30 10 H 5.6793 -4.9691 -0.6426 0
M  V30 11 H 6.3736 -4.3191 -2.9286 0
M  V30 12 H 8.6193 -3.8984 -2.4965 0
M  V30 13 H 4.6935 -2.8913 -1.715 0
M  V30 14 H 5.9827 -1.8916 -1.1407 0
M  V30 15 H 4.915 -0.891 -3.1016 0
M  V30 16 H 6.9396 -0.6023 -4.5256 0
M  V30 17 H 7.6741 -1.9779 -3.74 0
M  V30 18 H 7.3485 -0.5249 -2.8299 0
M  V30 19 H 4.9669 -2.0468 -5.1187 0
M  V30 END ATOM
M  V30 BEGIN BOND
M  V30 1 1 1 2
M  V30 2 1 2 3 CFG=1
M  V30 3 1 2 4
M  V30 4 1 4 5
M  V30 5 1 5 6
M  V30 6 1 5 7 CFG=3
M  V30 7 1 1 8
M  V30 8 1 1 9
M  V30 9 1 1 10
M  V30 10 1 2 11
M  V30 11 1 3 12
M  V30 12 1 4 13
M  V30 13 1 4 14
M  V30 14 1 5 15
M  V30 15 1 6 16
M  V30 16 1 6 17
M  V30 17 1 6 18
M  V30 18 1 7 19
M  V30 END BOND
M  V30 BEGIN COLLECTION
M  V30 MDLV30/STEREL1 ATOMS=(2 2 5)
M  V30 END COLLECTION
M  V30 END CTAB
M  END
`
};
