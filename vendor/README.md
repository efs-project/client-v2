# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-b3f9792.tgz` | efs-project/sdk-v2 main `b3f979281ed8c66203cd0f791f82db540c481267`, packed from a `git archive` with the SDK's own `tools/pack.mjs` after building; sha256 equal to the SDK dev's. Since `3b5b6e4`: the text-tag slice only (`planTextTag`, `textsAt`, `textAuthorsAt`, `TEXT_MAX_BYTES`, `textBytes` in `@efs/sdk/tags`; `topicItems` moved onto an internal listing, behaviour unchanged). Since `032f237` (at `3b5b6e4`): protocol inputs contracts-v2 `e51cfe9` → `cb35766` (ABIs and release unchanged); `@efs/sdk/records`; the `tags.property` journal effect; the `record` kind in topic reads; label `unusable` lists. The folder-mark writers and `planPublishRecords` are in this build but must not be imported (source-rules guard). Pack notes: `EFS/shots/2026-12-11-sdk-pack-note/` and the SDK dev's message of 2026-12-11 | `42ed8bd14df9da61f85aef1048ae7c18fd6b16024feff63fe94343ed8cf08829` |
| `efs-fixture-0.0.0-3b5b6e4.tgz` | `@efs/fixture` from sdk-v2 main `3b5b6e4` (contracts-v2 `cb35766`, the same bytecode as `e51cfe9`, launched from `artifacts/prague/`), for the live-chain tests and local development only; never bundled; packed from a `git archive` (`pnpm --filter @efs/fixture build` before `tools/pack.mjs --only sdk,fixture`) | `f43a4ce047023ad5458438b3d791a4e2c32573b181243f131f7a86f6764e7f46` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
