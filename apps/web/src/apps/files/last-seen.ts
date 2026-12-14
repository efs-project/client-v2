// "Last seen": what this browser last saw at a place, shown at once on the next visit while the
// place is read again (stale-while-revalidate; James, 2026-12-14: "the second time should be
// instant"). Pure: the record's shape, its key, its checks and its size rules. The store is
// last-seen-db.ts; the service that reads and writes it is last-seen-service.ts.
//
// What a record holds, for one place in one reader context:
// - `look`: the theme the place's look poll last chose, as the verified bytes the fresh read had
//   (the theme file and its images). Never CSS: shown again only by running those bytes through
//   the same parser, contrast floor and themeCss as a fresh read (theme-load.ts themeFromBytes).
// - `wiki`: the text the Wiki last showed in the wiki page's place (the voted front page, or the
//   wiki page itself), rendered again through the same Markdown path, labelled as last seen.
// - `polls`: each poll's counts as last read, with the count chain, counter and block, labelled as
//   last seen and never with a vote button.
//
// Display only. Nothing that can cause or shape a send reads a record: votes, plans, the place
// checks before a vote and the claim store read the chain as before (poll-model.ts mayStillVote,
// place-settings.ts placeStillSelects).

/** The database (platform/last-seen-forget.ts) and its one store: beside efs-vote-claims, its own. */
export { LAST_SEEN_DB } from '../../platform/last-seen-forget.ts';
export const LAST_SEEN_STORE = 'places';
/** The index the oldest records are found by, to drop them past LAST_SEEN_PLACES_MAX. */
export const LAST_SEEN_ORDER = 'seenAt';

/**
 * How many places are remembered: the most recently seen ones, the oldest dropped first. Enough for
 * the places a person moves between in a session or two; with LAST_SEEN_RECORD_MAX_BYTES it keeps
 * the whole store under about 15 MiB in the worst case (most records are a few KiB: a theme with
 * no images and a page of text).
 */
export const LAST_SEEN_PLACES_MAX = 24;

/**
 * The most one record may hold, in bytes: the largest theme a fresh read accepts (a 16 KiB theme
 * file and 8 images of 64 KiB: 528 KiB, theme-file.ts THEME_FILE_MAX_BYTES, view-model.ts) plus
 * 112 KiB for the front page and the poll counts. A piece that would take a record over it is
 * not remembered (never cut short): the place then loads that piece cold, as today.
 */
export const LAST_SEEN_RECORD_MAX_BYTES = 640 * 1024;

/**
 * How long opening the app waits for a record before showing the panes anyway. A remembered look is
 * only worth anything if it is there at the first paint, and only a moment's wait is worth it for
 * something display-only: past this, the panes show in the app's look and the fresh read goes on.
 */
export const LAST_SEEN_WAIT_MS = 300;

export interface LastSeenLook {
  /** The look poll that chose it (governance.ts pollIdentity: its file and its entry's author). */
  readonly poll: string;
  /** Where that poll is (the place, or the nearest folder above with one). */
  readonly at: string;
  /** The winning choice's target: the theme file's revision. */
  readonly target: string;
  readonly label: string;
  /** The theme file's verified bytes. */
  readonly theme: Uint8Array;
  /** Each image the theme names (its path, joined by "/"), as verified bytes. */
  readonly images: readonly { readonly names: string; readonly bytes: Uint8Array }[];
  readonly seenAt: number;
}

export interface LastSeenWiki {
  /** A front page a poll chose (`front`), or the folder's own wiki page (`readme`). */
  readonly kind: 'front' | 'readme';
  /** The front-page poll that chose it (pollIdentity): `front` only. */
  readonly poll?: string;
  /** The page's revision (`front`) or file (`readme`). */
  readonly target: string;
  readonly text: string;
  readonly truncated: boolean;
  readonly seenAt: number;
}

export interface LastSeenPoll {
  readonly countChain: number;
  /** Lowercase; '' when the SDK read no counter. */
  readonly counter: string;
  /** The count chain's block the counts were read at (decimal). */
  readonly block: string;
  readonly question: string;
  readonly choices: readonly { readonly label: string; readonly count: string }[];
  /** The winning choice's index (-1: none applies, a look poll with no votes). */
  readonly winner: number;
  readonly seenAt: number;
}

