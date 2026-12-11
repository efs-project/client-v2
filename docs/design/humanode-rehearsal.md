# Humanode library rehearsal (local chain only)

The HumanodeCon library with its view poll, seeded, voted and baked into a static site on a
chain on this machine. Nothing here touches a live network: the seed refuses an RPC that is not on
this machine unless it is given `--i-understand-this-is-a-live-network`, and that needs James's yes.

What `main` carries:

- `tools/seed/content/humanode-library/`: the library at the shared path `/humanode/` (PM
  2026-12-09: nobody owns it; the site's lens list decides whose entries show). Editor A's cards and
  README are at `/humanode/`, Editor B's guides at `/humanode/getting-started/`, and the three themes
  (Night grid, Dawn gradient, Paper; `docs/design/themes.md`) at `/humanode/themes/`. Each `path`
  step sends nothing: the first entry named at a path registers its words. Its gas reference too.
- `tools/seed/content/humanode-library-rehearsal/`: extends the library with the view poll
  (`view.poll.json` at `/humanode/`, the three themes as its choices) counted through the TEST
  gate, Editor A voting for Dawn gradient and Editor B for Paper: a tie, so Dawn gradient (listed
  before Paper) applies. One more vote for Paper makes Paper win; one for Night grid makes a
  three-way tie, which shows Night grid; so any vote for a theme not shown changes the look. The
  poll's badge says "Test". The real poll counts through the Biomapper gate. Beside it, one
  plain poll (`featured.poll.json`: which project to feature first, Editor B voting for Vortex),
  so Governance shows two polls; a plain poll changes nothing (`file-operations.md`, "A plain
  poll"). And the front-page poll (`wiki.poll.json` at `/humanode/`, TEST gate): two short pages
  by Editor A at `/humanode/front-pages/` (Welcome, Start here), Editor B voting for Start here,
  which the Wiki shows in the README's place (`file-operations.md`, "The front-page poll").
  As `pnpm seed:network` seeds them, the packs' curators are "Editor A" and "Editor B";
  `pnpm demo:humanode` names them after v1's personas and seeds more votes (below), leaving the
  tie and the rule above as they are.

## To click around in: `pnpm demo:humanode`

One command, no wallet, no keys: this worktree's fresh dev chain (`@efs/fixture` on anvil, like
`pnpm demo:arcade`), with the poll contracts (GatedPoll and the TEST gate) deployed on it and the
`humanode-library-rehearsal` pack seeded by both editors, votes included. It needs `anvil` 1.8.3
on PATH.

```bash
pnpm demo:humanode
```

The app opens on `/humanode/` (its start link, `home` in the generated `efs.config.json`), and the
command prints that link and a short "what to try" list.

**Who** (`tools/dev/humanode.ts`, `HUMANODE_CAST`). In this mode the people are v1's cypherpunk
personas, by name (James 2026-12-11: "Editor A and B are too generic"; the rule that nobody real
is named now holds for the live pack and hosted configs only). The dev wallet ("EFS dev
accounts", in the Connect dialog) lists nine of them, in v1's order, each with a line saying its
role:

| Account | Persona | Line in the Connect list | Seeded votes (view poll, plain poll) |
|---|---|---|---|
| #0 | Satoshi Nakamoto | Deployed this test chain and wrote its sample files (and, derived, the deployment's default curator) | none |
| #1 | Hal Finney | Editor: in this site's default view | Dawn gradient (seed.json) |
| #2 | Joseph Lubin | Not in the default view | none |
| #3 | Wei Dai | Editor: in this site's default view | Paper; Vortex (seed.json) |
| #4 | David Chaum | Not in the default view | Night grid; Biomapper |
| #5 | Phil Zimmermann | Not in the default view | Dawn gradient; Botkiller |
| #6 | Adam Back | Not in the default view | Paper; Vortex |
| #7 | Tim May | Not in the default view | none |
| #19 | James Carnley | Not in the default view | none |

Hal Finney and Wei Dai are the seed's curators, so the pack's text names them ("as Hal Finney sees
them"), and the generated network entry lists them as the site's default lens list (`lensList`:
the community's stand-ins, read before the deployment's default Lens), with Satoshi as the site's
default OS maintainer (`osMaintainer`). Satoshi is never "owns the root": under the shared-paths
model nobody owns a place. Anvil unlocks #0 to #9; James Carnley (#19) is impersonated at start
(`personas.ts` readyPersonas), which is all the app needs: every write and vote is an
`eth_sendTransaction`, and nothing asks a dev account for a signature. Everyone but the editors is
let through the TEST gate at start for both polls (the editors were let in by their seeded votes),
so all nine can vote or change their vote from the app.

The view poll's seeded tally (Night grid, Dawn gradient, Paper) is (1, 2, 2): a tie, so Dawn
gradient (listed first) shows. One more vote for Paper makes Paper win; one more for Night grid
makes a three-way tie, which Night grid (the first choice) wins. Satoshi, Lubin, May and Carnley
have no vote on it: theirs is the person at the keyboard's. The plain poll has four votes over all
three choices (Vortex leads).

Both polls carry a short seeded Discussion (`HUMANODE_COMMENTS` in `tools/dev/humanode.ts`, in the
order posted): four comments under the view poll (Hal Finney twice, Adam Back, Tim May) and four
under the featured poll (David Chaum, Phil Zimmermann, Wei Dai, Joseph Lubin), each fitting its
author's seeded vote. Each is a text tagged at the poll's thread topic (`humanode/talk/view`,
`humanode/talk/featured`) by its author's wallet on the chain that holds the files, one
`planTextTag` save each; the topic comes from the Governance thread's own `commentThread`, never a
second copy of the rule. The wording rule (PM): about the choice in front of the reader, short and
light, one line of plain ASCII within 255 bytes, no quotes of real people and nothing about the
outside world.

The poll's badge says "Test". The chain is fresh at each start, and nothing leaves this machine.
`pnpm dev:stop` (or Ctrl-C) stops the app and the chain together.

## Two chains: `pnpm demo:humanode:two-chains`

The HumanodeCon setup James ruled on 2026-12-08: the library on one chain and its poll counted on
Humanode mainnet (chain id 5234), rehearsed with two local chains. It is the same demo with a
second anvil on a free port, as the SDK's own two-chain test does it
(`packages/sdk/test/integration/biomapper-count-chain.test.ts`). It uses nothing from a contracts
branch.

**The second chain never has 5234's id** (PM 2026-12-09). The Connect dialog lists browser wallets
beside the dev accounts, and a wallet asked to switch to 5234 goes to the real Humanode, where the
vote would be sent for real HMND. So its id is the next one in the dev range checked against
chainlist (`tools/dev/identity.ts`), and `tools/dev/count-chain.ts` refuses any id the SDK lists as
a real chain, or any outside that range. A local chain that uses a real network's id is for tools
and node tests only, never for a browser app that can reach a real wallet.

```bash
pnpm demo:humanode:two-chains
```

- **Where things go.** The library is written on the files chain. The poll contracts (GatedPoll and
  the TEST gate, from the client's own `tools/seed/poll/poll-artifacts.json`, through the CREATE2
  factory) and every seeded vote go on the second chain, and the rest of the cast is let in there
  (`tools/dev/count-chain.ts`; the seed engine's `countChain` option).
- **The config.** The generated `efs.config.json` lists the second chain under `countNetworks`,
  with its RPC and HMND as the currency. Settings shows it under "Where polls are counted", where
  the person can add, order and turn off its RPCs. That list is never browsable as a network.
- **What the poll shows.** It says "Counted on Humanode (Local)": the config's label, as
  the SDK names no dev chain. On the real 5234 it would be the SDK's "Humanode". It stays marked
  Test, because the node is local and the gate is the TEST gate: never "Verified unique humans".
  With every RPC for it turned off, the poll says to turn one on; with none listed, to add one.
- **Voting.** The review prices the vote in HMND and says the wallet asks twice: once to switch,
  then to vote (three times when the wallet may have to add the chain first). The dev wallet
  switches between the two local chains. After the vote it stays on the count chain, and the
  outcome says that saving a file asks to switch back. Use the dev accounts: a browser wallet would
  be asked to add a local chain.
- **Starting a poll.** The config's count network entry names the seeded view poll's TEST-gate
  contracts and scope (`devTestPoll`, local only; `start-a-poll.md`), so Start a poll offers that
  gate, "Counted on Humanode (local stand-in)" (the entry's label). The poll file is saved on the
  files chain; its votes are counted on the second chain, as the seeded poll's are, and the cast
  is already let in at that scope. The live e2e `tests/e2e/count-chain-start-poll.spec.ts` starts
  one and votes in it.
- **Limits.** In this two-chain rehearsal a Biomapper-gated poll is refused by the seed: the
  second chain is a dev chain with no Biomapper. The real poll is the live demo's (below). The live e2e
  `tests/e2e/count-chain.spec.ts` reads such a poll with no wallet, and votes in it with a dev
  account across the two chains. A full rehearsal against the
  real contracts layout waits for the contracts release (~Dec 11) and the SDK re-vendor after it.
  The two mainnet pins are in the SDK since sdk-v2 06aaa7d (predicted until James's deploy).

## Slow: as if the chain were far away (`--rpc-delay`)

A local anvil answers in about a millisecond; a public endpoint in 100 to 300 ms. Anything that
only works because answers come back at once (a layout that settles before a label changes, a
test that acts mid-read) hides locally and shows on the live demo. To see it first, add
`--rpc-delay` to any of the commands above:

```bash
pnpm demo:humanode --rpc-delay 200                      # every answer 200 ms late
pnpm demo:humanode:two-chains --rpc-delay 200:150       # 200 ms ± up to 150, uniform
pnpm demo:arcade --rpc-delay 200:150 --rpc-delay-seed 1234   # the same draws as a printed run
```

- **What waits.** Every JSON-RPC answer the browser gets: the app's reads, the dev wallet's sends,
  and a browser wallet's, given the printed RPC URL. A small proxy (`tools/dev/rpc-delay.ts`)
  stands in front of each local anvil the browser talks to (the files chain, and the count chain
  in two-chains mode). It forwards each request (a batch too, and the CORS preflight) as it
  arrives, holds the answer, and sends it back to that request with the same bytes.
- **What doesn't.** The seed and the block ticker talk to anvil directly, so seeding takes as
  long as ever. Gateways (IPFS, Arweave, Swarm) are not delayed.
- **Where to look.** The start banner says `RPC delay: 200 ms ± 150 (seed 1234) on <ports>`; the
  generated `efs.config.json` and the wallet settings name the proxies' URLs (the files proxy on
  this worktree's own port, from 9546 to 9599, or `EFS_DEV_RPC_DELAY_PORT`; the count proxy on a
  free one).
  `pnpm dev:status` shows the same line, and `pnpm dev:stop` stops the proxies with the chains.
- **Repeating a run.** With jitter, each answer's delay is drawn from a seeded sequence; the
  banner prints the seed, and `--rpc-delay-seed <n>` replays the same draws (in the order the
  answers come back, so concurrent requests may share them out differently).

## The live demo: the real poll, counted on Humanode mainnet

The content pack `tools/seed/content/humanode-library-live` is the library plus one step: its view
poll, counted on Humanode mainnet (5234) through the Biomapper gate (one vote per unique human). It
has no votes: people vote from the page.

The order for the real run. It is one command, the same for both runs, and `--count-rpc` is
required from the first: the poll step says `countedOn: 5234`, so without it (or with an RPC of
another chain) the seed refuses before any step is sent. Left out, the poll would be counted on
Testnet 5's own test contracts, for good.

```bash
pnpm seed:network --deployment efs-deployment.json --rpc <Testnet 5 RPC> --count-rpc <Humanode mainnet RPC> --content tools/seed/content/humanode-library-live --key-file-a … --key-file-b … --i-understand-this-is-a-live-network
```

1. **The library steps**: the command above, before the deploy. The library is saved; the poll
   step comes last and stops there (no counter code yet): that step sends nothing, and the steps
   before it are saved. Re-running resumes and never sends a step twice.
2. **James's mainnet deploy** of GatedPoll and the BiomapperGate (contracts-v2
   `docs/HUMANODE-MAINNET-POLL-RUNBOOK.md`). Nothing in this repo deploys them.
3. **The poll step**: the same command again. It resumes at the poll.
4. **The site**: the built client baked for Testnet 5, with Humanode mainnet as the network the
   poll is counted on (`pnpm build` first; the editors' addresses are the two curators' above):

```bash
pnpm site:bake --network humanode-testnet5 --count-network humanode-mainnet --deployment efs-deployment.json --home '#/humanode/' --lens-list 0x<editor A>,0x<editor B> --out ../humanode-site
```

   `--count-network humanode-mainnet` puts Humanode mainnet (5234, Humanode's public RPC) in the
   site's `countNetworks`. Without it the page reads no tally: "This folder's poll is counted on
   Humanode, which this site doesn't read, so its result can't be shown here.", no result and no
   theme from the poll. The bake refuses a count network on the site's own chain, and a real
   network's id with an RPC on this machine (a wallet is asked to switch there to vote). Another
   count network is named field by field: `--count-id`, `--count-chain-id`, `--count-label` and
   `--count-rpc` (more than once for several; `--count-currency "Name:SYMBOL"` optional). The
   same flags work for `serve:network`. A test bakes exactly this command and checks the client
   reads it with a reader for 5234 (`tools/serve/network-site.test.ts`).

`--plan` with the same flags prints every check below and sends nothing.

- **The count chain is read-only.** `--count-rpc` (or `EFS_SEED_COUNT_RPC`) is only read: the seed
  holds no wallet for it, sends nothing there, and refuses a pack with a vote step before sending
  anything. When the files chain is a live network, a count RPC on this machine, or one whose node
  says it is anvil or Hardhat, is refused (a local chain's generation must never scope the real
  poll). One that can't be reached, or answers no chain id, stops with a plain message.
- **The pins are the SDK's, checked first.** The counter, the gate and the BiomapperLog the gate
  asks come from the SDK's pins for that chain (`KNOWN_COUNTERS`, `KNOWN_GATES`), never from the
  pack. Before the poll file is written the seed reads each one's code at one block there and
  compares its hash with the pin. If one has no code or other code, it says which and stops, and
  nothing is sent. `--plan` prints the same check (and the vote refusal) without stopping the rest
  of the plan.
- **The generation.** The step reads Biomapper's current generation on the count chain through
  the SDK (`currentGeneration` with a count reader, sdk-v2 `156f9d2`), at one block there, and
  prints it, that block, and the poll's scope (the generation, as the SDK encodes it). The poll is
  scoped to it. If the log has no generation yet, it can't be read, or the SDK read it from a log
  other than the pinned gate's, the step says why and stops before the poll file. `--plan` runs the
  same checks (the same functions as the step) and prints the same refusals.
- **Tested** from Node against an anvil with 5234's id (`tests/e2e/seed-count-poll.spec.ts`, live
  only, no page): a vote is refused; a log with other code, or no counter code, is refused; with
  Humanode's real log runtime the pins hold, but the proxy's implementation isn't on that anvil, so
  the generation can't be read and the step stops; with a log stand-in that answers a generation
  (and pins the test passes in), the poll file is written, scoped to it, and read back through the
  SDK. It also checks: `countedOn` with no count chain, or another one, refused before any send; test pins for another chain refused; a generation read from a log other than the pinned one refused; an unreachable count RPC stopped plainly; and the command line's `--plan` and send giving the same refusals as the engine. Nothing ever reaches the count chain. The command line has no option for pins
  (`tools/seed/poll/count-pins.test.ts`).
- **What a visitor sees** (`tests/e2e/count-chain-verified.spec.ts`, a mocked 5234 RPC in the
  spec only, read-only): with the counter, the gate and the real log in place, the poll says
  "Verified unique humans (Humanode Biomapper)" and "Counted on Humanode."; before the deploy (no
  counter code), "Custom gate", that this app doesn't know its gate, "Counted on Humanode." and
  "This poll's counter isn't deployed on Humanode yet, so there are no votes to show or cast.", with
  no button. With the counter deployed but a tally that can't be read, it says "Couldn't read the
  votes right now." with Try again.
- **The verified-human mark.** Beside the poll's author ("Asked by …", in the Governance pane) a
  small person-with-a-check icon says "Verified human" to assistive technology, and its title says
  "Verified as a unique human on Humanode": Biomapper has that address biomapped in the poll's
  generation, read through the SDK's `isUniqueHuman` on the poll's own count chain and count reader
  (`apps/files/human-mark.ts`). It appears only beside an address, and only where the poll's gate
  is "Verified unique humans": the SDK gives that label only on a node that is not anvil or
  Hardhat, so a local chain, the TEST gate, a custom gate or an unknown one never shows it. It is
  absent, never "not verified", for an account that isn't biomapped, a read that failed or was
  abandoned, and a contract's principal: no mark says nothing either way. Each answer is kept per
  count chain, generation and address while the poll is shown (never shared across chains); the
  names shown together are read together, and leaving the poll abandons their reads. The icon's
  slot is reserved, so the line doesn't move when the answer arrives.
- **If Biomapper starts a new generation after the seed.** The poll stays scoped to the generation
  read when its step ran: the scope is in the poll file and never moves. People verified in that
  generation can still vote, for as long as the poll is up; people verified only in the new one
  can't, since the gate checks the poll's own generation. The page still says "Verified unique
  humans" (the counter, gate and log are the pinned ones), and says the poll counts an earlier
  generation. A poll the new generation can vote in is a new poll step: a new step id (a saved step
  is never sent again, and a changed one is refused), and a file name not yet used in that folder (a
  poll step creates its file and never edits one, so `view.poll.json` is taken). The folder's view
  poll is the one in `view.poll.json`, so the seed can't move it to the new generation; that would
  be a new version of that file, which the seed doesn't write. Read the generation (`--plan` prints
  it) on the morning of the talk.

The rest of this page is the Humanode-shaped rehearsal: the fee James pays, and a static site.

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
old (`CHAIN_STALLED`); the client then says it couldn't reach the chain to check its EFS
deployment. Bring the clock to now with one block. Do this after loading the state, and again
whenever the chain has had no block for 15 minutes (anvil mines only when something is sent):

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

The eHMND figures on a local chain are not Humanode's. The plan prices at the higher of the node's
price and the deployment document's fixed base fee, and both are local: anvil's fee drifts as
blocks are mined, and a deployment made on a local anvil records that anvil's fee (one run priced
at 36 gwei a gas, not 715,000). The figures to fund Humanode with are in the funding table below.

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

It sends every step in order, each vote after its poll. On the TEST gate each voter first lets
itself vote (the gate lets anyone allow anyone; the seed sends it from the voter), then votes.
Running it again resumes and never sends a step twice.

## 5. Bake the site and open it

```bash
pnpm site:bake --network humanode-testnet5 --rpc http://127.0.0.1:8545/ --deployment efs-deployment.json --home '#/humanode/' --lens-list 0x<editor A>,0x<editor B> --out ../humanode-site
```

```bash
node tools/serve/static-serve.ts --dir ../humanode-site --port 4173
```

There is no `local` network name: a local chain is `--network humanode-testnet5` (chain 14853, the
same as the deployment document's) with `--rpc` pointing at it, which replaces Humanode's public
RPC, so the site contacts only this machine. `--home '#/humanode/'` is the shared path the seed
wrote to, so http://127.0.0.1:4173/ opens on it, and `--lens-list` names the two curators (the
addresses the seed printed) so their entries show there (any other link, `#/` included, still
opens what it names). That is `/humanode/`, opened on its poll (the Governance pane): the poll's
badge says "Test". In the Wiki pane, after a few seconds of "Reading the theme…", the folder's
README shows the Dawn gradient theme in its box (the two votes tie, Dawn gradient and Paper, so
the one listed first applies), below the line that says the folder's own look starts there. The
Overview is the folder's short summary; Files lists it.

**Open this site with no wallet connected.** It reads this machine's chain, but a wallet on Humanode
Testnet 5 has the same chain id (14853), so the page takes it as on this network and saving is on:
a save or a vote would be sent to the real Testnet 5, for real eHMND (715,000 gwei a gas: about
2,000 to 3,000 eHMND for a file), while the page reads only this machine and never sees it confirm.
Nothing but the wallet's own prompt stops it.

## The funding table

`--plan` ends with what to fund, for the whole pack (steps already sent included):

- Curator A: A's writes in the pack, and that plus a 25% margin.
- Curator B: the same for B.
- Each voter: the TEST-gate allow (sent by the voter itself) plus its first vote.

Voter A is Curator A's own account and Voter B is Curator B's, so each voter row adds to its
curator's row. Two figures per curator, and they mean different things:

- **must hold** (in the per-curator lines above the table): the least the account can start with.
  At each send a node checks that the balance covers the send's full gas limit, not only the gas it
  will use, so this is the largest, over the curator's sends, of what it spent before that send plus
  that send's gas limit.
- **with a 25% margin**: what to send it. Gas used can differ a little from the rehearsal's, and
  the margin covers that, with change left over.

James funds the two curators by a transfer from his own funded account; their keys are the demo
keys above, which nobody else holds.

At Humanode's 715,000 gwei a gas, from the gas references re-recorded on the contracts dev's
Testnet 5-shaped chain (`EFS/shots/2026-12-10-testnet5-rehearsal/`: shanghai, chain 14853, each pack
from a fresh copy, 2026-12-10; the rehearsal pack again with its plain poll and its final votes,
the same day):

| Pack | Curator A writes | A with 25% margin | Curator B writes | B with 25% margin | Votes (A, B) |
|---|---|---|---|---|---|
| `humanode-library-rehearsal` | 43,602.8365 eHMND | 54,503.5456 eHMND | 17,729.1694 eHMND | 22,161.4617 eHMND | 89.9034, 77.6684 + 57.0220 eHMND |
| `humanode-library` | 39,457.7455 eHMND | 49,322.1819 eHMND | 17,729.2123 eHMND | 22,161.5153 eHMND | none |
| `humanode-library-live` | 39,457.7455 eHMND + the poll step | 49,322.1819 eHMND + the poll step | 17,729.2123 eHMND | 22,161.5153 eHMND | none (people vote from the page) |

So for the rehearsal pack, Curator A spends 43,692.7399 eHMND in all, writes and vote together, and
must hold 44,429.0926 eHMND. Its writes include the plain poll (`featured-poll`, 2,066.7054 eHMND).
Curator B votes twice: 77.6684 eHMND in the view poll (the TEST-gate allow and the vote), then
57.0220 eHMND in the plain poll (the vote alone: the gate already lets B in, the scope being the same).

**The live pack** extends `humanode-library` and has no reference of its own: `--plan` prices its 36
library steps from the library's reference (a step a pack inherits takes the figure of the pack it
comes from, when the step is the same in both). Its own poll step can't be measured off Humanode
mainnet, so Curator A's figures say "not counting view-poll (no figure)" on their own lines, and the
real run refuses a curator holding less than the priced must-hold, saying it leaves that step out.
The closest measured write is the rehearsal's own poll file, also one transaction by Curator A:
2,906,881 gas, 2,078.4200 eHMND (gas limit 3,918,760, 2,801.9134 eHMND). With it, Curator A writes
about 41,536 eHMND and must hold about 42,260 eHMND when the poll step is sent.

**What to send for the live run:** Curator A **51,920.2068 eHMND** (the library row's writes plus
that poll file, with the 25% margin; the rehearsal row is more, since it also has the plain poll)
and Curator B **22,161.5153 eHMND** (the library row's with the margin). A's writes figure alone
(41,536) is not enough: at the poll step A must hold about 42,260.

The poll contracts' deployment is not in it (contracts runbook, section 8). For the library alone
(what a real seed sends before the poll), use `--content tools/seed/content/humanode-library`.
