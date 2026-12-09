// `pnpm demo:humanode`: the HumanodeCon library with its view poll on this worktree's fresh dev
// chain, to click around in. Local only. The content is tools/seed/content/humanode-library-
// rehearsal/ (it extends humanode-library), seeded by the same engine as `pnpm seed:network`
// (seedPack: the poll contracts, GatedPoll and the TEST gate, go on the dev chain first).
//
// Who: Editor A and Editor B on anvil's unlocked accounts #1 and #3 (the seed's curators), a
// Visitor on #2, and the Deployer on #0 (it deployed the chain and wrote the fixture's sample
// files). In this mode the dev wallet lists only those four, by those names: nobody real is named,
// and nobody is called verified (the poll counts through the TEST gate, labelled Test).
// The Visitor is let through the TEST gate here (the gate lets anyone allow anyone), so it can vote
// from the app; the editors were let through by their seeded votes.

import { resolve } from 'node:path';

import { DEFAULT_NAMES, type LocalCountChain, seedPack } from './arcade.ts';
import { anvilWallet, rpcTo } from './demo.ts';
import type { Persona } from './personas.ts';

/** The pack: the library, its three themes, and the view poll with both editors' votes. */
export const HUMANODE_CONTENT = resolve(
  import.meta.dirname,
  '..',
  'seed',
  'content',
  'humanode-library-rehearsal',
);

/** Anvil's unlocked accounts: the deployer, the seed's curators (seedPack) and the Visitor. */
export const DEPLOYER = 0;
export const EDITOR_A = 1;
const VISITOR = 2;
export const EDITOR_B = 3;

/**
 * The site's network entry for the demo: the two editors as the site's default lens list (the
 * community stand-ins; PM 2026-12-09: "add the dao address to the default lens list"), and the
 * Deployer as this site's default OS maintainer.
 */
export function humanodeNetwork(unlocked: readonly string[]): {
  readonly lensList: readonly string[];
  readonly osMaintainer: string;
} {
  const at = (i: number) => {
    const a = unlocked[i];
    if (!a) throw new Error(`humanode: no anvil account #${i}`);
    return a.toLowerCase();
  };
  return { lensList: [at(EDITOR_A), at(EDITOR_B)], osMaintainer: at(DEPLOYER) };
}

/**
 * The dev wallet's accounts in this mode: the two editors, the Visitor and the Deployer, and nobody
 * else. "Deployer", never "owns the root": under the shared-paths model nobody owns a place (PM).
 */
export function humanodePersonas(personas: readonly Persona[]): readonly Persona[] {
  const at = (i: number, name: string): Persona => {
    const p = personas[i];
    if (!p) throw new Error(`no dev account #${i}`);
    return { ...p, name };
  };
  return [
    at(EDITOR_A, DEFAULT_NAMES.a),
    at(EDITOR_B, DEFAULT_NAMES.b),
    at(VISITOR, 'Visitor'),
    at(DEPLOYER, 'Deployer'),
  ];
}

interface Chain {
  readonly rpcUrl: string;
  readonly deployment: Record<string, unknown>;
  readonly accounts: { readonly unlocked: readonly string[] };
}

export interface HumanodeLinks {
  /** The shared path /humanode/: Editor A's cards, README and view poll, wearing its theme. */
  readonly projects: string;
  /** /humanode/getting-started/: Editor B's guides, linking A's cards. */
  readonly start: string;
  /** /humanode/themes/: the three themes' files. */
  readonly themes: string;
  /** A's BotKiller card: its versions (the correction) are in its Preview. */
  readonly botkiller: string;
  readonly visitor: string;
}

/** Seeds the pack on the local dev chain and lets the Visitor vote. Returns what to open. */
export async function seedHumanode(
  chain: Chain,
  uiRoute: (link: string) => string,
  countChain?: LocalCountChain,
): Promise<HumanodeLinks> {
  const ids = await seedPack(chain, HUMANODE_CONTENT, countChain);
  const [{ createEfs, link }, bio, { allowInTestGate }] = await Promise.all([
    import('@efs/sdk'),
    import('@efs/sdk/integrations/biomapper'),
    import('../seed/poll/contracts.ts'),
  ]);
  const id = (step: string) => {
    const v = ids[step];
    if (!v) throw new Error(`humanode: the seed made no ${step}`);
    return v;
  };
  const object = (step: string) => uiRoute(link({ kind: 'object', subject: id(step) as never }));
  // A path step's id is its path (`/humanode/themes/`): its link is its words.
  const path = (step: string) => uiRoute(id(step).replace(/^\//, ''));

  // The Visitor, through the TEST gate, for this poll's scope (as the seed lets each editor).
  const editorA = chain.accounts.unlocked[EDITOR_A]?.toLowerCase();
  const visitor = chain.accounts.unlocked[VISITOR]?.toLowerCase();
  if (!editorA || !visitor) throw new Error('humanode: no anvil accounts #1 and #2');
  const efs = createEfs({ rpcs: [chain.rpcUrl], deployment: chain.deployment as never });
  const counts = countChain
    ? [bio.createCountReader({ chainId: countChain.chainId, rpcs: [countChain.rpcUrl] })]
    : [];
  const opened = await bio.openPoll(efs, { kind: 'file', subject: id('view-poll') } as never, {
    lens: efs.lens.from([editorA as never]),
    ...(counts.length > 0 ? { counts } : {}),
  });
  if (opened.status !== 'PRESENT') throw new Error(`humanode: the poll reads ${opened.status}`);
  const count = opened.poll.poll.count;
  if (opened.poll.gate.label !== 'TEST' || count.kind !== 'counter')
    throw new Error(`humanode: the poll's gate is ${opened.poll.gate.label}, not TEST`);
  // The gate is on the chain that counts: the second chain, when there is one.
  const rpc = rpcTo(countChain?.rpcUrl ?? chain.rpcUrl);
  await allowInTestGate(rpc, anvilWallet(rpc, visitor), visitor, count.scope, visitor);

  return {
    projects: path('projects'),
    start: path('start'),
    themes: path('themes'),
    botkiller: object('botkiller'),
    visitor,
  };
}