export interface LastSeenRecord {
  readonly v: 1;
  /** The last write: the oldest records are dropped first. */
  readonly seenAt: number;
  /** The verified deployment it was seen in (deploymentId). */
  readonly deployment: string;
  /** The Lens the place was read in (its principals, lowercase). */
  readonly lens: readonly string[];
  /** The reading account, lowercase; '' for a guest. */
  readonly reader: string;
  /** The place (navigation.ts parentKey): the folder's own identity. */
  readonly place: string;
  readonly look?: LastSeenLook;
  readonly wiki?: LastSeenWiki;
  readonly polls?: Readonly<Record<string, LastSeenPoll>>;
}

/** The context a record is for, as the fresh reads confirm it. */
export type LastSeenBase = Pick<LastSeenRecord, 'deployment' | 'lens' | 'reader' | 'place'>;

/**
 * Where a record is found, before anything is read: the network in view (its chain and ledger, as
 * the operator's config names them), the route's link (the SDK's, as given: never parsed here), the
 * reading account and the Lens the person set (their own list, else the site's). The record itself
 * names the verified deployment, the place and the full Lens; a fresh read that disagrees with any
 * of them drops it.
 */
export function lookupKey(o: {
  readonly chainId: number;
  readonly core: string;
  readonly link: string;
  readonly reader: string | undefined;
  readonly lens: readonly string[] | undefined;
}): string {
  return JSON.stringify([
    o.chainId,
    o.core.toLowerCase(),
    o.link,
    (o.reader ?? '').toLowerCase(),
    (o.lens ?? []).map((p) => p.toLowerCase()),
  ]);
}

/** A deployment as one string (look.ts lookKey's parts). */
export function deploymentId(d: {
  readonly chainId: number;
  readonly realmId: string;
  readonly ledger: string;
  readonly genesisBlockHash?: string | undefined;
}): string {
  return [d.chainId, d.realmId, d.ledger, d.genesisBlockHash ?? ''].join(':').toLowerCase();
}

