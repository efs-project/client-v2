# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-34dbaaa.tgz` | efs-project/sdk-v2 `34dbaaa529d158fd38f8fe8340228375638b1723` (handed over for the click test; not in the local sdk-v2 clone, so its history was not read here), paired with the same contracts-v2 `7ac91508b112055c81417c68a7d5ee5a0bd73a4c`. The SDK owner's own pack, taken as handed over (EFS workspace `shots/clickable-sdk-1213.b8pL2rIq/`, its `SHA256SUMS` checked), not repacked here. **Not cleared for paid voting or public writes: this pack now matches a receipt to its transaction before it frees a save hold (`receiptOf` takes the requested hash and refuses a reply naming another), but Codex has not cleared it yet.** Since `f226277` (read from the packed source): receipts must name the requested transaction; an all-zero or unusable stored hash is unchecked, never pending or passable; a re-sent record does not reuse an earlier signature's hash; the hashless nonce hold's wording no longer claims the wallet never answered (it may have broadcast); continuation cursors are copied before the seal check; tag paging and folder reads changed internally (no client call-site change) | `8774021f5c4b066fc99405fdcaacfb93a0993047770ad6d020fc407279cd0a55` |
| `efs-fixture-0.0.0-eb9f626.tgz` | `@efs/fixture` from the sdk-v2 `eb9f626` handoff (contracts-v2 `7ac9150`); the `f226277` and `34dbaaa` handoffs' fixture is the same bytes (same sha256), so this file stays, for the live-chain tests and local development only; never bundled; the SDK owner's pack, taken as handed over | `3a0da2d16908ef8bb2c1163b88cf7bffd8563702ca2fa3e90e358b857e697e50` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
