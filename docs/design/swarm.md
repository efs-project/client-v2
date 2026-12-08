# Swarm in the client

James, 2026-12-01: "Get EFS v2 ready for Swarm as it's Ethereum aligned and I want it to be a first
class citizen." The research and its cautions are in planning's
`Reviews/2026-12-01-swarm-as-an-efs-carrier.md`. Above all: **a free sponsored gateway is good for
a trial, not a silent default for people's only copy**, and public doesn't mean private.

Swarm is a *carrier*: one more place a file's bytes can live, next to IPFS, Arweave and the web.
The client treats carriers alike (PM, 2026-12-01: "a new carrier needs no client rewrite"): one
table (`platform/settings/carriers.ts`) names each carrier's address scheme, its gateway list in
Settings, and its public gateways; the Preview, the gateway offer, Settings and the reader session
all go through it. The EFS record keeps one fingerprint (length and SHA-256) whatever carries the
bytes, so a publisher can use several carriers at once and a reader trusts none of them.

## What the client does

| Part | What it does | Needs the SDK |
|---|---|---|
| Settings | "Swarm gateways" per network, like IPFS and Arweave: the client's defaults when the config names none (the Swarm Foundation, then bzz.limo; reads.md, Default public gateways; supersedes D14 for reads), user-editable, in export and import, and `swarmGateways` in `efs.config.json`. And "Swarm uploads": the person's own Bee node (URL, and a postage batch if it needs one), never set by the operator, no default; the Swarm Foundation's trial service is named there, never selected | no |
| Reading | a `bzz://<ref>/` file opens through those gateways and is verified against its record; with none in effect (a config's or the person's `[]`), the Preview names Swarm's public read gateways (the Swarm Foundation, bzz.limo) and saves them only on a press, saying they see your IP address and which file you read | yes: `gateways.swarm`, verified `bzz://` reads |
| Upload (D13) | "Upload to Swarm" in the "store it elsewhere and link it" step, through the person's own Bee node (from Settings → Swarm uploads, or typed and saved there before the first request) or the trial service (chosen each time); public and unencrypted, said before sending; read back and verified before the EFS record is offered | yes: the upload helper |
| Linking a pasted address | read back before it's linked: a carrier address through the person's gateways, a web address from that site alone (`allowOrigins`), a private or local web address never (refused at the address step, before Review, by the SDK's `isPrivateHost` on the host as fetch parses it, so `https://127.1/` counts). "Link it without checking" only where the check couldn't run (no gateway for that carrier, or nothing answered yet), and the review then says it wasn't read back | yes: `LOCATION_UNVERIFIED`, `allowOrigins` |
| Hosting | the app itself served from a Bee path gateway (`/bzz/<ref>/`) runs read-only; the publish step is `hosting-swarm.md` | no |

## Rules

- **Opt-in, never silent.** No Swarm gateway or upload endpoint ships switched on. Public gateways
  are named when a Swarm file needs one and saved only when the person presses; the Swarm
  Foundation's free upload service is a choice labelled as a trial, never prefilled, never saved as
  the person's node (Settings and the dialog's own-node field refuse its address, and an imported
  or stored settings record that names it is read without it: the drop is noted in the read's
  issues, like any dropped field, though the import doesn't show those yet), and never sent
  a postage batch. Choosing it names the host and says what goes
  there (the file's bytes) and what it sees (the person's IP address) before anything is sent.
- **Every request goes to an endpoint Settings shows** (AGENTS.md). A Bee node typed in the upload
  dialog is saved to Settings → Swarm uploads before the first request to it, and the dialog says
  "Saved to Settings → Swarm uploads" (PM, 2026-12-01). Nothing is asked of any node until the
  person presses: no lookup as they type, and none on opening the step.
- **Verified, or not shown.** Bytes from any gateway are checked against the record's length and
  SHA-256 before they're shown or offered. A Swarm reference is 64 hex whether it names fixed
  content or a feed that its owner can repoint, so the address is never the proof: when a gateway
  serves other bytes, the Preview says they don't match the published fingerprint and that the
  address may now serve something else, and shows nothing.
- **What an address can't be.** The SDK's `checkLocator` refuses a 128-hex (encrypted) reference,
  which carries its own decryption key and must never go into a public, permanent record, and an
  ENS or other non-hex name; likewise an IPNS key in CID form (`ipfs://k51…`), which its owner can
  repoint (the contracts' `locators.json` rules, sdk-v2 8a7bf76). Feeds can't be told apart by their address; the fingerprint keeps
  them honest.
- **An upload is not storage.** "Uploaded" is never said as "stored": only a verified read back
  through the person's Swarm gateways offers the record, and there's no way past that read for a
  file uploaded here. If the only gateway is the node that took the upload (every name for this
  computer counts as one machine), the review says it was checked only through the same server.
  With no Swarm gateway, the dialog offers to add that node as one ("Add {host} to your Swarm
  gateways", saying it will then see the person's IP address and which Swarm files they read) or
  public gateways. After verifying, the dialog shows the `bzz://` address and the expected SHA-256
  together, in read-only fields, to copy for the person's own records. Closing says the node keeps
  the file ("Closing doesn't remove it"), and an upload stopped part-way says it may have arrived.
- **Retention is said, or "unknown".** Only a Bee node on this computer is asked, when the person
  presses "Check how long it's kept", and its answer is shown as an estimate at today's price; a
  batch it says can't be used now stops the upload. Any other server could claim any lifetime, so
  elsewhere it's "unknown: whoever runs that node decides".
- **Feeds can't always be seen.** The SDK refuses a read whose gateway marks it as a feed
  (`MUTABLE`, best effort: it needs the Bee to send `Swarm-Feed-Index`), but a gateway that doesn't
  expose that header (CORS) can't be told apart: the fingerprint still keeps
  the bytes honest, and a feed repointed later reads as different bytes, never as this file.
- **No secrets in a static app.** No wallet for postage, no purchase, no Bee API token. A postage
  batch id (public, on-chain) may be given for the person's own node.

## Not doing

Buying or renewing postage (Beeport, x402 services); Bee API tokens; encrypted references; ENS or
feed names for files; probing for a local Bee node; uploading to several endpoints at once;
uploads larger than the SDK's fetch cap; deriving a subdomain copy for a Swarm-hosted app.
