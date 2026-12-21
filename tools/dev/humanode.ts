// `pnpm demo:humanode`: the HumanodeCon library with its view poll on this worktree's fresh dev
// chain, to click around in. Local only. The content is tools/seed/content/humanode-library-
// rehearsal/ (it extends humanode-library), seeded by the same engine as `pnpm seed:network`
// (seedPack: the poll contracts, GatedPoll and the TEST gate, go on the dev chain first).
//
// Who (HUMANODE_CAST): v1's cypherpunk personas (personas.ts), by name, each with the role the
// Connect list says. Hal Finney (#1) and Wei Dai (#3) are the seed's curators and the site's lens
// list, and the pack's text names them ("as Hal Finney sees them"); Satoshi Nakamoto (#0) deployed
// the chain and wrote the fixture's sample files; Joseph Lubin (#2), David Chaum (#4), Phil
// Zimmermann (#5), Adam Back (#6), Tim May (#7) and James Carnley (#19: anvil unlocks only #0 to
// #9, so dev.ts impersonates him) are not in the default view. Everyone but the editors is let
// through the TEST gate at start (the gate lets anyone allow anyone), so all nine can vote from
// the app; the editors were let through by their seeded votes.
//
// The old rule "nobody real is named" (arcade.ts) now holds for the live pack and hosted configs
// only: James, 2026-12-11, for this local demo. Nobody is called verified (the poll counts
// through the TEST gate, labelled Test).
//
// Comments (HUMANODE_COMMENTS): a short conversation under the view poll and the featured poll,
// posted by the cast's wallets on the chain that holds the files, each a text tagged at the poll's
// thread topic (the SDK's planTextTag), the topic named by the Governance thread's own rule
// (apps/web/src/apps/files/thread-source.ts commentThread). PM's content rule: about the choice in
// front of the reader, short and light, one line each, no quotes of real people and nothing about
// the outside world.

import { resolve } from 'node:path';

import { commentThread, loadThreadNaming } from '../../apps/web/src/apps/files/thread-source.ts';
import { loadSeed, type SourceReader, type Step } from '../seed/content.ts';
import { type LocalCountChain, seedPack, seedSourcedPack } from './arcade.ts';
import { anvilWallet, rpcTo } from './demo.ts';
import { seedKeepingUp } from './keep-up.ts';
import { PERSONAS, type Persona } from './personas.ts';

/** The pack: the library, its three themes, and the view poll with both editors' votes. */
export const HUMANODE_CONTENT = resolve(
  import.meta.dirname,
  '..',
  'seed',
  'content',
  'humanode-library-rehearsal',
);

/** The local demo's gallery pack (beside HUMANODE_CONTENT), seeded after the library marks. */
export const HUMANODE_GALLERY = 'humanode-gallery';
/** The starter shelf (shelf-import.ts): the root's front page and its shelves, seeded last. */
export const STARTER_SHELF = 'starter-shelf';
/**
 * Its public cut (the root and /cypherpunk/, the files pinned on public IPFS): what the launcher
 * seeds when a gateway is given, so the local site shows what the public one will.
 */
export const STARTER_SHELF_PUBLIC = 'starter-shelf-public';

/** Which shelf pack a run seeds: the public cut with a gateway, the full shelf with none. */
export const shelfPack = (gateways: readonly string[]): string =>
  gateways.length > 0 ? STARTER_SHELF_PUBLIC : STARTER_SHELF;
/**
 * The shelf's add-on (shelf-import.ts SOURCED): three PDFs on /cypherpunk/, carried by source from
 * efs-project/content, local chains only. Seeded after whichever shelf pack went in, and only with
 * --source-repo and --ipfs-gateway (arcade.ts seedSourcedPack); else skipped, saying so.
 */
export const STARTER_SHELF_PDFS = 'starter-shelf-pdfs';
/** The starter games: seeded only with --starter-games. */
export const STARTER_GAMES = 'starter-games';
export const STARTER_GAMES_FLAG = '--starter-games';
/**
 * The games' add-on (shelf-import.ts SOURCED_GAMES): Lunatic Fringe on /games/, carried by source
 * from efs-project/content, local chains only. Seeded after starter-games, and only with
 * --source-repo and --ipfs-gateway (arcade.ts seedSourcedPack); else skipped, saying so.
 */
