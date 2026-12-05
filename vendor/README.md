# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-ec8f7e7.tgz` | efs-project/sdk-v2 main `ec8f7e784f03b5e3c5002042c56cf1f9324bcb0e`, on contracts-v2 `b2b7e21` as before; packed from a `git archive` with the SDK's own `tools/pack.mjs`. Since `1ee625b`: the pin reads no code at the document's contracts as MISMATCH at a block (each `code: <Contract>` row `actual: "absent"`, `basis.blockNumber` the block read), never an unreachable network; an endpoint behind the document's `genesis.blockNumber` is UNKNOWN BEHIND (`DeploymentInfo.genesisBlock`); one endpoint saying "no code" fails over; LIMITS_MISMATCH counts only endpoints that answered (a rate limit never counts); a document with `maxReadIds` under 64 is refused at createEfs. The fixture is unchanged (its `1ee625b` tarball is byte-identical to this commit's) | `c1c88271dd3943327864bb175554162bd0145732c6ea792cd974e0b36c5deeb7` |
| `efs-fixture-0.0.0-1ee625b.tgz` | `@efs/fixture` from sdk-v2 main `1ee625b` (contracts-v2 `b2b7e21`, the Swarm release; seed `efs-fixture-seed/5`; adds `chain.wallet(account?)`), for the live-chain tests and local development only; never bundled; packed from a `git archive` (`pnpm --filter @efs/fixture build` before `tools/pack.mjs --only sdk,fixture`), the same sha256 as the SDK dev's | `1fa18764da0c60886e9635501fd6a82c56f7b35b11ae9c0f17f4734e5d7a0610` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
