# Humanode community library: sources (not seeded)

All checks on **2026-12-08**, read-only: HTTP fetches of public pages, the docs' own source files
on GitHub, and the published JS of two web apps. No wallet connected, no faucet request, no
swap, no biomapping. Nothing was sent to any network.

Status: **Read** means the page or file says it. **Dossier** means the local Humanode review
(`planning/Reviews/2026-12-05-humanode/`, observed 2026-12-05). **Unverified** means it is not
in any card.

## Curator A: Humanode projects

| File | Claim | Source | Status |
|---|---|---|---|
| `readme-a.md` | — (framing only) | — | — |
| `botkiller.md`, `botkiller-corrected.md` | Copied byte for byte from client-v2 `origin/main` 4e1a6ae, `tools/seed/content/arcade/`. Browser game, on-chain leaderboard on Humanode | <https://botkiller.club/>; <https://blog.humanode.io/meet-botk-a-memecoin-with-a-bot-hunting-browser-game-on-humanode/> (2026-08-02) | Read |
| | Scores are wallet-authenticated and self-reported | The game's own client, <https://botkiller.club/assets/index-CRXWTtyf.js>, still says: "This self-reported ranking is separate from saved character progress." The blog says the leaderboard is "wallet authenticated". Leaderboard contract read: dossier `sources.md` | Read (re-checked today) + dossier |
| `biomapper.md` | Links one person to one EVM address per generation; face scan, then one transaction; checkable on Humanode and, if the user bridges it, on other chains | <https://docs.biomapper.hmnd.app/about/>, <https://docs.biomapper.hmnd.app/user-flow/>, <https://docs.biomapper.hmnd.app/generations/>, <https://docs.biomapper.hmnd.app/bridging/>; app <https://mainnet.biomapper.hmnd.app/> (HTTP 200) | Read |
| `botbasher.md` | Bot for Discord (role) and Telegram (group or channel) that admits only people who passed a biometric uniqueness check | <https://botbasher.humanode.io/>; <https://gitbook.humanode.io/botbasher/telegram/all/about>; guide <https://gitbook.humanode.io/botbasher> | Read |
| `vortex.md` | Governance: chamber votes, approved proposals become Formation projects, milestones voted again; runs as a web app described as an off-chain simulation | <https://gitbook.humanode.io/vortex-1.0> (Basis, Voting/Delegation/Quorum, Formation pages); <https://github.com/humanode-network/vortex-simulator-web> (About: "Off-chain simulation of all Vortex processes for research and community education"); <https://blog.humanode.io/whats-happening-in-egalitarian-humanode-dao-vortex/> (2026-09-28); app <https://vortex-simulator.humanode.io/> (HTTP 200) | Read |
| `catacomb-crawlers.md` | Mobile action roguelike, iPhone, iPad and Android | <https://catacombcrawlers.com/>; App Store <https://apps.apple.com/us/app/catacomb-crawlers/id6502052776> and Google Play (both resolve) | Read |
| | Listed under Gaming in Humanode's ecosystem directory | <https://ecosystem.humanode.io/>: the page is a JS app, so this was read from its bundle (`/static/js/index.b92286b2.js`: name "Catacomb Crawlers", categories `["gaming"]`, link catacombcrawlers.com). The publisher's own site does not mention Humanode | Read (bundle); **open the page in a browser to confirm** |
| `launcher.md` | App that installs and manages the node; for people who don't use a terminal; validators need an active Bioauth authentication | <https://gitbook.humanode.io/docs/launcher/about>, <https://gitbook.humanode.io/docs/overview>, <https://gitbook.humanode.io/docs/validators/about>; download <https://launcher.humanode.io/> (official redirect from link.humanode.io/get-latest-launcher) | Read |
| `safe.md` | Safe multisig is on Humanode, announced 2026-11-24; Caza Safe is a third-party UI; Humanode's own app to follow | <https://blog.humanode.io/safe-is-live-on-humanode/> (published 2026-11-24T15:12Z); <https://safe.caza.la/> (HTTP 200). Dossier: Safe v1.5.0 code matched upstream on mainnet | Read + dossier. The post does not name the network, so the card says only "on Humanode" |

## Curator B: Getting started on Humanode

