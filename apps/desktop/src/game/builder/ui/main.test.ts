// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { GAME_STARTED_EVENT } from "../../mark/startGuardSignal";

const seen = vi.hoisted(() => ({ started: 0, startedDuringMount: -1, mounted: 0 }));

vi.mock("./page", () => ({
  mountBuilder: () => {
    seen.startedDuringMount = seen.started;
    seen.mounted++;
    return {};
  }
}));
vi.mock("./draft", () => ({ pageStorage: () => undefined }));
vi.mock("../core/importStructures", () => ({ appSmilesPasteDeps: () => ({}) }));
vi.mock("../core/nameLookup", () => ({ createNameLookup: () => ({}) }));
vi.mock("../../mark/deferredSurface", () => ({ afterFirstPaint: () => undefined }));

it("main.ts signals the start once, with the game's event, after mountBuilder has returned", async () => {
  document.body.innerHTML = `<main id="builder-root"><p class="builder-loading">Loading the Problem Setter…</p></main>`;
  window.addEventListener(GAME_STARTED_EVENT, () => seen.started++);
  await import("./main");
  expect(seen.mounted).toBe(1);
  expect(seen.startedDuringMount).toBe(0);
  expect(seen.started).toBe(1);
});
