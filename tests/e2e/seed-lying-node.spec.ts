// The seed (`pnpm seed:network`, its real command line) against a node that answers wrongly WITHOUT
// AN ERROR (tools/testing/node-double.ts), on fresh fixture chains (seed audit 2026-12-11, PM ruling
// the same day). Each test names the lie it stands on, and asserts which layer stopped the harm: the
// seed (its record, its chain checks), the SDK (a plan refused before sending, STALE), or the chain.
// The yardstick is an undisturbed run of the same pack: the disturbed run must end with the same
// listing and the same number of sends per curator (nothing sent twice).
//
// Live only (the chains are not recorded), Chromium's run only (no page: once is enough).

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from '@playwright/test';
import { CHAIN_MODE } from './chain.ts';
import { expect } from './edit-support.ts';
import type { KillAt } from './seed-driver.ts';
import {
  actionsOf,
  chainListing,
  curatorKeys,
  lastTxBlockOf,
  progressOf,
  runSeedCli,
  SEED_PACK,
  type SeedChain,
  sendsOf,
  startSeedChain,
} from './seed-support.ts';

test.skip(CHAIN_MODE !== 'live', 'live only: the chains are not recorded');
test.skip(({ browserName }) => browserName !== 'chromium', 'no page: Chromium only');
test.describe.configure({ mode: 'serial' });

/** The undisturbed run: what every disturbed run must end with. */
let baseline:
  | { listing: unknown; sends: { a: number; b: number }; actions: Record<string, number> }
  | undefined;

const finished = (r: { code: number | null; out: string }) => {
  if (r.code !== 0) throw new Error(`the seed did not finish (exit ${r.code}):\n${r.out}`);
};

test.beforeAll(async () => {
  test.setTimeout(600_000);
  const c = await startSeedChain();
  try {
    const r = await runSeedCli(c);
    finished(r);
    baseline = {
      listing: await chainListing(c, { outputs: await progressOf(c) }),
      sends: await sendsOf(c),
      actions: await actionsOf(c),
    };
  } finally {
    await c.stop();
  }
});

/** The run ended as the undisturbed one did: same listing, same sends. */
async function sameAsBaseline(c: SeedChain) {
  expect(await chainListing(c, { outputs: await progressOf(c) })).toEqual(baseline?.listing);
  expect(await sendsOf(c)).toEqual(baseline?.sends);
}

