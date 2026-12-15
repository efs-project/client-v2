# Humanode library cleanup: sources (not seeded)

The fourteen files here are new versions of the cards and guides in `../humanode-library/`,
written by the project's PM on 2026-12-14 and copied byte for byte. They restate what the old
cards said, and `../humanode-library/SOURCES.md` lists where each claim comes from. Dropped on
purpose: by-lines, "our own description", hedges and warnings that said nothing about the project.

Status as in the library's SOURCES.md: **Read** means the page or file says it.

## New statements

| File | Claim | Source | Status |
|---|---|---|---|
| `botkiller.md`, `readme-a.md` | BotKiller is a "bot-hunting" arcade game | <https://blog.humanode.io/meet-botk-a-memecoin-with-a-bot-hunting-browser-game-on-humanode/> (2026-08-02), already listed for `botkiller.md` in the library's SOURCES.md | Read |
| `biomapper.md` | "The polls in this library use it: one verified person, one vote" | The live pack, `../humanode-library-live/seed.json`: its view poll's `gate` is `biomapper`, counted on Humanode mainnet (`countedOn: 5234`) | Our own project |
| `verify-on-testnet5.md` | "The polls here count mainnet verifications, and a vote is a mainnet transaction paid in HMND" | The same poll step (Biomapper gate, counted on 5234); the client's own vote review, `apps/web/src/ui/messages/en.json` `files.poll.review.humanode`: "Humanode mainnet (5234) charges real funds, not Testnet 5 tokens." | Our own project |
