/**
 * The plugin's Web Worker entry: what `npm run package` bundles into the package's `entry.js`.
 * Top-level side effect (starts the worker runtime), so it is never re-exported from src/index.ts.
 */
import { runPluginWorker } from "@chemdraft/plugin-api";

import { nmrGameManifest } from "./manifest";
import { createNmrGameRegistration } from "./register";

runPluginWorker({
  manifest: nmrGameManifest,
  commandHandlers: createNmrGameRegistration().commandHandlers
});