export const STARTER_GAMES_SOURCED = 'starter-games-sourced';
/**
 * The library cleanup (PM 2026-12-14): new versions of the library's cards and guides, by the same
 * curators, and B's adopts of the three it links. Then its front pages renamed README.md to wiki.md
 * (owner, 2026-12-15: LIBRARY_WIKI, which extends the cleanup). Seeded only with --library-cleanup,
 * right after the library and its marks, the way they will run on a chain that already has the
 * library: the public chain gets the cleanup, then the rename, and this runs the same steps in the
 * same order (the rename pack is the cleanup's steps and then the two moves). Every library step
 * is proven from the chain and sends nothing. No e2e test seeds either, so the e2e chains keep the
 * library's README.md pages.
 */
export const LIBRARY_CLEANUP = 'humanode-library-cleanup';
export const LIBRARY_WIKI = 'humanode-library-wiki';
/**
 * The root page's Join in edit (PM 2026-12-17): extends LIBRARY_WIKI, so it is the rename and then
 * one edit by Editor A of the root's published wiki.md (starter-shelf-public's root-readme). With
 * --library-cleanup and a gateway (the public cut) it is seeded in place of LIBRARY_WIKI, the way
 * it runs on Testnet 5. Without a gateway the full shelf carries the new page itself, so the
 * rename pack runs alone (an edit of the published page there would differ from the shelf's).
 */
export const ROOT_COMMUNITY_LINKS = 'root-community-links';
export const LIBRARY_CLEANUP_FLAG = '--library-cleanup';
/**
 * The public library's three front pages in the front-page poll, in place of the rehearsal's two
 * (PM 2026-12-14): with --public-front-pages the library is seeded from this copy of the
 * rehearsal pack, equal to it but for those steps. HUMANODE_CONTENT, which e2e tests seed, stays.
 */
export const PUBLIC_FRONT = 'humanode-library-public-front';
export const PUBLIC_FRONT_FLAG = '--public-front-pages';

/** Anvil's accounts: the deployer and the seed's curators (seedPack). */
export const DEPLOYER = 0;
export const EDITOR_A = 1;
export const EDITOR_B = 3;

/** The rehearsal pack's three polls (look, featured project, front page), by their step ids in seed.json. */
export const HUMANODE_POLLS = ['view-poll', 'featured-poll', 'wiki-poll'] as const;
export type HumanodePoll = (typeof HUMANODE_POLLS)[number];

/** One account in this mode: a persona (its index in PERSONAS), its role, and what it seeds. */
export interface CastMember {
  readonly index: number;
  /** The Connect list's line for it. The deployer's line comes from dev.ts's mark instead. */
  readonly role?: 'editor' | 'outside';
  /**
   * Votes seeded at start, poll step id to choice index, besides the editors' own (seed.json's
   * vote steps). Comments are a step of their own (HUMANODE_COMMENTS), in the order posted.
   */
  readonly votes?: Readonly<Partial<Record<HumanodePoll, number>>>;
}

/**
 * The cast, in the Connect list's order (v1's). The view poll's seeded tally (Cypherpunk,
 * Humanode, Solarpunk) is (1, 2, 2): Hal Finney for Humanode and Wei Dai for Solarpunk
 * (seed.json), then Chaum, Zimmermann and Back. A tie goes to the earliest tied choice, so
 * Humanode shows; one more Solarpunk makes Solarpunk win, and one more Cypherpunk makes a
 * three-way tie that Cypherpunk (the first choice) wins. Satoshi, Lubin, May and Carnley have no view-poll vote: theirs is the
 * person at the keyboard's to cast. The plain poll (Botkiller, Biomapper, Vortex): Wei Dai for
 * Vortex (seed.json), then Chaum, Zimmermann and Back over all three.
 */
