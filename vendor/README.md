# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-506c98f.tgz` | efs-project/sdk-v2 main `506c98f463f5eb747a957f143b9fa65c76307dd7` (with tip-ceiling `bf5ea344da1c9189c64312b578c27823800dd9eb`), on contracts-v2 `b2b7e21` as before; packed from a `git archive` with the SDK's own `tools/pack.mjs`. Since `d2e49b3`: a node's tip over the ceiling (100 gwei, `SendOpts.tipCeiling`) is offered the ceiling and reported as a TIP_OVER_CEILING notice (on the send, the journal and `SequenceProgress.notices`); maxFeePerGas must fit one word; `limitMayExceedCap(deployment, plan or part)`, a no-I/O check of whether a send's gas limit could pass the per-transaction cap. The fixture is unchanged (its `1ee625b` tarball is byte-identical to this commit's) | `88a2a8cba0a60f9d22508a6e6cc9b8938c2d12df68961504902a3dad1332b3f0` |
| `efs-fixture-0.0.0-1ee625b.tgz` | `@efs/fixture` from sdk-v2 main `1ee625b` (contracts-v2 `b2b7e21`, the Swarm release; seed `efs-fixture-seed/5`; adds `chain.wallet(account?)`), for the live-chain tests and local development only; never bundled; packed from a `git archive` (`pnpm --filter @efs/fixture build` before `tools/pack.mjs --only sdk,fixture`), the same sha256 as the SDK dev's | `1fa18764da0c60886e9635501fd6a82c56f7b35b11ae9c0f17f4734e5d7a0610` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
