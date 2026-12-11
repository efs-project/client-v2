# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-b050cec.tgz` | efs-project/sdk-v2 main `b050cecbb46daf4f236f9a1ec98e7f0d515faf2e` (sub-folders through everyone, S3b #59; contracts-v2 `3e4408c`, as `fcf5779`), packed from a `git archive` with the SDK's own `tools/pack.mjs` after building; sha256 equal to the SDK dev's. Since `2b1535d`: `f6360a7` (#58) keeps no typed form that differs from its word only by U+FE0F/U+FE0E; S3b: EVERYONE may be passed to `subFolders` and every file read, rows carry `fromEveryone`, new outcomes `UNFINISHED`, `CURSOR_REFUSED`, `BASIS_STALE` (also on a pruned block mid-read), `NOT_YET_DECIDABLE`, and `EVERYONE_NOT_YET` is gone (the client still passes no EVERYONE to file or folder reads). Since `fcf5779` (at `2b1535d`): topicName segments' `source` is `label`, `typed` or `word`, a `TOO_LONG` status and `maxBytes`; `displayName`; `labelOf`/`pickLabel` gain `hidden`; `wordPage` rejects a bad word; word refusals are MISUSE with a `TypedWordRefusal`; `unstable-until-ruled` is `not-own-fold`; planners keep the typed form (`typedLabels`, effect `tags.typed`). Pack note and addenda: `EFS/shots/2026-12-11-sdk-pack-note/pack-note.md` | `a4d37b7c2f4131166a5c0e3ed3bb694c8568fec01d49e3818275168642bca272` |
| `efs-fixture-0.0.0-fcf5779.tgz` | `@efs/fixture` from sdk-v2 main `fcf5779` (contracts-v2 `3e4408c`), for the live-chain tests and local development only; byte-identical when packed at `2b1535d` and `b050cec`, so kept; never bundled; packed from a `git archive` (`pnpm --filter @efs/fixture build` before `tools/pack.mjs --only sdk,fixture`) | `d23bf1c4bc532fb74912a33ff65dc09dc9fca7f5487d1b6a894e2a80898c2368` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
