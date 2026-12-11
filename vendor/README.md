# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-fcf5779.tgz` | efs-project/sdk-v2 main `fcf5779b61a27c24860f203706bafcab88620b7f` (contracts-v2 `3e4408c`, release files identical to `06c8d97`, the raw-text release), packed from a `git archive` with the SDK's own `tools/pack.mjs` after building; sha256 equal to the SDK dev's. Since `b3f9792`: S1 and S2 (the EVERYONE token: `view: "mine"`/`"everyone"` is MISUSE, the Lens decides; pages carry `tier`; rows from everyone carry `fromEveryone`; a planner's Lens must list an author), S4 (winner at a path), the word fold on (`efs/fold/1`: `loadWordFold` before `foldWord` on non-ASCII), looser names and text, pure-ASCII links, the double-send hold (`NONCE_IN_FLIGHT`), vote results carrying the hash; `GAS_LISTS` for `GAS_TAG_LISTS`, `priceAsNew` removed, `markRow` takes `where`, `WireBasis` no longer exported. The folder-mark writers and `planPublishRecords` are in this build but must not be imported (source-rules guard). Pack note: `EFS/shots/2026-12-11-sdk-pack-note/pack-note.md` | `ddb4dc643ffffee50a638dc07a5abebaaa2c867151855c37148bfa68bf2a5dd3` |
| `efs-fixture-0.0.0-fcf5779.tgz` | `@efs/fixture` from sdk-v2 main `fcf5779` (contracts-v2 `3e4408c`), for the live-chain tests and local development only; never bundled; packed from a `git archive` (`pnpm --filter @efs/fixture build` before `tools/pack.mjs --only sdk,fixture`) | `d23bf1c4bc532fb74912a33ff65dc09dc9fca7f5487d1b6a894e2a80898c2368` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
