# Hosting the client on Swarm

The built app is static: one `index.html`, relative URLs throughout, a meta CSP, and hash routes
(`#<head>/…`). That's all a Swarm collection needs. This page is the publish step. Nothing in
this repository publishes anything: putting the app on Swarm, and pointing a name at it, is a
person's act with their own Bee node or upload service.

## What a Swarm-hosted copy can do

A Bee path gateway (`https://<gateway>/bzz/<ref>/`) serves every collection from one origin, so
any other site on that gateway shares this app's storage. There the app runs **read-only**, as on
an IPFS path gateway (`platform/hosting.ts`; `shell.md` "Hosting profiles"):

- settings last for the tab: nothing is written to IndexedDB or localStorage;
- no save journal is opened and no wallet is touched; Connect and Edit say why;
- saving points to the operator's isolated copy, `delivery.isolatedCopy` in `efs.config.json`.
  Swarm has no subdomain form a link could stand behind, so with none configured the notice says
  to open the app from its own address.

Reading works fully: files, folders, tags and verified previews, through the RPCs and gateways in
the site's `efs.config.json` (shipped inside the collection) and the person's own settings.

`tests/e2e/shared-gateway.spec.ts` serves the built app under `/bzz/<64 hex>/` and checks that it
boots, every asset loads relatively, and the read-only mode holds.

## Publish

1. **Build** from a clean checkout: `pnpm install --frozen-lockfile && pnpm build`. The output is
   `apps/web/dist/`. `pnpm build:repro` shows the build is byte-reproducible; its
   `dist-evidence/release-id.txt` names this exact build.
2. **Configure** `apps/web/dist/efs.config.json` for the networks the copy serves (RPCs the
   operator stands behind, any gateways, and `delivery.isolatedCopy` if there is a writable copy
   elsewhere; `pnpm site:bake` writes it with `--isolated-copy <url>`, and `delivery.stableOrigin`
   with `--stable-origin <origin>`). A network with no gateway list gets the client's default public gateways for
   reads (`docs/design/reads.md`, Default public gateways); `[]` means none.
3. **Upload as a collection** with `index.html` as the index document, to a Bee node with a postage
   batch you control (or a service you trust to keep it):
   - with swarm-cli: `swarm-cli upload apps/web/dist --index-document index.html`;
   - or the Bee API directly: a tar of `dist/` posted to `/bzz` with the headers
     `swarm-collection: true`, `swarm-index-document: index.html` and
     `swarm-postage-batch-id: <batch>`.

   The upload answers with a 64-hex reference. An upload acknowledgement isn't retrieval: the
   batch's lifetime decides how long the chunks are kept (see the research note's "Rent, not
   permanence").
4. **Read it back and check every byte** before telling anyone the address, through a gateway
   other than the one you uploaded to where you can:

   ```bash
   REF=<64 hex reference>
   GW=https://bzz.limo
   cd apps/web/dist && find . -type f | sed 's|^\./||' | while read -r f; do
     want=$(shasum -a 256 "$f" | cut -d' ' -f1)
     got=$(curl -fsS "$GW/bzz/$REF/$f" | shasum -a 256 | cut -d' ' -f1)
     [ "$want" = "$got" ] && echo "ok   $f" || echo "DIFF $f"
   done
   ```

   Then open `$GW/bzz/$REF/` in a browser: it should boot and say saving is off on this copy.
5. **Name it (optional).** An ENS name's contenthash can point at the collection with the
   `swarm-ns` namespace (`0xe4`, ENSIP-7), or at a feed manifest that you update for each release.
   Try a separate test name first; a contenthash holds one pointer, not a list of fallbacks. A
   feed serves whatever its owner signs next, so for a release the independent check is step 4's
   digests (and `release-id.txt`), never the reference alone.

## Not covered here

- Buying or renewing postage, and Beeport or paid upload services: the operator's choice.
- A Swarm-served copy that can save: that needs its own origin (a custom domain in front of a
  Bee node), which is ordinary static hosting again.
