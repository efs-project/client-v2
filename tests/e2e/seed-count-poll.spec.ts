// The seed's Biomapper poll counted on Humanode mainnet (5234), read-only (PM 2026-12-09), run from
// Node against a plain anvil started with chain id 5234. Tools and node tests only: no page here,
// and no browser app is ever pointed at a local chain dressed as a real network (a wallet asked to
// switch to 5234 would go to the real Humanode). The counter and the gate hold their pinned code
// (anvil_setCode); the BiomapperLog is first another contract, so the SDK's real pins refuse it.
//
// What is checked: a vote step is refused before anything is sent; the pin check stops the poll
// step before the poll file is written (other log code, or no counter code), and says so; with
// Humanode's real log runtime (a proxy, its implementation absent here) the pins hold but the
// generation can't be read, so it stops; with a log stand-in and pins the test passes in (never
// the command line or a pack), no generation stops it, and a current one writes the poll file,
// scoped to it, read back through the SDK. Nothing is ever sent to the count chain: its block
// number never moves.
//
// Live only (the chains are not recorded), Chromium's run only (no page: once is enough).

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { test } from '@playwright/test';
import { anvilWallet, rpcTo } from '../../tools/dev/demo.ts';
import { parseSeed } from '../../tools/seed/content.ts';
import { type CuratorSetup, runSeed, SeedStop } from '../../tools/seed/engine.ts';
import { POLL_ARTIFACTS } from '../../tools/seed/poll/contracts.ts';
import { type CountPins, countPins } from '../../tools/seed/poll/count-pins.ts';
import { memoryProgress } from '../../tools/seed/progress.ts';
import { CHAIN_MODE } from './chain.ts';
import { expect } from './edit-support.ts';

test.skip(CHAIN_MODE !== 'live', 'live only: the chains are not recorded');
test.skip(({ browserName }) => browserName !== 'chromium', 'no page: Chromium only');

const HUMANODE = 5234;
const PACK = resolve(import.meta.dirname, 'theme-pack');

/** A folder, a file and a Biomapper poll over it: the smallest seed with a counted poll. */
const pollSeed = (withVote = false) =>
  parseSeed(
    {
      schema: 'efs-seed/1',
      about: 'TEST ONLY: a poll counted on a read-only count chain (seed-count-poll.spec.ts).',
      curators: { a: { name: 'Editor A' }, b: { name: 'Editor B' } },
      steps: [
        { id: 'place', by: 'a', do: 'folder', name: 'Counted poll' },
        {
          id: 'theme',
          by: 'a',
          do: 'file',
          in: 'place',
          name: 'bold.view.json',
          text: 'bold.view.json',
          mediaType: 'application/json',
        },
        {
          id: 'readme',
          by: 'a',
          do: 'file',
          in: 'place',
          name: 'README.md',
          text: 'README.md',
          mediaType: 'text/markdown',
        },
        {
          id: 'poll',
          by: 'a',
          do: 'poll',
          in: 'place',
          name: 'view.poll.json',
          question: 'Which theme?',
          choices: [
            { label: 'Bold', target: 'theme' },
            { label: 'README', target: 'readme' },
          ],
          gate: 'biomapper',
        },
        ...(withVote ? [{ id: 'vote-a', by: 'a', do: 'vote', poll: 'poll', choice: 0 }] : []),
      ],
    },
    (file) => readFileSync(resolve(PACK, file), 'utf8'),
  );

const freePort = () =>
  new Promise<number>((done) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const a = s.address();
      s.close(() => done(typeof a === 'object' && a ? a.port : 0));
    });
  });

/**
 * A plain anvil with Humanode mainnet's chain id. Here only (tools/dev/count-chain.ts refuses a
 * real network's id on purpose): a node test's stand-in, never served to a page.
 */
