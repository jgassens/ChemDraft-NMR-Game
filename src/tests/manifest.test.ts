import { readFileSync } from "node:fs";

import { parsePluginManifest, PluginManifestSchema } from "@chemdraft/plugin-api";
import { describe, expect, it } from "vitest";

import { nmrGameManifest } from "../manifest";
import { createNmrGameRegistration } from "../register";

describe("manifest", () => {
  it("is a valid 0.1.28 manifest with exactly the game's permissions", () => {
    expect(PluginManifestSchema.safeParse(nmrGameManifest).success).toBe(true);
    const manifest = parsePluginManifest(nmrGameManifest);
    expect(manifest.id).toBe("org.chemdraft.nmr.game");
    expect(manifest.name).toBe("Spectrum Match");
    expect(manifest.apiVersion).toBe("^0.1.28");
    expect([...manifest.permissions].sort()).toEqual(
      ["chemistry.compute", "document.read", "plugin.storage", "selection.read", "ui.menu", "ui.panel"].sort()
    );
    expect(manifest.permissions).not.toContain("document.write");
    expect(manifest.contributes.panels.map((panel) => panel.id)).toEqual(["panel.nmrGame.board"]);
    expect(manifest.contributes.commands.map((command) => command.id).sort()).toEqual(
      ["dismissIntro", "giveUp", "loadPuzzle", "makePuzzle", "nextPuzzle", "play", "showIntro"].map((action) => `plugin.nmrGame.${action}`).sort()
    );
    expect(manifest.contributes.menus.every((menu) => menu.location === "analyze")).toBe(true);
  });

  it("registers a handler for every command", () => {
    const handlers = createNmrGameRegistration().commandHandlers;
    expect(Object.keys(handlers).sort()).toEqual(nmrGameManifest.contributes.commands.map((command) => command.id).sort());
  });

  it("matches package.json and declares the nmrshiftdb2 data licence separately from the code licence", () => {
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
      name: string;
      version: string;
      license: string;
      dataLicenses?: { name: string; license: string; noticeFile?: string }[];
    };
    expect(pkg.name).toBe("@chemdraft/plugin-nmr-game");
    expect(pkg.version).toBe(nmrGameManifest.version);
    expect(pkg.license).toBe("MIT");
    expect(pkg.dataLicenses).toHaveLength(1);
    expect(pkg.dataLicenses![0].license).toMatch(/nmrshiftdb2 Database License/);
    expect(pkg.dataLicenses![0].license).not.toMatch(/\bMIT\b/);
    // The shipped notice is the predictor's own notice, byte for byte.
    const notice = readFileSync(new URL(`../../${pkg.dataLicenses![0].noticeFile}`, import.meta.url), "utf8");
    const upstream = readFileSync(
      new URL("../../node_modules/@chemdraft/plugin-nmr-predictor/src/providers/ocl/NMRSHIFTDB2_LICENSE.md", import.meta.url),
      "utf8"
    );
    expect(notice).toBe(upstream);
  });

  it("licenses this code under plain MIT and points to the notices for bundled data", () => {
    const license = readFileSync(new URL("../../LICENSE", import.meta.url), "utf8");
    expect(license).toMatch(/^MIT License\n\nCopyright \(c\) 2026 Jeremiah J\. Gassensmith\n/);
    expect(license).toContain("THIRD_PARTY_NOTICES.md");
    // Nothing copied from the predictor's licence: no datasets or paths that do not exist here.
    for (const foreign of ["ilm-nmr-p31", "Ilm-NMR-P31", "31P", "src/providers", "nmrWorker", "BSD-3-Clause", "zod"]) {
      expect(license).not.toContain(foreign);
    }
  });

  it("declares exactly the data the predictor v0.2.0 bundles: nmrshiftdb2, no ³¹P database", () => {
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
      dataLicenses: { noticeFile?: string }[];
    };
    expect(pkg.dataLicenses.map((entry) => entry.noticeFile)).toEqual(["NMRSHIFTDB2_LICENSE.md"]);
    const notices = readFileSync(new URL("../../THIRD_PARTY_NOTICES.md", import.meta.url), "utf8");
    expect(notices).not.toMatch(/ilm-nmr-p31|31P|³¹P/i);
    const upstream = readFileSync(new URL("../../node_modules/@chemdraft/plugin-nmr-predictor/package.json", import.meta.url), "utf8");
    expect(JSON.parse(upstream).version).toBe("0.2.0");
  });
});
