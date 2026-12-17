// The seed's command line (tools/seed/seed.ts runCli), run as its own process by the lying-node tests
// (seed-lying-node.spec.ts), with one test-only addition: it can stop dead (SIGKILL, no cleanup) right
// after a chosen write of the progress record or a curator's journal, the way a crash or a power cut
// stops it. Never used outside those tests.
//
//   node tests/e2e/seed-driver.ts <spec.json>
//
// spec.json: { argv: [...], kill?: KillAt, countPins?: CountPins }. Keys come from EFS_SEED_KEY_A/_B.

import { readFileSync } from 'node:fs';
import type { Journal } from '@efs/sdk/actions';
import type { CuratorKey } from '../../tools/seed/content.ts';
import type { CountPins } from '../../tools/seed/poll/count-pins.ts';
import type { Progress, StepRecord } from '../../tools/seed/progress.ts';
import { runCli } from '../../tools/seed/seed.ts';

/** Where to stop: the `nth` (default 1) write matching this, for `step`. */
export type KillAt =
  | {
      readonly at: 'progress';
      readonly step: string;
      readonly state: 'started' | 'done';
      /** A started record that names its save (true), or not yet (false); either when absent. */
      readonly withSequence?: boolean;
      readonly nth?: number;
    }
  | {
      readonly at: 'sequence';
      readonly step: string;
      /** The sequence record's state (NOT_STARTED, IN_FLIGHT, COMPLETE…). */
      readonly state?: string;
      /** Its first part has a plan (true) or not yet (false). */
      readonly planned?: boolean;
      /** COMPLETE and final. */
      readonly final?: boolean;
      readonly nth?: number;
    }
  | {
      readonly at: 'attempt';
      readonly step: string;
      /** The attempt's stage (SUBMISSION_POSSIBLE, SUBMITTED, COMMITTED…). */
      readonly stage?: string;
      /** The write that notes a receipt on it. */
      readonly receipt?: boolean;
      readonly nth?: number;
    };

export interface DriverSpec {
  readonly argv: readonly string[];
  readonly kill?: KillAt;
  readonly countPins?: CountPins;
  readonly settleTimeoutMs?: number;
  /** Moves this process's clock (Date.now) by this much: a test standing in for an operator who waited. */
  readonly clockOffsetMs?: number;
  /**
   * A stub IPFS gateway at this origin (an https origin the run names with --ipfs-gateway): it
   * answers `<origin>/ipfs/<cid>` with these bytes (base64, by CID) and 404 for any other CID.
   * No network: every other request goes to the real fetch.
   */
  readonly gateway?: { readonly origin: string; readonly files: Readonly<Record<string, string>> };
}

const spec = JSON.parse(readFileSync(process.argv[2] as string, 'utf8')) as DriverSpec;
const kill = spec.kill;
if (spec.clockOffsetMs) {
  const real = Date.now;
  const offset = spec.clockOffsetMs;
  Date.now = () => real() + offset;
}
if (spec.gateway) {
  const { origin, files } = spec.gateway;
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(`${origin}/ipfs/`)) return real(input, init);
    const b64 = files[url.slice(`${origin}/ipfs/`.length).replace(/[/?#].*$/, '')];
    return b64 === undefined
      ? new Response('not found', { status: 404 })
      : new Response(Buffer.from(b64, 'base64'), { status: 200 });
  }) as typeof fetch;
}
let current: string | undefined;
let seen = 0;
const die = () => {
  process.stdout.write(`\n[driver] killed at ${JSON.stringify(kill)}\n`);
  process.kill(process.pid, 'SIGKILL');
};
const hit = (matches: boolean) => {
  if (!matches) return;
  seen++;
  if (seen === (kill?.nth ?? 1)) die();
};

const progress = (p: Progress): Progress => ({
  get: (id) => p.get(id),
  all: () => p.all(),
  stepDigest: (s) => p.stepDigest(s),
  put: (id: string, r: StepRecord) => {
    if (r.state === 'started') current = id;
    p.put(id, r);
    if (kill?.at === 'progress' && kill.step === id)
      hit(
        r.state === kill.state &&
          (kill.withSequence === undefined ||
            (r.state === 'started' && Boolean(r.sequenceId) === kill.withSequence)),
      );
  },
});

const journal = (_k: CuratorKey, j: Journal): Journal => ({
  durable: j.durable,
  put: async (record) => {
    await j.put(record);
    if (kill?.at !== 'attempt' || kill.step !== current) return;
    const a = record as { stage?: string; receipt?: unknown };
    hit(
      (kill.stage === undefined || a.stage === kill.stage) &&
        (kill.receipt === undefined || Boolean(a.receipt) === kill.receipt),
    );
  },
  get: (planId) => j.get(planId),
  unresolved: (lock) => j.unresolved(lock),
  putSequence: async (record) => {
    await j.putSequence(record);
    if (kill?.at !== 'sequence' || kill.step !== current) return;
    const r = record as {
      state?: string;
      final?: boolean;
      parts?: readonly { planId?: string }[];
    };
    hit(
      (kill.state === undefined || r.state === kill.state) &&
        (kill.planned === undefined || Boolean(r.parts?.[0]?.planId) === kill.planned) &&
        (kill.final === undefined || Boolean(r.final) === kill.final),
    );
  },
  getSequence: (id) => j.getSequence(id),
  openSequences: (lock) => j.openSequences(lock),
  withLock: (lock, wait, fn) => j.withLock(lock, wait, fn),
});

runCli(spec.argv, {
  progress,
  journal,
  ...(spec.countPins ? { countPins: spec.countPins } : {}),
  ...(spec.settleTimeoutMs !== undefined ? { settleTimeoutMs: spec.settleTimeoutMs } : {}),
}).then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(e instanceof Error ? (e.stack ?? e.message) : e);
    process.exit(3);
  },
);
