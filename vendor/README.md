# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-f226277.tgz` | efs-project/sdk-v2 `f226277d6f443840f2c35b96733ca66dfd6cab91` on branch `codex/2026-12-13-vote-receipt` (local to the SDK owner; not sdk-v2 main), paired with the same contracts-v2 `7ac91508b112055c81417c68a7d5ee5a0bd73a4c` (Codex 13:29). The SDK owner's own pack, taken as handed over (EFS workspace `shots/2026-12-12-codex-handoff/sdk-f226277.j1Lvd5/`, its `SHA256SUMS` checked), not repacked here. **Not cleared for paid voting or public writes: a receipt is not yet matched to its transaction before it frees a save hold; corrected in the next SDK pack (Codex 2ae7789, not handed over yet).** (Codex 13:29, 13:44, 14:59; the defect is not new in this pack: eb9f626 has it too.) Since `eb9f626`: first-publisher credit from the ledger (`records` beside `admission`, `publicationAt` after evidence), one count reader with a count floor (`atLeast`; an exact count `basis` takes precedence), exact vote receipts (a receipt must identify the attempt; AMBIGUOUS stays held), `onSubmitted(txHash)` | `e007bcd5f9caae4e50eabee9737bee8235536d209c473062bab2140aebebfd49` |
| `efs-fixture-0.0.0-eb9f626.tgz` | `@efs/fixture` from the sdk-v2 `eb9f626` handoff (contracts-v2 `7ac9150`); the `f226277` handoff's fixture is the same bytes (same sha256), so this file stays, for the live-chain tests and local development only; never bundled; the SDK owner's pack, taken as handed over | `3a0da2d16908ef8bb2c1163b88cf7bffd8563702ca2fa3e90e358b857e697e50` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
