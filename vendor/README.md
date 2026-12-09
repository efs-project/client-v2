# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-675d4eb.tgz` | efs-project/sdk-v2 main `675d4eb85444218402814b64af0cf84f63cdc854`, packed from a `git archive` with the SDK's own `tools/pack.mjs` after building, the same sha256 as the SDK dev's. Since `aa0a0db`: `16e7574` (scan bounds, `RpcPort.maxBatch`, `applyViewSources` and `checkViewLensAt` refusals, `folderNames` with no 32-folder cap, `scan` raisable to 65,535); `3cc5d39`, the Biomapper count chain (`@efs/sdk/integrations/biomapper`: `createCountReader`, `openPoll` `counts`, a `count` reader for `pollResult`, `planVote`, `planRetract` and `sendVote`, `countChain` on answers and reviews, and a `REFUSED` plan status; the client does not use it yet); and `675d4eb`, the limits pass (every fixed number the chain's own, a raisable default or a page: `otherLocations` `scan` with `OtherLocationsCoverage` LIMIT counts, no cap on `langs`, a page `limit` over 64 is MISUSE instead of clamped, the Lens size from the deployment, raisable tag-read defaults; docs/design/limits-0.1.md) | `2349edb88dcbf2bf4f427f4613daea062c87a898c37dfa94a56488b6c0fafb71` |
| `efs-fixture-0.0.0-4891ae0.tgz` | `@efs/fixture` from sdk-v2 main `4891ae0`, unchanged at `675d4eb` (contracts-v2 `615b511`), for the live-chain tests and local development only; never bundled; packed from a `git archive` (`pnpm --filter @efs/fixture build` before `tools/pack.mjs --only sdk,fixture`) | `9a049b9fc78159fbd554386dc4e58c97008b2768e563bea5fbd2f75878247b64` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
