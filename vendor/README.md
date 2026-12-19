# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-c86c917.tgz` | efs-project/sdk-v2 main `c86c917874a64980a9f6528a36978608678aa0aa` (sdk-v2 pull 91, issue 90), carrying contracts-v2 `bf6911cef21e4e8bf335eeb370e56847dca209a9` as before. New since `402e5faf`: the discarded-attempt advisory (`advisory` on every planner's PLANNED answer, the review and an open save's progress; `writer.discardAdvisory()`; `reviewedAdvisory` on every paying send; the answers ADVISORY_CHANGED and PLAN_ID_TAKEN; `writer.hideDiscardWarning` and `HIDE_WARNING_WORDS`; clearing through `writer.reconcile`), and a discard that records its owner lock. A planner's structural writer must now forward `discardAdvisory()`. Packed by the lead from a `git archive` of that commit with the SDK's own `tools/pack.mjs`; the sha256 matches the SDK dev's (client-v2 issue 188) | `0689fde0717a6f9f68e8504c36fcdf2ba330cd2c7219ffec8093bc5b104ff5cc` |
| `efs-fixture-0.0.0-402e5fa.tgz` | `@efs/fixture` from sdk-v2 `402e5faf` (contracts-v2 `bf6911c`), for the live-chain tests and local development only; never bundled. Packed again from `c86c9178` in the same run as the SDK above: the same bytes, so the file and its name stay | `cb1519f20055e05d8ad7cf1744b4215823392c3f585c7458c04ec162742ce799` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
