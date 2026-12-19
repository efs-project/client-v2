# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-a2b21ab.tgz` | efs-project/sdk-v2 main `a2b21abe8d21cddef47178da97ed7bd249fb2b4a` (its main run green on all four jobs), carrying contracts-v2 `93187802b34bfc65dfd517f8547738fb78b8f11d` (release digest `0x4886a5a5…e5c9`). New since `34dbaaa`: one owner per save (sdk-v2 issues 81 and 82: the answers BUSY, UNRESOLVED and JOURNAL_NOT_EXCLUSIVE), `discardDamagedAttempt` (issue 77), and the re-vendor of contracts 93187802 (new default addresses, `realm-notice/1` Type id, deployment documents). Packed by the lead from a `git archive` of that commit with the SDK's own `tools/pack.mjs`. Swap notes: `EFS/shots/2026-12-19-sdk-revendor/client-swap.md` and `EFS/shots/2026-12-19-overwrite-races/client-answers.md` | `122b6417030937bb77f1073539c3c93037564effcd1d4919817d3957853832fe` |
| `efs-fixture-0.0.0-a2b21ab.tgz` | `@efs/fixture` from the same sdk-v2 `a2b21abe` (contracts-v2 `9318780`), for the live-chain tests and local development only; never bundled; packed in the same run | `0a4570ba6d866f5ded8309058ecc1d749dc1ba08fe76f217a584196882cb2266` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
