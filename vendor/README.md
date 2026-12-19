# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-402e5fa.tgz` | efs-project/sdk-v2 main `402e5faf6be87ee9ce6329b1358f3bb7961338b1` (sdk-v2 pulls 87 and 88), carrying contracts-v2 `bf6911cef21e4e8bf335eeb370e56847dca209a9` (release digest `0x8f5e84f9…4d69`). New since `34dbaaa`: one owner per save (sdk-v2 issues 81 and 82: the answers BUSY, UNRESOLVED and JOURNAL_NOT_EXCLUSIVE), `discardDamagedAttempt` and `DISCARD_WORDS` (issue 77), 300 ms of journal-lock waiting per call and the fixed in-process lock (issues 85 and 86), and the re-vendors of contracts 93187802 and bf6911ce (new default addresses, `realm-notice/1` Type id, a new FilesPageReader and EfsWeb3Gateway, deployment documents). Packed by the lead from a `git archive` of that commit with the SDK's own `tools/pack.mjs` | `e6cfae752e04a12bb112658b6055034668982f5f98bf21396a37f5edde717110` |
| `efs-fixture-0.0.0-402e5fa.tgz` | `@efs/fixture` from the same sdk-v2 `402e5faf` (contracts-v2 `bf6911c`), for the live-chain tests and local development only; never bundled; packed in the same run | `cb1519f20055e05d8ad7cf1744b4215823392c3f585c7458c04ec162742ce799` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
