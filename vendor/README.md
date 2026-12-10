# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-156f9d2.tgz` | efs-project/sdk-v2 main `156f9d2f5af1114fcf2808c72c0faf7a28132f80`, packed from a `git archive` with the SDK's own `tools/pack.mjs` after building, twice, byte-identical, the same sha256 as the SDK dev's. Since `675d4eb`: `156f9d2`, a `count` reader on `currentGeneration` and `isUniqueHuman` (Biomapper read on the chain a poll is counted on; every result carries `chainId`); `4ba6358`, `planSetting` (`@efs/sdk/tags`: publish, release or block a setting or view at a place; a new `SequenceEffect` kind `settings.setting`, held per (place, key) in `shell/save-hold.ts`); `7c87b49` + `38e266c`, the journal scoped by the deployment's `genesis.blockHash` (a local chain seeded again starts with an empty journal; `checkPlan` refuses a plan from another chain); `06aaa7d`, Humanode mainnet's BiomapperGate and GatedPoll in `KNOWN_GATES` / `KNOWN_COUNTERS` (predicted until deployed); the gas-limit comment corrected (no behaviour change). Earlier: `675d4eb`, the limits pass (docs/design/limits-0.1.md); `3cc5d39`, the Biomapper count chain; `16e7574`, scan bounds | `d59b3b3dc51a338d3062d5db1ed0fd0ee2c9a643e394bf3a90078ff57135bcd6` |
| `efs-fixture-0.0.0-4891ae0.tgz` | `@efs/fixture` from sdk-v2 main `4891ae0`, unchanged at `156f9d2` (contracts-v2 `615b511`), for the live-chain tests and local development only; never bundled; packed from a `git archive` (`pnpm --filter @efs/fixture build` before `tools/pack.mjs --only sdk,fixture`) | `9a049b9fc78159fbd554386dc4e58c97008b2768e563bea5fbd2f75878247b64` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
