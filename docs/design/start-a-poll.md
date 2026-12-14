# Start a poll

Polls came only from the seed until now. "Start a poll" lets a person start one from the app, in a
folder they can write in, as part of the voting workflow James asked for (2026-12-10): start,
review, one approval, then the poll shows in Governance, where people vote on it.

The poll file is the SDK's, made by `encodePoll` from `@efs/sdk/integrations/biomapper`
(`efs-poll/1`). The client gathers what the person wrote and hands it on. It never encodes the poll,
computes an id or copies a limit (rule 4).

## Where it is

In the Files pane's actions, beside New folder, New text file and Upload a file. Since the toolbar
pass these four actions are one Add menu (see `file-operations.md`).

- **A poll is a new file in this folder** (`<name>.poll.json`, which `polls.ts` lists in
  Governance). Its home is with the other actions that make a file here, through the same review,
  approval and banner.
- **The Files pane always shows.** Governance is hidden when it is empty, so a "Start a poll" there
  would be missing in exactly the folders that need it. The Overview describes a folder and has no
  actions for its contents.
- **It shows only where writes are** (`writesAt`), like the other actions. On a shared IPFS path
  gateway the app is read-only, so the action isn't there.

## The form (`efs-files-poll-start`, `poll-start.ts`)

A dialog of its own, so a long poll has room. Its pure rules live in `poll-start-model.ts`, and
unit tests cover them.

The order (PM 2026-12-12, after James tried a "Hot dogs or hamburgers" poll and the form asked
him for a file and opened on "What it decides"): one plain line saying what a poll is (a question,
its choices, people vote in Governance, one vote per account, changeable), then Question, Choices,
What it decides (only where there is something to decide), Name, Standing poll and Who can vote.

