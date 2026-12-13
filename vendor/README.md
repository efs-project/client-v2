# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-17942f0.tgz` | efs-project/sdk-v2 `17942f015b97ea7015ad0b61d1a2cd4afe93fbf4` on branch `codex/2026-12-13-first-publisher` (not sdk-v2 main), paired with the same contracts-v2 `7ac91508b112055c81417c68a7d5ee5a0bd73a4c` (`release/release.json` sha256 `e43e11f9…98e07`; `releaseDigest` null: not a deployment pin). The SDK owner's own pack, taken as handed over (EFS workspace `shots/2026-12-12-codex-handoff/sdk-17942f0.a6QBDu/`, its `SHA256SUMS` checked), not repacked here. For development only, not paid-vote sign-off (the SDK owner, 2026-12-13 12:54: a lagging count node can still return a zero tally; its fix comes in a later pack). Since `eb9f626`: the first publisher of a revision is checked against a second record-header read, the PUBLISH leaf and the publisher + nonce backlink (new calls `records` beside `admission`, then `publicationAt`); contradictions are UNKNOWN, never another author or ballot | `94597997bc7d2b1423ad75eefc7e3fd0103767807cc72f077d78085096357465` |
| `efs-fixture-0.0.0-17942f0.tgz` | `@efs/fixture` from the same sdk-v2 `17942f0` handoff (contracts-v2 `7ac9150`): byte-identical to the `eb9f626` fixture, renamed with the pair. For the live-chain tests and local development only; never bundled; the SDK owner's pack, taken as handed over | `3a0da2d16908ef8bb2c1163b88cf7bffd8563702ca2fa3e90e358b857e697e50` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
