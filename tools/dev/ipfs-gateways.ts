// The local demo's IPFS gateways: `--ipfs-gateway <https origin>` (repeatable), or
// EFS_DEV_IPFS_GATEWAYS (space- or comma-separated). This launcher names none of its own.
//
// - Given: the generated efs.config.json lists exactly these for the dev network (an explicit list
//   replaces the client's default gateways: docs/design/reads.md, "Defaults that protect the
//   person"), and a pack's external (IPFS) steps are read back through them before they are
//   seeded. A picture the gateways don't serve is skipped, saying which; the rest go on.
// - None given: the config is unchanged (the client's defaults apply), and the launcher hands the
//   engine no external step: nothing is published for a picture that isn't pinned, and one line
//   says so.
// The engine always reads an external step back before it publishes it (tools/seed/engine.ts):
// skipping is only this launcher's choice of which steps to hand it.
import type { Seed, Step } from '../seed/content.ts';
import { attemptsText, gatewayOrigins, type ReadBack, SeedStop } from '../seed/engine.ts';
import { errorText } from './keep-up.ts';

export const IPFS_GATEWAY_FLAG = '--ipfs-gateway';
export const IPFS_GATEWAY_ENV = 'EFS_DEV_IPFS_GATEWAYS';

/** The gateways given on the command line, then in the environment: https origins, checked. */
export function ipfsGatewaysFrom(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): string[] {
  const given: string[] = [];
  argv.forEach((a, i) => {
    if (a === IPFS_GATEWAY_FLAG) {
      const v = argv[i + 1];
      if (!v || v.startsWith('--')) throw new Error(`${IPFS_GATEWAY_FLAG} needs an https URL`);
      given.push(v);
    } else if (a.startsWith(`${IPFS_GATEWAY_FLAG}=`))
      given.push(a.slice(IPFS_GATEWAY_FLAG.length + 1));
  });
  given.push(...(env[IPFS_GATEWAY_ENV] ?? '').split(/[\s,]+/).filter(Boolean));
  try {
    return [...new Set(gatewayOrigins(given))];
  } catch (e) {
    throw new Error((e as Error).message.replace(/ Nothing was sent\.$/, ''));
  }
}

/** The dev network's ipfsGateways in efs.config.json (efs-config/1 endpoints), or nothing. */
export function ipfsGatewayConfig(
  origins: readonly string[],
): { ipfsGateways: { url: string; label: string }[] } | Record<string, never> {
  return origins.length
    ? { ipfsGateways: origins.map((o) => ({ url: `${o}/`, label: new URL(o).host })) }
    : {};
}

type ExternalStep = Extract<Step, { do: 'external' }>;

/**
 * The pack the launcher seeds: its external steps only where the gateways serve their bytes now
 * (each read back ONCE: the answer is the launcher's for the whole run, whatever it is), and a line
 * for what it left out, with what each location answered. A read that throws counts as a failed
 * one. With no gateway, every external step is left out and one line says how many, and what the
 * folder shows instead.
 */
export async function chooseExternals(
  seed: Seed,
  origins: readonly string[],
  readBack: ReadBack,
): Promise<{
  readonly seed: Seed;
  readonly lines: readonly string[];
  /** The external steps a gateway was asked for and did not serve (not those with no gateway). */
  readonly refused: ReadonlySet<string>;
}> {
  const ext = seed.steps.filter((s): s is ExternalStep => s.do === 'external');
  const refused = new Set<string>();
  if (ext.length === 0) return { seed, lines: [], refused };
  const lines: string[] = [];
  const drop = new Set<string>();
  // Pictures say "pictures" (the gallery's lines); a pack with other files says "files".
  const what = ext.every((s) => s.mediaType.startsWith('image/')) ? 'picture' : 'file';
  if (origins.length === 0) {
    for (const s of ext) drop.add(s.id);
    const folders = new Set(ext.map((s) => s.in));
    const onChain = seed.steps.filter(
      (s) => s.do === 'file' && folders.has(s.in) && s.mediaType.startsWith('image/'),
    ).length;
    lines.push(
      `${ext.length} IPFS ${what}s skipped: not pinned / no gateway given (${IPFS_GATEWAY_FLAG}). The folder shows its ${onChain} on-chain pictures only.`,
    );
  } else
    for (const s of ext) {
      let answer: string;
      try {
        const r = await readBack(s);
        if (r.status === 'VERIFIED') continue;
        answer = `${r.status}${attemptsText(r.attempts)}`;
      } catch (error) {
        answer = `the read failed: ${errorText(error)}`;
      }
      drop.add(s.id);
      refused.add(s.id);
      lines.push(
        `IPFS ${what} ${s.name} skipped: ${origins.join(', ')} did not serve exactly its bytes (${answer}).`,
      );
    }
  return { seed: leaveOut(seed, drop, (line) => lines.push(line)), lines, refused };
}

