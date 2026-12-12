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
// scoped to it, read back through the SDK. Nothing is ever sent by the curators to the count chain.
//
// Live only (the chains are not recorded), Chromium's run only (no page: once is enough).

import { execFile, spawn } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { resolve } from 'node:path';
import { test } from '@playwright/test';
import { countChainPort } from '../../tools/dev/count-chain.ts';
import { anvilWallet, rpcTo } from '../../tools/dev/demo.ts';
import { parseSeed } from '../../tools/seed/content.ts';
import { anvilFinality, type CuratorSetup, runSeed, SeedStop } from '../../tools/seed/engine.ts';
import { POLL_ARTIFACTS } from '../../tools/seed/poll/contracts.ts';
import { type CountPins, countPins } from '../../tools/seed/poll/count-pins.ts';
import { memoryProgress } from '../../tools/seed/progress.ts';
import { CHAIN_MODE } from './chain.ts';
import { expect } from './edit-support.ts';
import {
  curatorKeys,
  progressOf,
  runSeedCli,
  SEED_PACK,
  sendsOf,
  startSeedChain,
} from './seed-support.ts';

test.skip(CHAIN_MODE !== 'live', 'live only: the chains are not recorded');
test.skip(({ browserName }) => browserName !== 'chromium', 'no page: Chromium only');
test.describe.configure({ mode: 'default' }); // one 5234 stand-in at a time

const HUMANODE = 5234;
const PACK = resolve(import.meta.dirname, 'theme-pack');

/** A folder, a file and a Biomapper poll over it: the smallest seed with a counted poll. */
const pollSeed = (withVote = false, countedOn?: number) =>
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
          name: 'bold.theme.json',
          text: 'bold.theme.json',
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
          ...(countedOn === undefined ? {} : { countedOn }),
        },
        ...(withVote ? [{ id: 'vote-a', by: 'a', do: 'vote', poll: 'poll', choice: 0 }] : []),
      ],
    },
    (file) => readFileSync(resolve(PACK, file), 'utf8'),
  );

/** A free loopback port: in EFS_COUNT_CHAIN_PORTS when set (tools/dev/count-chain.ts). */
const freePort = countChainPort;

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
      'alarm 1200; exec @ARGV',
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

test('an interrupted counted poll cannot resume after pin or generation changes', async () => {
  test.setTimeout(180_000);
  const files = await startSeedChain();
  const counts = await startStandIn();
  try {
    const rpc = rpcTo(counts.rpcUrl);
    const pins = (await countPins(HUMANODE)) as CountPins;
    const { keccak256 } = await import('viem');
    const { cpSync } = await import('node:fs');
    const content = test.info().outputPath('short-pack');
    cpSync(SEED_PACK, content, { recursive: true });
    const path = resolve(content, 'seed.json');
    const pack = JSON.parse(readFileSync(path, 'utf8'));
    const poll = pack.steps.find((s: { id: string }) => s.id === 'poll');
    poll.gate = 'biomapper';
    poll.countedOn = HUMANODE;
    poll.choices[0].target = 'f1';
    pack.steps = [...pack.steps.slice(0, 3), poll];
    writeFileSync(path, JSON.stringify(pack));
    await rpc('anvil_setCode', [pins.counter.address, POLL_ARTIFACTS.contracts.GatedPoll.runtime]);
    await rpc('anvil_setCode', [pins.gate.address, gateRuntime(pins.log.address)]);
    const scope = async (generation: number) => {
      const log = `0x7f${generation.toString(16).padStart(64, '0')}60005260206000f3` as const;
      await rpc('anvil_setCode', [pins.log.address, log]);
      await rpc('anvil_mine', ['0x41', '0x0']);
      return {
        content,
        countPins: { ...pins, log: { ...pins.log, codehash: keccak256(log) } },
        extra: ['--count-rpc', counts.rpcUrl],
      };
    };
    const original = await scope(10);
    const first = await runSeedCli(files, {
      ...original,
      kill: { at: 'sequence', step: 'poll', state: 'NOT_STARTED', planned: false },
    });
    expect(first.killed, first.out).toBe(true);
    const before = await sendsOf(files);
    const next = await scope(11);
    for (const options of [original, next]) {
      const r = await runSeedCli(files, options);
      expect(await sendsOf(files), r.out).toEqual(before);
      expect(r.code, r.out).toBe(1);
      expect(r.out).toMatch(options === original ? /other log code/ : /generation.*changed/);
    }
    const restored = await runSeedCli(files, await scope(10));
    expect(restored.code, restored.out).toBe(0);
    expect(await sendsOf(files)).toEqual({ ...before, a: before.a + 1 });
    const k = await curatorKeys();
    const foreign = await runSeedCli(files, {
      ...original,
      env: { EFS_SEED_KEY_A: k.b, EFS_SEED_KEY_B: k.a },
      extra: ['--plan'],
    });
    expect(foreign.code, foreign.out).not.toBe(0);
    expect(foreign.out).toContain('not this run');
  } finally {
    counts.stop();
    await files.stop();
  }
});

