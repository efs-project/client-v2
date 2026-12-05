# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-1ee625b.tgz` | efs-project/sdk-v2 main `1ee625b614b276215bef7cbf21e27afc58acc8ab`, on contracts-v2 `b2b7e21` as before; packed from a `git archive`, the same sha256 as the SDK dev's. Since `62e2309`: `planLinkEntries` (NOT_A_FILE, NOT_IN_LENS; NAME_TAKEN_MINE carries `existing`), `planWithdrawLocation` (planAddLocation's PLANNED carries `basis`, a WITHDRAWN_BEFORE notice, UNKNOWN on a failed read), reads kept inside the deployment document's bounds (an endpoint refusing within them is failed over; all refusing is UNKNOWN `LIMITS_MISMATCH`, retry never: a configuration error), `openObject` MISUSE over 64 principals, one Arweave spelling. Since `8a7bf76` (the pin before): `otherLocations`, `walkFolder`/`listFolderAll`, `revisionHistory`, `readPath`/`readText`/`readJson`, `tagAt`, `findReadme`/`planReadme`, INVALID `NO_RECORD` (retry transient) from `lookupEntry`, stricter send classification, TOO_LARGE `parts`, `ProtocolLimits.maxReadIds` | `c34cf3da127c55851d5735023561c2c679dd7901f3553114d8fe7820653f170c` |
| `efs-fixture-0.0.0-1ee625b.tgz` | `@efs/fixture` from sdk-v2 main `1ee625b` (contracts-v2 `b2b7e21`, the Swarm release; seed `efs-fixture-seed/5`; adds `chain.wallet(account?)`), for the live-chain tests and local development only; never bundled; packed from a `git archive` (`pnpm --filter @efs/fixture build` before `tools/pack.mjs --only sdk,fixture`), the same sha256 as the SDK dev's | `1fa18764da0c60886e9635501fd6a82c56f7b35b11ae9c0f17f4734e5d7a0610` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
