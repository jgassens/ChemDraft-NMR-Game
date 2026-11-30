import { describe, expect, it } from "vitest";

import { PeakListError, parsePeakList } from "../puzzles/peakList";

function problemsOf(text: string): readonly string[] {
  try {
    parsePeakList(text);
  } catch (error) {
    if (error instanceof PeakListError) return error.problems;
    throw error;
  }
  throw new Error("expected the list to be rejected");
}

describe("parsePeakList", () => {
  it("parses a 1H list with comments, blank lines and J values", () => {
    const puzzle = parsePeakList(`# ethyl acetate, CDCl3
4.12, q, 2, 7.1

2.05, s, 3   # acetyl
1.26, T, 3, 7.1
6.9, dd, 1, 15.6, 6.9`);
    expect(puzzle.kind).toBe("measured");
    expect(puzzle.spectra).toEqual([
      {
        nucleus: "1H",
        peaks: [
          { ppm: 4.12, nH: 2, multiplicity: "q", jHz: [7.1] },
          { ppm: 2.05, nH: 3, multiplicity: "s" },
          { ppm: 1.26, nH: 3, multiplicity: "t", jHz: [7.1] },
          { ppm: 6.9, nH: 1, multiplicity: "dd", jHz: [15.6, 6.9] }
        ]
      }
    ]);
  });

  it("parses a 13C list after a 13C first line", () => {
    const puzzle = parsePeakList("# carbon\n13C\n171.1\n60.4, 1\n21.0\n14.2");
    expect(puzzle.spectra).toEqual([
      { nucleus: "13C", peaks: [{ ppm: 171.1 }, { ppm: 60.4, nC: 1 }, { ppm: 21.0 }, { ppm: 14.2 }] }
    ]);
  });

  it("accepts every listed multiplicity", () => {
    const text = ["s", "d", "t", "q", "quint", "sext", "sept", "m", "dd", "dt", "td"]
      .map((m, i) => `${(i + 1) / 2}, ${m}, 1`)
      .join("\n");
    expect(parsePeakList(text).spectra[0].peaks).toHaveLength(11);
  });

  it("takes an exchangeable broad singlet as a measured shift", () => {
    const peak = parsePeakList("10.6, br s, 1").spectra[0].peaks[0];
    expect(peak).toMatchObject({ ppm: 10.6, multiplicity: "br s", nH: 1, exchangeable: true });
    expect(peak.estimated).toBeUndefined();
    expect(problemsOf("10.6, br s, 1, 7")[0]).toMatch(/takes no coupling constant/);
  });

  it.each([
    ["1.25, t, 3\nabc, s, 1", 2, /"abc" is not a number/],
    ["1.25, x, 3", 1, /"x" is not a multiplicity/],
    ["\n\n1.25, t", 3, /at least three fields/],
    ["1.25, t, 0", 1, /not a proton count/],
    ["1.25, t, 2.5", 1, /not a proton count/],
    ["1.25, s, 3, 7.1", 1, /takes no coupling constant/],
    ["1.25, t, 3, 7.1, 6.0", 1, /at most 1 coupling constant/],
    ["1.25, dd, 1, 7.1, -2", 1, /not a coupling constant/],
    ["1.25, t, 3,, 7", 1, /empty field/],
    ["# c\n99, s, 1", 2, /outside the 1H range/],
    ["13C\n20, 1, 3", 2, /too many fields/],
    ["13C\n20, 0", 2, /not a carbon count/],
    ["1.25, t, 3\n13C", 2, /only the first line/]
  ])("names the line of each problem: %j", (text, line, pattern) => {
    const problems = problemsOf(text);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(new RegExp(`^Line ${line}: `));
    expect(problems[0]).toMatch(pattern);
  });

  it("reports every bad line, each with its own line number", () => {
    const problems = problemsOf("1.25, t, 3\nfoo\n2.0, z, 1\n3.1, s, 1");
    expect(problems).toEqual([expect.stringMatching(/^Line 2: /), expect.stringMatching(/^Line 3: /)]);
  });

  it("rejects an empty list", () => {
    expect(problemsOf("# nothing here\n\n")[0]).toMatch(/no peaks/);
  });
});
