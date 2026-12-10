# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-032f237.tgz` | efs-project/sdk-v2 main `032f237b566e8ec4e2d1eaeb4db2e31d52c062f5`, packed from a `git archive` with the SDK's own `tools/pack.mjs` after building, twice, byte-identical, the same sha256 as the SDK dev's. Since `156f9d2`: `032f237`, the build-targets re-vendor (contracts-v2 `e51cfe9`): `efs-deployment/2` read as well as /1 (`chain.target` and `chain.pair`, null on /1), an /1 document on the shanghai schedule refused for planning (UNSUPPORTED_PROFILE; reads still work), `GasModel.pair`, gas tables keyed by pair, the fixture seed /6 at the Realm root, the recorded fixtures re-recorded on `e51cfe9`; `209a098`, a test-only fix. Earlier: `156f9d2`, a `count` reader on `currentGeneration` and `isUniqueHuman` (every result carries `chainId`); `4ba6358`, `planSetting` (`settings.setting`, held per (place, key) in `shell/save-hold.ts`); `7c87b49` + `38e266c`, the journal scoped by the deployment's `genesis.blockHash`; `06aaa7d`, Humanode mainnet's BiomapperGate and GatedPoll in `KNOWN_GATES` / `KNOWN_COUNTERS`; `675d4eb`, the limits pass (docs/design/limits-0.1.md); `3cc5d39`, the Biomapper count chain; `16e7574`, scan bounds | `43801989ea5abdf44a4bcd93858d7e42d6c5f0a1d0540c30de4d49dfe7db01a3` |
| `efs-fixture-0.0.0-032f237.tgz` | `@efs/fixture` from sdk-v2 main `032f237` (contracts-v2 `e51cfe9`, launched from `artifacts/prague/`; seed `efs-fixture-seed/6`, its files at the Realm root), for the live-chain tests and local development only; never bundled; packed from a `git archive` (`pnpm --filter @efs/fixture build` before `tools/pack.mjs --only sdk,fixture`) | `c21a05a429499cb618ff2e35a47ec50c9ce7b3b9e8631a57cb0ab5ae4e6f9490` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