test('the exact live pack resumes a killed adoption and reconstructs its poll after record loss', async () => {
  test.skip(!process.env.EFS_SEED_FULL_PACK, 'set EFS_SEED_FULL_PACK=1: whole live pack');
  test.setTimeout(1_100_000);
  const files = await startSeedChain();
  let counts: Awaited<ReturnType<typeof startStandIn>> | undefined;
  try {
    counts = await startStandIn();
    const rpc = rpcTo(counts.rpcUrl);
    const pins = (await countPins(HUMANODE)) as CountPins;
    const { keccak256 } = await import('viem');
    const log = `0x7f${'1a2b3c'.padStart(64, '0')}60005260206000f3` as const;
    await rpc('anvil_setCode', [pins.counter.address, POLL_ARTIFACTS.contracts.GatedPoll.runtime]);
    await rpc('anvil_setCode', [pins.gate.address, gateRuntime(pins.log.address)]);
    await rpc('anvil_setCode', [pins.log.address, log]);
    await rpc('anvil_mine', ['0x41', '0x0']);
    const before = await rpc('eth_blockNumber');
    const options = {
      content: resolve(import.meta.dirname, '../../tools/seed/content/humanode-library-live'),
      countPins: { ...pins, log: { ...pins.log, codehash: keccak256(log) } },
      extra: ['--count-rpc', counts.rpcUrl],
    };
    const killed = await runSeedCli(files, {
      ...options,
      kill: { at: 'attempt', step: 'start-adopt-vortex', stage: 'SUBMITTED' },
    });
    expect(killed.signal, killed.out).toBe('SIGKILL');
    const resumed = await runSeedCli(files, options);
    expect(resumed.code, resumed.out).toBe(0);
    const saved = await progressOf(files);
    const sent = await sendsOf(files);
    expect(saved['view-poll']?.state).toBe('done');
    rmSync(resolve(files.state, 'progress.json'));
    for (const k of ['a', 'b']) rmSync(resolve(files.state, `journal-${k}`), { recursive: true });
    const recovered = await runSeedCli(files, options);
    expect(recovered.code, recovered.out).toBe(0);
    expect(recovered.out).toContain('Nothing to send: the chain has every step');
    const restored = await progressOf(files);
    for (const [id, step] of Object.entries(saved)) {
      expect(restored[id]?.state, id).toBe('done');
      expect(restored[id]?.out, id).toEqual(step.out);
    }
    expect(await sendsOf(files)).toEqual(sent);
    expect(await rpc('eth_blockNumber')).toBe(before);
    console.log(
      `[live pack] recovered ${Object.keys(saved).length} steps; sends ${JSON.stringify(sent)}`,
    );
  } finally {
    counts?.stop();
    await files.stop();
  }
});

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
    // The seed reads the count chain at its finalized block (FIX 6), 64 blocks behind anvil's head:
    // each code change here is made final at once (65 blocks, no time step), unless a test says not.
    const setCode = async (address: string, code: string, final = true) => {
      await countRpc('anvil_setCode', [address, code]);
      await countRpc('anvil_mine', [final ? '0x41' : '0x1', '0x0']);
    };
    const finalizedAt = async () =>
      BigInt(
        ((await countRpc('eth_getBlockByNumber', ['finalized', false])) as { number: string })
          .number,
      );
    const pins = (await countPins(HUMANODE)) as CountPins;
    expect(pins.counter.address).toBe('0xa2e2791f822607072ee58ca8f4b1acb88dac9de8');
    expect(pins.gate.address).toBe('0xb16a3a4a25b9e120239648f54633b7dbdb452154');
    expect(pins.log.address).toBe('0x877bb6c2d22918563c4688e68b62c2f678cc0bfd');
    // The counter and the gate hold their pinned code; the log a stand-in (any other code).
    await setCode(pins.counter.address, POLL_ARTIFACTS.contracts.GatedPoll.runtime as string);
    await setCode(pins.gate.address, gateRuntime(pins.log.address));
    const standIn = POLL_ARTIFACTS.contracts.TestGate.runtime as string;
    await setCode(pins.log.address, standIn);
    // Nothing is ever sent to the count chain: its curators' nonces stay 0.
    const countNonces = async () =>
      Promise.all(
        [1, 3].map(async (i) =>
          countRpc('eth_getTransactionCount', [
            files.accounts.unlocked[i]?.toLowerCase(),
            'latest',
          ]),
        ),
      );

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
      countedOn?: number;
      count?: { rpcUrl: string; chainId: number } | null;
    }) =>
      runSeed({
        rpcUrl: files.rpcUrl,
        deployment: files.deployment,
        seed: pollSeed(o.withVote, o.countedOn),
        curators,
        progress: o.progress ?? memoryProgress(),
        localChain: true,
        // Steps are done only when final: the files chain's blocks for it are mined on the spot
        // (nothing is ever sent to the count chain, so it is never mined).
        finalityNudge: anvilFinality(rpc),
        finalityPollMs: 50,
        log: (l) => lines.push(l),
        ...(o.count === null
          ? {}
          : { countChain: o.count ?? { rpcUrl: counts.rpcUrl, chainId: HUMANODE } }),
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

    // A poll step that names its count chain: with none given it would be counted on the files
    // chain, for good, so the run is refused before any step is sent; another chain id likewise.
    expect(await stopped(run({ countedOn: HUMANODE, count: null }))).toBe(
      `poll step poll must be counted on chain 5234, but no --count-rpc was given, so it would be counted on the files chain (${files.deployment.chainId}). Pass --count-rpc with chain 5234's RPC (read-only) on every run, the first included. Nothing was sent.`,
    );
    expect(await stopped(run({ countedOn: 9999 }))).toBe(
      'poll step poll must be counted on chain 9999, but --count-rpc is chain 5234. Nothing was sent.',
    );
    // Test pins for another chain than the count chain: refused before anything is sent.
    const sdkPins = pins;
    expect(await stopped(run({ pins: { ...sdkPins, chainId: 14853 } }))).toBe(
      'the pins given are for chain 14853, not the count chain 5234. Nothing was sent.',
    );
    expect(await rpc('eth_blockNumber')).toBe(filesBlock);

    // A count chain that can't be reached stops plainly, before the poll file.
    // The folder and files before it are sent in this run, so it says so.
    const progress = memoryProgress();
    const dead = `http://127.0.0.1:${await freePort()}`;
    expect(await stopped(run({ progress, count: { rpcUrl: dead, chainId: HUMANODE } }))).toMatch(
      /^step poll: couldn't read the pinned contracts on chain 5234 at --count-rpc \(.+\)\. This step sent nothing; the steps before it in this run are saved\.$/,
    );

    // The SDK's pins: the log is not Humanode's, so the step stops before the poll file. The earlier
    // steps are saved already, so this run sends nothing at all.
    expect(await stopped(run({ progress }))).toMatch(
      /the contracts on Humanode.* are not the pinned ones \(other log code\)\. Nothing was sent\./,
    );
    expect(lines.join('\n')).toMatch(/ok\s+counter 0xa2e2/);
    expect(lines.join('\n')).toMatch(/ok\s+gate\s+0xb16a/);
    expect(lines.join('\n')).toMatch(/REFUSED log\s+0x877b.*pinned 0x705b7e/);
    expect(progress.get('place')?.state).toBe('done');
    expect(progress.get('poll')?.state).not.toBe('done');

    // No code at the counter: refused as well, and said so.
    await setCode(pins.counter.address, '0x');
    expect(await stopped(run({ progress }))).toMatch(/\(no counter code, other log code\)/);
    await setCode(pins.counter.address, POLL_ARTIFACTS.contracts.GatedPoll.runtime as string);

    // Humanode's real BiomapperLog runtime at the log (tests/e2e/fixtures, from sdk-v2 06aaa7d): the
    // SDK's own pins all hold. It is a proxy whose implementation is not on this anvil, so its
    // generation can't be read: the step stops, and says why.
    const realLog = readFileSync(
      resolve(import.meta.dirname, 'fixtures', 'biomapperlog-5234.runtime.hex'),
      'utf8',
    ).trim();
    await setCode(pins.log.address, realLog);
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
      await setCode(pins.log.address, code);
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

    // Pins whose log is another address (holding a stand-in that answers): their code check holds,
    // but the SDK reads the generation from the gate's log, 0x877b…, so the step refuses it.
    const elsewhere = `0x${'4e'.repeat(20)}`;
    const answers = logAnswering(0x1a2b3cn);
    await setCode(elsewhere, answers);
    await setCode(pins.log.address, answers);
    expect(
      await stopped(
        run({
          progress,
          pins: {
            ...pins,
            log: { address: elsewhere, codehash: keccak256(answers as `0x${string}`) },
          },
        }),
      ),
    ).toBe(
      `step poll: Biomapper's generation was read from the log ${pins.log.address}, not the pinned gate's log ${elsewhere}. Nothing was sent.`,
    );
    expect(progress.get('poll')?.state).not.toBe('done');

    // A current generation: the poll file is written on the files chain, scoped to it, with the
    // SDK's counter and gate, and the seed says the generation, the block and the scope.
    const GENERATION = 0x1a2b3cn;
    const bio = await import('@efs/sdk/integrations/biomapper');
    const scope = bio.scopeOfGeneration(GENERATION);
    const livePins = await withLog(logAnswering(GENERATION));
    // A newer generation at the head that is not final yet (FIX 6): the poll is scoped to the
    // finalized one, and the pins are checked there too.
    await setCode(pins.log.address, logAnswering(GENERATION + 1n), false);
    const final = await finalizedAt();
    lines.length = 0;
    await run({ progress, pins: livePins });
    expect(lines.join('\n')).toContain(
      `generation ${GENERATION} (read at the count chain's finalized block ${final}), scope ${scope}`,
    );
    expect(lines.join('\n')).toContain(`read at its finalized block ${final}`);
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

    // The command line (pnpm seed:network), on the same two chains. Its --plan says what the run
    // would refuse, with the engine's own checks; a send refuses before reading any key.
    const deploymentFile = test.info().outputPath('deployment.json');
    writeFileSync(deploymentFile, JSON.stringify(files.deployment));
    const content = (name: string) =>
      resolve(import.meta.dirname, '../../tools/seed/content', name);
    const cli = (args: string[]) =>
      new Promise<{ code: number; out: string }>((done) => {
        const env = { ...process.env };
        delete env.EFS_SEED_COUNT_RPC;
        execFile(
          process.execPath,
          [
            'tools/seed/seed.ts',
            '--deployment',
            deploymentFile,
            '--rpc',
            files.rpcUrl,
            '--state',
            test.info().outputPath('state'),
            '--address-a',
            curators.a.account,
            '--address-b',
            curators.b.account,
            ...args,
          ],
          { cwd: resolve(import.meta.dirname, '../..'), env, timeout: 120_000 },
          (e, stdout, stderr) =>
            done({ code: e ? Number(e.code ?? 1) : 0, out: `${stdout}\n${stderr}` }),
        );
      });
    const live = ['--content', content('humanode-library-live')];
    const filesBefore = await rpc('eth_blockNumber');

    // The live pack without --count-rpc: --plan shows the refusal; a send stops before anything.
    let r = await cli([...live, '--plan']);
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      'REFUSED: poll step view-poll must be counted on chain 5234, but no --count-rpc was given',
    );
    expect(r.out).toContain('Plan only: nothing was sent.');
    r = await cli(live);
    expect(r.code).toBe(2);
    expect(r.out).toMatch(
      /poll step view-poll must be counted on chain 5234, but no --count-rpc was given.*\. Nothing was sent\./,
    );

    // A count RPC that can't be reached, or answers nonsense: a plain stop.
    r = await cli([...live, '--plan', '--count-rpc', `${dead}/`]);
    expect(r.code).toBe(2);
    expect(r.out).toMatch(
      /--count-rpc http:\/\/127\.0\.0\.1:\d+\/ could not be read \(.+\)\. Nothing was sent\./,
    );
    const nonsense = createHttpServer((_q, a) => {
      a.setHeader('content-type', 'application/json');
      a.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 'nope' }));
    });
    await new Promise<void>((ok) => nonsense.listen(0, '127.0.0.1', ok));
    const np = (nonsense.address() as { port: number }).port;
    r = await cli([...live, '--plan', '--count-rpc', `http://127.0.0.1:${np}/`]);
    nonsense.close();
    expect(r.code).toBe(2);
    expect(r.out).toContain('could not be read (eth_chainId answered "nope"). Nothing was sent.');

    // --plan says what the engine says: the SDK's pins refuse this log (the stand-in answering a
    // generation), and a TEST-gate poll counted on a read-only chain is refused, never "can write".
    r = await cli([...live, '--plan', '--count-rpc', `${counts.rpcUrl}/`]);
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      'REFUSED: step view-poll: the contracts on Humanode are not the pinned ones (other log code). The poll step will stop there, and send nothing.',
    );
    r = await cli([
      '--content',
      content('humanode-library-rehearsal'),
      '--plan',
      '--count-rpc',
      `${counts.rpcUrl}/`,
    ]);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(
      /REFUSED: step view-poll: chain 5234 is read-only here, so only a Biomapper poll is counted there/,
    );
    expect(r.out).not.toContain('can write its poll file');
    expect(await rpc('eth_blockNumber')).toBe(filesBefore);

    // Nothing was ever sent to the count chain.
    expect(await countNonces()).toEqual(['0x0', '0x0']);
  } finally {
    counts.stop();
    await files.stop();
  }
});
