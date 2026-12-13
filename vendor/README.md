# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-6dbbeab.tgz` | efs-project/sdk-v2 main `6dbbeab58df848bebe950b48da831043ac0dbbc9` (vote input snapshots `fe3d241`, decided settings and efs-poll/2 `2089fcc`; 32 commits after `24b1c72`; contracts-v2 `cc2411b`, as `protocol-inputs/lock.json` and the fixture's `contracts/PROVENANCE.json` both record it, unchanged since `24b1c72`: earlier rows of this table said `3e4408c` in error), packed from a `git archive` with the SDK's own `tools/pack.mjs` after building sdk and fixture. Since `24b1c72`: a writer's guard is decided from the chain's capabilities at the plan's own pin (`DeploymentInfo.nativeGuard` is gone; `capabilities` is the document's expectation, checked by the pin); the pin checks every `describe()` field the document states; index families need one unambiguous row; a literal property, label or setting (not a settings key) reads the writer's pointer D(K) in the same batch, releases it when bound, and on a guarded Realm guards it as a read term; new reason `POLL_DOES_NOT_DECIDE_THIS`; vote reviews come from one snapshot | `c6c986c43f569a56e519b2fb37302d2aac9af6813fd2b918d95c9287205dbe14` |
| `efs-fixture-0.0.0-6dbbeab.tgz` | `@efs/fixture` from sdk-v2 main `6dbbeab` (contracts-v2 `cc2411b`; the same bytes as at `24b1c72` and `d9a45fa`), for the live-chain tests and local development only; never bundled; packed from a `git archive` (`pnpm --filter @efs/fixture build` before `tools/pack.mjs --only sdk,fixture`) | `2effc3913837d219ab7bf9e8b5d4ef240b4d9fec0a6805213123c474e08e60aa` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