/**
 * `seed` without the steps in `drop`, and without what can't stand without them: a poll naming a
 * left-out file as a choice (the games poll), named, and the votes in it. A poll is never sent
 * with a choice that isn't there (its bytes are made from its choices' revisions).
 */
export function leaveOut(seed: Seed, drop: ReadonlySet<string>, say: (line: string) => void): Seed {
  const gone = new Set(drop);
  for (const s of seed.steps)
    if (s.do === 'poll' && s.choices.some((c) => gone.has(c.target))) {
      gone.add(s.id);
      say(
        `Poll ${s.name} left out: a file it offers as a choice is left out; nothing was sent for it.`,
      );
    }
  for (const s of seed.steps) if (s.do === 'vote' && gone.has(s.poll)) gone.add(s.id);
  return { ...seed, steps: seed.steps.filter((s) => !gone.has(s.id)) };
}

/** The steps a shelf (a path step) holds directly: what is put in it. */
const inShelf = (s: Step, shelf: string) =>
  (s.do === 'file' || s.do === 'external' || s.do === 'link' || s.do === 'poll') && s.in === shelf;

/**
 * A shelf goes in whole or not at all (client lead 2026-12-14). A shelf is a path step of
 * `original` that holds files. It is left out, with every step in it, its marks and the votes in
 * its polls, when none of its files is left in `seed` (no empty folder, no mark for one), or when a
 * gateway refused any of its files (`refused`): a folder is never made for the few that a public
 * gateway happened to serve. One line says which shelf, and why. Files left out for having no
 * gateway at all (the local fallback, markdownOnLedgerWithoutGateway) leave the rest standing.
 */
export function wholeShelves(
  original: Seed,
  seed: Seed,
  refused: ReadonlySet<string>,
): { readonly seed: Seed; readonly lines: readonly string[] } {
  const here = new Set(seed.steps.map((s) => s.id));
  const gone = new Set<string>();
  const lines: string[] = [];
  for (const shelf of original.steps) {
    if (shelf.do !== 'path' || !here.has(shelf.id)) continue;
    const held = original.steps.filter((s) => inShelf(s, shelf.id) && s.do !== 'poll');
    if (held.length === 0) continue;
    const kept = held.filter((s) => here.has(s.id));
    const turnedAway = held.filter((s) => refused.has(s.id));
    if (kept.length > 0 && turnedAway.length === 0) continue;
    const where = `/${shelf.words.join('/')}/`;
    lines.push(
      kept.length === 0
        ? `Shelf ${where} left out: none of its ${held.length} files is here; no folder or mark made for it.`
        : `Shelf ${where} left out whole: the gateways did not serve ${turnedAway.length} of its ${held.length} files, and a shelf goes in whole or not at all.`,
    );
    gone.add(shelf.id);
    for (const s of seed.steps) {
      if (inShelf(s, shelf.id)) gone.add(s.id);
      if (s.do === 'mark' && s.words.join('/') === shelf.words.join('/')) gone.add(s.id);
    }
  }
  for (const s of seed.steps) if (s.do === 'vote' && gone.has(s.poll)) gone.add(s.id);
  if (gone.size === 0) return { seed, lines };
  return { seed: { ...seed, steps: seed.steps.filter((s) => !gone.has(s.id)) }, lines };
}

