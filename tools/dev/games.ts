// `pnpm demo:games` (or `--games` beside any demo): two HTML games on this worktree's fresh dev
// chain, for the game player (docs/design/game-player.md). Local only: the content is the test
// fixtures in tests/e2e/fixtures/games/ (their licences in SOURCES there), written through the
// SDK's own planners by anvil account #0, as a wallet would send them.
//
// - /Games/snake.html: a real catalog game (CC0), to see one play.
// - /Games/sandbox-probe.html: a probe that tries every way out of the sandbox and shows each
//   result (wallet, EIP-6963, storage, network, popups, leaving its frame). James opens it once in
//   his own browser with his wallet installed: the one check no automated test can make.

import { readFileSync } from 'node:fs';
import { anvilWallet, rpcTo } from './demo.ts';

interface Chain {
  readonly rpcUrl: string;
  readonly deployment: Record<string, unknown>;
  readonly accounts: { readonly unlocked: readonly string[] };
}

export interface GameLinks {
  readonly folder: string;
  readonly snake: string;
  readonly probe: string;
}

const FIXTURES = new URL('../../tests/e2e/fixtures/games/', import.meta.url);

type Planned = { readonly status: string; readonly parts?: unknown; readonly review?: unknown };

export async function seedGames(
  chain: Chain,
  uiRoute: (link: string) => string,
): Promise<GameLinks> {
  const [{ createEfs, link }, { createWriter, memoryJournal }, files] = await Promise.all([
    import('@efs/sdk'),
    import('@efs/sdk/actions'),
    import('@efs/sdk/files'),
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
  const folder = (
    await save<{ created: import('@efs/sdk/files').FolderRef }>(
      'folder Games',
      await files.planCreateFolder(efs, writer, { folder: { kind: 'root' }, name: 'Games', lens }),
    )
  ).created;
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
  const snake = await game('snake.html');
  const probe = await game('sandbox-probe.html');
  const route = (target: Parameters<typeof link>[0]) => uiRoute(link(target));
  return {
    folder: route({ kind: 'object', subject: folder.directory as never }),
    snake: route({ kind: 'object', subject: snake.subject as never }),
    probe: route({ kind: 'object', subject: probe.subject as never }),
  };
}

/** What `--games` seeded, and what to try. */
export function gamesText(links: GameLinks): string {
  return `
Two HTML games are in /Games/ (local chain only):

  Snake:          ${links.snake}
  Sandbox probe:  ${links.probe}

Each starts when its Preview opens (or waits for Play under reduced motion), sandboxed in its
own opaque origin, framed from this page's own address as the public site does. Stop and the help
button (the way out by keyboard) sit beside its name. The probe lists what a hostile game would
try: rows read OK or KNOWN GAP. Open it once with your wallet installed; its top line says
whether any wallet was seen inside.`;
}
