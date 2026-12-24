// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { GAME_STARTED_EVENT } from "./startGuardSignal";

const seen = vi.hoisted(() => ({ started: 0, startedDuringMount: -1 }));

vi.mock("./app", () => ({
  fetchBankText: () => async () => null,
  mountMarkGame: () => {
    seen.startedDuringMount = seen.started;
    return {};
  }
}));
vi.mock("./deferredSurface", () => ({ createDeferredDrawSurface: () => ({}) }));

it("main.ts signals the start once, after mountMarkGame has returned", async () => {
  document.body.innerHTML = `<div id="splash-screen"></div>`;
  window.addEventListener(GAME_STARTED_EVENT, () => seen.started++);
  await import("./main");
  expect(seen.startedDuringMount).toBe(0);
  expect(seen.started).toBe(1);
});