export const HUMANODE_CAST: readonly CastMember[] = [
  { index: DEPLOYER },
  { index: EDITOR_A, role: 'editor' },
  { index: 2, role: 'outside' },
  { index: EDITOR_B, role: 'editor' },
  { index: 4, role: 'outside', votes: { 'view-poll': 0, 'featured-poll': 1 } },
  { index: 5, role: 'outside', votes: { 'view-poll': 1, 'featured-poll': 0 } },
  { index: 6, role: 'outside', votes: { 'view-poll': 2, 'featured-poll': 2 } },
  { index: 7, role: 'outside' },
  { index: 19, role: 'outside' },
];

/** One seeded comment: who posts it (a cast index), under which poll, and its one line. */
export interface CastComment {
  readonly by: number;
  readonly poll: HumanodePoll;
  readonly text: string;
}

/**
 * The seeded comments, in the order posted (a thread lists them newest first). Two threads: the
 * view poll (themes) and the featured poll (projects). Each is one line of plain ASCII within the
 * text Type's limit (humanode.test.ts checks it with the SDK's textBytes). Hal Finney posts twice
 * under the view poll; each author's comment fits their seeded vote, and Tim May and Joseph Lubin,
 * who have none, say so.
 */
export const HUMANODE_COMMENTS: readonly CastComment[] = [
  {
    by: EDITOR_A,
    poll: 'view-poll',
    text: 'I voted Humanode: the starfield is calm to read on for a long time, and the prism makes the selected row obvious. Happy to be outvoted by Solarpunk.',
  },
  {
    by: 6,
    poll: 'view-poll',
    text: 'Solarpunk for me. Sun, hills and rounded type: a library you want to sit in.',
  },
  {
    by: 7,
    poll: 'view-poll',
    text: 'Cypherpunk looks best on a dark screen late at night, amber like an old terminal. I have not voted yet.',
  },
  {
    by: EDITOR_A,
    poll: 'view-poll',
    text: 'For anyone still deciding: the winner styles this folder and the folders under it, and you can change your vote at any time.',
  },
  {
    by: 4,
    poll: 'featured-poll',
    text: 'Biomapper first: a newcomer should meet the one-person check before the games.',
  },
  {
    by: 5,
    poll: 'featured-poll',
    text: 'Botkiller gets my vote. Its card has a correction in its history, a nice first thing to show.',
  },
  {
    by: EDITOR_B,
    poll: 'featured-poll',
    text: 'Vortex: a library people vote on should open with the project about voting.',
  },
  {
    by: 2,
    poll: 'featured-poll',
    text: 'Still deciding. Whichever wins, the other two stay one click away in the folder.',
  },
];

/** A persona's name and address (lowercase), by its index. */
export function persona(index: number): Persona {
  const p = PERSONAS[index];
  if (!p) throw new Error(`no dev account #${index}`);
  return { name: p.name, address: p.address.toLowerCase() };
}

/** The pack's curator names in this mode: the editors' persona names ("as Hal Finney sees them"). */
export const HUMANODE_NAMES = { a: persona(EDITOR_A).name, b: persona(EDITOR_B).name } as const;

/**
 * The site's network entry for the demo: the two editors as the site's default lens list (the
 * community stand-ins; PM 2026-12-09: "add the dao address to the default lens list"), and the
 * deployer as this site's default OS maintainer.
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
 * The dev wallet's accounts in this mode: the cast, by their persona names, each with its role,
 * and nobody else. The deployer keeps dev.ts's mark ("Deployed this test chain…"), never "owns
 * the root": under the shared-paths model nobody owns a place (PM).
 */
export function humanodePersonas(personas: readonly Persona[]): readonly Persona[] {
  return HUMANODE_CAST.map(({ index, role }) => {
    const p = personas[index];
    if (!p) throw new Error(`no dev account #${index}`);
    return role ? { ...p, role } : p;
  });
}

interface Chain {
  readonly rpcUrl: string;
  readonly deployment: Record<string, unknown>;
  readonly accounts: { readonly unlocked: readonly string[] };
}

