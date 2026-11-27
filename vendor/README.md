# Vendored ChemDraft plugin SDK 0.1.28

`chemdraft-plugin-api-0.1.28.tgz` and `chemdraft-plugin-host-0.1.28.tgz` are the SDK 0.1.28 builds
supplied for this plugin, with one correction to each `package.json` (the built `dist/` files are
unchanged).

The supplied tarballs were packed without applying their `publishConfig`, so as received they could
not be installed with npm:

- `exports`, `main`, `module` and `types` pointed at `./src/index.ts`, which is not in the tarball
  (only `dist/` is). The repacked tarballs use the `publishConfig` values: `./dist/index.js` and
  `./dist/index.d.ts`.
- `@chemdraft/plugin-host` depended on `"@chemdraft/plugin-api": "workspace:^"`, which npm rejects
  (`EUNSUPPORTEDPROTOCOL`). The repacked tarball depends on `^0.1.28`.
- The `scripts.build` entry (a monorepo build script) was removed.

SHA-256 of the tarballs as supplied:

    b03cfe214735629c425fd75bb64789077403cd8785fd17f7714533c74ca547ec  chemdraft-plugin-api-0.1.28.tgz
    dfb0b0026c63ed392054d8a9cc2048a3cca88b7c63adefbe2da03d33287de04a  chemdraft-plugin-host-0.1.28.tgz

SHA-256 of the repacked tarballs in this directory:

    57e202a3a5a7a430a3005b2309a2a95a00ecae5c99b34cbeeb44e9514b1b1c68  chemdraft-plugin-api-0.1.28.tgz
    f8a96498111f6adadfbe78ac3ea95ff4b501ceac38f09922df3900de92a6ab62  chemdraft-plugin-host-0.1.28.tgz

To move to a newer SDK, drop the new tarballs here and update the `file:` versions in `package.json`.
