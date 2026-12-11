# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-2fad908.tgz` | TEMP DO NOT MERGE: a local pack of efs-project/sdk-v2 branch `feat/2026-12-10-folder-plans` `2fad908` (folder marks: `subFolders`, `planNewFolder`, `planFolderMark`), packed from a `git archive` with the SDK's own `tools/pack.mjs` after building, for the folder-marks builder only; the lead replaces it with the real re-vendor | `009f7e8bdddd02936276b4f4044a9a0a89518529dc598a9cd85cf4d1b38baf4e` |
| `efs-fixture-0.0.0-2fad908.tgz` | TEMP DO NOT MERGE: `@efs/fixture` from the same branch `2fad908` (contracts-v2 `cb35766`), for the live-chain tests only | `f43a4ce047023ad5458438b3d791a4e2c32573b181243f131f7a86f6764e7f46` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