export interface HumanodeLinks {
  /** The shared path /humanode/: Hal Finney's cards, README and view poll, wearing its theme. */
  readonly projects: string;
  /** /humanode/getting-started/: Wei Dai's guides, linking Hal Finney's cards. */
  readonly start: string;
  /** /humanode/themes/: the three themes' files. */
  readonly themes: string;
  /** Hal Finney's BotKiller card: its versions (the correction) are in its Preview. */
  readonly botkiller: string;
  /**
   * The seeded view poll's own count (its TEST-gate contracts and scope), for the app's config
   * (`devTestPoll`), with the chain it is counted on: the files chain's network entry names it, or,
   * with a second chain, that count network's entry (dev.ts). Start a poll offers it there, so a
   * poll started in the app is counted where the seeded ones are (start-a-poll.md).
   */
  /**
   * The local demo's SIMULATED hidden and system flags (apps/web/src/apps/files/out-of-the-way.ts):
   * the two utility places (themes, front-pages) by child place id and the project tiles by File
   * subject, exactly as this seed made them, all marked system by Editor A. Nothing is published:
   * the real flags are `efs:hidden` / `efs:system` properties the pinned SDK can't read in a batch
   * yet. dev.ts hands these to the app through a module only the dev server serves.
   */
  readonly simulatedFlags: readonly {
    readonly ref: { readonly kind: 'object' | 'place'; readonly id: string };
    readonly system: { readonly state: 'on'; readonly by: string };
  }[];
  readonly devTestPoll?: {
    readonly chainId: number;
    readonly counter: string;
    readonly gate: string;
    readonly scope: string;
  };
}

/**
 * Seeds the pack on the local dev chain, lets the cast through the TEST gate, casts their votes
 * (HUMANODE_CAST) and posts their comments (HUMANODE_COMMENTS). Returns what to open.
 */
/** The library's utility places the local demo marks system (its library pack's step ids). */
export const SIMULATED_SYSTEM_PLACES = ['themes', 'front-pages'] as const;

/**
 * The starter shelf (shelf-import.ts), then its PDF add-on, each on its own. With a gateway, the
 * shelf's public cut: the shared root's README.md and /cypherpunk/ on IPFS, as the public site has
 * them. With none, the whole shelf (/history/ and /media/ too) with its Markdown of up to 16 KiB on
 * the ledger instead, saying what it skipped. A shelf goes in whole or not at all.
 *
 * Then, after whichever shelf pack went in, the add-on (STARTER_SHELF_PDFS): with a gateway and
 * `sources` (--source-repo), proven from the checkout and read back whole before its first send
 * (arcade.ts seedSourcedPack); else one line names it and what it needs. Either pack refused (a
 * gateway that stops serving, a checkout without a blob): said, and the other stands.
 */
export async function seedStarterShelf(
  chain: Chain,
  ipfs: { readonly gateways: readonly string[]; readonly say: (line: string) => void },
  sources?: SourceReader,
  /** The add-on's folder: the starter-shelf-pdfs pack, unless a test gives a stand-in. */
  pdfsDir = resolve(HUMANODE_CONTENT, '..', STARTER_SHELF_PDFS),
): Promise<{
  readonly shelf: Record<string, string> | undefined;
  readonly pdfs: Record<string, string> | undefined;
}> {
  const shelf = await seedKeepingUp(
    'The starter shelf',
    () =>
      seedPack(
        chain,
        resolve(HUMANODE_CONTENT, '..', shelfPack(ipfs.gateways)),
        undefined,
        HUMANODE_NAMES,
        ipfs,
        { markdownOnLedger: true, wholeShelves: true },
      ),
    ipfs.say,
  );
  const pdfs = await seedKeepingUp(
    `The ${STARTER_SHELF_PDFS} add-on`,
    () =>
      seedSourcedPack(chain, pdfsDir, HUMANODE_NAMES, {
        ...ipfs,
        ...(sources ? { sources } : {}),
      }),
    ipfs.say,
  );
  return { shelf, pdfs };
}

