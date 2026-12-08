# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-6dec669.tgz` | efs-project/sdk-v2 main `6dec669b4f29ec88daaedb90a6e9dbaf86fb505f`, packed from a `git archive` with the SDK's own `tools/pack.mjs`. Since `a2157b7`: `@efs/sdk/integrations/biomapper`, one person, one vote with Humanode's Biomapper (contracts-v2 `integrations/poll` at `00b8cd5`): the poll file (`efs-poll/1`), `openPoll` (which alone decides the gate's label: VERIFIED_HUMANS, TEST, CUSTOM or UNKNOWN), `pollResult`, `planVote` / `planRetract` / `sendVote` (not journaled), `KNOWN_GATES` and `KNOWN_COUNTERS`. Nothing else in the SDK changed. The fixture is unchanged (its `1ee625b` tarball is byte-identical to this commit's) | `0783c89cdb9264939ec1bffcb3592bff5429abb034919ca2d50b340b3972aae3` |
| `efs-fixture-0.0.0-1ee625b.tgz` | `@efs/fixture` from sdk-v2 main `1ee625b` (contracts-v2 `b2b7e21`, the Swarm release; seed `efs-fixture-seed/5`; adds `chain.wallet(account?)`), for the live-chain tests and local development only; never bundled; packed from a `git archive` (`pnpm --filter @efs/fixture build` before `tools/pack.mjs --only sdk,fixture`), the same sha256 as the SDK dev's | `1fa18764da0c60886e9635501fd6a82c56f7b35b11ae9c0f17f4734e5d7a0610` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
