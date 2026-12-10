# Test fixtures

| File | Source |
|---|---|
| `biomapperlog-5234.runtime.hex` | Humanode mainnet's BiomapperLog proxy runtime (2206 bytes), copied by `git show` from efs-project/sdk-v2 main `06aaa7d85ba71b342d0371540ea613c35cc9d5a8`, `packages/sdk/test/integration/biomapper/biomapperlog-5234.runtime.hex`. Its keccak is the SDK's pinned `0x705b7ef234767bd6917de9215955288b677c1ea7110e81e3d422d2b8f29589ad` (checked by `tools/seed/poll/count-pins.test.ts`). A test fixture only: served by a spec's own mocked RPC (`tests/e2e/count-chain-verified.spec.ts`) or set on a node test's anvil, never by a dev command, generated config or content pack. |
