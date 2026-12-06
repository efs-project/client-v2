// `pnpm demo:arcade`: the HumanodeCon rehearsal dataset on this worktree's fresh dev chain
// (planning Brainstorms/2026-12-05-humanodecon-integration-ideas.md, "Kill the Frontend"). Local
// only: it never touches a public chain. Seeding Humanode Testnet 5 waits for James's yes.
// Everything is written through the SDK's own planners (planCreateFolder, planCreateFile,
// planLinkEntries, planEditFile, planTag), sent by anvil's unlocked accounts exactly as a wallet
// would send them; nothing here builds an action or computes an id.
//
// Who: two editors on anvil's unlocked accounts #1 and #3, named only by the names given
// (`--editor-a`, `--editor-b`; default "Editor A" and "Editor B"). In this mode the dev wallet
// lists those two accounts under those names, never their usual personas: content shown at the
// demo must not put a real person's name on words they didn't write (PM, 2026-12-06). A public
// run uses James's own accounts or plainly fictional names.
// - Editor A (#1): keeps "Humanode originals" at that address.
// - Editor B (#3): keeps "Guest-friendly games" at hers.
//
// What (original text only: link cards that point at a game, never a copy of its site or code):
// - A's folder: README.md and two cards, botkiller.md (a real game, linked, described in our own
//   words) and lantern-run.md (an invented example, marked as one).
// - B's folder: README.md, her own card tide-pool.md (an invented example), and lantern-run.md
//   LINKED from A's folder (planLinkEntries): the same file in both collections, not a copy.
// - Tags: A features botkiller and lantern-run at arcade/featured; B features lantern-run and
//   tide-pool there. Opened with ?lens=A or ?lens=B, the tag page shows each editor's choice.
// - The correction: A edits botkiller.md to say its scores are self-reported, with the source.
//   The first revision stays under "Earlier revisions"; the Preview shows the new fingerprint.
// B's adoption of the correction ("Use this version") waits for the SDK's planAdoptRevision.

import { anvilWallet, rpcTo } from './demo.ts';
import type { Persona } from './personas.ts';

/** The editors' display names: fictional by default. */
export interface ArcadeNames {
  readonly a: string;
  readonly b: string;
}

export const DEFAULT_NAMES: ArcadeNames = { a: 'Editor A', b: 'Editor B' };

/** Which unlocked anvil accounts the editors use. */
const EDITOR_A = 1;
const EDITOR_B = 3;

/**
 * A display name given on the command line: 1–40 characters, one line, no control characters.
 * Undefined when absent; throws on anything else, before the chain starts.
 */
export function editorName(raw: string | undefined, flag: string): string | undefined {
  if (raw === undefined) return undefined;
  const name = raw.trim();
  if (name.length === 0 || name.length > 40 || /[\p{Cc}\p{Cf}]/u.test(name))
    throw new Error(`${flag} is a name of 1 to 40 characters on one line`);
  return name;
}

/** The dev wallet's personas with the two editors renamed: the only names the app shows for them. */
export function arcadePersonas(
  personas: readonly Persona[],
  names: ArcadeNames,
): readonly Persona[] {
  return personas.map((p, i) =>
    i === EDITOR_A ? { ...p, name: names.a } : i === EDITOR_B ? { ...p, name: names.b } : p,
  );
}

interface Chain {
  readonly rpcUrl: string;
  readonly deployment: Record<string, unknown>;
  readonly accounts: { readonly unlocked: readonly string[] };
}

export interface ArcadeLinks {
  readonly folderA: string;
  readonly folderB: string;
  readonly featuredA: string;
  readonly featuredB: string;
  readonly card: string;
  readonly editorA: string;
  readonly editorB: string;
}

type Planned = { readonly status: string; readonly parts?: unknown; readonly review?: unknown };

const text = (s: string) => new TextEncoder().encode(s);

/** The cards' text, naming the editors as given. Original text only. */
export const cards = (n: ArcadeNames) => ({
  readmeA: `# Humanode originals

Games that run on Humanode, as ${n.a} sees them. Each card links to the game itself; nothing
here is a copy of it.

Featured: *arcade/featured* (opened with ${n.a}'s view).
`,
  botkiller: `# BotKiller

A browser arcade game with an on-chain leaderboard on Humanode.

- Play: https://botkiller.club
- Card by ${n.a}. Our own description, not the publisher's.
`,
  botkillerCorrected: `# BotKiller

A browser arcade game with an on-chain leaderboard on Humanode.

- Play: https://botkiller.club
- Scores: wallet-authenticated and self-reported. A wallet on the board is not proof of a fair
  run or of a unique player.
- Source: the public leaderboard contract, read without the game's frontend.
- Card by ${n.a}. Our own description, not the publisher's. Corrected: the score note above.
`,
  lanternRun: `# Lantern Run (example)

An invented example game for this rehearsal: carry a lantern through a maze before it goes out.
There is no such game; the card shows how one entry can sit in two collections.

- Card by ${n.a}.
`,
  readmeB: `# Guest-friendly games

Games a first-time visitor can play without a wallet, as ${n.b} sees them. Lantern Run is
${n.a}'s card, linked here: the same file, not a copy.

Featured: *arcade/featured* (opened with ${n.b}'s view).
`,
  tidePool: `# Tide Pool (example)

An invented example game for this rehearsal: sort the shells before the tide comes back.
There is no such game.

- Card by ${n.b}.
`,
});

