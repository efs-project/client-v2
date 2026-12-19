# Humanode library rehearsal (local chain only)

The HumanodeCon library with its view poll, seeded, voted and baked into a static site on a
chain on this machine. Nothing here touches a live network: the seed refuses an RPC that is not on
this machine unless it is given `--i-understand-this-is-a-live-network`, and that needs James's yes.

What `main` carries:

- `tools/seed/content/humanode-library/`: the library at the shared path `/humanode/` (PM
  2026-12-09: nobody owns it; the site's lens list decides whose entries show). Editor A's cards and
  README are at `/humanode/`, Editor B's guides at `/humanode/getting-started/`, and the three theme
  files (Cypherpunk, Humanode, Solarpunk, `efs-theme/1`, with Humanode's starfield image;
  `docs/design/themes.md`) at `/humanode/themes/`. Each `path`
  step sends nothing: the first entry named at a path registers its words. Its gas reference too.
- `tools/seed/content/humanode-library-wiki/`: extends `humanode-library-cleanup` (new versions of
  every card and guide) with two `move` steps (owner, 2026-12-15): Editor A's
  `/humanode/README.md` and Editor B's `/humanode/getting-started/README.md` renamed to `wiki.md`,
  each by its curator (the SDK's `planMoveEntries`: the same file, its versions and the links to
  it kept). The local launcher seeds it with `--library-cleanup`, so a local chain gets the same
  steps as the public one. Once a chain has the rename, run only this pack, or one that extends
  it, with a fresh state folder there: the library, rehearsal and cleanup packs don't know the
  rename and find `README.md` free for each curator. The seed tool stops them there, unsent: a
  file, external, poll or link step whose name its curator once held in that folder and has since
  moved or removed (the SDK's removed-entries read, `listRemoved`) is refused, and a person
  decides. There is no exception: this pack's own file steps are proven at the place its `move`
  steps put them (wiki.md) before that read, so they send nothing and are never refused.
- `tools/seed/content/humanode-library-rehearsal/`: extends the library with the view poll
  (`view.poll.json` at `/humanode/`, the three themes as its choices) counted through the TEST
  gate, Editor A voting for Humanode and Editor B for Solarpunk: a tie, so Humanode (listed
  before Solarpunk) applies. One more vote for Solarpunk makes Solarpunk win; one for Cypherpunk
  makes a three-way tie, which shows Cypherpunk; so any vote for a theme not shown changes the
  look. The theme covers the three panes at `/humanode/` and every folder under it (nearest
  first), in the reader's light or dark appearance. The
  poll's badge says "Test". The real poll counts through the Biomapper gate. Beside it, one
  plain poll (`featured.poll.json`: which project to feature first, Editor B voting for Vortex),
  so Governance shows two polls; a plain poll changes nothing (`file-operations.md`, "A plain
  poll"). And the front-page poll (`wiki.poll.json` at `/humanode/`, TEST gate): two short pages
  by Editor A at `/humanode/front-pages/` (Welcome, Start here), Editor B voting for Start here,
  which the Wiki shows in the wiki page's place (`file-operations.md`, "The front-page poll").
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
| #1 | Hal Finney | Editor: in this site's default view | Humanode (seed.json) |
| #2 | Joseph Lubin | Not in the default view | none |
| #3 | Wei Dai | Editor: in this site's default view | Solarpunk; Vortex (seed.json) |
| #4 | David Chaum | Not in the default view | Cypherpunk; Biomapper |
| #5 | Phil Zimmermann | Not in the default view | Humanode; Botkiller |
| #6 | Adam Back | Not in the default view | Solarpunk; Vortex |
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

The view poll's seeded tally (Cypherpunk, Humanode, Solarpunk) is (1, 2, 2): a tie, so Humanode
(listed first) shows. One more vote for Solarpunk makes Solarpunk win; one more for Cypherpunk
makes a three-way tie, which Cypherpunk (the first choice) wins. Satoshi, Lubin, May and Carnley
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

**Funding up front.** A full Testnet 5 run is the EFS deploy, then the seed of the live pack (the
library and its poll file). At 715,000 gwei a gas, each actor funded with its spend plus 25%:

| Actor | Spend, eHMND | With 25% margin, eHMND | Source |
|---|---:|---:|---|
| Contracts deployer, root-only (no sample files) | 68,983.30 | 86,230 | Codex's receipts: 73 sends, 96,480,142 gas |
| Curator A (Editor A), poll file included | 44,307.4354 | 55,384.2942 | ours: the live pack's reference |
| Curator B (Editor B) | 18,640.0694 | 23,300.0867 | ours: the live pack's reference |
| **Total, root-only** | 131,930.8048 | **164,914.3809** | 86,230 + 55,384.2942 + 23,300.0867 |

So the root-only run leaves **35,085.6191** of the 200,000 eHMND loan
(200,000 − 164,914.3809).

With the four sample files the deploy costs more. Codex gives 187,545 with margin for that run; less
his two curator rows (55,385 and 23,301) that is 108,859 for the deployer, a figure derived here,
not one of his rows. With our curator figures: 108,859 + 55,384.2942 + 23,300.0867 =
**187,543.3809**, which leaves **12,456.6191** of the loan. (Our curator figures assume a deploy
with no sample files; with them the curators' steps shift by whole posting-slot units, inside the
margin: see the cost table below.)

Codex's own total for root-only is 164,916 (leaving 35,084); ours is 1.6191 less, all in the two
curator rows: A 55,385 against our 55,384.2942 (0.7058), B 23,301 against 23,300.0867 (0.9133).
Of that, 1.4750 is his rounding each padded figure up to a whole eHMND (55,384.375 → 55,385 and
23,300.15 → 23,301), and 0.1441 is measurement: his run used 168 gas more across the two curators
(61,968,537 + 26,070,099 = 88,038,636 gas against our 88,038,468; his spends are given to two
decimals). The deployer row is his alone (contracts-v2's deploy is not re-measured
here). Sources: `planning/Reviews/2026-12-13-pre-genesis-engineering.md`, "One deployment and one
library", and his 09:57 note in `planning/Reviews/2026-12-12-pm-to-codex-work-handoff.md`.

None of these totals includes transfers, smoke sends, a separate test-poll deployment, audience
balances, retries, or anything on Humanode mainnet (5234), and margin left unspent is not spent.
Reprice on the actual release, accounts, fee and endpoints, with `--plan` from the candidate build,
before funding: these are local figures, not a funding request. Every account can be funded at the
start; nothing needs moving from the deployer to the curators afterwards. In order:

1. Fund the deployer, and deploy EFS v2 on Testnet 5 (contracts-v2's Humanode runbook).
2. Fund each curator what `--plan` prints for it (its "must hold", or the funding table's figure
   with the margin), then send.

For the live pack, `--plan` prices every step, the poll included, from the pack's own reference.
See the [live poll allowance](#live-poll-allowance).

The run, once funded:

1. **The library steps**: the command above, before the poll contracts' mainnet deploy (2). The library is saved; the poll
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
Then run the chain as Humanode prices it (Shanghai, chain 14853, the fixed 715,000 gwei fee), and
as Testnet 5 finalizes (a block every 2 s, its "finalized" block 2 blocks behind the head):

```bash
anvil --load-state state.json --hardfork shanghai --chain-id 14853 --base-fee 715000000000000 --gas-limit 60000000 --block-time 2 --slots-in-an-epoch 1 --port 8545
```

The seed plans each step only once the one before it is final, so it needs blocks to keep coming
and a "finalized" block that follows the head. Without `--block-time`, anvil mines only when
something is sent, the first save never becomes final, and the run stops after 10 minutes saying it
LANDED but is not final. Without `--slots-in-an-epoch 1`, anvil's finalized block is 64 blocks
behind the head (two 32-slot epochs): about two minutes a step.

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

## When the seed stops

The seed stops rather than guess. Every stop says whether anything was sent. Keep the state
folder: it is the run's record. No stop but the reset one asks for a new `--state`, and the chain
is the final word (below). Messages are abbreviated here:

| It says | What it means | What to do |
|---|---|---|
| `… LANDED (its save is complete), but it is not final after N min` | The save is on chain. The node's "finalized" block has not reached it yet: a stalled finality gadget, or a local chain with no `--block-time` (section 2). Testnet 5 finalizes 2 to 3 blocks (12 to 18 s) behind the head. | Nothing is lost and nothing more was sent. Run the same command again later. It waits for that step to be final before anything else. `--finality-timeout-min` sets the wait (default 10). |
| `this curator's choice is not final` | The head reports the same choice, but the SDK cannot yet confirm that curator's choice at the count chain's finalized block. | Run again later. The seed checks the vote itself, not whether an unrelated later block has finalized. |
| `save … is still IN_FLIGHT (0 of 1 parts). Nothing more was sent. This save can be given up after 2026-12-12 03:41 UTC (its plan's deadline, chain time), once a final block is past it; run again then.` | **Killed after signing.** The last run died with a part signed and perhaps never sent. The SDK can't know whether the transaction is out there, so it waits until the plan's deadline (15 minutes after the block the plan read) has passed at a final block. After that, nothing of the save can ever land. | Wait until the time the tool prints, then run again. Nothing was sent twice: the rerun gives the save up and plans the step again from the chain. |
| `save … is still …. Nothing more was sent. Run again later` | A save is still in flight after 10 minutes, and no deadline was recorded. | Run again later. The run settles that save before anything else. |
| `… refused it as planned 3 times in this run (…). Nothing of it landed.` | Each plan was made on a read the chain had already moved past (a backend behind). The ledger refused it before any of it landed. | Run again later, or with another RPC of the same network. |
| `This node has no block N yet (read twice): it may still be syncing` | The node can't say whether it is on the deployment's chain. | Run again when the node is synced, or with another RPC of the same network. Keep the state folder. |
| `This node answered block N as X, then as Y: it answers inconsistently` | Two reads of the deployment's genesis block disagreed: backends behind a load balancer that disagree. | Run again, or with another RPC of the same network. Keep the state folder. |
| `Couldn't read …` (every try errored) | The node errored on every read. | Run again when the node answers. Keep the state folder. |
| `… records transaction T, and this node answers no receipt for it …, though it is the deployment's chain` | The genesis matches, but this node hasn't seen the run's last transaction. It is behind, or answers wrongly. | Run again in a minute, or with another RPC of the same network. Keep the state folder. |
| `This node's block N is H (read twice), but the deployment document's genesis is block N with hash G` | This is the only answer that means another chain: a reset local chain, or `--rpc` and `--deployment` for different networks. | Check `--rpc` and `--deployment`. On a reset local chain the old state folder records a chain that is gone, so point `--state` at a new folder. Never do this on a live network because of a stop that says anything else. |
| `Stopped before sending anything: … the chain already has this curator's … there, but it is not this step's. On chain: …. This step: ….` | The chain pass found this curator's entry at the step's name, and it is not what the step makes: other bytes, another target or another kind. | A person looks at both facts. The seed never sends a second version over it. Rename or remove the entry on chain (a save in the client), or give the step a new name and id in the pack. Then run again. |
| `This chain has no native read-set guard: describe() … gives capabilities …, capability b0 off` | The chain's execution set has no read-set guard (capability b0), read from the chain at a verified pin. No finished EFS edition ships without it: a deploy's genesis activation has capabilities 0 and its second activation sets 1, so this is an interrupted deploy, not a chain to publish to. The seed stops on it in every mode, `--plan` included; `--without-read-set-guard` no longer overrides it (an old command line with the flag gets this same stop). | Finish the deploy (its second activation) and use its deployment document. |
| `The deployment document and the chain disagree about the read-set guard: the document's activation.capabilities is …, but describe() … gives capabilities …` | The document's expectation contradicts the chain, either way. The SDK can't verify the deployment, so nothing can be planned. Printed at the start, before any step; `--plan` stops too, and `--without-read-set-guard` overrides nothing. | Use the network's current deployment document (the one the chain was deployed with). |
| `Curator X … holds … but needs … (Priced at P gwei a gas: …)` | The funding check failed, at the price it names: the higher of the node's price and the document's fixed fee, read on every run because Humanode's fee is not constant. | Fund the curator. Only the steps still to send are counted. |

**Interrupted saves.** Keep the original pack and progress together. If a step's content changed,
or a curator has an unmatched open save, the seed stops before sending. Restore the matching
progress and pack or review that save before continuing. A journal entry alone cannot authorize a
resend. `--plan` reconciles a copy in memory; a complete but unfinalized step is still outstanding.
An interrupted, unpublished counted poll must still match the original finalized generation
and pinned code before it can resume. If they changed, review the old intent first. A vote
requires the recorded poll revision and author. An unresolved TEST-gate approval or vote
requires operator review; the seed never automatically repeats a started vote.

**The chain is the record.** If `progress.json` is lost, or the journals too, run the same command
again. Before pricing anything, the seed reads the chain; it signs and sends nothing. For each step
the planner says this curator already has, it proves the entry is this step's product:

- a file's first revision holds the step's bytes and was published by this curator;
- an edit's revision is the child of the step's base and holds the edit's bytes;
- a link names the step's target;
- a folder is a folder;
- a tag already has its number;
- an adopt or a vote is already the curator's.

It prints what it proved under `Read from the chain first (nothing sent)`, and the funding check
counts only the steps after that. The run then proves them again, records the chain's ids, and goes
on.

**Backups.** Every run that may send first copies only `progress.json` and the SDK's attempt and
sequence records for curators A and B to
`<state>.backups/<UTC time>/` (folders mode 700, files mode 600) and prints where. Keys never go in
the state folder or backups: a `--key-file` or demo key directory inside either is refused,
including symlink aliases. To see a run as it was, read the copy. To go
back to it, stop any run, move the state folder aside, and copy the backup in its place. Copies are
never pruned: delete old ones by hand once a seed is complete.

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
badge says "Test". After a few seconds of "Reading the theme…", the three panes wear the
Humanode theme (the two votes tie, Humanode and Solarpunk, so the one listed first applies), and
the Wiki's line says the poll chose it. The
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

At Humanode's 715,000 gwei a gas, from the gas references re-recorded on 2026-12-13 for the paired
handoff sdk-v2 eb9f626 with contracts-v2 7ac9150 (every seed writer guarded, `guard: "always"`). A
reference is measured on the kind of chain it prices, and its `measuredOn` says how that chain was
made (the deployment's grade, its release digest, and whether sample files were written first):

- The three Humanode packs price Testnet 5 runs, so they were measured on chains made the way the
  real one will be: contracts-v2's release deployer (`tools/efs-deploy.mjs` at 7ac9150, release
  `e43e11f9…8e07`, Shanghai edition, no sample files) on anvil with Shanghai rules, chain 14853, a
  60,000,000 block gas limit and the fixed 715,000 gwei base fee, one fresh chain per pack
  (`deployment: "local-rehearsal"`, `sampleFiles: false`). Against the references they replace,
  measured on the vendored fixture's chain: `humanode-library` 84,924,532 → 85,101,757 gas
  (+177,225, +0.21%; largest step `catacomb-crawlers` +102,636), `humanode-library-rehearsal`
  100,494,893 → 100,672,274 (+177,381, +0.18%; largest `catacomb-crawlers` +102,660). The same
  steps, transactions (28 and 39) and parts.
- `arcade` is the local demo on the fixture's chain, so it stays measured there (the fixture's
  shanghai build, chain 14853, `deployment: "local-fixture"`, `sampleFiles: true`): re-measured so
  that field is real, 24,472,583 → 24,472,523 gas (−60; largest step 36 gas).

**The references stay on release `e43e11f9…8e07` after the client moved to contracts-v2 93187802, then bf6911ce.**
Testnet 5 still runs that release, and a reference prices the chain it will be used on, so the three
Humanode references are not re-measured until Testnet 5 gets a new release. `arcade` is still the
measurement on the old fixture. The vendored fixture starts only osaka and prague chains, so the
repo has no supported way to make the shanghai chain 14853 it was measured on.

**These references assume a deploy with no sample files.** A deploy that writes them (or anything
else before the seed) shifts steps by whole posting-slot units, about 17,100 gas each, either sign:
here 0.2% of a pack, inside the 25% margin ([why](#live-poll-allowance)).

| Pack | Curator A writes | A with 25% margin | Curator B writes | B with 25% margin | Votes (A, B) |
|---|---|---|---|---|---|
| `humanode-library-rehearsal` | 53,058.9739 eHMND | 66,323.7173 eHMND | 18,640.1037 eHMND | 23,300.1296 eHMND | 89.8949, 77.6684 + 57.0220 + 57.0134 eHMND |
| `humanode-library` | 42,207.7042 eHMND | 52,759.6302 eHMND | 18,640.0522 eHMND | 23,300.0652 eHMND | none |
| `humanode-library-live` (its own reference, below) | 44,307.4354 eHMND | 55,384.2942 eHMND | 18,640.0694 eHMND | 23,300.0867 eHMND | none (people vote from the page) |

So for the rehearsal pack, Curator A spends 53,148.8687 eHMND in all, writes and vote together, and
must hold 53,873.5827 eHMND. Its writes include the front pages and two more polls: the plain poll
(`featured-poll`, 2,100.1288 eHMND) and the wiki poll (`wiki-poll`, 2,022.1888 eHMND). Curator B
votes three times: 77.6684 eHMND in the view poll (the TEST-gate allow and the vote), then 57.0220
and 57.0134 eHMND in the other two (the vote alone: the gate already lets B in, the scope being the same).

### Live poll allowance

**The live pack** extends `humanode-library` and has its own reference,
`tools/seed/content/humanode-library-live/gas-reference.json`, which `--plan` uses by default: every
step, the poll included, so the default subtotal prices the poll file and no curator's line says
"not counting view-poll". A reference whose content digest is not the pack's is refused (exit 2,
nothing sent), whether it is the pack's own, the one of the pack it extends, or one given with
`--gas-reference`.

It was measured on 2026-12-13 with this publisher and sdk-v2 eb9f626 on a chain made the way the
real one will be: contracts-v2's release deployer (`tools/efs-deploy.mjs` at 7ac9150, release
`e43e11f9…8e07`, Shanghai edition, no sample files) on anvil with Shanghai rules, chain 14853, a
60,000,000 block gas limit and the fixed 715,000 gwei base fee, deployer and curators anvil's dev
accounts #5, #1 and #3; the count chain a local stand-in for Humanode mainnet (chain 5234, GatedPoll
and the BiomapperGate over a stub log at the SDK's pins, as `tests/e2e/seed-count-poll.spec.ts`'s
live-pack test sets it up). Its `measuredOn` says so (`deployment: "local-rehearsal"`, the release
digest, `sampleFiles: false`). Content `46d7a501…cdce` (the live pack's digest), 32 steps, 29
transactions (Curator A 15, Curator B 14); the poll file is 2,936,711 gas (gas limit 3,927,713).

**Measured spread against the independent run** (the SDK owner's,
`EFS/shots/core-cut-1213.IiDCzlxA/adoption-AVGeBEMM/run-BeXopM/gas.json`, made the same way): 168
gas less in all, the largest step 36 gas (`projects-readme`).

Why not the fixture chain: the same pack on the vendored fixture's chain (`efs-fixture`, which
registers the Files Types itself and writes a root and four sample files first: 30 admissions
before the pack's first save, against 1) measured 177,405 gas less, with seven library steps apart
by whole units of about 34,200 gas. A unit is two storage slots: the store's posting lists pack
several entries to a slot, so whether an append opens a fresh slot (22,100 gas) or fills an
existing one (5,000) depends on how long each list already is. In `catacomb-crawlers` (102,636 gas
less on the fixture chain) the PostingStore wrote 31 slots on both chains, 13 of them fresh on the
fixture chain and 19 on the release deployer's: six slots, 6 × 17,100 = 102,600 gas; the ledger
(63 of 65 fresh) and the bitmap store (1 of 3) wrote the same on both. The library and rehearsal
references were then re-measured on release-deployer chains too (above); their library steps agree
with this one within 36 gas each.

At 715,000 gwei, as `--plan` prints them (rounded up):

- Curator A: writes **44,307.4354 eHMND**, must hold **45,016.0018 eHMND** (at the poll step).
- Curator B: writes **18,640.0694 eHMND**, must hold **18,867.1004 eHMND**.

**What to send for the live run:** Curator A **55,384.2942 eHMND** and Curator B **23,300.0867
eHMND** (each one's writes with the 25% margin). Before the live pack had a reference of its own,
the default left the poll out (Curator A 42,080.7395 writes, 52,600.9243 with the margin, "not
counting view-poll"). A's writes figure alone is not enough: at the poll step A must hold
45,016.0018. Reprice on the real release, fee and endpoints before funding: a local run's figures
are a guide, not a funding request.

The poll contracts' deployment is not in it (contracts runbook, section 8). For the library alone
(what a real seed sends before the poll), use `--content tools/seed/content/humanode-library`.
