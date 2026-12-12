# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-24b1c72.tgz` | efs-project/sdk-v2 main `24b1c7215a5e04a22a3b08f72369387ee7e34641` (the Frontier pin guard #63; with the word rule `d9a45fa` #60 and coverage #61; contracts-v2 `3e4408c`), packed from a `git archive` with the SDK's own `tools/pack.mjs` after building; sha256 equal to the SDK dev's. Since `b050cec`: every pinned batch starts with `eth_getBlockByHash(pin)`, the deployment pin sends `requireCanonical`, every estimate is one batch with the head first, new reason `PIN_NOT_HELD`, a lagging estimate head is `BEHIND`. Pack note and addenda: `EFS/shots/2026-12-11-sdk-pack-note/pack-note.md` | `c168b45d29810219cec0005214d39d58e54e46cfd3c4468cfba01528b66c2582` |
| `efs-fixture-0.0.0-24b1c72.tgz` | `@efs/fixture` from sdk-v2 main `24b1c72` (contracts-v2 `3e4408c`; the same bytes as at `d9a45fa`), for the live-chain tests and local development only; never bundled; packed from a `git archive` (`pnpm --filter @efs/fixture build` before `tools/pack.mjs --only sdk,fixture`) | `2effc3913837d219ab7bf9e8b5d4ef240b4d9fec0a6805213123c474e08e60aa` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