/**
 * Runs a pack whose external steps the launcher has read back once (chooseExternals), at most
 * twice: when the engine stops (a gateway that served a step to the launcher refuses it to the
 * engine's own check or the planner's), every external step not yet done is left out, each named,
 * and the rest of the pack is run once more. Never once per dropped step: each run of the engine
 * reads the pack's external steps again (its checkExternals), so a loop would multiply the reads
 * against a gateway that is already refusing them. A stop with no external step left to drop, or
 * a second stop, is the pack's failure.
 */
export async function runLeavingOutExternals<R>(
  seed: Seed,
  run: (seed: Seed) => Promise<R>,
  done: (id: string) => boolean,
  say: (line: string) => void,
  /** Leave a shelf out whole when any file in it is left out here (wholeShelves). */
  whole = false,
): Promise<R> {
  try {
    return await run(seed);
  } catch (error) {
    if (!(error instanceof SeedStop)) throw error;
    const left = seed.steps.filter((s): s is ExternalStep => s.do === 'external' && !done(s.id));
    if (left.length === 0) throw error;
    say(`IPFS read-back refused while seeding: ${error.message}`);
    for (const s of left)
      say(`IPFS file ${s.name} left out: not read back again this run; nothing was sent for it.`);
    const drop = new Set(left.map((s) => s.id));
    const rest = leaveOut(seed, drop, say);
    const kept = whole ? wholeShelves(seed, rest, drop) : { seed: rest, lines: [] };
    for (const line of kept.lines) say(line);
    return await run(kept.seed);
  }
}

/** The largest text a file step carries on the ledger: content.ts's MAX_TEXT (16 KiB). */
export const LEDGER_TEXT_MAX = 16 * 1024;

/**
 * A launcher choice for local chains only (never seed:network): with no gateway given, a pack's
 * external Markdown of up to LEDGER_TEXT_MAX bytes is put on the ledger instead, as a file step
 * with the same bytes, so the shelf still reads; larger Markdown is left out, named. With a
 * gateway, the pack is unchanged (chooseExternals reads each file back). Pictures and other
 * external files are left to chooseExternals.
 */
export function markdownOnLedgerWithoutGateway(
  seed: Seed,
  origins: readonly string[],
): { readonly seed: Seed; readonly lines: readonly string[] } {
  if (origins.length > 0) return { seed, lines: [] };
  const md = seed.steps.filter(
    (s): s is ExternalStep => s.do === 'external' && s.mediaType === 'text/markdown',
  );
  if (md.length === 0) return { seed, lines: [] };
  const big: string[] = [];
  let moved = 0;
  const steps = seed.steps.flatMap((s): Step[] => {
    if (s.do !== 'external' || s.mediaType !== 'text/markdown') return [s];
    const bytes = seed.external.get(s.id);
    if (!bytes) throw new Error(`launcher: no bytes for ${s.id}`);
    if (bytes.length > LEDGER_TEXT_MAX) {
      big.push(s.name);
      return [];
    }
    moved++;
    // content.ts refused a placeholder in external text, so these bytes are published as they are.
    return [
      {
        id: s.id,
        by: s.by,
        do: 'file',
        in: s.in,
        name: s.name,
        text: new TextDecoder('utf-8', { fatal: true }).decode(bytes),
        mediaType: 'text/markdown',
      },
    ];
  });
  const lines = [
    `${moved} Markdown files put on the ledger instead of IPFS: no gateway given (${IPFS_GATEWAY_FLAG}). Local chain only.`,
    ...(big.length
      ? [
          `${big.length} Markdown files over ${LEDGER_TEXT_MAX / 1024} KiB skipped (IPFS only, no gateway given): ${big.join(', ')}.`,
        ]
      : []),
  ];
  return { seed: { ...seed, steps }, lines };
}
