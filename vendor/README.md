# Vendored ChemDraft plugin SDK 0.1.30

`chemdraft-plugin-api-0.1.30.tgz` and `chemdraft-plugin-host-0.1.30.tgz` are the SDK 0.1.30 builds
supplied for this plugin, with one correction to each `package.json` (the built `dist/` files are
unchanged).

The supplied tarballs were packed without applying their `publishConfig`, so as received they could
not be installed with npm:

- `exports`, `main`, `module` and `types` pointed at `./src/index.ts`, which is not in the tarball
  (only `dist/` is). The repacked tarballs use the `publishConfig` values: `./dist/index.js` and
  `./dist/index.d.ts`.
- `@chemdraft/plugin-host` depended on `"@chemdraft/plugin-api": "workspace:^"`, which npm rejects
  (`EUNSUPPORTEDPROTOCOL`). The repacked tarball depends on `^0.1.30`.
- The `scripts.build` entry (a monorepo build script) was removed.

SHA-256 of the tarballs as supplied:

    00507daaa40fffb713116a8fbe3a69af96d46a2f68c38eb06490fe7943a3c153  chemdraft-plugin-api-0.1.30.tgz
    3d7aa41ba902b7b394e3b43510138791bb2e195f05a1256b515434532bb8ec0e  chemdraft-plugin-host-0.1.30.tgz

SHA-256 of the repacked tarballs in this directory:

    23e0326290b8d44d64cef0b2f7e1eec5d98da4b759440e67ad1af7bb84c7e79c  chemdraft-plugin-api-0.1.30.tgz
    0c78c927234c758e04a89c81a52f409a463171015abb04feaf9daffa6c5e3c73  chemdraft-plugin-host-0.1.30.tgz

To move to a newer SDK, drop the new tarballs here and update the `file:` versions in `package.json`.
