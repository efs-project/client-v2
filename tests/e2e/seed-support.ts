// Support for the seed's lying-node tests (seed-lying-node.spec.ts): a fixture chain behind the node
// double (tools/testing/node-double.ts), the seed's command line run as its own process
// (seed-driver.ts), and what the chain holds after a run, to compare one run with another.
//
// Ports: EFS_SEED_TEST_PORTS ("LO-HI", default 7690-7696), never the OS's choice.

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { rpcTo } from '../../tools/dev/demo.ts';
import { loadSeed, type Seed } from '../../tools/seed/content.ts';
import { PUBLIC_DEV_MNEMONIC } from '../../tools/seed/keys.ts';
import type { StepOut } from '../../tools/seed/progress.ts';
import { type Lies, type NodeDouble, startNodeDouble } from '../../tools/testing/node-double.ts';
import type { DriverSpec } from './seed-driver.ts';

export const SEED_PACK = resolve(import.meta.dirname, 'seed-pack');
const DRIVER = resolve(import.meta.dirname, 'seed-driver.ts');

const range = (): [number, number] => {
  const [lo, hi] = (process.env.EFS_SEED_TEST_PORTS ?? '7690-7696').split('-').map(Number);
  return [lo as number, hi as number];
};
const taken = new Set<number>();
/** A free loopback port in EFS_SEED_TEST_PORTS. */
export async function seedTestPort(): Promise<number> {
  const free = (port: number) =>
    new Promise<boolean>((done) => {
      const s = createServer();
      s.once('error', () => done(false));
      s.listen(port, '127.0.0.1', () => s.close(() => done(true)));
    });
  const [lo, hi] = range();
  for (let p = lo; p <= hi; p++) {
    if (taken.has(p)) continue;
    if (await free(p)) {
      taken.add(p);
      return p;
    }
  }
  throw new Error(`no free port in EFS_SEED_TEST_PORTS ${lo}-${hi}`);
}
const release = (...ports: number[]) => {
  for (const p of ports) taken.delete(p);
};

/**
 * Start something on a port from the range, moving to the next port when another test worker took
 * this one first. `taken` is one worker's memory, and the probe in seedTestPort and the bind are
 * two steps, so two workers starting at once can both be handed the same port (CI, 2026-12-14:
 * "PORT_BUSY: port 7691 is bound by a process outside the registry"). A port that turned out busy
 * stays in `taken` while this call looks further, so it is not handed out twice, and is given back
 * when the call ends: the other worker will free it. One try per port in the range at most: after
 * that the range really is full, and the last error says so.
 */
async function onFreePort<T>(
  start: (port: number) => Promise<T>,
): Promise<{ port: number; value: T }> {
  const [lo, hi] = range();
  const busy: number[] = [];
  let last: unknown;
  try {
    for (let tries = hi - lo + 1; tries > 0; tries--) {
      const port = await seedTestPort();
      try {
        return { port, value: await start(port) };
      } catch (e) {
        if (!/PORT_BUSY|EADDRINUSE/.test(String((e as Error)?.message ?? e))) throw e;
        busy.push(port);
        last = e;
      }
    }
    throw last;
  } finally {
    release(...busy);
  }
}

/** Anvil's public dev keys #1 and #3 (local chains only: the seed refuses them anywhere else). */
export async function curatorKeys(): Promise<{
  a: string;
  b: string;
  accounts: { a: string; b: string };
}> {
  const { mnemonicToAccount } = await import('viem/accounts');
  const { toHex } = await import('viem');
  const at = (i: number) => {
    const acct = mnemonicToAccount(PUBLIC_DEV_MNEMONIC, { addressIndex: i });
    return {
      key: toHex(acct.getHdKey().privateKey as Uint8Array),
      address: acct.address.toLowerCase(),
    };
  };
  const a = at(1);
  const b = at(3);
  return { a: a.key, b: b.key, accounts: { a: a.address, b: b.address } };
}

/** A fresh fixture chain with the node double in front of it, mining a block a second. */
export interface SeedChain {
  /** The node itself (the truth). */
  readonly anvilUrl: string;
  /** The double: what the seed is given. */
  readonly double: NodeDouble;
  readonly deploymentPath: string;
  readonly deployment: Record<string, unknown>;
  readonly state: string;
  readonly rpc: ReturnType<typeof rpcTo>;
  stop(): Promise<void>;
}

export async function startSeedChain(lies: Lies = {}): Promise<SeedChain> {
  const { startFixtureChain } = await import('@efs/fixture');
  const { port, value: chain } = await onFreePort((port) =>
    startFixtureChain({
      port,
      ttlSeconds: 1800,
      ...(process.env.ANVIL_PATH ? { anvilPath: process.env.ANVIL_PATH } : {}),
    }),
  );
  const rpc = rpcTo(chain.rpcUrl);
  // Blocks keep coming, as on a real chain (finality needs blocks after a save's).
  await rpc('evm_setIntervalMining', [1]);
  const { port: dport, value: double } = await onFreePort((p) =>
    startNodeDouble({ upstream: chain.rpcUrl, port: p, lies }),
  );
  const state = mkdtempSync(join(tmpdir(), 'efs-seed-state-'));
  return {
    anvilUrl: chain.rpcUrl,
    double,
    deploymentPath: chain.deploymentPath,
    deployment: chain.deployment,
    state,
    rpc,
    async stop() {
      await double.stop();
      await chain.stop();
      rmSync(state, { recursive: true, force: true });
      rmSync(`${state}.backups`, { recursive: true, force: true });
      release(port, dport);
    },
  };
}

