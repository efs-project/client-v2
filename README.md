# EFS web client (v2)

The web client for EFS v2: a static web app for browsing and publishing files on EFS. It reads without a wallet or a server, and publishes through your own wallet.

## What EFS is

EFS, the Ethereum File System, is a shared file system and a way for people and smart contracts to publish and connect data. Two people can each publish a different `guide.md` in `/ethereum/` without overwriting each other. You choose whose entries to see. Apps can follow links between files, tags and other records to build different views of the same data.

You can check a file's contents against a fingerprint recorded on-chain, even when the file itself is stored elsewhere.

## Status

**Status, December 2026:** [Browse the public demo](https://humanode.efs.eth.limo/) without a wallet. The EFS v2 file system runs on Humanode Testnet 5. The demo's community votes run separately on Humanode mainnet and cost real network fees. EFS v2 is experimental and unaudited. Contracts, identifiers and APIs can change, and testnet data may be reset.

This repo is the File Browser. Without a wallet you can browse folders, tags and addresses, and open text, Markdown, images, audio, video, PDFs and HTML files. The file pane shows a check mark when a file's contents match its published fingerprint. Connect a wallet to create, upload, edit, rename, move, remove and restore your own files, tag them, start polls, vote and comment.

## Try it

**Online:** the public demo at https://humanode.efs.eth.limo/ runs a published build of this client. `main` moves ahead of it.

**On your machine:** you need Node 24, pnpm 12.6.0 (install it with npm: corepack 0.34 can't launch pnpm 12) and Foundry's `anvil` 1.8.3. `pnpm demo` starts a fresh local chain and the app, fills the chain with a small demo, and prints the app's address and links into it.

```sh
pnpm install --frozen-lockfile
pnpm demo
```

Then, in the app:

1. Open Guides/. Its README shows in the Wiki pane. Open `getting-started.txt`: it opens beside the list. The green check means its contents matched their published fingerprint.
2. Click Connect and pick Satoshi Nakamoto under **EFS dev accounts**. No wallet or keys are needed: the local chain signs for these personas, and they exist only there.
3. In Notes/, choose Add → New text file. Name it, write a line, then Review and save, and Send: one approval. It reads "Saved · confirming", then "Saved" about a minute later.
4. Open `todo.txt`, choose Tag in its details, and type `My Notes`. It is saved as `/my_notes`. Open the tag from the notice: `todo.txt` is "tagged by you".
5. Open the tag `photos/sunsets` (a link the demo prints), then its Tagged tab, then Unfiltered. Wei Dai's stray tag shows as "1 of 2 say it applies".

The longer walk, persona by persona, is [docs/tour.md](docs/tour.md). `pnpm dev` is the same as `pnpm demo` without the demo data. `pnpm dev:stop` stops either.

### More you can try locally

- **PDFs:** upload a PDF and open it. Desktop browsers show it in their own viewer; elsewhere, and on touch screens, pdf.js draws it in a sealed frame.
- **HTML files:** an HTML file opens in the file pane and runs in a sealed frame, apart from the app. `pnpm demo:games` adds two to /games/: Snake, and a probe that shows what a page in that frame can and can't reach.
- **Video links:** Add → Add a video link saves a YouTube address as a file. The file pane shows a card that loads nothing from YouTube until you ask. Start the app with `--video-frame youtube-nocookie` to play it there in YouTube's privacy-enhanced player. Without it, the card's "Open on YouTube" link opens the video in a new tab.
- **Polls, themes and comments:** a folder's Governance tab lists its polls. A poll can choose the folder's look (a theme), its front page, or what is listed first, and each poll has a Discussion of one-line comments. `pnpm demo:humanode` seeds a library with three polls, their votes and comments. Every persona there can vote, and a new winner changes the look.
- **Large saves in parts:** a save too large for one transaction goes out in parts. The review says how many approvals it needs, and a save stopped partway can be continued.

## What is in this repo

```text
apps/web/          the app (the only thing that ships)
  src/boot/        startup and routing
  src/shell/       the page frame, settings, wallet, saves
  src/apps/files/  the File Browser
  src/session/     reader.ts: the one place the client creates an EFS SDK instance
  public/          static files, including efs.config.json (the networks to use)
tools/             build checks, the local dev chain and demos, static serving, site baking
tests/e2e/         Playwright tests against the built app
vendor/            the EFS SDK's packed release (no public release yet; see vendor/README.md)
docs/              design notes (see Docs, below)
```

**Build on it.** The client talks to EFS only through the SDK. [`apps/web/src/session/reader.ts`](apps/web/src/session/reader.ts) shows how it sets up the SDK from a network's endpoints, and [`apps/web/src/apps/registry.ts`](apps/web/src/apps/registry.ts) is where apps plug into the shell (the File Browser is the first; the contract is [`apps/web/src/shell/apps.ts`](apps/web/src/shell/apps.ts)).

## The other repos

| Repo | What it is |
|---|---|
| [contracts-v2](https://github.com/efs-project/contracts-v2) | The contracts and the data model |
| [sdk-v2](https://github.com/efs-project/sdk-v2) | The SDK: TypeScript for apps, Solidity for contracts |
| [client-v2](https://github.com/efs-project/client-v2) | The web client |
| [planning](https://github.com/efs-project/planning) | Designs, decisions and the work board |
| [content](https://github.com/efs-project/content) | Sample content |

The older `contracts`, `sdk` and `client` repos are EFS v1, kept for reference.

## Build and test

```sh
pnpm install --frozen-lockfile
pnpm bootstrap           # Playwright's browsers
pnpm check
pnpm build
pnpm test:e2e
pnpm preview:static      # serve the built files
```

[AGENTS.md](AGENTS.md) lists every command and the contribution rules.

**Browser support:** Chrome/Edge 120+, Firefox 124+, Safari 17.4+ (including iOS). Older browsers get a short "unsupported browser" message instead of a broken page. Details: [docs/web-platform/feature-policy.md](docs/web-platform/feature-policy.md).

**Hosting:** `apps/web/dist` is plain static files with relative URLs. It works from any static host, under any path prefix, including IPFS gateways, with no server-side code. Each build includes `release.json` (SHA-256 of every shipped file) and `THIRD_PARTY_LICENSES.txt`. To point a deployment at a network, replace `efs.config.json` beside `index.html` (format `efs-config/1`, see [`apps/web/src/platform/settings/model.ts`](apps/web/src/platform/settings/model.ts)). People can then reorder, turn off or add their own RPC endpoints and gateways in Settings.

## Docs

Current: these describe the client as it works today.

- [docs/tour.md](docs/tour.md): the demo tour.
- [docs/design/shell.md](docs/design/shell.md): the page frame, settings, hosting, network configuration and the page's security policy.
- [docs/design/writes.md](docs/design/writes.md): connecting a wallet, review, saving.
- [docs/design/file-operations.md](docs/design/file-operations.md): the listing and file actions.
- [docs/design/tags.md](docs/design/tags.md), [docs/design/links.md](docs/design/links.md) and [docs/design/lens-editor.md](docs/design/lens-editor.md): tags, link forms, and the control for whose view you see.
- [docs/design/untrusted-previews.md](docs/design/untrusted-previews.md), [docs/design/pdf-worker-drawing.md](docs/design/pdf-worker-drawing.md) (being built), [docs/design/game-player.md](docs/design/game-player.md) and [docs/design/video-links.md](docs/design/video-links.md): PDF, HTML and video in the file pane.
- [docs/design/start-a-poll.md](docs/design/start-a-poll.md) and [docs/design/themes.md](docs/design/themes.md): polls and folder themes.
- [docs/design/swarm.md](docs/design/swarm.md) and [docs/design/hosting-swarm.md](docs/design/hosting-swarm.md): Swarm as a place for files, and hosting the client there.
- [docs/design/humanode-rehearsal.md](docs/design/humanode-rehearsal.md): `pnpm demo:humanode`, step by step.
- [docs/web-platform/feature-policy.md](docs/web-platform/feature-policy.md): every web feature the client uses.

History: kept for the record, not a guide to today's code.

- [docs/architecture.md](docs/architecture.md): the first structure. Its layout and rules still hold; its table of later work is out of date.
- [docs/design/reads.md](docs/design/reads.md): the first design of verified reads. The file pane has grown since.
- [docs/design/offline-brief.md](docs/design/offline-brief.md) and [docs/design/readme-markdown-options.md](docs/design/readme-markdown-options.md): decision briefs.
- [docs/v1-parity.md](docs/v1-parity.md): a comparison with the v1 client from early December.
- [docs/adr/](docs/adr/): decision records.

## Community, security, license

**Community:** [X (@efs_project)](https://x.com/efs_project) · [Discord](https://discord.gg/yREVdeC5U5) · [GitHub (efs-project)](https://github.com/efs-project)

**Security:** report a vulnerability privately with the "Report a vulnerability" button on this repo's Security tab. Don't open a public issue. See [SECURITY.md](SECURITY.md).

**License:** EFS's original software is [MIT](LICENSE). That license covers the software, not content read or published through EFS. Third-party components keep their own licenses, listed in each build's `THIRD_PARTY_LICENSES.txt`.
