# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-d2e49b3.tgz` | efs-project/sdk-v2 main `d2e49b3b5bf764c351ca936fbe06f92192deb7d0`, on contracts-v2 `b2b7e21` as before; packed from a `git archive` with the SDK's own `tools/pack.mjs`. Since `ec8f7e7`: an endpoint that caps eth_estimateGas below what a part needs fails over to the next, and when every endpoint that answered caps it the send's NOT_SENT RPC_ERROR carries `reason.rpcGasCap` (the lowest cap); eth_estimateGas waits at least 30 s; a send with no estimate is NOT_SENT (a wallet is never asked to guess the gas); a failed estimate names why; `Review.gas.limit` (planGasLimit on the review's estimate). The fixture is unchanged (its `1ee625b` tarball is byte-identical to this commit's) | `76b90362315a71afc8a9e6a0706cb47c19e6614519f6649110c24f237d4daead` |
| `efs-fixture-0.0.0-1ee625b.tgz` | `@efs/fixture` from sdk-v2 main `1ee625b` (contracts-v2 `b2b7e21`, the Swarm release; seed `efs-fixture-seed/5`; adds `chain.wallet(account?)`), for the live-chain tests and local development only; never bundled; packed from a `git archive` (`pnpm --filter @efs/fixture build` before `tools/pack.mjs --only sdk,fixture`), the same sha256 as the SDK dev's | `1fa18764da0c60886e9635501fd6a82c56f7b35b11ae9c0f17f4734e5d7a0610` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