export interface CliRun {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly out: string;
  /** The run was stopped by a kill point. */
  readonly killed: boolean;
}

/**
 * Runs `pnpm seed:network` (through the driver) against the double: the test pack by default, its
 * state in the chain's state folder.
 */
export async function runSeedCli(
  c: SeedChain,
  o: {
    readonly content?: string;
    /** Another deployment document (a changed copy of the chain's). */
    readonly deployment?: string;
    readonly kill?: DriverSpec['kill'];
    readonly extra?: readonly string[];
    readonly countPins?: DriverSpec['countPins'];
    /** How long a save still in flight is settled before the run stops (the CLI's default is 10 min). */
    readonly settleTimeoutMs?: number;
    /** Moves the run's clock (a test standing in for an operator who waited). */
    readonly clockOffsetMs?: number;
    /** A stub IPFS gateway inside the run (seed-driver.ts DriverSpec.gateway). */
    readonly gateway?: DriverSpec['gateway'];
    readonly env?: Readonly<Record<string, string>>;
    /** Called with the child's pid once it runs (a test can kill it from the double). */
    readonly started?: (pid: number) => void;
  } = {},
): Promise<CliRun> {
  const keys = await curatorKeys();
  const spec: DriverSpec = {
    argv: [
      '--deployment',
      o.deployment ?? c.deploymentPath,
      '--rpc',
      c.double.url,
      '--content',
      o.content ?? SEED_PACK,
      '--state',
      c.state,
      ...(o.extra ?? []),
    ],
    ...(o.kill ? { kill: o.kill } : {}),
    ...(o.countPins ? { countPins: o.countPins } : {}),
    ...(o.settleTimeoutMs !== undefined ? { settleTimeoutMs: o.settleTimeoutMs } : {}),
    ...(o.clockOffsetMs !== undefined ? { clockOffsetMs: o.clockOffsetMs } : {}),
    ...(o.gateway ? { gateway: o.gateway } : {}),
  };
  const specPath = join(mkdtempSync(join(tmpdir(), 'efs-seed-spec-')), 'spec.json');
  writeFileSync(specPath, JSON.stringify(spec));
  return new Promise((done) => {
    const child = spawn(process.execPath, [DRIVER, specPath], {
      env: {
        ...process.env,
        EFS_SEED_COUNT_RPC: '',
        EFS_SEED_KEY_A: keys.a,
        EFS_SEED_KEY_B: keys.b,
        ...(o.env ?? {}),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (child.pid) o.started?.(child.pid);
    let out = '';
    child.stdout.on('data', (d: Buffer) => {
      out += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      out += d.toString('utf8');
    });
    child.on('close', (code, signal) => {
      rmSync(dirname(specPath), { recursive: true, force: true });
      done({ code, signal, out, killed: signal === 'SIGKILL' });
    });
  });
}

/** The progress record a run left. */
export async function progressOf(
  c: SeedChain,
): Promise<
  Record<string, { state: string; out?: StepOut; planned?: StepOut; sequenceId?: string }>
> {
  const { readFileSync, existsSync } = await import('node:fs');
  const path = join(c.state, 'progress.json');
  if (!existsSync(path)) return {};
  return (JSON.parse(readFileSync(path, 'utf8')) as { steps: never }).steps;
}

/** Each curator's transaction count on the node itself: what was sent, refused sends included. */
export async function sendsOf(c: SeedChain): Promise<{ a: number; b: number }> {
  const { accounts } = await curatorKeys();
  const n = async (x: string) =>
    Number(BigInt((await c.rpc('eth_getTransactionCount', [x, 'latest'])) as string));
  return { a: await n(accounts.a), b: await n(accounts.b) };
}

/** The block of `account`'s newest transaction, searched back from the head (the node itself). */
export async function lastTxBlockOf(c: SeedChain, account: string): Promise<bigint> {
  const head = BigInt((await c.rpc('eth_blockNumber')) as string);
  for (let n = head; n >= 0n; n--) {
    const b = (await c.rpc('eth_getBlockByNumber', [`0x${n.toString(16)}`, true])) as {
      transactions: { from: string }[];
    };
    if (b.transactions.some((t) => t.from.toLowerCase() === account.toLowerCase())) return n;
  }
  throw new Error(`no transaction from ${account}`);
}

/**
 * What the chain holds for a pack, read from the node itself under the two curators' Lens: each
 * folder and path step's rows (name, kind, whose, and the bytes' sha256 of the version shown), and
 * each file step's version as each curator holds it. Ids that a run makes afresh (a file's subject,
 * a folder's record) are left out, so two runs of one pack compare equal when they made the same.
 */
export async function chainListing(
  c: SeedChain,
  o: { readonly content?: string; readonly outputs: Readonly<Record<string, { out?: StepOut }>> },
): Promise<unknown> {
  const { createEfs, loadWordFold } = await import('@efs/sdk');
  await loadWordFold();
  const files = await import('@efs/sdk/files');
  const seed: Seed = loadSeed(o.content ?? SEED_PACK);
  const { accounts } = await curatorKeys();
  // A principal is the address in a 32-byte word.
  const who = (x: string | null | undefined) => {
    const addr = x ? `0x${x.toLowerCase().slice(-40)}` : undefined;
    return addr === accounts.a ? 'a' : addr === accounts.b ? 'b' : (x ?? null);
  };
  // The ids a run makes afresh, by the step that made them: a file's bytes that name one (a poll's
  // choices) are compared with the step's id in its place.
  const ids = new Map<string, string>();
  for (const [id, r] of Object.entries(o.outputs)) {
    const v = r.out;
    if (v?.kind === 'file' || v?.kind === 'edit') {
      ids.set(v.subject.toLowerCase(), `<${id}:file>`);
      ids.set(v.revision.toLowerCase(), `<${id}:revision>`);
    }
    if (v?.kind === 'folder' && v.ref.kind === 'folder')
      ids.set(v.ref.directory.toLowerCase(), `<${id}:folder>`);
  }
  const { createHash } = await import('node:crypto');
  // Short texts as they are (a diff then shows what differs), longer ones by their sha256.
  const normalized = (bytes: Uint8Array) => {
    const text = new TextDecoder()
      .decode(bytes)
      .replace(/0x[0-9a-fA-F]{64}/g, (h) => ids.get(h.toLowerCase()) ?? h);
    return text.length <= 600 ? text : createHash('sha256').update(text).digest('hex');
  };
  const efs = createEfs({ rpcs: [c.anvilUrl], deployment: c.deployment as never });
  const lens = efs.lens.from([accounts.a as never, accounts.b as never]);
  const shaOf = async (subject: string, l: unknown) => {
    const r = await files.openFile(
      efs,
      { kind: 'file', subject: subject as never },
      { lens: l as never },
    );
    if (r.status !== 'PRESENT') return r.status;
    const bytes = r.file.inline ?? (await files.readBytes(efs, r.file)).bytes;
    return {
      content: bytes ? normalized(bytes) : `unreadable ${r.file.sha256}`,
      by: who(r.file.revisionPublisher),
      edited: r.file.parent !== undefined,
    };
  };
  const out: Record<string, unknown> = {};
  for (const step of seed.steps) {
    const rec = o.outputs[step.id]?.out;
    if (step.do === 'path' || step.do === 'folder') {
      const ref =
        step.do === 'path'
          ? { kind: 'path' as const, words: step.words }
          : rec?.kind === 'folder'
            ? rec.ref
            : undefined;
      if (!ref) {
        out[step.id] = 'no record';
        continue;
      }
      const all = await files.listFolderAll(efs, ref as never, { lens });
      out[step.id] =
        all.status === 'PRESENT'
          ? await Promise.all(
              [...all.rows]
                .sort((x, y) => x.name.localeCompare(y.name))
                .map(async (r) => ({
                  name: r.name,
                  kind: r.kind,
                  by: who(r.author),
                  ...(r.kind === 'file' && r.target?.kind === 'file'
                    ? { shows: await shaOf(r.target.subject, lens) }
                    : {}),
                })),
            )
          : all.status;
    }
    if (step.do === 'file' || step.do === 'poll') {
      if (rec?.kind !== 'file') {
        out[step.id] = 'no record';
        continue;
      }
      out[step.id] = {
        a: await shaOf(rec.subject, efs.lens.from([accounts.a as never])),
        b: await shaOf(rec.subject, efs.lens.from([accounts.b as never])),
      };
    }
  }
  return out;
}

/**
 * How many actions each step's save carried, from the journals (a step's save that published a
 * registration record again carries one more than the undisturbed run's).
 */
export async function actionsOf(c: SeedChain): Promise<Record<string, number>> {
  const { readdirSync, readFileSync, existsSync } = await import('node:fs');
  const files: string[] = [];
  for (const k of ['a', 'b']) {
    const dir = join(c.state, `journal-${k}`, 'sequences');
    if (existsSync(dir)) for (const f of readdirSync(dir)) files.push(join(dir, f));
  }
  const out: Record<string, number> = {};
  for (const [id, r] of Object.entries(await progressOf(c))) {
    if (!r.sequenceId) continue;
    const file = files.find((f) => f.includes(r.sequenceId?.slice(2) as string));
    if (!file) continue;
    const rec = JSON.parse(readFileSync(file, 'utf8')) as { parts: { actions: unknown[] }[] };
    out[id] = rec.parts.reduce((n, p) => n + p.actions.length, 0);
  }
  return out;
}
