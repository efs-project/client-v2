# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-69fd1f6.tgz` | efs-project/sdk-v2 main `69fd1f6dcbc48c2ce20b8110e351014d5ab223e3` (PRs #39 and #40: Swarm), on contracts-v2 `19891fe` (unchanged: same deployment and fixture). Swarm as a carrier: `gateways.swarm` (Bee origins, none by default) and `bzz` in the default schemes; verified `bzz://<64 hex>/` reads; when a file's own location fails, other locations of the same bytes (the digest list; `Location.other.publisher`); external content read back before planning (`verify`, default true; `LOCATION_UNVERIFIED` with a `RetrievalCheck` on `CreateFilePlanResult`); `checkLocator` rules (`encrypted-reference` in any form, `mutable-name`, `bad-id`, `bad-path`, `not-publishable`); `@efs/sdk/swarm` `uploadToSwarm` and `swarmStamp`; `planAddLocation` and the `files.addLocation` effect; `checkGatewayUrl`; `createEfs` throws MISUSE on a malformed gateway list; `mockBee`/`serveMockBee` for tests. Every transcript was re-recorded. Packed from a `git archive` with the SDK's own `tools/pack.mjs`; byte-identical (`cmp`) to the SDK dev's build (sha256 below) | `f5296aa7ba4e2449a90e44550dd477f34ea3404c0455ce5f348989950577dc74` |
| `efs-fixture-0.0.0-3bcd21c.tgz` | `@efs/fixture` from sdk-v2 main `3bcd21c` (contracts-v2 `19891fe`: the Realm at revision 2 with the read-set guard on, so new addresses for everything, the ledger proxy included), for the live-chain tests and local development only; packed again from `9a44046`, it is byte-identical (`cmp`), so the pin keeps this file and its name; never bundled; byte-identical (`cmp`) to the SDK dev's build | `280c6811bff93c6877cada51a34828cdc81a9863793763fe657f0126b79263f2` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && node tools/pack.mjs --only sdk`);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