/**
 * Which seeded items the local demo's simulated flags mark system, by what the seeds actually
 * produced, never a step-id prefix: the library's utility places, and every project tile picture
 * in the gallery pack, found by role (an image file or external step in the projects folder, the
 * card's picture beside it). Fails loudly when a flag would name something the seeds did not
 * produce: a utility place missing, no tile step in the pack at all, or a tile that is an ordinary
 * file step the gallery seed left out. An external (IPFS) tile the seed skipped (no gateway served
 * it) is tolerated and returned in `absent`, for the launcher to count.
 */
export function simulatedFlagPlan(
  gallerySteps: readonly Step[],
  library: Readonly<Record<string, string>>,
  gallery: Readonly<Record<string, string>>,
): {
  readonly places: readonly string[];
  readonly tiles: readonly { readonly step: string; readonly subject: string }[];
  readonly absent: readonly string[];
} {
  for (const step of SIMULATED_SYSTEM_PLACES)
    if (!library[step])
      throw new Error(
        `humanode: a simulated flag names the place "${step}", which the seed did not make`,
      );
  const tileSteps = gallerySteps.filter(
    (s) =>
      (s.do === 'file' || s.do === 'external') &&
      s.in === 'projects' &&
      s.mediaType.startsWith('image/'),
  );
  if (tileSteps.length === 0)
    throw new Error(
      'humanode: the gallery pack has no project tile pictures for the simulated flags',
    );
  const tiles: { step: string; subject: string }[] = [];
  const absent: string[] = [];
  for (const s of tileSteps) {
    const subject = gallery[s.id];
    if (subject) tiles.push({ step: s.id, subject });
    else if (s.do === 'external') absent.push(s.id);
    else
      throw new Error(
        `humanode: a simulated flag names the tile "${s.id}", which the gallery seed did not produce`,
      );
  }
  return { places: [...SIMULATED_SYSTEM_PLACES], tiles, absent };
}