- **Question**: required, and focused when the form opens.
- **Choices**: two or more. **A choice is its words.** The format lets a choice also name a
  revision, its `target` (the SDK's `PollChoice`: "Absent: the choice is its label and nothing
  else"; `parsePoll`, `encodePoll`, `openPoll`, `pollResult` and the vote all take a choice
  without one), so no file is shown or needed. **Each choice is one row** (PM 2026-12-12): its
  words take the width, and at their end three icon buttons, Move up, Move down and Remove
  (`wa-button` small and plain, an `appIcon`, a `wa-tooltip` with the word, and hidden text inside
  the button for its name, "Move up choice 2", since `wa-button` doesn't pass `aria-label` on; each
  at least a 24 px target; its tooltip, like every tooltip in the app, shows only on focus or a real pointer move onto
  its button: `ui/wa/tooltip.ts`). Under the words only, start-aligned, a small "Link a file" ("Link a
  file choice 2") shows the choice's file picker, focused; once linked that line is the picker,
  showing the file's name, and "Remove the file", which hides it again and returns focus to "Link
  a file". Tab goes words, the file line, then the moves. In a narrow dialog (under 16rem of list, as at 320 px)
  the moves drop under the words as one row. A linked file is the choice's `target`: the revision
  the folder shows now (its HEAD, so the choice can't change after people vote), unique in the
  poll (a repeat is refused by name). Picking a file fills in empty words with the file's name,
  which the person can change. A choice with no file is written as `{ label }` alone. Choices are
  added, removed (never below two) and moved up or down; the first can't move up, the last can't
  move down. Focus stays on the moved row, and a polite status line says where the choice went.
  "Link a file" isn't offered in a folder with no files.
- **What it decides** (after the choices, optional, "Nothing" by default): shown only where this
  folder can still put something to a vote. Today that is "This folder's front page"
  (`file-operations.md`, The front-page poll). Where the folder already shows a front-page poll
  (one entry per name: a second would hide behind it, or hide it) or has fewer than two pages, the
  whole group is absent: no disabled choice and no reason line, since nothing else could be chosen.
  The format has no field for what a poll decides: it decides by its name, so a front-page poll is
  the same `efs-poll/1` file saved as `wiki.poll.json` (`polls.ts` `WIKI_POLL`), and the form shows
  that name as a fact instead of the Name field. Its choices are the folder's pages, each with its
  page picker shown and a page required: Markdown files by name (`preview-model.ts`
  `isMarkdown`, the rule the Wiki and the Preview format by), each a revision as it is now, which
  the Wiki reads as VERIFIED text in the wiki page's place. Switching to it clears a choice's file
  that isn't a page (its words stay), and the check refuses a non-page target by name. A look
  poll's choices must be existing `efs-theme/1` theme files that hold the contrast floor, with
  images that resolve from the poll's folder (`themes.md`); the app has no way to write those, so
  "This folder's look" is not offered (and `view` is refused as a name, below).
- **Name** (a plain poll): saved as `<name>.poll.json`, checked by the SDK's `checkName` as typed.
  Until the person types in it, it follows the question: the question without the spaces around it
  and a trailing question mark ("Hot dogs or hamburgers?" is `Hot dogs or hamburgers.poll.json`),
  only when the form would take that name; otherwise it is left empty for the person
  (`nameFromQuestion`). Once they type in Name, the question no longer changes it. `view` is
  refused because `view.poll.json` is a folder's look poll (`themes.md`), which this form doesn't
  start; `wiki` is refused because `wiki.poll.json` is the front-page poll, which is started by
  choosing "This folder's front page" (with pages for choices). Before this, a plain poll named
  `wiki` would have become the folder's front-page poll without saying so.
  `featured` is refused too: `featured.poll.json` is the featured poll (`featured.ts`), a setting
  poll whose choices are the folder's files, which this form doesn't start.
- **Standing poll**: a fact, in plain words, since there's no field: the leading choice is the
  result now (the most votes; with no votes the first listed, except a look poll, which sets
  nothing until someone votes (themes.md); a tie, the earliest listed of those tied, as `polls.ts`
  counts), anyone the gate lets in may vote and change their vote at any time,
  and it never closes. For a front-page poll: "The leading choice applies now: it's this folder's
  front page, shown in the Wiki in the wiki page's place". `efs-poll/1` has no end time or standing
  field, so there is nothing to choose.
- **Who can vote** (the gate): only what the SDK lists for the chain, each under its honest label.
  See the next section.

**Limits come from the format.** Question and label sizes are checked by asking the SDK's
`encodePoll` about a stand-in poll that changes only the field being checked. Its `MAX_QUESTION`
and `MAX_LABEL` aren't exported, so this is how the form learns them without copying them. The
whole draft is then checked the same way. The choice ceiling is the SDK's `MAX_CHOICES`; for a
front-page poll, the folder's page count when that is lower (a page each). Problems show as the person types ("needed" waits for
Review). Review checks every field and moves focus to the first one that needs a change.

The draft is kept while the dialog is closed and opened again for the same place, for example
after cancelling the review to change a word. It is cleared once the poll goes to the review, and
when the realm changes.

## Gates per network (`gateChoices`)

| Network | Gate offered | Where it comes from |
|---|---|---|
| A local test chain whose config names `devTestPoll` | **Test** ("anyone can let anyone vote, so its votes are not people") | The config's counter, gate and scope. The SDK lists the TEST gate by code hash only, with no address, and no counter on a local chain. |
| A local test chain with a local count network whose entry names `devTestPoll` (`pnpm demo:humanode:two-chains`) | **Test**, "Counted on" the count network's label | That count network's counter, gate and scope: the poll file is saved on the files chain, its votes counted on the count chain. Offered beside the files network's own, if it has one. |
| A local test chain without it (plain `pnpm dev`) | none: "no poll counter this app knows" | No poll contracts there. |
| Humanode Testnet 5 (14853) | **Test**, named by the SDK ("BiomapperGate (Testnet 5)") | `KNOWN_COUNTERS` and `KNOWN_GATES` for 14853 (its eligibility gate is labelled TEST). |
| Humanode mainnet (5234) | **Verified humans**, checked on Humanode | `KNOWN_COUNTERS` and `KNOWN_GATES` for 5234. |
| A files chain with a `countNetworks` entry (for example Sepolia counted on Humanode) | The count network's gates, "Counted on" its name | The same lists, for the count network's chain. |
| A chain with a counter but no listed gate | none: "its poll counter has no gate this app knows" | |
| Any other chain (Sepolia alone, say) | none: "no poll counter this app knows" | |

A Biomapper gate's scope is Biomapper's current generation (`currentGeneration` with the gate's own
`log`, read through a count reader when the votes are counted elsewhere, then `scopeOfGeneration`).
It is read when Review is pressed. If it can't be read, or it comes from another log or chain, the
form says so and nothing goes to the review. Only `eligibility` gates with an address are offered.
The mock (`CUSTOM`) entry and address-less entries never are.

## Save

The form hands the folder dialog (`folder-save.ts`) a `poll` ask: the place, the file name, the
bytes from `encodePoll`, and what the review shows. The dialog plans it at once with
`planCreateFile` (`application/json`), the same request as New text file. The review shows "Saves
the poll … in …", what it decides (for a front-page poll), the question, each choice (its words, and the file it stands for when one is linked), who can vote (and where it
is counted), the size, the cost and the approvals. One approval sends it through the save banner.
The listing reads it back, and Governance (`polls.ts`) shows it with its gate's mark; a front-page
poll's leading page then shows in the Wiki.

