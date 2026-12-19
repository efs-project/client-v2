// A re-recorded transcript must still ask everything the one it replaces asked (Issue 190). A replay
// fails on any call its recording lacks and never on a recorded one it doesn't make, so a
// recording that lost a read replays green on the day it is made and red on a day the page is
// fast enough to make that read (PR 187: five recordings made in one batch).
//
// Values can't be compared across recordings: every re-record has fresh block hashes, times and
// record ids. So the check compares, per case, what doesn't change with them:
// - eth_call: the number of calls per contract and selector may not drop;
// - the wallet's methods, in order, and the head-move mark labels, in order, must be the same.
// Measured on main at be2bba6a: 53 cases re-recorded from unchanged code, none flagged; the five
// batch recordings of fdf7ba3e, each flagged against its re-recording.
//
// A call removed on purpose is listed by name with its reason (`--removed <file>`), so the check
// never becomes a habit of waving losses through.
//
// Usage: node tools/transcripts/superset.ts [--base <rev>] [--removed <file.json>]
//   Compares every changed tests/e2e/transcripts/<case>.json against <rev> (default HEAD).
//   The removed file is a JSON array of { case, kind: 'call', to, selector, reason } or
//   { case, kind: 'wallet' | 'marks', reason }.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/** The parts of a transcript this check reads. */
export interface TranscriptShape {
  readonly calls: readonly { readonly request: unknown }[];
  readonly wallet?: readonly { readonly method: string }[];
  readonly marks?: readonly { readonly label: string }[];
}

export type Loss =
  | {
      readonly kind: 'call';
      readonly to: string;
      readonly selector: string;
      readonly before: number;
      readonly after: number;
    }
  | {
      readonly kind: 'wallet';
      readonly before: readonly string[];
      readonly after: readonly string[];
    }
  | {
      readonly kind: 'marks';
      readonly before: readonly string[];
      readonly after: readonly string[];
    };

export interface Removed {
  readonly case: string;
  readonly kind: 'call' | 'wallet' | 'marks';
  readonly to?: string;
  readonly selector?: string;
  readonly reason: string;
}

interface Request {
  readonly method?: string;
  readonly params?: readonly unknown[];
}

/** eth_call counts per `to selector` (both lowercase). */
export function callCounts(t: TranscriptShape): Map<string, number> {
  const counts = new Map<string, number>();
  for (const call of t.calls) {
    const requests = (Array.isArray(call.request) ? call.request : [call.request]) as Request[];
    for (const r of requests) {
      if (r?.method !== 'eth_call') continue;
      const tx = (r.params?.[0] ?? {}) as { to?: string; data?: string };
      const key = `${(tx.to ?? '').toLowerCase()} ${(tx.data ?? '').slice(0, 10).toLowerCase()}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** What `after` lost against `before`: dropped call counts, a changed wallet or mark sequence. */
export function losses(before: TranscriptShape, after: TranscriptShape): Loss[] {
  const out: Loss[] = [];
  const a = callCounts(after);
  for (const [key, n] of callCounts(before)) {
    const m = a.get(key) ?? 0;
    if (m >= n) continue;
    const [to = '', selector = ''] = key.split(' ');
    out.push({ kind: 'call', to, selector, before: n, after: m });
  }
  const wb = (before.wallet ?? []).map((w) => w.method);
  const wa = (after.wallet ?? []).map((w) => w.method);
  if (!same(wb, wa)) out.push({ kind: 'wallet', before: wb, after: wa });
  const mb = (before.marks ?? []).map((m) => m.label);
  const ma = (after.marks ?? []).map((m) => m.label);
  if (!same(mb, ma)) out.push({ kind: 'marks', before: mb, after: ma });
  return out;
}

/** The entry of `removed` that explains `l` in case `name`: one with a reason, naming that loss. */
export function explanation(
  name: string,
  l: Loss,
  removed: readonly Removed[],
): Removed | undefined {
  return removed.find(
    (r) =>
      r.case === name &&
      r.reason.trim() !== '' &&
      r.kind === l.kind &&
      (l.kind !== 'call' ||
        (r.to?.toLowerCase() === l.to && r.selector?.toLowerCase() === l.selector)),
  );
}

export function describeLoss(l: Loss): string {
  if (l.kind === 'call')
    return `eth_call ${l.to} ${l.selector}: ${l.before} before, ${l.after} now`;
  return `${l.kind} changed: [${l.before.join(', ')}] before, [${l.after.join(', ')}] now`;
}

const DIR = 'tests/e2e/transcripts/';
/** Transcripts pass 1 MiB, execFileSync's default buffer (the largest today is 4.1 MB). */
const GIT_SHOW_MAX = 64 * 1024 * 1024;

function main(argv: readonly string[]): number {
  const arg = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const base = arg('--base') ?? 'HEAD';
  const removedFile = arg('--removed');
  const removed = removedFile ? (JSON.parse(readFileSync(removedFile, 'utf8')) as Removed[]) : [];
  const changed = execFileSync('git', ['diff', '--name-only', '--diff-filter=M', base, '--', DIR])
    .toString()
    .split('\n')
    .filter((f) => f.endsWith('.json') && !f.endsWith('.deployment.json'));
  let failed = 0;
  for (const file of changed) {
    const name = file.slice(DIR.length, -'.json'.length);
    const before = JSON.parse(
      execFileSync('git', ['show', `${base}:${file}`], { maxBuffer: GIT_SHOW_MAX }).toString(),
    ) as TranscriptShape;
    const after = JSON.parse(readFileSync(file, 'utf8')) as TranscriptShape;
    let open = 0;
    for (const l of losses(before, after)) {
      const why = explanation(name, l, removed);
      if (!why) open++;
      console.log(
        `${name}: ${describeLoss(l)} (${why ? `removed on purpose: ${why.reason}` : 'NOT EXPLAINED'})`,
      );
    }
    if (open > 0) failed++;
  }
  console.log(
    `transcripts superset: ${changed.length} re-recorded against ${base}, ${failed} lost a call or changed a sequence without a reason`,
  );
  return failed > 0 ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = main(process.argv.slice(2));
