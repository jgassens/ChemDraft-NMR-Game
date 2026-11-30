# Spectrum Match prediction latency

Measured on 2026-11-30 on the same Intel Mac with Node.js 24.21.0. Both samples used production
assets from `pnpm build:game`. The baseline added performance marks to commit `220e598` before
changing startup or scoring behavior.

The worktree sandbox denied both Vite preview and the static server permission to bind localhost.
Chrome also exited at launch. The measurements below ran the built app in jsdom, with the built
worker modules in Node worker threads. The harness read production assets from disk. It ran the
real lookup predictor and ONNX WebAssembly model, and measured the React dock commit. Browser
asset transfer, canvas paint and frame presentation still need browser measurement.

## Results

Milliseconds. Startup is measured from evaluation of the built page entry. Model trials drew a
single bond when the model was ready. Lookup trials returned HTTP 404 for the model weights and
drew as soon as the game dock and starter target were available. The starter asks for both ¹H and
¹³C. Each trial used a fresh app session. For the five warm samples, Undo removed the bond and the
next click redrew it before the 250 ms timer elapsed.

| Mode | Build | Worker ready | Lookup ready | Model ready | First edit to dock | Warm median (min–max) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Lookup | Before | 606 | 848¹ | — | 558 | 255 (253–255) |
| Lookup | After | 647 | 1,069 | — | 475 | 255 (253–257) |
| Model | Before | 696 | —² | 1,229 | 557 | 258 (258–260) |
| Model | After | 610 | 993 | 1,461 | 282 | 257 (256–259) |

¹ The baseline lookup mark recorded predictor creation on the first request. After the change the
mark also includes a warmup inference. The immediate first lookup edit still arrived before that
warmup completed and joined the work already in progress.

² The baseline only reported lookup readiness when a drawing used the lookup path. Model readiness
then indicated initialized ONNX sessions. It now also includes the first model inference.

| First edit phase | Lookup before → after | Model before → after |
| --- | ---: | ---: |
| Edit to debounced run | 251 → 251 ms | 251 → 250 ms |
| Run to worker result | 296 → 211 ms | 297 → 13 ms |
| Worker result to dock commit | 11 → 13 ms | 9 → 18 ms |

Across these trials the debounce ran once per edit. The warm lookup run took 3–4 ms from timer
to worker result and came in under 300 ms end to end for all five edits. During startup, the
worker loads and keeps the parsed data, then predicts both nuclei for a small molecule to exercise
the engines. That warmup stays in the worker and produces no score or moves.

## Browser measurements

Run `pnpm build:game` and then `pnpm --dir apps/desktop exec vite preview`. Open the preview URL
with `?perf=1`. Read the User Timing marks and measures in the browser's Performance panel or with
`performance.getEntriesByType("measure")`. In development, the flag also logs startup readiness,
the predictor ID and a phase breakdown to the console.

- `spectrum-match:worker-ready`, `spectrum-match:lookup-ready`, and `spectrum-match:model-ready`
  record startup milestones relative to navigation.
- Each scored edit's `edit`, `run`, `result`, `publish`, and `dock` marks cover the committed
  drawing change, the end of the debounce, the worker response, the scored snapshot's publication
  (after scoring and the structure-hash check), and the updated dock. The `scoring` measure runs
  from `result` to `publish`, and `render` from `publish` to `dock`. Keep the dock expanded.
- Use separate fresh sessions for lookup and model. For lookup, block just the model weights in
  browser developer tools and draw when the game opens. For the model, wait for the model-ready
  mark before drawing. Confirm the prediction label on the dock for each run.
