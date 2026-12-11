// The seed (`pnpm seed:network`, its real command line) against a node that answers wrongly WITHOUT
// AN ERROR (tools/testing/node-double.ts), on fresh fixture chains (seed audit 2026-12-11, PM ruling
// the same day). Each test names the lie it stands on, and asserts which layer stopped the harm: the
// seed (its record, its chain checks), the SDK (a plan refused before sending, STALE), or the chain.
// The yardstick is an undisturbed run of the same pack: the disturbed run must end with the same
// listing and the same number of sends per curator (nothing sent twice).
//
// Live only (the chains are not recorded), Chromium's run only (no page: once is enough).

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from '@playwright/test';
import { CHAIN_MODE } from './chain.ts';
import { expect } from './edit-support.ts';
import {
  actionsOf,
  chainListing,
  curatorKeys,
  lastTxBlockOf,
  progressOf,
  runSeedCli,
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