test('a step planned on a stale head is refused; the rerun goes back to the planner and keeps the landed outputs (FIX 3)', async () => {
  test.setTimeout(600_000);
  const c = await startSeedChain();
  try {
    // f2 lands; the run dies as its journal records it COMPLETE (before progress says so), and its
    // journal is lost.
    const first = await runSeedCli(c, {
      kill: { at: 'sequence', step: 'f2', state: 'COMPLETE' },
    });
    expect(first.killed, first.out).toBe(true);
    const landed = (await progressOf(c)).f2?.out;
    expect(landed?.kind).toBe('file');
    rmSync(join(c.state, 'journal-a'), { recursive: true, force: true });
    // The lie: the plan's reads come from a backend stuck before f2 landed (so its name looks free),
    // and the gas estimate is honest.
    const { accounts } = await curatorKeys();
    const landedAt = await lastTxBlockOf(c, accounts.a);
    c.double.lie({
      staleCalls: {
        stuckAt: Number(landedAt) - 1,
        methods: ['eth_call'],
        until: 'eth_estimateGas',
      },
    });
    const rerun = await runSeedCli(c);
    finished(rerun);
    // The SDK refused the stale plan before sending (STALE at the estimate); the seed went back to
    // the planner, which found f2's entry bound to the file its record names.
    expect(rerun.out).toMatch(/f2 \(file, curator a\): refused as planned \(STALE/);
    expect(rerun.out).toMatch(
      /f2 \(file, curator a\): already on chain as its record says \(NAME_TAKEN_MINE\)/,
    );
    const after = (await progressOf(c)).f2;
    expect(after?.state).toBe('done');
    expect(after?.out).toEqual(landed);
    await sameAsBaseline(c);
  } finally {
    await c.stop();
  }
});

test('a stale plan read right after the step before it landed: no repeat of a registration record, no stop (FIX 2)', async () => {
  test.setTimeout(600_000);
  // The lie, for the whole run: a balancer, where every other call reaches a backend 12 blocks (12 s)
  // behind the head, and finality is 12 blocks behind it too. The SDK's own check that a save reads
  // back can reach the up-to-date backend, and a step planned at once after the one before it landed
  // then reads, in part, a chain without it.
  const c = await startSeedChain({
    staleCalls: { blocks: 12, every: 2, methods: ['eth_call'] },
    finalizedLag: 12,
  });
  try {
    // The deployment itself is older than the lie (a fresh chain's is not).
    await c.rpc('anvil_mine', ['0x20', '0x0']);
    const r = await runSeedCli(c);
    finished(r);
    // No layer had to stop anything: no plan was refused (by the SDK or the chain), none re-planned.
    expect(r.out).not.toMatch(/refused as planned|already on chain/);
    // The seed waited: each step was final before the next was planned, so no stale read could miss
    // it. Each save carried exactly the undisturbed run's actions: f2 did not publish the path's
    // word page that f1 had just registered, and B's adoption of A's edit found the edit.
    expect(r.out).not.toMatch(/NOT_A_REVISION/);
    expect(await actionsOf(c)).toEqual(baseline?.actions);
    expect(c.double.calls.some((x) => x.lie === 'stale')).toBe(true);
    await sameAsBaseline(c);
  } finally {
    await c.stop();
  }
});

test('a step that landed but does not become final stops by name, and the rerun settles it (FIX 2)', async () => {
  test.setTimeout(600_000);
  // Finality stalls before anything is sent.
  const c = await startSeedChain({ freezeFinality: true });
  try {
    const r = await runSeedCli(c, { extra: ['--finality-timeout-min', '0.2'] });
    expect(r.code, r.out).toBe(1);
    // The seed's own stop: the first save landed, is complete, and is not final. Nothing more sent.
    expect(r.out).toMatch(
      /\[2\/13\] f1 \(file, curator a\) LANDED \(its save is complete\), but it is not final after 0\.2 min: .* Nothing is lost and nothing more was sent\. Run again later/,
    );
    expect(await sendsOf(c)).toEqual({ a: 1, b: 0 });
    expect((await progressOf(c)).f1?.state).toBe('started');
    // Finality comes back: the rerun settles f1 from its journal (never sends it again) and finishes.
    c.double.lie({});
    const rerun = await runSeedCli(c);
    finished(rerun);
    expect(rerun.out).toMatch(/f1 \(file, curator a\): settling the save started earlier/);
    await sameAsBaseline(c);
  } finally {
    await c.stop();
  }
});

test('the receipt read errors once as the rerun starts: no "reset" stop, the run goes on (FIX 4)', async () => {
  test.setTimeout(600_000);
  const c = await startSeedChain();
  try {
    // A first run that ends after f1 is done: the record holds f1's transaction.
    const first = await runSeedCli(c, { kill: { at: 'progress', step: 'f1', state: 'done' } });
    expect(first.killed, first.out).toBe(true);
    // The lie: the node's next receipt read answers an error (a balancer's backend failing once).
    c.double.lie({ errorOnce: ['eth_getTransactionReceipt'] });
    const r = await runSeedCli(c);
    finished(r);
    // The seed read it again (its start check), and never called the chain reset.
    expect(c.double.calls.filter((x) => x.lie === 'error').map((x) => x.method)).toEqual([
      'eth_getTransactionReceipt',
    ]);
    expect(r.out).not.toMatch(/reset|another --state/);
    await sameAsBaseline(c);
  } finally {
    await c.stop();
  }
});

test("the node's price above the deployment document's: the funding check uses the node's and says so (FIX 4, fee fact)", async () => {
  test.setTimeout(120_000);
  const c = await startSeedChain();
  const dir = mkdtempSync(join(tmpdir(), 'efs-seed-fee-'));
  try {
    // The document records a fixed fee of 1 wei, far under the node's price.
    const deployment = join(dir, 'efs-deployment.json');
    const doc = c.deployment as { chain?: Record<string, unknown> };
    writeFileSync(
      deployment,
      JSON.stringify({ ...doc, chain: { ...doc.chain, baseFee: { fixed: '1' } } }),
    );
    // The run is stopped as its first step is recorded (a path: nothing to send), after the check.
    const r = await runSeedCli(c, {
      deployment,
      kill: { at: 'progress', step: 'lib', state: 'done' },
    });
    expect(r.killed, r.out).toBe(true);
    // The seed's funding check, priced at the node's price, and saying so.
    expect(r.out).toMatch(
      /Funding check at [\d.,]+ gwei a gas: the node's gas price, above the deployment document's fixed fee of 0\.000000001 gwei\./,
    );
    expect(await sendsOf(c)).toEqual({ a: 0, b: 0 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
    await c.stop();
  }
});

test('a changed poll revision and an uncertain pending vote both stop before another send', async () => {
  test.setTimeout(240_000);
  const c = await startSeedChain();
  try {
    const r = await runSeedCli(c, { kill: { at: 'progress', step: 'poll', state: 'done' } });
    expect(r.killed, r.out).toBe(true);
    const path = join(c.state, 'progress.json');
    const source = readFileSync(path, 'utf8');
    const record = JSON.parse(source);
    const before = await sendsOf(c);
    // The recorded poll revision must be the one opened at HEAD.
    record.steps.poll.out.revision = record.steps.f1.out.revision;
    writeFileSync(path, JSON.stringify(record));
    const changed = await runSeedCli(c);
    expect(await sendsOf(c), changed.out).toEqual(before);
    expect(changed.code, changed.out).toBe(1);
    expect(changed.out).toContain('poll revision');
    writeFileSync(path, source);

    let pid = 0;
    let sent = 0;
    c.double.afterSend = async () => {
      if (++sent === 1) {
        // Mine the TEST approval but not the vote.
        await c.rpc('evm_setIntervalMining', [0]);
        await c.rpc('evm_setAutomine', [false]);
        await c.rpc('anvil_mine', ['0x4', '0x0']);
      } else process.kill(pid, 'SIGKILL');
    };
    const run = () =>
      runSeedCli(c, {
        extra: ['--finality-timeout-min', '0.1'],
        started: (child) => {
          pid = child;
        },
      });
    expect((await run()).signal).toBe('SIGKILL');
    const pending = await run();
    expect(sent).toBe(2);
    expect(pending.code, pending.out).toBe(1);
    expect(pending.out).toContain('operator review');
    await c.rpc('anvil_mine', ['0x5', '0x0']);
    finished(await run());
    expect(sent).toBe(2);
    await sameAsBaseline(c);
  } finally {
    await c.stop();
  }
});

test('a signed transaction dropped before receipt does not block reconciliation after expiry', async () => {
  test.setTimeout(300_000);
  const c = await startSeedChain({ errorOnce: ['eth_sendRawTransaction'] });
  try {
    const first = await runSeedCli(c, { settleTimeoutMs: 1000 });
    expect(first.code, first.out).toBe(1);
    const when = first.out.match(/given up after (\d{4}-\d\d-\d\d \d\d:\d\d) UTC/);
    expect(when, first.out).not.toBeNull();
    expect(await sendsOf(c)).toEqual({ a: 0, b: 0 });
    const after = Math.floor(Date.parse(`${when?.[1]}:00Z`) / 1000) + 60;
    await c.rpc('evm_setNextBlockTimestamp', [after]);
    await c.rpc('anvil_mine', ['0x4', '0x1']);
    const r = await runSeedCli(c, { clockOffsetMs: (after + 10) * 1000 - Date.now() });
    finished(r);
    await sameAsBaseline(c);
  } finally {
    await c.stop();
  }
});

test('interrupted intent: never resume a changed step or an unowned save', async () => {
  test.setTimeout(180_000);
  const c = await startSeedChain();
  const { cpSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'efs-seed-changed-'));
  try {
    const first = await runSeedCli(c, {
      kill: { at: 'sequence', step: 'f1', state: 'NOT_STARTED', planned: false },
    });
    expect(first.killed, first.out).toBe(true);
    const content = join(dir, 'pack');
    cpSync(SEED_PACK, content, { recursive: true });
    writeFileSync(join(content, 'one.md'), 'Changed after interruption.');
    for (const lost of [false, true]) {
      if (lost) rmSync(join(c.state, 'progress.json'));
      const rerun = await runSeedCli(c, {
        content,
        kill: { at: 'progress', step: 'f1', state: 'done' },
      });
      expect(await sendsOf(c), rerun.out).toEqual({ a: 0, b: 0 });
      expect(rerun.code, rerun.out).toBe(1);
      expect(rerun.out).toMatch(lost ? /unmatched save/ : /content changed/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
    await c.stop();
  }
});

test('plan never writes through a journal or credits an unfinalized completion', async () => {
  test.setTimeout(180_000);
  const c = await startSeedChain({ freezeFinality: true });
  const { readdirSync, statSync } = await import('node:fs');
  try {
    const first = await runSeedCli(c, {
      kill: { at: 'sequence', step: 'f1', state: 'COMPLETE' },
    });
    expect(first.killed, first.out).toBe(true);
    const files = () =>
      readdirSync(c.state, { recursive: true, encoding: 'utf8' }).map((p) => [
        p,
        statSync(join(c.state, p), { bigint: true }).mtimeNs,
      ]);
    const before = files();
    const plan = await runSeedCli(c, { extra: ['--plan'] });
    expect(plan.code, plan.out).toBe(0);
    expect(files()).toEqual(before);
    expect(plan.out).toContain('To send: from step f1 on');
    c.double.lie({});
    await c.rpc('anvil_mine', ['0x4', '0x0']);
    const final = await runSeedCli(c, { extra: ['--plan'] });
    expect(final.code, final.out).toBe(0);
    expect(final.out).toContain('To send: from step f2 on');
    expect(files()).toEqual(before);
    expect(await sendsOf(c)).toEqual({ a: 1, b: 0 });
  } finally {
    await c.stop();
  }
});

test('backup boundary: reject aliases and nested demo keys before touching them', async () => {
  test.setTimeout(90_000);
  const c = await startSeedChain();
  const { symlinkSync, existsSync } = await import('node:fs');
  const root = mkdtempSync(join(tmpdir(), 'efs-seed-alias-'));
  try {
    const alias = join(root, 'alias');
    symlinkSync(c.state, alias);
    const env = { EFS_SEED_KEY_A: '', EFS_SEED_KEY_B: '' };
    for (const path of [join(c.state, '..keys', 'a.key'), join(alias, 'a.key')]) {
      const r = await runSeedCli(c, { extra: ['--key-file-a', path], env });
      expect(r.code, r.out).toBe(2);
      expect(r.out).toContain('inside the state folder');
    }
    const dir = join(alias, 'demo');
    const r = await runSeedCli(c, { extra: ['--demo-keys', '--demo-key-dir', dir], env });
    expect(existsSync(dir)).toBe(false);
    expect(r.code, r.out).toBe(2);
    expect(r.out).toContain('inside the state folder');
    expect(await sendsOf(c)).toEqual({ a: 0, b: 0 });
  } finally {
    rmSync(root, { recursive: true, force: true });
    await c.stop();
  }
});

// A late restart sees a newer head, but a vote that is already final must not wait
// for that unrelated head to finalize. A head-only vote still has to wait.
test('a lost vote record is recovered only when this curator’s choice is final', async () => {
  test.setTimeout(600_000);
  const c = await startSeedChain();
  try {
    finished(await runSeedCli(c));
    const path = join(c.state, 'progress.json');
    const record = JSON.parse(readFileSync(path, 'utf8'));
    delete record.steps['vote-b'];
    writeFileSync(path, JSON.stringify(record));
    const { accounts } = await curatorKeys();
    const votedAt = await lastTxBlockOf(c, accounts.b);
    await c.rpc('evm_setIntervalMining', [0]);
    const head = BigInt((await c.rpc('eth_blockNumber')) as string);
    const extra = ['--finality-timeout-min', '0.1'];
    c.double.lie({ finalizedLag: Number(head - votedAt + 1n), freezeFinality: true });
    const pending = await runSeedCli(c, { extra });
    expect(pending.code, pending.out).toBe(1);
    expect(pending.out).toMatch(/vote-b .*not final/);
    expect((await progressOf(c))['vote-b']).toBeUndefined();
    expect(await sendsOf(c)).toEqual(baseline?.sends);

    c.double.lie({ finalizedLag: Number(head - votedAt), freezeFinality: true });
    finished(await runSeedCli(c, { extra }));
    expect((await progressOf(c))['vote-b']?.state).toBe('done');
    await sameAsBaseline(c);
  } finally {
    await c.stop();
  }
});

// THE CHAIN IS THE RECORD (FIX 7): the record lost, the rerun proves from the chain what landed.
for (const lost of ['progress.json', 'progress.json and the journals'] as const)
  test(`${lost} lost after the poll landed: the rerun proves every landed step from the chain, sends nothing twice (FIX 7)`, async () => {
    test.setTimeout(900_000);
    const c = await startSeedChain();
    try {
      // Everything but B's vote lands; then the record goes.
      const first = await runSeedCli(c, { kill: { at: 'progress', step: 'poll', state: 'done' } });
      expect(first.killed, first.out).toBe(true);
      rmSync(join(c.state, 'progress.json'));
      if (lost !== 'progress.json')
        for (const k of ['a', 'b']) rmSync(join(c.state, `journal-${k}`), { recursive: true });
      const r = await runSeedCli(c);
      finished(r);
      // The seed's chain pass proved each kind before pricing (nothing sent), and the run again.
      expect(r.out).toContain('Read from the chain first (nothing sent):');
      for (const [id, kind] of [
        ['f1', 'file'],
        ['f2', 'file'],
        ['g1', 'file'],
        ['g-link', 'link'],
        ['tag-a', 'tag'],
        ['f1-edit', 'edit'],
        ['box', 'folder'],
        ['poll', 'poll'],
      ] as const)
        expect(r.out).toMatch(
          new RegExp(
            `\\] ${id} \\(${kind}, curator .\\): already on chain \\([A-Z_, ]+\\), proven this step's`,
          ),
        );
      expect(r.out).toMatch(/g-adopt \(adopt, curator b\): already on chain, moved past/);
      expect(r.out).toMatch(/adopt-edit \(adopt, curator b\): already this curator's version/);
      expect(r.out).toContain('To send: from step vote-b on (1 of 13 steps).');
      await sameAsBaseline(c);
    } finally {
      await c.stop();
    }
  });

test("a file on chain under the step's name that is not the step's: stops with both facts, sends nothing (FIX 7)", async () => {
  test.setTimeout(600_000);
  const c = await startSeedChain();
  const dir = mkdtempSync(join(tmpdir(), 'efs-seed-other-'));
  try {
    // A run of the same pack, but with f2's text changed, lands f2; then its record goes.
    const other = join(dir, 'pack');
    const { cpSync, readFileSync: read, writeFileSync: write } = await import('node:fs');
    cpSync(SEED_PACK, other, { recursive: true });
    write(join(other, 'two.md'), `${read(join(other, 'two.md'), 'utf8')}\nNot the seed's text.\n`);
    const first = await runSeedCli(c, {
      content: other,
      kill: { at: 'progress', step: 'f2', state: 'done' },
    });
    expect(first.killed, first.out).toBe(true);
    rmSync(join(c.state, 'progress.json'));
    const before = await sendsOf(c);
    const r = await runSeedCli(c);
    expect(r.code, r.out).toBe(1);
    // The seed's chain pass: the two facts, side by side; nothing sent.
    expect(r.out).toMatch(
      /Stopped before sending anything: \[3\/13\] f2 \(file, curator a\): the chain already has this curator's file there, but it is not this step's\. On chain: file 0x[0-9a-f]{64}, first revision 0x[0-9a-f]{64} with content sha256 0x[0-9a-f]{64}\. This step: content sha256 0x[0-9a-f]{64}\. Nothing was sent\./,
    );
    expect(await sendsOf(c)).toEqual(before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    await c.stop();
  }
});

// W4: killed once f2 is signed and before it is sent. The signed transaction may still be out there
// (a broadcast the process never heard back from), so the SDK gives the save up only once its plan's
// deadline is past at a final block. A rerun before then stops, sends nothing, and says WHEN to run
// again; a rerun after that finishes. The second rerun's device clock is moved with the chain's (the
// SDK refuses a basis block far ahead of the device clock), as if the operator had waited.
test('killed at W4 attempt SUBMISSION_POSSIBLE (signed, not sent): a rerun before the deadline stops with when to run again; after it, finishes, nothing sent twice', async () => {
  test.setTimeout(600_000);
  const c = await startSeedChain();
  try {
    const first = await runSeedCli(c, {
      kill: { at: 'attempt', step: 'f2', stage: 'SUBMISSION_POSSIBLE' },
    });
    expect(first.signal, first.out).toBe('SIGKILL');
    const before = await sendsOf(c);

    const early = await runSeedCli(c, { settleTimeoutMs: 15_000 });
    expect(early.code, early.out).toBe(1);
    const when = early.out.match(
      /\[3\/13\] f2 [^\n]*\n[\s\S]*Stopped: save 0x[0-9a-f]{64} is still [A-Z_]+ \(0 of 1 parts\)\. Nothing more was sent\. This save can be given up after (\d{4}-\d\d-\d\d \d\d:\d\d) UTC \(its plan's deadline, chain time\), once a final block is past it; run again then\./,
    );
    expect(when, early.out).not.toBeNull();
    // The seed layer stopped it, and the rerun sent nothing.
    expect(await sendsOf(c)).toEqual(before);

    // Wait it out: the chain moves past the deadline, then a few blocks so a final block is past it.
    const after = Math.floor(Date.parse(`${when?.[1]}:00Z`) / 1000) + 60;
    await c.rpc('evm_setNextBlockTimestamp', [after]);
    await c.rpc('anvil_mine', ['0x4', '0x1']);
    const r = await runSeedCli(c, { clockOffsetMs: (after + 10) * 1000 - Date.now() });
    finished(r);
    await sameAsBaseline(c);
  } finally {
    await c.stop();
  }
});

// Killed between the send and the record, at each write point of the audit's §2.2 table (and the
// one FIX 2 added: COMPLETE and final), on f2: the rerun finishes, nothing sent twice.
const KILLS: readonly [string, KillAt | 'after broadcast'][] = [
  [
    'W1 progress started, no save named',
    { at: 'progress', step: 'f2', state: 'started', withSequence: false },
  ],
  [
    'W2 sequence NOT_STARTED, unplanned',
    { at: 'sequence', step: 'f2', state: 'NOT_STARTED', planned: false },
  ],
  ['W3 sequence planned', { at: 'sequence', step: 'f2', planned: true }],
  ['W4b broadcast, before the node answered', 'after broadcast'],
  ['W5 attempt SUBMITTED', { at: 'attempt', step: 'f2', stage: 'SUBMITTED' }],
  [
    'W6 progress names the save',
    { at: 'progress', step: 'f2', state: 'started', withSequence: true, nth: 1 },
  ],
  ['W7 attempt notes its receipt', { at: 'attempt', step: 'f2', receipt: true }],
  ['W8 sequence COMPLETE', { at: 'sequence', step: 'f2', state: 'COMPLETE' }],
  ['W8b sequence COMPLETE and final', { at: 'sequence', step: 'f2', final: true }],
  [
    'W9 progress records the transactions',
    { at: 'progress', step: 'f2', state: 'started', withSequence: true, nth: 2 },
  ],
  ['W10 progress done', { at: 'progress', step: 'f2', state: 'done' }],
];
for (const [name, kill] of KILLS)
  test(`killed at ${name}: the rerun finishes, nothing sent twice`, async () => {
    test.setTimeout(600_000);
    const c = await startSeedChain();
    try {
      let pid = 0;
      let sends = 0;
      if (kill === 'after broadcast')
        // f2's is the run's second transaction (lib sends nothing, f1 one).
        c.double.afterSend = () => {
          if (++sends === 2) process.kill(pid, 'SIGKILL');
        };
      const first = await runSeedCli(c, {
        ...(kill === 'after broadcast' ? {} : { kill }),
        started: (p) => {
          pid = p;
        },
      });
      expect(first.signal, first.out).toBe('SIGKILL');
      c.double.afterSend = undefined;
      const r = await runSeedCli(c);
      finished(r);
      await sameAsBaseline(c);
    } finally {
      await c.stop();
    }
  });

// One whole Humanode-shaped pack (the rehearsal pack: the Humanode library, every step of the live
// pack but its Biomapper poll, plus three TEST-gate polls and their votes; 46 steps), undisturbed and
// then disturbed: behind the balancer lie for the whole run, killed as an adopt's transaction is
// sent, killed as the view poll's save completes, and then with progress.json and the journals lost.
// Both must end with the same listing and the same sends. Long (two whole packs): run only with
// EFS_SEED_FULL_PACK=1.
test('the whole rehearsal pack, undisturbed and disturbed, ends the same', async () => {
  test.skip(!process.env.EFS_SEED_FULL_PACK, 'set EFS_SEED_FULL_PACK=1: two whole packs');
  test.setTimeout(3_600_000);
  const content = join(import.meta.dirname, '../../tools/seed/content/humanode-library-rehearsal');
  const ended = async (c: SeedChain) => ({
    listing: await chainListing(c, { content, outputs: await progressOf(c) }),
    sends: await sendsOf(c),
  });

  const quiet = await startSeedChain();
  let undisturbed: Awaited<ReturnType<typeof ended>>;
  try {
    finished(await runSeedCli(quiet, { content }));
    undisturbed = await ended(quiet);
  } finally {
    await quiet.stop();
  }

  const c = await startSeedChain({
    staleCalls: { blocks: 12, every: 2, methods: ['eth_call'] },
    finalizedLag: 12,
  });
  try {
    await c.rpc('anvil_mine', ['0x20', '0x0']);
    let r = await runSeedCli(c, {
      content,
      kill: { at: 'attempt', step: 'start-adopt-vortex', stage: 'SUBMITTED' },
    });
    expect(r.signal, r.out).toBe('SIGKILL');
    r = await runSeedCli(c, {
      content,
      kill: { at: 'sequence', step: 'view-poll', state: 'COMPLETE' },
    });
    expect(r.signal, r.out).toBe('SIGKILL');
    r = await runSeedCli(c, {
      content,
      kill: { at: 'progress', step: 'featured-poll', state: 'done' },
    });
    expect(r.signal, r.out).toBe('SIGKILL');
    rmSync(join(c.state, 'progress.json'));
    for (const k of ['a', 'b']) rmSync(join(c.state, `journal-${k}`), { recursive: true });
    r = await runSeedCli(c, { content });
    finished(r);
    expect(r.out).toContain('Read from the chain first (nothing sent):');
    expect(r.out).toContain('To send: from step vote-featured-b on (6 of 46 steps).');
    const disturbed = await ended(c);
    expect(disturbed.listing).toEqual(undisturbed.listing);
    expect(disturbed.sends).toEqual(undisturbed.sends);
    console.log(`[full pack] sends ${JSON.stringify(disturbed.sends)}; listing equal`);
  } finally {
    await c.stop();
  }
});

// FROM FIX 1. A deployment whose execution set has no native read-set guard (activation.capabilities
// bit 0 off) is refused before anything is sent, unless the operator names the flag. Every run that
// may send copies the state folder aside first, folders 700 and files 600; keys never go in it.
test('no read-set guard: refused unless --without-read-set-guard; the state folder is copied aside on every run, and keys are refused in it (FIX 1)', async () => {
  test.setTimeout(600_000);
  const { readFileSync: read, statSync, existsSync, readdirSync } = await import('node:fs');
  const c = await startSeedChain();
  const dir = mkdtempSync(join(tmpdir(), 'efs-seed-noguard-'));
  try {
    const doc = JSON.parse(read(c.deploymentPath, 'utf8')) as {
      activation: { capabilities: number };
    };
    doc.activation.capabilities = 0;
    const noGuard = join(dir, 'efs-deployment.json');
    writeFileSync(noGuard, JSON.stringify(doc));

    // The seed layer stops it, before the first send.
    let r = await runSeedCli(c, { deployment: noGuard });
    expect(r.code, r.out).toBe(2);
    expect(r.out).toMatch(
      /The deployment document's activation\.capabilities is 0: its execution set has no native read-set guard \(capability b0\)\. Without the read-set guard, the ledger checks only what a save writes, not what it was decided from: a save planned while the node lies about the chain's head \(or lags behind it\) can still land, on a chain it never saw, so a record could be sent twice\. .* Nothing was sent\. .*pass --without-read-set-guard\./,
    );
    expect(await sendsOf(c)).toEqual({ a: 0, b: 0 });
    // --plan says so too.
    r = await runSeedCli(c, { deployment: noGuard, extra: ['--plan'] });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(
      /REFUSED unless --without-read-set-guard: the deployment document's activation\.capabilities is 0 \(no native read-set guard, capability b0\)\. Without the read-set guard, the ledger checks only what a save writes, not what it was decided from: a save planned while the node lies about the chain's head \(or lags behind it\) can still land, on a chain it never saw, so a record could be sent twice\./,
    );

    // Named, the seed goes on (and says so); what the chain and the SDK then make of the document is
    // theirs. Killed once the first step (a path, nothing sent) is done.
    r = await runSeedCli(c, {
      deployment: noGuard,
      extra: ['--without-read-set-guard'],
      kill: { at: 'progress', step: 'lib', state: 'done' },
    });
    expect(r.out).toMatch(
      /No read-set guard on this deployment: sending anyway \(--without-read-set-guard\)\. Without the read-set guard, the ledger checks only what a save writes, not what it was decided from: a save planned while the node lies about the chain's head \(or lags behind it\) can still land, on a chain it never saw, so a record could be sent twice\./,
    );

    // A key inside the state folder: refused, nothing sent.
    const inside = join(c.state, 'a.key');
    r = await runSeedCli(c, { extra: ['--key-file-a', inside] });
    expect(r.code, r.out).toBe(2);
    expect(r.out).toContain(`--key-file-a ${inside} is inside the state folder ${c.state}`);

    // The real document: the run finishes; it copied the state folder aside first.
    r = await runSeedCli(c);
    finished(r);
    const copied = r.out.match(/State copied aside \(folders 700, files 600\): (\S+)/)?.[1];
    expect(copied, r.out).toBeDefined();
    const at = copied as string;
    expect(at.startsWith(`${c.state}.backups/`)).toBe(true);
    // A copy of the state as this run found it: the earlier runs' progress (lib done) and journals.
    expect(JSON.parse(read(join(at, 'progress.json'), 'utf8')).steps.lib.state).toBe('done');
    const modes: string[] = [];
    const walk = (p: string) => {
      const s = statSync(p);
      modes.push(`${s.isDirectory() ? 'd' : 'f'}${(s.mode & 0o777).toString(8)}`);
      if (s.isDirectory()) for (const e of readdirSync(p)) walk(join(p, e));
    };
    walk(`${c.state}.backups`);
    expect(modes.length).toBeGreaterThan(3);
    expect(
      modes.every((m) => m === 'd700' || m === 'f600'),
      modes.join(' '),
    ).toBe(true);
    // Every run: a rerun of the finished pack copies the folder again, journals and all.
    r = await runSeedCli(c);
    finished(r);
    const again = r.out.match(/State copied aside \(folders 700, files 600\): (\S+)/)?.[1];
    expect(again, r.out).toBeDefined();
    expect(again).not.toBe(at);
    for (const k of ['a', 'b'])
      expect(existsSync(join(again as string, `journal-${k}`))).toBe(true);
    expect(
      JSON.parse(read(join(again as string, 'progress.json'), 'utf8')).steps['vote-b'].state,
    ).toBe('done');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(`${c.state}.backups`, { recursive: true, force: true });
    await c.stop();
  }
});