export async function seedHumanode(
  chain: Chain,
  uiRoute: (link: string) => string,
  countChain?: LocalCountChain,
  /**
   * The gallery's IPFS pictures: the gateways they are read back through (--ipfs-gateway), and
   * where the launcher's lines go. None: they are skipped, saying so (ipfs-gateways.ts).
   */
  ipfs?: { readonly gateways: readonly string[]; readonly say: (line: string) => void },
  /** Seed the starter games too (--starter-games; off by default). */
  starterGames = false,
  /**
   * Seed the library cleanup over the library, then rename its front pages to wiki.md
   * (--library-cleanup; off by default).
   */
  libraryCleanup = false,
  /** Seed the public front pages' copy of the rehearsal pack (--public-front-pages). */
  publicFront = false,
  /**
   * The checkouts the add-ons (the shelf's PDFs; with --starter-games, Lunatic Fringe) read their
   * files from (--source-repo, source-repos.ts). None: each add-on is skipped, saying so.
   */
  sources?: SourceReader,
): Promise<HumanodeLinks> {
  const library = publicFront ? resolve(HUMANODE_CONTENT, '..', PUBLIC_FRONT) : HUMANODE_CONTENT;
  const ids = await seedPack(chain, library, countChain, HUMANODE_NAMES);
  // Then the library-marks pack, on the files chain only: each curator shows /humanode/ and the
  // library folders it has files in, so the shared root (`#/`) lists them (the folder is the path).
  await seedPack(
    chain,
    resolve(HUMANODE_CONTENT, '..', 'humanode-library-marks'),
    undefined,
    HUMANODE_NAMES,
  );
  // Then, when asked for, the library cleanup and the wiki.md rename, on the files chain only: the
  // rename pack extends the cleanup, so one run sends the cleanup's steps, then the two moves.
  if (libraryCleanup) {
    const publicCut = (ipfs?.gateways.length ?? 0) > 0;
    await seedPack(
      chain,
      resolve(HUMANODE_CONTENT, '..', publicCut ? ROOT_COMMUNITY_LINKS : LIBRARY_WIKI),
      undefined,
      HUMANODE_NAMES,
      publicCut ? ipfs : undefined,
    );
  }
  // Then the gallery pack, on the files chain only: Humanode's art and the projects' marks
  // (third-party, local demo only: the pack's NOTICE and SOURCES.md) and pieces made for it at
  // /humanode/gallery/, marked by Editor A, and a tile beside each project card. This launcher
  // only: no e2e test seeds it, so no recorded transcript reads it.
  const gallery = await seedPack(
    chain,
    resolve(HUMANODE_CONTENT, '..', HUMANODE_GALLERY),
    undefined,
    HUMANODE_NAMES,
    ipfs,
  );
  // Then the starter shelf and its PDF add-on, on the files chain only (seedStarterShelf). The
  // games and their add-on, only when asked for: the add-on after the games, on its own, as the
  // PDFs after the shelf (STARTER_GAMES_SOURCED). This launcher only: no e2e test seeds them
  // through here.
  const say = ipfs?.say ?? ((line: string) => console.log(line));
  await seedStarterShelf(chain, { gateways: ipfs?.gateways ?? [], say }, sources);
  if (starterGames) {
    await seedKeepingUp(
      'The starter games',
      () =>
        seedPack(
          chain,
          resolve(HUMANODE_CONTENT, '..', STARTER_GAMES),
          undefined,
          HUMANODE_NAMES,
          ipfs,
          {
            markdownOnLedger: true,
          },
        ),
      say,
    );
    await seedKeepingUp(
      `The ${STARTER_GAMES_SOURCED} add-on`,
      () =>
        seedSourcedPack(
          chain,
          resolve(HUMANODE_CONTENT, '..', STARTER_GAMES_SOURCED),
          HUMANODE_NAMES,
          {
            gateways: ipfs?.gateways ?? [],
            say,
            ...(sources ? { sources } : {}),
          },
        ),
      say,
    );
  }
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

  const editorA = chain.accounts.unlocked[EDITOR_A]?.toLowerCase();
  if (!editorA) throw new Error('humanode: no anvil account #1');
  const efs = createEfs({ rpcs: [chain.rpcUrl], deployment: chain.deployment as never });
  const count = countChain
    ? bio.createCountReader({ chainId: countChain.chainId, rpcs: [countChain.rpcUrl] })
    : undefined;
  const counted = count ? { count } : {};
  // The gate and the votes are on the chain that counts: the second chain, when there is one.
  const rpc = rpcTo(countChain?.rpcUrl ?? chain.rpcUrl);
  // The view poll's own count (its TEST-gate contracts and scope): Start a poll's devTestPoll.
  let testPoll:
    | {
        readonly chainId: number;
        readonly counter: string;
        readonly gate: string;
        readonly scope: string;
      }
    | undefined;
  for (const step of HUMANODE_POLLS) {
    const opened = await bio.openPoll(efs, { kind: 'file', subject: id(step) } as never, {
      lens: efs.lens.from([editorA as never]),
      ...(count ? { counts: [count] } : {}),
    });
    if (opened.status !== 'PRESENT') throw new Error(`humanode: ${step} reads ${opened.status}`);
    const poll = opened.poll;
    const scope = poll.poll.count;
    if (poll.gate.label !== 'TEST' || scope.kind !== 'counter')
      throw new Error(`humanode: ${step}'s gate is ${poll.gate.label}, not TEST`);
    if (step === 'view-poll') testPoll = scope;
    for (const member of HUMANODE_CAST) {
      if (member.role === 'editor') continue;
      const who = persona(member.index);
      const wallet = anvilWallet(rpc, who.address);
      await allowInTestGate(rpc, wallet, who.address, scope.scope, who.address);
      const choice = member.votes?.[step];
      if (choice === undefined) continue;
      const planned = await bio.planVote(
        efs,
        { account: who.address as never, poll, choice },
        counted,
      );
      if (planned.status === 'UNCHANGED') continue;
      if (planned.status !== 'PLANNED')
        throw new Error(`humanode: ${who.name}'s vote in ${step} is ${planned.status}`);
      const sent = await bio.sendVote(efs, wallet as never, planned.plan, counted);
      if (sent.status !== 'COMMITTED')
        throw new Error(`humanode: ${who.name}'s vote in ${step} answered ${sent.status}`);
    }
  }

  await postComments(chain, efs);

  // The simulated flags: exact identities from this seed, never names.
  const { placeRefId } = await import('@efs/sdk/tags');
  const by = efs.lens.principalOf(editorA as never).toLowerCase();
  const place = (step: string) => ({
    kind: 'place' as const,
    id: placeRefId(efs, {
      kind: 'path',
      words: id(step)
        .replace(/^\/|\/$/g, '')
        .split('/'),
    }).toLowerCase(),
  });
  const plan = simulatedFlagPlan(
    loadSeed(resolve(HUMANODE_CONTENT, '..', HUMANODE_GALLERY), HUMANODE_NAMES).steps,
    ids,
    gallery,
  );
  const simulatedFlags = [
    ...plan.places.map(place),
    ...plan.tiles.map((t) => ({ kind: 'object' as const, id: t.subject.toLowerCase() })),
  ].map((ref) => ({ ref, system: { state: 'on' as const, by } }));
  (ipfs?.say ?? console.log)(
    `Simulated system flags: ${plan.places.join(', ')} and ${plan.tiles.length} project tile pictures` +
      (plan.absent.length > 0
        ? `; ${plan.absent.length} external tile pictures not seeded (no gateway served them): ${plan.absent.join(', ')}`
        : ''),
  );

  return {
    simulatedFlags,
    projects: path('projects'),
    start: path('start'),
    themes: path('themes'),
    botkiller: object('botkiller'),
    ...(!testPoll
      ? {}
      : {
          devTestPoll: {
            chainId: testPoll.chainId,
            counter: testPoll.counter.toLowerCase(),
            gate: testPoll.gate.toLowerCase(),
            scope: testPoll.scope.toLowerCase(),
          },
        }),
  };
}

