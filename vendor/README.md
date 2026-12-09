# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-92ebeb4.tgz` | efs-project/sdk-v2 main `92ebeb44bb060208f3ea91bc683a088e6aa344e0`, packed from a `git archive` with the SDK's own `tools/pack.mjs` after building, the same sha256 as the SDK dev's. The places work plus contracts-v2 `615b511` (shared paths step 1 and `efs-gas-model/2`; release digest `0x415804b8ff805a75e1166c487666c6a2755df74dd755a5f46e36ca5dd95b507c`): `ParentRef` gains a shared path (`PathRef`), the link grammar `[~<app>/][@<lens>/]<link>[;<view>][?<params>]` with a link's Lens now a `suggested` view (`acceptSuggestedLens`; `?lenses=` and `?lens=` still read), the first-use gas formula, no depth cap on any walk, `loadConfig`, `loadView` and `lensAt` (with D1: device values, `acceptPublished`), `topicName` past 32 words, and deeper history walks and span trees on request (`historyVersions` with `historyResume`, `spanReadsPerChunk`; the same defaults) | `4563d3a6b0a69be04ec9b67fb97d41fd83a1ce78f8c132e35f03213c422226b3` |
| `efs-fixture-0.0.0-4891ae0.tgz` | `@efs/fixture` from sdk-v2 main `4891ae0`, unchanged at `92ebeb4` (contracts-v2 `615b511`), for the live-chain tests and local development only; never bundled; packed from a `git archive` (`pnpm --filter @efs/fixture build` before `tools/pack.mjs --only sdk,fixture`) | `9a049b9fc78159fbd554386dc4e58c97008b2768e563bea5fbd2f75878247b64` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