/** Seeds the rehearsal. Returns what to open. */
export async function seedArcade(
  chain: Chain,
  uiRoute: (link: string) => string,
  names: ArcadeNames = DEFAULT_NAMES,
): Promise<ArcadeLinks> {
  const CARDS = cards(names);
  const [{ createEfs, link }, { createWriter, memoryJournal }, files, tags] = await Promise.all([
    import('@efs/sdk'),
    import('@efs/sdk/actions'),
    import('@efs/sdk/files'),
    import('@efs/sdk/tags'),
  ]);
  type FileRef = import('@efs/sdk/files').FileRef;
  type ParentRef = import('@efs/sdk/files').ParentRef;
  const rpc = rpcTo(chain.rpcUrl);
  const efs = createEfs({ rpcs: [chain.rpcUrl], deployment: chain.deployment as never });

  const as = async (index: number) => {
    const account = chain.accounts.unlocked[index]?.toLowerCase();
    if (!account) throw new Error(`no anvil account #${index}`);
    const writer = await createWriter(efs, {
      authorizer: {
        kind: 'eip1193',
        profile: 'direct',
        provider: anvilWallet(rpc, account),
        account: account as never,
      },
      journal: memoryJournal(),
    });
    const lens = efs.lens.mineFirst(account as never);
    const save = async <R>(step: string, plan: Planned): Promise<R> => {
      if (plan.status !== 'PLANNED' || !plan.parts) {
        const why = (plan as { refusals?: readonly { code: string }[] }).refusals?.map(
          (r) => r.code,
        );
        throw new Error(
          `arcade: ${step} was not planned (${plan.status} ${why?.join(', ') ?? ''})`,
        );
      }
      const done = await writer.runSequence(plan.parts as never);
      if (done.state !== 'COMPLETE') throw new Error(`arcade: ${step} ended ${done.state}`);
      return plan.review as R;
    };
    const home = { kind: 'home', address: account } as ParentRef;
    const folder = async (name: string) =>
      (
        await save<{ created: import('@efs/sdk/files').FolderRef }>(
          `folder ${name}`,
          await files.planCreateFolder(efs, writer, { folder: home, name, lens }),
        )
      ).created;
    const file = async (parent: ParentRef, name: string, content: string) =>
      save<{ file: FileRef; revision: string }>(
        `file ${name}`,
        await files.planCreateFile(efs, writer, {
          folder: parent,
          name,
          content: text(content),
          mediaType: 'text/markdown',
          lens,
        }),
      );
    // `from`: whose version the link is made under (the plan refuses a file its Lens shows none of).
    const linkIn = async (parent: ParentRef, name: string, target: FileRef, from: string) =>
      save(
        `link ${name}`,
        await files.planLinkEntries(efs, writer, {
          entries: [{ folder: parent, name, target }],
          lens: efs.lens.mineFirst(account as never, efs.lens.from([from as never])),
        }),
      );
    const edit = async (target: FileRef, base: string, content: string) =>
      save(
        `edit ${target.subject}`,
        await files.planEditFile(efs, writer, {
          file: target,
          base: { kind: 'revision', recordId: base as never, file: target.subject as never },
          content: text(content),
          mediaType: 'text/markdown',
          lens,
        }),
      );
    const feature = async (targets: readonly FileRef[]) =>
      save(
        'tag arcade/featured',
        await tags.planTag(efs, writer, {
          topic: ['arcade', 'featured'],
          targets: targets.map((t) => ({ kind: 'file', subject: t.subject }) as never),
        }),
      );
    return { account, folder, file, linkIn, edit, feature };
  };

  const a = await as(EDITOR_A);
  const b = await as(EDITOR_B);

  // Editor A's collection.
  const originals = await a.folder('Humanode originals');
  await a.file(originals, 'README.md', CARDS.readmeA);
  const botkiller = await a.file(originals, 'botkiller.md', CARDS.botkiller);
  const lantern = await a.file(originals, 'lantern-run.md', CARDS.lanternRun);

  // Editor B's collection: her own card, and A's Lantern Run linked in (one file, two places).
  const guests = await b.folder('Guest-friendly games');
  await b.file(guests, 'README.md', CARDS.readmeB);
  const tide = await b.file(guests, 'tide-pool.md', CARDS.tidePool);
  await b.linkIn(guests, 'lantern-run.md', lantern.file, a.account);

  // Each editor's featured list, over the same entries.
  await a.feature([botkiller.file, lantern.file]);
  await b.feature([lantern.file, tide.file]);

  // The correction: A's second revision of the BotKiller card.
  await a.edit(botkiller.file, botkiller.revision, CARDS.botkillerCorrected);

  const route = (target: Parameters<typeof link>[0]) => uiRoute(link(target));
  const featured = (who: string) =>
    route({
      kind: 'topic',
      segments: ['arcade', 'featured'],
      words: ['arcade', 'featured'],
      lens: efs.lens.from([who as never]),
    });
  return {
    folderA: route({ kind: 'object', subject: originals.directory as never }),
    folderB: route({ kind: 'object', subject: guests.directory as never }),
    featuredA: featured(a.account),
    featuredB: featured(b.account),
    card: route({ kind: 'object', subject: botkiller.file.subject as never }),
    editorA: a.account,
    editorB: b.account,
  };
}