## Local chains: `devTestPoll`

`efs.config.json` may give a network `devTestPoll: { counter, gate, scope }`, meaning a local chain's
GatedPoll, TestGate and scope. Like `devAccounts` and `devVersionsPage`, it is kept only for a
network whose RPCs are all on this computer, and offered only while every RPC in effect still is
(`devTestPollOf`). A hosted config can never set it. `pnpm demo:humanode` writes it from the seeded
poll's own count, so a new poll uses the same gate and scope the seed let its people through.

A `countNetworks` entry may name its own `devTestPoll`, with the same rule: kept only when its RPCs
are all on this computer, and offered only while every RPC in effect for it still is
(`countDevTestPollOf`), and only while the files network is local too. The two-chain demo writes it
on its count network's entry (the seeded view poll is counted there), so a poll started in the app
is counted on the second chain exactly as the seeded ones are: the file is saved on the files chain
(one approval there), its `count` names the count chain, and a vote asks the wallet to switch, as
for a seeded poll. The form says "Counted on" the count network's label (the config's, never a
literal). The shape is the count network's own entry, not a `devTestPoll` keyed by network on the
files network: each entry then describes the chain it is about, and the local-only rule reads that
chain's own RPCs.

## Tests

- Unit: `poll-start-model.test.ts` covers gates per network (local with and without `devTestPoll`,
  a local count network's alone and beside the files network's, none off a local chain,
  5234 Verified humans, 14853 Test, a count network, Sepolia none, a counter with no gate), every
  field's check (found by asking the SDK), the poll a draft makes (a text-only choice written as
  its label alone, read back by `parsePoll`; a file linked to one choice only), the Name filled
  from the question and its refusals, choice files, the ceiling and moves. `model.test.ts` covers
  `devTestPoll` kept or dropped.
- e2e: `start-poll.spec.ts` (live in Chromium, plus replay once its transcript `client-start-poll`
  is recorded). On a local RPC with `devTestPoll`, from `chain.testPollGate()`, which deploys the
  poll contracts and lets anvil #6 in at TEST_SCOPE. It covers: the form's order, checks and focus,
  the absent "What it decides" group, the single TEST gate; a text-only poll by keyboard (Name from
  the question), its review naming no file, one send, Governance showing it with no links, a vote
  and a changed vote; a second poll with a file linked to one choice only (a name the question
  can't make left empty, a repeated file refused, Remove the file, remove, move up by keyboard);
  then the front-page poll.
- e2e: `count-chain-start-poll.spec.ts` (live only, Chromium): two local chains, the count network
  naming `devTestPoll`; a dev account starts a poll ("Counted on" the count network's label), saves
  it on the files chain, sees it in Governance counted there, and votes on the count chain (the
  wallet switches there; a save switches it back).

## Gaps in the SDK (reported)

- No address for the TEST gate and no local counter in `KNOWN_GATES` / `KNOWN_COUNTERS`, hence the
  config field. Today those CREATE2 addresses live only in this repo's seed tools.
- `MAX_QUESTION` / `MAX_LABEL` aren't exported, and there is no structured "check this poll"
  (which field, which limit), hence the stand-in probes.
- No "poll count for this gate" helper (the scope rule: a fixed scope or the current generation).
- No check, before publishing, that a gate's or counter's code matches what the SDK pins. The seed
  checks it with viem. The client relies on the SDK's read path refusing an unknown gate when the
  poll opens.
- No helper to let an account through the TEST gate, so a new TEST poll can be voted on only by
  accounts already let in at its scope.