/** Whether a record is for this context: every part must agree. */
export function sameBase(r: LastSeenBase, b: LastSeenBase): boolean {
  return (
    r.deployment === b.deployment &&
    r.reader === b.reader &&
    r.place === b.place &&
    r.lens.length === b.lens.length &&
    r.lens.every((p, i) => p === b.lens[i])
  );
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isString = (v: unknown, max = 4096): v is string => typeof v === 'string' && v.length <= max;
const isTime = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= Date.now() + 60_000;
const isDecimal = (v: unknown): v is string => isString(v, 80) && /^\d+$/.test(v);

function parseLook(v: unknown): LastSeenLook | undefined {
  if (!isObject(v)) return undefined;
  const { poll, at, target, label, theme, images, seenAt } = v;
  if (!isString(poll) || !isString(at) || !isString(target) || !isString(label)) return undefined;
  if (!(theme instanceof Uint8Array) || !Array.isArray(images) || !isTime(seenAt)) return undefined;
  const kept: { names: string; bytes: Uint8Array }[] = [];
  for (const i of images) {
    if (!isObject(i) || !isString(i.names) || !(i.bytes instanceof Uint8Array)) return undefined;
    kept.push({ names: i.names, bytes: i.bytes });
  }
  return { poll, at, target, label, theme, images: kept, seenAt };
}

function parseWiki(v: unknown): LastSeenWiki | undefined {
  if (!isObject(v)) return undefined;
  const { kind, poll, target, text, truncated, seenAt } = v;
  if (kind !== 'front' && kind !== 'readme') return undefined;
  if (kind === 'front' ? !isString(poll) : poll !== undefined) return undefined;
  if (!isString(target) || !isString(text, LAST_SEEN_RECORD_MAX_BYTES)) return undefined;
  if (typeof truncated !== 'boolean' || !isTime(seenAt)) return undefined;
  return {
    kind,
    ...(kind === 'front' ? { poll: poll as string } : {}),
    target,
    text,
    truncated,
    seenAt,
  };
}

function parsePoll(v: unknown): LastSeenPoll | undefined {
  if (!isObject(v)) return undefined;
  const { countChain, counter, block, question, choices, winner, seenAt } = v;
  if (typeof countChain !== 'number' || !Number.isSafeInteger(countChain)) return undefined;
  if (!isString(counter, 64) || !isDecimal(block) || !isString(question)) return undefined;
  if (!Array.isArray(choices) || choices.length === 0 || choices.length > 256) return undefined;
  if (typeof winner !== 'number' || !Number.isInteger(winner) || winner < -1) return undefined;
  if (winner >= choices.length || !isTime(seenAt)) return undefined;
  const kept: { label: string; count: string }[] = [];
  for (const c of choices) {
    if (!isObject(c) || !isString(c.label) || !isDecimal(c.count)) return undefined;
    kept.push({ label: c.label, count: c.count });
  }
  return { countChain, counter, block, question, choices: kept, winner, seenAt };
}

/**
 * A stored value as a record, or undefined when anything in it isn't what this client writes (a
 * newer client's, a damaged one, one changed by hand): such a record is deleted, never half-used.
 */
export function parseRecord(raw: unknown): LastSeenRecord | undefined {
  if (!isObject(raw) || raw.v !== 1) return undefined;
  const { seenAt, deployment, lens, reader, place, look, wiki, polls } = raw;
  if (!isTime(seenAt) || !isString(deployment) || !isString(reader, 200) || !isString(place))
    return undefined;
  if (!Array.isArray(lens) || lens.length > 1024 || !lens.every((p) => isString(p, 200)))
    return undefined;
  const out: {
    -readonly [K in keyof LastSeenRecord]: LastSeenRecord[K];
  } = { v: 1, seenAt, deployment, lens: lens as string[], reader, place };
  if (look !== undefined) {
    const l = parseLook(look);
    if (!l) return undefined;
    out.look = l;
  }
  if (wiki !== undefined) {
    const w = parseWiki(wiki);
    if (!w) return undefined;
    out.wiki = w;
  }
  if (polls !== undefined) {
    if (!isObject(polls)) return undefined;
    const kept: Record<string, LastSeenPoll> = {};
    for (const [id, p] of Object.entries(polls)) {
      const parsed = parsePoll(p);
      if (!parsed || !isString(id, 200)) return undefined;
      kept[id] = parsed;
    }
    out.polls = kept;
  }
  if (recordBytes(out) > LAST_SEEN_RECORD_MAX_BYTES) return undefined;
  return out;
}

const utf8 = (s: string) => new TextEncoder().encode(s).length;

/** About how many bytes a record holds: its bytes and text, and its other fields as JSON. */
export function recordBytes(r: LastSeenRecord): number {
  const look = r.look
    ? r.look.theme.length + r.look.images.reduce((n, i) => n + i.bytes.length + utf8(i.names), 0)
    : 0;
  const wiki = r.wiki ? utf8(r.wiki.text) : 0;
  const rest = JSON.stringify({
    ...r,
    look: r.look ? { ...r.look, theme: 0, images: r.look.images.length } : undefined,
    wiki: r.wiki ? { ...r.wiki, text: 0 } : undefined,
  });
  return look + wiki + utf8(rest);
}

export type LastSeenPart =
  | { readonly kind: 'look'; readonly look: LastSeenLook }
  | { readonly kind: 'wiki'; readonly wiki: LastSeenWiki }
  | { readonly kind: 'poll'; readonly id: string; readonly poll: LastSeenPoll }
  /** A piece no longer there (the place's poll gone, its page gone): forgotten. */
  | { readonly kind: 'drop'; readonly part: 'look' | 'wiki' };

/**
 * A record with one piece put in (or dropped), for `base`: a stored record for another context
 * (another place behind the same link, another deployment) is replaced, never mixed. A piece that
 * would take the record over LAST_SEEN_RECORD_MAX_BYTES is left out, and the record kept as it was
 * (`undefined`: nothing to write).
 */
export function withPart(
  current: LastSeenRecord | undefined,
  base: LastSeenBase,
  part: LastSeenPart,
  now: number,
): LastSeenRecord | undefined {
  const kept = current && sameBase(current, base) ? current : undefined;
  const start: LastSeenRecord = kept ?? { v: 1, seenAt: now, ...base };
  let next: LastSeenRecord;
  switch (part.kind) {
    case 'look':
      next = { ...start, look: part.look };
      break;
    case 'wiki':
      next = { ...start, wiki: part.wiki };
      break;
    case 'poll':
      next = { ...start, polls: { ...start.polls, [part.id]: part.poll } };
      break;
    case 'drop': {
      if (!kept || kept[part.part] === undefined) return undefined;
      const { [part.part]: _gone, ...rest } = kept;
      next = rest as LastSeenRecord;
      break;
    }
  }
  if (recordBytes(next) > LAST_SEEN_RECORD_MAX_BYTES) return undefined;
  return { ...next, seenAt: now };
}

/** The same counts at the same block as already remembered: nothing to write. */
export function samePoll(a: LastSeenPoll | undefined, b: LastSeenPoll): boolean {
  return (
    a !== undefined &&
    a.block === b.block &&
    a.countChain === b.countChain &&
    a.counter === b.counter &&
    a.winner === b.winner &&
    a.question === b.question &&
    a.choices.length === b.choices.length &&
    a.choices.every((c, i) => c.label === b.choices[i]?.label && c.count === b.choices[i]?.count)
  );
}
