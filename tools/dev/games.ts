// `pnpm demo:games` (or `--games` beside any demo): two HTML games on this worktree's fresh dev
// chain, for the game player (docs/design/game-player.md). Local only: the content is the test
// fixtures in tests/e2e/fixtures/games/ (their licences in SOURCES there), written through the
// SDK's own planners by anvil account #0, as a wallet would send them.
//
// - /games/snake.html: a real catalog game (CC0), to see one play.
// - /games/sandbox-probe.html: a probe that tries every way out of the sandbox and shows each
//   result (wallet, EIP-6963, storage, network, popups, leaving its frame). James opens it once in
//   his own browser with his wallet installed: the one check no automated test can make.
//
// With --starter-games the shared /games/ is the starter pack's (its Snake among them), so this
// seeds no second Snake and no folder beside it: the probe goes in anvil #0's own home folder,
// out of the shared tree, reached by its printed link (gamesPlan). The folder is always lower-case
// games, so the two can never differ by case.

import { readFileSync } from 'node:fs';
import { anvilWallet, rpcTo } from './demo.ts';

interface Chain {
  readonly rpcUrl: string;
  readonly deployment: Record<string, unknown>;
  readonly accounts: { readonly unlocked: readonly string[] };
}

export interface GameLinks {
  /** Where the probe is: /games/, or anvil #0's home folder beside the starter pack. */
  readonly folder: string;
  /** Snake, unless the starter pack's is there. */
  readonly snake?: string;
  readonly probe: string;
  /** The starter pack holds /games/: the probe alone, in anvil #0's home. */
  readonly besidePack: boolean;
}

/** What --games seeds: with the starter pack, the probe alone in anvil #0's home; else both. */
export function gamesPlan(starterGames: boolean): {
  readonly folder: 'home' | 'games';
  readonly files: readonly string[];
} {
  return starterGames
    ? { folder: 'home', files: ['sandbox-probe.html'] }
    : { folder: 'games', files: ['snake.html', 'sandbox-probe.html'] };
}

const FIXTURES = new URL('../../tests/e2e/fixtures/games/', import.meta.url);

type Planned = { readonly status: string; readonly parts?: unknown; readonly review?: unknown };

export async function seedGames(
  chain: Chain,
  uiRoute: (link: string) => string,
  starterGames = false,
): Promise<GameLinks> {
  const plan = gamesPlan(starterGames);
  const [{ createEfs, link }, { createWriter, memoryJournal }, files, tags] = await Promise.all([
    import('@efs/sdk'),
    import('@efs/sdk/actions'),
    import('@efs/sdk/files'),
    import('@efs/sdk/tags'),
  ]);
  const account = chain.accounts.unlocked[0]?.toLowerCase();
  if (!account) throw new Error('no anvil account #0');
  const efs = createEfs({ rpcs: [chain.rpcUrl], deployment: chain.deployment as never });
  const writer = await createWriter(efs, {
    authorizer: {
      kind: 'eip1193',
      profile: 'direct',
      provider: anvilWallet(rpcTo(chain.rpcUrl), account),
      account: account as never,
    },
    journal: memoryJournal(),
  });
  const lens = efs.lens.mineFirst(account as never);
  const save = async <R>(step: string, plan: Planned): Promise<R> => {
    if (plan.status !== 'PLANNED' || !plan.parts) {
      throw new Error(`games: ${step} was not planned (${plan.status})`);
    }
    const done = await writer.runSequence(plan.parts as never);
    if (done.state !== 'COMPLETE') throw new Error(`games: ${step} ended ${done.state}`);
    return plan.review as R;
  };
  // The shared path /games/ (as the starter pack's), never a folder of anvil #0's named like it:
  // a folder made at the root is its maker's entry there, while /games/ opens the shared path.
  const folder: import('@efs/sdk/files').ParentRef =
    plan.folder === 'home'
      ? { kind: 'home', address: account as never }
      : { kind: 'path', words: ['games'] };
  const game = async (name: string) =>
    (
      await save<{ file: import('@efs/sdk/files').FileRef }>(
        `file ${name}`,
        await files.planCreateFile(efs, writer, {
          folder,
          name,
          content: new Uint8Array(readFileSync(new URL(name, FIXTURES))),
          mediaType: 'text/html',
          lens,
        }),
      )
    ).file;
  const snake = plan.files.includes('snake.html') ? await game('snake.html') : undefined;
  const probe = await game('sandbox-probe.html');
  // /games/ shown in the root's list, as it was: anvil #0's mark (the SDK's planNewFolder).
  if (plan.folder === 'games')
    await save('mark games', await tags.planNewFolder(efs, writer, { path: ['games'] }));
  const route = (target: Parameters<typeof link>[0]) => uiRoute(link(target));
  return {
    folder:
      folder.kind === 'home'
        ? route({ kind: 'home', address: account as never, names: [] })
        : uiRoute('games/'),
    ...(snake ? { snake: route({ kind: 'object', subject: snake.subject as never }) } : {}),
    probe: route({ kind: 'object', subject: probe.subject as never }),
    besidePack: plan.folder === 'home',
  };
}

/** What `--games` seeded, and what to try. */
export function gamesText(links: GameLinks): string {
  const where = links.besidePack
    ? `The sandbox probe is in anvil #0's home folder, out of the shared tree (local chain only;
/games/ is the starter pack's, its Snake included):`
    : 'Two HTML games are in /games/ (local chain only):';
  return `
${where}

${links.snake ? `  Snake:          ${links.snake}\n` : ''}  Sandbox probe:  ${links.probe}

Each starts when its Preview opens (or waits for Play under reduced motion), sandboxed in its
own opaque origin, framed from this page's own address as the public site does. Stop and the help
button (the way out by keyboard) sit beside its name. The probe lists what a hostile game would
try: rows read OK or KNOWN GAP. Open it once with your wallet installed; its top line says
whether any wallet was seen inside.`;
}
