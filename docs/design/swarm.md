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
| Settings | "Swarm (Bee) gateways" per network, like IPFS and Arweave: no default (D14), user-editable, in export and import, and `swarmGateways` in `efs.config.json` | no |
| Reading | a `bzz://<ref>/` file opens through those gateways and is verified against its record; with none set, the Preview names Swarm's public read gateways (bzz.limo, the Swarm Foundation's) and saves them only on a press, saying they see your IP address and which file you read | yes: `gateways.swarm`, verified `bzz://` reads |
| Upload (D13) | "Upload to Swarm" in the "store it elsewhere and link it" step, through a Bee endpoint the person chooses; public and unencrypted, said before sending; fetched back and verified before the EFS record is offered | yes: the upload helper |
| Hosting | the app itself served from a Bee path gateway (`/bzz/<ref>/`) runs read-only; the publish step is `hosting-swarm.md` | no |

## Rules

- **Opt-in, never silent.** No Swarm gateway or upload endpoint ships switched on. Public gateways
  are named when a Swarm file needs one and saved only when the person presses; the Swarm
  Foundation's free upload gateway is a choice labelled as a trial, never prefilled.
- **Verified, or not shown.** Bytes from any gateway are checked against the record's length and
  SHA-256 before they're shown or offered. A Swarm reference is 64 hex whether it names fixed
  content or a feed that its owner can repoint, so the address is never the proof: when a gateway
  serves other bytes, the Preview says they don't match the published fingerprint and that the
  address may now serve something else, and shows nothing.
- **What an address can't be.** The SDK's `checkLocator` refuses a 128-hex (encrypted) reference,
  which carries its own decryption key and must never go into a public, permanent record, and an
  ENS or other non-hex name. Feeds can't be told apart by their address; the fingerprint keeps
  them honest.
- **An upload is not storage.** "Uploaded" is never said as "stored": only a verified read back
  through the person's Swarm gateways fills in the address. If the only gateway is the endpoint
  that took the upload, the review says it was checked only through the same server. After
  verifying, the dialog shows the `bzz://` address and the expected SHA-256 together, to copy for
  the person's own records.
- **Retention is said, or "unknown".** With the person's own Bee node and postage batch, the dialog
  shows the batch's remaining time as an estimate. Anywhere else (a public or sponsored gateway)
  it's "unknown: the operator decides how long it's kept".
- **No secrets in a static app.** No wallet for postage, no purchase, no Bee API token. A postage
  batch id (public, on-chain) may be given for the person's own node.

## Not doing

Buying or renewing postage (Beeport, x402 services); Bee API tokens; encrypted references; ENS or
feed names for files; probing for a local Bee node; uploading to several endpoints at once;
uploads larger than the SDK's fetch cap; deriving a subdomain copy for a Swarm-hosted app.