/**
 * Posts HUMANODE_COMMENTS, each as its author on the chain that holds the files: one planTextTag
 * save at the poll's thread topic, which commentThread names exactly as the Governance thread does
 * (<place words>/talk/<folded poll stem>), from the poll step's place and file name in seed.json.
 */
async function postComments(chain: Chain, efs: import('@efs/sdk').Efs): Promise<void> {
  const [{ createWriter, memoryJournal }, { planTextTag }, naming, { loadWordFold }] =
    await Promise.all([
      import('@efs/sdk/actions'),
      import('@efs/sdk/tags'),
      loadThreadNaming(),
      import('@efs/sdk'),
    ]);
  await loadWordFold();
  const seed = loadSeed(HUMANODE_CONTENT, HUMANODE_NAMES);
  const step = (id: string) => {
    const s = seed.steps.find((x) => x.id === id);
    if (!s) throw new Error(`humanode: seed.json has no step ${id}`);
    return s;
  };
  const topicOf = (poll: HumanodePoll): readonly string[] => {
    const p = step(poll);
    if (p.do !== 'poll') throw new Error(`humanode: ${poll} is not a poll`);
    const at = step(p.in);
    if (at.do !== 'path') throw new Error(`humanode: ${poll} is not at a shared path`);
    const thread = commentThread(naming, { kind: 'path', words: at.words }, p.name);
    if (thread.status !== 'ok')
      throw new Error(`humanode: ${poll} has no thread (${thread.status})`);
    return thread.words;
  };
  const rpc = rpcTo(chain.rpcUrl);
  for (const c of HUMANODE_COMMENTS) {
    const who = persona(c.by);
    const wallet = anvilWallet(rpc, who.address);
    const writer = await createWriter(efs, {
      authorizer: {
        kind: 'eip1193',
        profile: 'direct',
        provider: wallet,
        account: who.address as never,
      },
      journal: memoryJournal(),
    });
    const planned = await planTextTag(efs, writer, { topic: topicOf(c.poll), text: c.text });
    if (planned.status !== 'PLANNED')
      throw new Error(`humanode: ${who.name}'s comment under ${c.poll} is ${planned.status}`);
    const sent = await writer.runSequence(planned.parts as never, {
      batch: 'never',
      settleMs: 120_000,
    });
    if (sent.state !== 'COMPLETE')
      throw new Error(`humanode: ${who.name}'s comment under ${c.poll} answered ${sent.state}`);
  }
}