| File | Claim | Source | Status |
|---|---|---|---|
| `readme-b.md` | — (framing only) | — | — |
| `what-this-library-is.md` | How EFS works here: own folders, links not copies, versions and adoption, any copy of the site reads the chain | This pack's own `seed.json` and the efs-seed/1 format (client-v2 `tools/seed/content.ts`); EFS v2 design | Our own project; no Humanode claim |
| `get-test-hmnd.md` | Faucet bot link and `/gettokens` command; "transaction ... submitted" status message | <https://gitbook.humanode.io/docs/tools-and-services/testnet-faucets>; bot link from <https://gitbook.humanode.io/docs/chains> and <https://docs.biomapper.hmnd.app/get-ehmnd/testnet/> | Read |
| | Native-to-EVM swap: native wallet (Polkadot.js or Talisman) plus EVM wallet; costs only the transaction fee; HMND becomes eHMND on the EVM side | <https://gitbook.humanode.io/docs/tools-and-services/evm-playground>, <https://gitbook.humanode.io/docs/evm/hmnd-ehmnd-swap>, <https://docs.biomapper.hmnd.app/get-ehmnd/mainnet/> (mainnet steps). Testnet 5 swap URL (as given in the brief) returns HTTP 200; Humanode's ecosystem site links the same playground host for Testnet 5 | Read. **The swap page itself was not used** |
| | Chain ID 14853, RPC URL | <https://gitbook.humanode.io/docs/chains> | Read |
| `what-biomapper-proves.md` | What a mapping shows (one address per person per generation); no documents; camera video stays on the device; generations reset all mappings, old ones stay on record; other chains only if the user carries it | <https://docs.biomapper.hmnd.app/about/>, <https://docs.biomapper.hmnd.app/generations/>, <https://docs.biomapper.hmnd.app/bridging/> | Read |
| `verify-on-testnet5.md` | Dashboard, terms and age, face scan and liveness check, sign, `proveUniqueness` transaction, then bridging from the dashboard; transaction pays Biomapper's price plus fees | <https://docs.biomapper.hmnd.app/user-flow/>; price: <https://docs.biomapper.hmnd.app/get-ehmnd/mainnet/> ("Biomapping price and network fees") and the generations page; app <https://testnet5.biomapper.hmnd.app/> (HTTP 200) | Read. **The app's screens were not seen** (client-side app) |
| `governance.md` | Governors are Human Nodes (validators); proposal pool, then chamber vote with quorum and about two-thirds approval; authors can't vote on their own proposals; Formation teams, milestones voted before funds are released; joining by application, membership only on acceptance; delegation within a chamber; off-chain simulator | <https://gitbook.humanode.io/vortex-1.0/basis-of-vortex>, <https://gitbook.humanode.io/vortex-1.0/voting-delegation-and-quorum>, <https://gitbook.humanode.io/vortex-1.0/formation>; <https://blog.humanode.io/vortex-dev-log-21-a-fair-chance-to-govern/> (2026-09-30); <https://blog.humanode.io/whats-happening-in-egalitarian-humanode-dao-vortex/> (2026-09-28); <https://github.com/humanode-network/vortex-simulator-web> | Read. Quorum and delegation come from the design paper; the guide says today's rules may differ |

## Themes (`themes/` in Humanode projects)

Three themes for the library's view poll, written by hand for this pack: Cypherpunk, Humanode and
Solarpunk. Each is a theme file (`<name>.theme.json`, efs-theme/1, the client's
`docs/design/themes.md`): Web Awesome tokens in a light and a dark set, and a backdrop of
gradients. Humanode's dark backdrop also names one EFS image, `starfield.svg`, made for this pack
(generated dots, no text, fonts, scripts, links or embedded images). No logos. The prism colours
(#F2A65A, #E0527A, #7B4BD6) are this pack's own; every text and indicator colour holds the client's
floor (4.5:1 text, 3:1 indicators) against every surface, in both sets.

## Left out

- **Agentlink** (listed as a Humanode core project, AI): <https://agentlink.id/> failed TLS
  certificate verification on 2026-12-08, so its own description could not be read. Unverified.
- **Episteme** (directory: prediction markets): <https://www.episteme.ac/> returned 404.
- **Biostaker**, the bridge, BotKiller's token, exchanges: staking and token products; left out
  to keep clear of token-value topics.
- **Storacha** (directory lists it under "OAuth 2"): the link to Humanode was not verified.
- Faucet: **how much it gives, and whether it pays a native or an EVM address, is not stated**
  in the docs, so the guide covers both cases.
- Testnet 5 currency symbol: the guides (as revised by humanode-library-cleanup) say test HMND,
  called eHMND on the EVM side, as the native-to-EVM swap page cited above says (HMND becomes
  eHMND on the EVM side). An earlier version gave no symbol because sources seemed to disagree.
- Biomapper's "under $1" fee, accuracy rates and bounty figure (about page): price and
  marketing claims, not used.
- Testnet 5 biomapping cost: on-chain reads on 2026-12-08 (`BIOMAPPER-VOTE.md`, outside the
  dossier) found 1.337 eHMND paid to the contract plus about 242,400 gas, about 173 eHMND in
  all. Not in the card; add it only if you want a figure.