async function startStandIn(): Promise<{ rpcUrl: string; stop: () => void }> {
  const port = await freePort();
  const child = spawn(
    'perl',
    [
      '-e',
      'alarm 600; exec @ARGV',
      process.env.ANVIL_PATH ?? 'anvil',
      '--port',
      String(port),
      '--chain-id',
      String(HUMANODE),
      '--host',
      '127.0.0.1',
      '--silent',
    ],
    { stdio: 'ignore' },
  );
  const rpcUrl = `http://127.0.0.1:${port}`;
  const rpc = rpcTo(rpcUrl);
  for (let i = 0; ; i++) {
    try {
      if (Number(await rpc('eth_chainId')) === HUMANODE) break;
    } catch {
      // not listening yet
    }
    if (i > 200) {
      child.kill('SIGTERM');
      throw new Error('the 5234 stand-in (anvil) did not start');
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  return { rpcUrl, stop: () => child.kill('SIGTERM') };
}

/** BiomapperGate's runtime for a log: its template with the log address in each immutable. */
function gateRuntime(log: string): string {
  const g = POLL_ARTIFACTS.contracts.BiomapperGate as unknown as {
    runtimeTemplate: string;
    immutables: { BIOMAPPER_LOG: { start: number; length: number }[] };
  };
  let hex = g.runtimeTemplate.slice(2);
  const word = log.replace(/^0x/, '').toLowerCase().padStart(64, '0');
  for (const im of g.immutables.BIOMAPPER_LOG)
    hex = hex.slice(0, im.start * 2) + word + hex.slice((im.start + im.length) * 2);
  return `0x${hex}`;
}

test('a Biomapper poll counted on a read-only 5234: the pins are checked before the poll file, votes refused, nothing sent there', async () => {
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const { startFixtureChain } = await import('@efs/fixture');
  const { memoryJournal } = await import('@efs/sdk/actions');
  const files = await startFixtureChain(
    process.env.ANVIL_PATH ? { anvilPath: process.env.ANVIL_PATH } : {},
  );
  const counts = await startStandIn();
  try {
    const rpc = rpcTo(files.rpcUrl);
    const countRpc = rpcTo(counts.rpcUrl);
    const pins = (await countPins(HUMANODE)) as CountPins;
    expect(pins.counter.address).toBe('0xa2e2791f822607072ee58ca8f4b1acb88dac9de8');
    expect(pins.gate.address).toBe('0xb16a3a4a25b9e120239648f54633b7dbdb452154');
    expect(pins.log.address).toBe('0x877bb6c2d22918563c4688e68b62c2f678cc0bfd');
    // The counter and the gate hold their pinned code; the log a stand-in (any other code).
    await countRpc('anvil_setCode', [
      pins.counter.address,
      POLL_ARTIFACTS.contracts.GatedPoll.runtime as string,
    ]);
    await countRpc('anvil_setCode', [pins.gate.address, gateRuntime(pins.log.address)]);
    const standIn = POLL_ARTIFACTS.contracts.TestGate.runtime as string;
    await countRpc('anvil_setCode', [pins.log.address, standIn]);
    const countBlock = await countRpc('eth_blockNumber');

    const curator = (index: number): CuratorSetup => {
      const account = (files.accounts.unlocked[index] as string).toLowerCase();
      const wallet = anvilWallet(rpc, account);
      return {
        account,
        authorizer: {
          kind: 'eip1193',
          profile: 'direct',
          provider: wallet,
          account: account as never,
        },
        journal: memoryJournal(),
        sent: () => {},
        wallet,
      };
    };
    const curators = { a: curator(1), b: curator(3) };
    const lines: string[] = [];
    const run = (o: {
      withVote?: boolean;
      pins?: CountPins;
      progress?: ReturnType<typeof memoryProgress>;
    }) =>
      runSeed({
        rpcUrl: files.rpcUrl,
        deployment: files.deployment,
        seed: pollSeed(o.withVote),
        curators,
        progress: o.progress ?? memoryProgress(),
        localChain: true,
        log: (l) => lines.push(l),
        countChain: { rpcUrl: counts.rpcUrl, chainId: HUMANODE },
        ...(o.pins ? { countPins: o.pins } : {}),
      });
    const stopped = async (p: Promise<unknown>) => {
      const e = await p.then(
        () => undefined,
        (x: unknown) => x,
      );
      expect(e).toBeInstanceOf(SeedStop);
      return (e as Error).message;
    };

    // A vote step: refused before anything is sent, on either chain.
    const filesBlock = await rpc('eth_blockNumber');
    expect(await stopped(run({ withVote: true }))).toMatch(
      /read-only here: the seed holds no wallet for it, so it sends no votes \(vote-a\)\. Nothing was sent\./,
    );
    expect(await rpc('eth_blockNumber')).toBe(filesBlock);

    // The SDK's pins: the log is not Humanode's, so the step stops before the poll file.
    const progress = memoryProgress();
    expect(await stopped(run({ progress }))).toMatch(
      /the contracts on Humanode.* are not the pinned ones \(other log code\)\. Nothing was sent\./,
    );
    expect(lines.join('\n')).toMatch(/ok\s+counter 0xa2e2/);
    expect(lines.join('\n')).toMatch(/ok\s+gate\s+0xb16a/);
    expect(lines.join('\n')).toMatch(/REFUSED log\s+0x877b.*pinned 0x705b7e/);
    expect(progress.get('place')?.state).toBe('done');
    expect(progress.get('poll')?.state).not.toBe('done');

    // No code at the counter: refused as well, and said so.
    await countRpc('anvil_setCode', [pins.counter.address, '0x']);
    expect(await stopped(run({ progress }))).toMatch(/\(no counter code, other log code\)/);
    await countRpc('anvil_setCode', [
      pins.counter.address,
      POLL_ARTIFACTS.contracts.GatedPoll.runtime as string,
    ]);

    // Humanode's real BiomapperLog runtime at the log (tests/e2e/fixtures, from sdk-v2 06aaa7d): the
    // SDK's own pins all hold. It is a proxy whose implementation is not on this anvil, so its
    // generation can't be read: the step stops, and says why.
    const realLog = readFileSync(
      resolve(import.meta.dirname, 'fixtures', 'biomapperlog-5234.runtime.hex'),
      'utf8',
    ).trim();
    await countRpc('anvil_setCode', [pins.log.address, realLog]);
    lines.length = 0;
    expect(await stopped(run({ progress }))).toMatch(
      /Biomapper's generation on chain 5234: it couldn't be read \(.*\)\. Nothing was sent\./,
    );
    expect(lines.join('\n')).toMatch(/ok\s+log\s+0x877b.*code hash 0x705b7e/);
    expect(progress.get('poll')?.state).not.toBe('done');

    // A log stand-in that answers generationsHead with `head` (any call returns that one word), and
    // pins the test passes in for it (never the command line or a pack: see count-pins.test.ts).
    const { keccak256 } = await import('viem');
    const logAnswering = (head: bigint) =>
      `0x7f${head.toString(16).padStart(64, '0')}60005260206000f3`;
    const withLog = async (code: string): Promise<CountPins> => {
      await countRpc('anvil_setCode', [pins.log.address, code]);
      return {
        ...pins,
        log: { address: pins.log.address, codehash: keccak256(code as `0x${string}`) },
      };
    };

    // No generation yet (head 0): nobody could vote, so no poll file.
    lines.length = 0;
    expect(await stopped(run({ progress, pins: await withLog(logAnswering(0n)) }))).toMatch(
      /Biomapper's generation on chain 5234: its log 0x877b\w+ has no generation yet, so nobody could vote\. Nothing was sent\./,
    );
    expect(progress.get('poll')?.state).not.toBe('done');

    // A current generation: the poll file is written on the files chain, scoped to it, with the
    // SDK's counter and gate, and the seed says the generation, the block and the scope.
    const GENERATION = 0x1a2b3cn;
    const bio = await import('@efs/sdk/integrations/biomapper');
    const scope = bio.scopeOfGeneration(GENERATION);
    const livePins = await withLog(logAnswering(GENERATION));
    lines.length = 0;
    await run({ progress, pins: livePins });
    expect(lines.join('\n')).toContain(
      `generation ${GENERATION} (read at block ${BigInt(countBlock as string)}), scope ${scope}`,
    );
    const done = progress.get('poll');
    expect(done?.state).toBe('done');
    const out = done?.out as { kind: 'file'; revision: string };
    const { createEfs } = await import('@efs/sdk');
    const efs = createEfs({ rpcs: [files.rpcUrl], deployment: files.deployment as never });
    const opened = await bio.openPoll(
      efs,
      { kind: 'revision', recordId: out.revision as never },
      { counts: [bio.createCountReader({ chainId: HUMANODE, rpcs: [counts.rpcUrl] })] },
    );
    expect(opened.status).toBe('PRESENT');
    if (opened.status === 'PRESENT') {
      expect(opened.poll.poll.count).toEqual({
        kind: 'counter',
        chainId: HUMANODE,
        counter: pins.counter.address,
        gate: pins.gate.address,
        scope,
      });
      expect(opened.poll.poll.choices.map((c) => c.label)).toEqual(['Bold', 'README']);
      // A local node is never verified, whatever its code: the label refuses anvil.
      expect(opened.poll.gate.label).not.toBe('VERIFIED_HUMANS');
    }

    // Again: resumes, and sends nothing (the poll step is done).
    const filesAfter = await rpc('eth_blockNumber');
    await run({ progress, pins: livePins });
    expect(await rpc('eth_blockNumber')).toBe(filesAfter);

    // Nothing was ever sent to the count chain.
    expect(await countRpc('eth_blockNumber')).toBe(countBlock);
  } finally {
    counts.stop();
    await files.stop();
  }
});
