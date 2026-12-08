# Humanode library rehearsal (local chain only)

The HumanodeCon library with its view poll, seeded, voted and baked into a static site on a
chain on this machine. Nothing here touches a live network: the seed refuses an RPC that is not on
this machine unless it is given `--i-understand-this-is-a-live-network`, and that needs James's yes.

What `main` carries:

- `tools/seed/content/humanode-library/`: the library, with its three themes (Night grid, Dawn
  gradient, Paper; `docs/design/themes.md`) in `Humanode projects/themes/`, and its gas reference.
- `tools/seed/content/humanode-library-rehearsal/`: extends the library with the view poll
  (`view.poll.json` in "Humanode projects", the three themes as its choices) counted through the TEST
  gate, and both curators voting for Dawn gradient. The client labels the poll TEST. The real poll
  counts through the Biomapper gate.

## 1. Build

```bash
pnpm install
pnpm build
```

## 2. A Humanode-shaped local chain with EFS v2

Deploy EFS v2 on a local anvil with contracts-v2's `efs-deploy` (its Humanode runbook), keeping the
deployment document (`efs-deployment.json`) and the chain state (`anvil --dump-state state.json`).
Then run the chain as Humanode prices it (Shanghai, chain 14853, the fixed 715,000 gwei fee):

```bash
anvil --load-state state.json --hardfork shanghai --chain-id 14853 --base-fee 715000000000000 --gas-limit 60000000 --port 8545
```

A loaded state keeps its old clock, and the SDK refuses to send on a chain whose latest block is
old (`CHAIN_STALLED`). Bring the clock to now with one block:

```bash
cast rpc evm_setNextBlockTimestamp $(date +%s) --rpc-url http://127.0.0.1:8545
```

```bash
cast rpc evm_mine --rpc-url http://127.0.0.1:8545
```

The poll contracts (GatedPoll and the TEST gate) are not part of this: on a chain on this machine
the seed's poll step puts them there itself, through the CREATE2 factory. On a real network they are
deployed apart (contracts runbook, section 8).

## 3. Price it, with two throwaway curators

```bash
pnpm seed:network --deployment efs-deployment.json --rpc http://127.0.0.1:8545/ --content tools/seed/content/humanode-library-rehearsal --demo-keys --plan
```

`--demo-keys` makes up two curator keys the first time (`seed-a.key`, `seed-b.key`, mode 600, never
printed) and reuses them after. The plan prints their addresses, every step's gas and cost, what
each curator must hold, and a funding table (below). It sends nothing.

Where things are kept:

- The demo keys go in `~/.config/efs/demo/`. `~` is Node's `os.homedir()`, which follows `HOME`;
  `XDG_CONFIG_HOME` is not read. `--demo-key-dir DIR` puts them elsewhere.
- Progress and the save journals go in `~/.config/efs/seed/<chain>-<realm>-<content>/` (the same
  `HOME`); `--state DIR` puts them elsewhere. Use a new `--state` for a new chain: the seed stops if
  the folder records a transaction this chain has never seen.

Fund the two addresses on the local chain (1,000,000 eHMND each here):

```bash
cast rpc anvil_setBalance 0xADDRESS_A 0xd3c21bcecceda1000000 --rpc-url http://127.0.0.1:8545
```

```bash
cast rpc anvil_setBalance 0xADDRESS_B 0xd3c21bcecceda1000000 --rpc-url http://127.0.0.1:8545
```

## 4. Seed and vote

```bash
pnpm seed:network --deployment efs-deployment.json --rpc http://127.0.0.1:8545/ --content tools/seed/content/humanode-library-rehearsal --demo-keys
```

It sends every step in order, the two votes last. On the TEST gate each voter first lets itself vote
(the gate lets anyone allow anyone; the seed sends it from the voter), then votes. Running it again
resumes and never sends a step twice.

## 5. Bake the site and open it

```bash
pnpm site:bake --network humanode-testnet5 --rpc http://127.0.0.1:8545/ --deployment efs-deployment.json --out ../humanode-site
```

```bash
node tools/serve/static-serve.ts --dir ../humanode-site --port 4173
```

There is no `local` network name: a local chain is `--network humanode-testnet5` (chain 14853, the
same as the deployment document's) with `--rpc` pointing at it, which replaces Humanode's public
RPC, so the site contacts only this machine. Open http://127.0.0.1:4173/, then "Humanode projects":
its poll shows TEST, and the folder shows the Dawn gradient theme, below the line that says the
folder's own look starts there.

## The funding table

`--plan` ends with what to fund, for the whole pack (steps already sent included):

- Curator A: A's writes in the pack, and that plus a 25% margin.
- Curator B: the same for B.
- Each voter: the TEST-gate allow (sent by the voter itself) plus its first vote.

The poll contracts' deployment is not in it (contracts runbook, section 8). For the library alone
(what a real seed sends before the poll), use `--content tools/seed/content/humanode-library`.
