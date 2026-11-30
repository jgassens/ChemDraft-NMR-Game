# Vendored ChemDraft plugin SDK 0.1.29

`chemdraft-plugin-api-0.1.29.tgz` and `chemdraft-plugin-host-0.1.29.tgz` are the SDK 0.1.29 builds
supplied for this plugin, unchanged. Unlike the 0.1.28 builds (which had to be repacked), they install
with npm as supplied: `exports`, `main`, `module` and `types` point at `./dist/`, and
`@chemdraft/plugin-host` depends on `"@chemdraft/plugin-api": "^0.1.29"`.

SHA-256 of the tarballs in this directory (as supplied):

    88bf587db341b87490fa91e2a94e3fd69ccc8fd955c16ac2de32cc1695f4c90d  chemdraft-plugin-api-0.1.29.tgz
    859ecdcdb7c9be7b53aaac3f97fedfa17334672d4eeb4777c5b7d4f9a3ec6d18  chemdraft-plugin-host-0.1.29.tgz

API 0.1.29 adds `PluginDialogsAPI.ask`, the host question box the game uses for the how-to-play guide
and the predictor question.

To move to a newer SDK, drop the new tarballs here and update the `file:` versions in `package.json`.
