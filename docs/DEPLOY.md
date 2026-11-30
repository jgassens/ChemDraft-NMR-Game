# Deploying Spectrum Match

The game is a static site on Cloudflare Workers (static assets, no Worker script). Config is
`wrangler.jsonc` at the repo root: Worker `chemdraft-game`, assets from `apps/desktop/dist` (the
output of `pnpm build:game`), custom domain `game.chemdraft.ai`, preview URLs on, `workers_dev` off.
Security headers and caching are in `apps/desktop/public/_headers`, which Vite copies into `dist/`.

Nothing in this repo can deploy to chemdraft.ai: the ChemDraft website config (`cloudflare/`,
`site/`) was removed. Do not rename the Worker: `chemdraft-game` is the existing Worker that owns the
custom domain.

## One-time dashboard setup

Cloudflare dashboard > Workers & Pages > `chemdraft-game` > Settings > Builds > Connect to GitHub.

- Repository: `jgassens/ChemDraft-NMR-Game`
- Production branch: `main`
- Root directory: `/`
- Build command: `pnpm install --frozen-lockfile && NODE_OPTIONS=--max-old-space-size=6144 pnpm build:game`
- Deploy command: `npx wrangler deploy`
- Preview command (non-production branches): `npx wrangler preview`
- Build watch paths: leave the default (all)

A Worker connected to Builds after Cloudflare introduced Worker Previews uses them for preview builds,
and `npx wrangler preview` (the dashboard's default) creates or updates the branch's Preview.
`npx wrangler versions upload` would only upload a Worker version with a Version URL, not a Preview.
Previews do not use production variables, secrets or bindings; they take theirs from the `previews`
block in `wrangler.jsonc`. `wrangler preview` refuses to run without that block, even for a Worker with
nothing to put in it, so `wrangler.jsonc` has an empty `"previews": {}`: this Worker is static assets
only (no variables, secrets or bindings), and a Preview falls back to the top-level `observability`
setting. Assets and the compatibility date stay at the top level. (Checked against Wrangler 4.147.0's
`wrangler preview` and its config schema.) Worker Previews need a recent Wrangler (Cloudflare's docs
name 4.135.0 or later); this repo does not pin Wrangler, so `npx` fetches the current release. A
Worker connected to Builds before Worker Previews keeps its previous preview model, where
`npx wrangler versions upload` stays valid, until its one-time switch, which cannot be undone.

Environment variables (Settings > Variables and Secrets > Build): none are required. `.node-version`
(Node 24, same as `.github/workflows/ci.yml`) and `packageManager` in `package.json` (pnpm 10.12.1)
are read automatically. If the build log shows another Node version, set `NODE_VERSION=24`. The
`NODE_OPTIONS` in the build command is the same heap setting CI uses; the Vite build needs it.

Pushes to `main` deploy to https://game.chemdraft.ai. Every other branch and pull request builds and
gets its own Preview with its own URL, `https://<preview-name>-chemdraft-game.<subdomain>.workers.dev`.
Production keeps `workers_dev` off, so there is no `chemdraft-game.<subdomain>.workers.dev` URL;
`preview_urls: true` keeps preview URLs on. Wrangler applies `preview_urls` to the Worker on a
production deploy, so a change to it takes effect after it reaches `main`. (On the
previous preview model each version instead gets a `https://<version>-chemdraft-game.<subdomain>.workers.dev`
Version URL.) Trade-off: preview URLs are public to anyone with the link, so do not put unpublished
answers in a branch you share.

## Asset limits (Workers static assets)

Each file must be under 25 MiB and a Worker holds at most 20,000 files. Measured on the build of
2026-11-30: **171 files, 105 MB** in `apps/desktop/dist`; the largest file is
`assets/main-*.js` at 16.2 MB (next: `ort-wasm-simd-threaded-*.wasm` 11.2 MB, `RDKit_minimal-*.wasm`
7.7 MB). Re-check before adding models or data:

    find apps/desktop/dist -type f | wc -l
    find apps/desktop/dist -type f -size +20M

## Content-Security-Policy

Verified on 2026-11-30 by serving the real build with `wrangler dev` and loading it in headless
Chrome: no CSP violations, the ONNX Runtime WASM and both models (1H, 13C) load, and the page makes no
external requests. The policy allows scripts from self plus `'wasm-unsafe-eval'` (ONNX Runtime and
OpenChemLib WASM) and the SHA-256 of the one inline script in `apps/desktop/index.html`; workers from
self and `blob:`; styles from self and inline; images from self, `data:` and `blob:`; fonts from self
(Patrick Hand is bundled); connections to self only. **If you edit the inline script in
`apps/desktop/index.html`, recompute its hash in `_headers`** (the browser console names the expected
hash when it blocks the script).

Known effect: the bundle still contains ChemDraft's RDKit-based Spin 3D conformer worker. It needs
`'unsafe-eval'`, which the policy does not grant, so it logs one console error and falls back to
OpenChemLib. The game does not use it.

## Deploying by hand (fallback)

Needs `npx wrangler login` as an account that owns the Worker, which only the owner has.

    pnpm install --frozen-lockfile
    pnpm build:game
    npx wrangler deploy

`npx wrangler deploy --dry-run` validates the config and asset directory without uploading.

## Preview links for collaborators

Fork the repository (or create a branch), push, and open a pull request against `main`. Cloudflare
builds the branch and its bot comments the preview URL on the pull request; it updates on every push.
Merging to `main` deploys to production.
