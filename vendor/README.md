# Vendored packages

Until the EFS SDK (and its test fixture) has a public release (it waits for the owner's explicit yes, because a release
publishes), client-v2 depends on a packed tarball of `@efs/sdk` committed here (PM working
default D2, 2026-11-24). The lockfile records its integrity, so `pnpm install --frozen-lockfile`
refuses any other bytes.

| File | Source | sha256 |
|---|---|---|
| `efs-sdk-0.0.0-8a7bf76.tgz` | efs-project/sdk-v2 main `8a7bf76cb0193cad79a1130d33fe4760bcb3abfe` (PR #41), on contracts-v2 `b2b7e21` (the Swarm release: new `EfsWeb3Content` and `EfsWeb3Gateway` addresses, seed `efs-fixture-seed/5` with a fourth file, `docs/kite.txt` at a `bzz://` root). `isPrivateHost` exported (pass `new URL(x).hostname`); `MUTABLE` documented as best effort (a feed shows only when the Bee exposes `Swarm-Feed-Index`); the contracts' `locators.json` rules: an IPNS key in CID form (`ipfs://k51…`), `ipns://` and a `web3://` name are refused `mutable-name`, an https host is written as fetch uses it, and `canonicalLocator` returns null for anything `checkLocator` refuses. Every transcript was re-recorded. Packed twice from a `git archive` with the SDK's own `tools/pack.mjs`; byte-identical (`cmp`) to each other and to the SDK dev's build (sha256 below) | `6ba5ebde7c8ac851e6b54e0e9ee47d015020fbb188616ad7d0d79c3cb06eac0e` |
| `efs-fixture-0.0.0-8a7bf76.tgz` | `@efs/fixture` from sdk-v2 main `8a7bf76` (contracts-v2 `b2b7e21`, the Swarm release; seed `efs-fixture-seed/5`), for the live-chain tests and local development only; never bundled; packed twice from a `git archive` (`pnpm --filter @efs/fixture build` before `tools/pack.mjs --only sdk,fixture`), byte-identical (`cmp`) to each other and to the SDK dev's build | `5e49e59f45d7e0657b2a37e2d680f606f928fd5290493a6ee152487a4bd48e2b` |

**Bumping:** the SDK dev names a main commit. Pack it from a `git archive` of that commit
(`pnpm install --frozen-lockfile && pnpm --filter @efs/sdk build && pnpm --filter @efs/fixture build && node tools/pack.mjs --only sdk,fixture`; the fixture needs its own build);
packs are byte-reproducible, so compare the sha256 with the SDK dev's own. Then add the new
`efs-sdk-<version>-<sha7>.tgz`, point both `file:` dependencies at it (`apps/web/package.json`
and the root `package.json`, which the e2e tests use for `@efs/sdk/testing`), remove the old
file, run `pnpm install`, and update this table. `pnpm check` holds the table to the files (`tools/checks/vendor-hashes.test.ts`): every tarball here needs a row whose sha256 is its own, every row a tarball, and the lockfile's integrity for each must be that file's sha512.
