// A folder's poll counted on Humanode mainnet (5234), read from a mocked count RPC (PM 2026-12-09):
// what a visitor sees once James's deploy is there, and before it.
//
// The mock lives only in this spec's route handler: no dev command, generated config or content
// pack can produce it. It only reads (no Connect, no wallet, no vote; the mock is asked no eth_send*
// or wallet_* method, checked). It answers as Humanode would:
// chain 5234, a client that is not anvil or Hardhat, and at the SDK's pinned addresses the pinned
// code: GatedPoll and the BiomapperGate from tools/seed/poll/poll-artifacts.json, and Humanode's
// real BiomapperLog runtime (tests/e2e/fixtures, from sdk-v2 06aaa7d). With all three, the SDK's
// label is VERIFIED_HUMANS and the page says so; with no code at the counter, it is not.
//
// The files chain (the poll file) is recorded as usual; the count RPC is never recorded.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Page, type Route, test } from '@playwright/test';
import { decodeFunctionData, encodeFunctionResult, type Hex, keccak256, stringToHex } from 'viem';
import { POLL_ARTIFACTS } from '../../tools/seed/poll/contracts.ts';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect, objectLink } from './edit-support.ts';
import { press } from './press.ts';
import { booted, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

const COUNT_RPC = 'https://humanode-rpc.example.net/';
const HUMANODE = 5234;
/** The poll's generation: Biomapper's current one in the mock. */
const GENERATION = 0x1a2b3cn;
const BLOCK = {
  number: '0x1500000',
  hash: `0x${'ab'.repeat(32)}`,
  parentHash: `0x${'aa'.repeat(32)}`,
  timestamp: '0x6740f000',
  baseFeePerGas: '0xa2a15d09519be0', // 715,000 gwei, Humanode's fixed fee
  gasLimit: '0x1c9c380',
};

const config = {
  ...TEST_CONFIG,
  countNetworks: [
    {
      id: 'humanode',
      label: 'Humanode mainnet (mocked in this spec)',
      chainId: HUMANODE,
      rpcs: [{ url: COUNT_RPC, label: 'Mocked in this spec' }],
      nativeCurrency: { name: 'Humanode', symbol: 'HMND', decimals: 18 },
    },
  ],
};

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

interface Pins {
  counter: string;
  gate: string;
  log: string;
}

/**
 * Humanode mainnet as this spec needs it, read-only: the code at each address (`code`), the log's
 * generations, and a tally with no votes. Anything else is an error, so a read the SDK adds shows.
 */
async function mockCount(
  page: Page,
  pins: Pins,
  code: Record<string, string>,
  o: {
    failTally?: boolean;
    /** The gate's eligible() for any account, read each call (a test flips it). */
    eligible?: { value: boolean };
    /** Biomapper's current generation, when a newer one than the poll's has begun. */
    head?: bigint;
  } = {},
): Promise<string[]> {
  const head = o.head ?? GENERATION;
  const bio = await import('@efs/sdk/integrations/biomapper');
  const seen: string[] = [];
  const answer = (m: { method: string; params?: unknown[] }): unknown => {
    seen.push(m.method);
    const p = m.params ?? [];
    switch (m.method) {
      case 'eth_chainId':
        return `0x${HUMANODE.toString(16)}`;
      case 'web3_clientVersion':
        return 'humanode-peer/0.0.0-mock';
      case 'eth_blockNumber':
        return BLOCK.number;
      case 'eth_getBlockByNumber':
      case 'eth_getBlockByHash':
        return { ...BLOCK, transactions: [] };
      case 'eth_getCode':
        return code[String(p[0]).toLowerCase()] ?? '0x';
      case 'eth_call': {
        const { to, data } = p[0] as { to: string; data: Hex };
        const at = to.toLowerCase();
        if (at === pins.log && code[pins.log]) {
          const call = decodeFunctionData({ abi: bio.biomapperLogAbi, data });
          if (call.functionName === 'generationsHead')
            return encodeFunctionResult({
              abi: bio.biomapperLogAbi,
              functionName: 'generationsHead',
              result: head,
            });
          if (call.functionName === 'generationsListItem')
            return encodeFunctionResult({
              abi: bio.biomapperLogAbi,
              functionName: 'generationsListItem',
              // The poll's generation, and (with a newer head) the one after it: each real.
              result:
                call.args?.[0] === GENERATION
                  ? {
                      generation: keccak256(stringToHex('mock generation')),
                      prevPtr: 0n,
                      nextPtr: head === GENERATION ? 0n : head,
                    }
                  : call.args?.[0] === head
                    ? {
                        generation: keccak256(stringToHex('mock generation, newer')),
                        prevPtr: GENERATION,
                        nextPtr: 0n,
                      }
                    : { generation: `0x${'0'.repeat(64)}` as Hex, prevPtr: 0n, nextPtr: 0n },
            });
        }
        if (at === pins.gate && code[pins.gate] && o.eligible) {
          decodeFunctionData({ abi: bio.eligibilityAbi, data });
          return encodeFunctionResult({
            abi: bio.eligibilityAbi,
            functionName: 'eligible',
            result: o.eligible.value,
          });
        }
        if (at === pins.counter && code[pins.counter]) {
          const call = decodeFunctionData({ abi: bio.gatedPollAbi, data });
          // GatedPoll answers with the poll's own id (which the SDK checks), and no votes yet.
          if (call.functionName === 'tally') {
            if (o.failTally) throw new Error('the mocked count RPC fails the tally (this case)');
            const key = call.args[0] as {
              author: Hex;
              gate: Hex;
              scope: Hex;
              choices: number;
              subject: Hex;
            };
            return encodeFunctionResult({
              abi: bio.gatedPollAbi,
              functionName: 'tally',
              result: [bio.pollIdOf(key), Array.from({ length: key.choices }, () => 0n), 0n],
            });
          }
          // The connected account's own vote: none.
          if (call.functionName === 'choiceOf')
            return encodeFunctionResult({
              abi: bio.gatedPollAbi,
              functionName: 'choiceOf',
              result: [false, 0],
            });
        }
        return '0x';
      }
      default:
        throw new Error(`the mocked count RPC does not answer ${m.method}`);
    }
  };
  await page.route(COUNT_RPC, async (route: Route) => {
    const body = route.request().postDataJSON() as
      | { id: number; method: string; params?: unknown[] }
      | { id: number; method: string; params?: unknown[] }[];
    const one = (m: { id: number; method: string; params?: unknown[] }) => {
      try {
        return { jsonrpc: '2.0', id: m.id, result: answer(m) };
      } catch (e) {
        return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: (e as Error).message } };
      }
    };
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)),
    });
  });
  return seen;
}

/** A folder with a README and its view poll counted on 5234 through the SDK's pins. */
async function withCountedPoll(chain: TestChain, pins: Pins): Promise<void> {
  await chain.actAs?.(0, async ({ files, root, lens, writer, efs, save }) => {
    const bio = await import('@efs/sdk/integrations/biomapper');
    const made = (await save(
      await files.planCreateFolder(efs, writer, { folder: root, name: 'Counted poll', lens }),
    )) as { created: import('@efs/sdk/files').FolderRef };
    const readme = (await save(
      await files.planCreateFile(efs, writer, {
        folder: made.created,
        name: 'README.md',
        content: new TextEncoder().encode('# Counted on Humanode\n'),
        mediaType: 'text/markdown',
        lens,
      }),
    )) as { revision: string };
    const about = (await save(
      await files.planCreateFile(efs, writer, {
        folder: made.created,
        name: 'about.txt',
        content: new TextEncoder().encode('About this poll.\n'),
        lens,
      }),
    )) as { revision: string };
    await save(
      await files.planCreateFile(efs, writer, {
        folder: made.created,
        name: 'view.poll.json',
        content: bio.encodePoll({
          format: bio.POLL_FORMAT,
          question: 'Which page first?',
          choices: [
            { label: 'The README', target: readme.revision as never },
            { label: 'About', target: about.revision as never },
          ],
          count: {
            kind: 'counter',
            chainId: HUMANODE,
            counter: pins.counter as never,
            gate: pins.gate as never,
            scope: bio.scopeOfGeneration(GENERATION) as never,
          },
        }),
        mediaType: 'application/json',
        lens,
      }),
    );
    return { place: made.created.directory as string };
  });
  chain.step(
    'anvil #0 creates Counted poll/ with a README, about.txt and its view poll, counted on 5234 through the SDK pins',
  );
}

async function pinsOf(): Promise<Pins> {
  const { countPins } = await import('../../tools/seed/poll/count-pins.ts');
  const p = await countPins(HUMANODE);
  if (!p) throw new Error('the SDK pins nothing on 5234');
  return { counter: p.counter.address, gate: p.gate.address, log: p.log.address };
}

const realLog = () =>
  readFileSync(
    resolve(import.meta.dirname, 'fixtures', 'biomapperlog-5234.runtime.hex'),
    'utf8',
  ).trim();

async function open(page: Page, chain: TestChain): Promise<void> {
  await chain.attach(page);
  await serveConfig(page, config);
  await serveDeployment(page, chain.deployment);
  await page.goto(`./#/${objectLink(chain.ids.place as string)}`);
  await booted(page);
}

const poll = (page: Page) => page.locator('efs-files-poll');

test('a poll counted on 5234 with all three pins holding says "Verified unique humans" and "Counted on Humanode.", with no test wording', async ({
  page,
}) => {
  const chain = await testChain(
    'client-count-verified',
    'A folder whose view poll is counted on Humanode mainnet (the count RPC mocked in the spec).',
  );
  try {
    const pins = await pinsOf();
    await withCountedPoll(chain, pins);
    const seen = await mockCount(page, pins, {
      [pins.counter]: POLL_ARTIFACTS.contracts.GatedPoll.runtime as string,
      [pins.gate]: gateRuntime(pins.log),
      [pins.log]: realLog(),
    });
    await open(page, chain);
    await expect(poll(page).locator('.efs-poll-counted')).toHaveText(/Counted on\s*.?Humanode.?\./);
    await expect(poll(page)).toContainText('Verified unique humans (Humanode Biomapper)');
    // No test wording on the poll's own mark and lines (its gate, the reason, where it is counted).
    const own = poll(page).locator(
      '.efs-poll-mark, .efs-poll-gate, .efs-poll-gate-reason, .efs-poll-counted',
    );
    await expect(own.first()).toBeVisible();
    for (const text of await own.allInnerTexts()) expect(text).not.toMatch(/test/i);
    expect(seen).toContain('web3_clientVersion');
    expect(seen.filter((m) => /^(eth_send|wallet_)/.test(m))).toEqual([]);
    expect(chain.walletCalls).toEqual([]);
    await chain.idle(500);
    chain.step('The poll read on the mocked 5234: Verified unique humans, Counted on Humanode');
  } finally {
    await chain.finish();
  }
});

test('the same poll with no code at the counter (before the deploy) is not "Verified unique humans"', async ({
  page,
}) => {
  const chain = await testChain(
    'client-count-unverified',
    'The same poll, with no code at the counter on the mocked 5234 (before James deploys it).',
  );
  try {
    const pins = await pinsOf();
    await withCountedPoll(chain, pins);
    const seen = await mockCount(page, pins, {
      [pins.gate]: gateRuntime(pins.log),
      [pins.log]: realLog(),
    });
    await open(page, chain);
    await expect(poll(page).locator('.efs-poll-counted')).toHaveText(/Counted on\s*.?Humanode.?\./);
    await expect(poll(page)).not.toContainText(/Verified unique humans/);
    // Exactly what a visitor sees before James's deploy (bidi isolates around names removed).
    await expect
      .poll(async () => (await poll(page).innerText()).replace(/[\u2068\u2069]/g, ''))
      .toBe(
        [
          'Poll',
          'Custom gate',
          '',
          'Which page first?',
          '',
          "This poll's votes are counted, but this app doesn't know its gate, so it can't say who may vote.",
          '',
          'Counted on Humanode.',
          '',
          "This poll's counter isn't deployed on Humanode yet, so there are no votes to show or cast.",
        ].join('\n'),
      );
    // Nothing to retry or connect for until the counter is there.
    await expect(poll(page).getByRole('button')).toHaveCount(0);
    expect(seen).toContain('eth_getCode');
    expect(seen.filter((m) => /^(eth_send|wallet_)/.test(m))).toEqual([]);
    expect(chain.walletCalls).toEqual([]);
    await chain.idle(500);
    chain.step('The poll read on the mocked 5234 with no counter code: not verified');
  } finally {
    await chain.finish();
  }
});

test("with the counter deployed, a tally that can't be read still says so, with Try again", async ({
  page,
}) => {
  const chain = await testChain(
    'client-count-tally-unread',
    'The same poll, its counter deployed on the mocked 5234, the tally read failing.',
  );
  try {
    const pins = await pinsOf();
    await withCountedPoll(chain, pins);
    const seen = await mockCount(
      page,
      pins,
      {
        [pins.counter]: POLL_ARTIFACTS.contracts.GatedPoll.runtime as string,
        [pins.gate]: gateRuntime(pins.log),
        [pins.log]: realLog(),
      },
      { failTally: true },
    );
    await open(page, chain);
    await expect(poll(page)).toContainText('Verified unique humans (Humanode Biomapper)');
    await expect(poll(page).locator('.efs-poll-result-unknown')).toContainText(
      "Couldn't read the votes right now.",
    );
    await expect(
      poll(page).locator('.efs-poll-result-unknown').getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
    await expect(poll(page).locator('.efs-poll-not-deployed')).toHaveCount(0);
    expect(seen.filter((m) => /^(eth_send|wallet_)/.test(m))).toEqual([]);
    expect(chain.walletCalls).toEqual([]);
    await chain.idle(500);
    chain.step('The poll read on the mocked 5234 with the tally failing: Try again');
  } finally {
    await chain.finish();
  }
});

/** Connects the page's wallet (anvil #6, chain.ts) on the files chain; the poll is counted on 5234. */
async function connect(page: Page): Promise<void> {
  await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
  await expect(page.locator('wa-dialog.efs-wallet-dialog')).toContainText(
    /Your wallet is on .*Testnet/,
  );
  await page.keyboard.press('Escape');
}

const allPins = (pins: Pins) => ({
  [pins.counter]: POLL_ARTIFACTS.contracts.GatedPoll.runtime as string,
  [pins.gate]: gateRuntime(pins.log),
  [pins.log]: realLog(),
});

test('an account the Biomapper gate refuses gets no Vote, the verify link and Check again; once verified, Check again brings Vote', async ({
  page,
}) => {
  const chain = await testChain(
    'client-count-refused',
    'The verified poll on the mocked 5234; the connected account is not biomapped until the test says so.',
  );
  try {
    const pins = await pinsOf();
    await withCountedPoll(chain, pins);
    const eligible = { value: false };
    const seen = await mockCount(page, pins, allPins(pins), { eligible });
    await open(page, chain);
    await expect(poll(page)).toContainText('Verified unique humans (Humanode Biomapper)');
    await connect(page);
    await expect(poll(page).locator('.efs-poll-yours-line')).toContainText(
      "This poll's gate doesn't let your account vote.",
    );
    await expect(poll(page).locator('.efs-poll-verify-link')).toBeVisible();
    await expect(poll(page).locator('wa-button.efs-poll-vote')).toHaveCount(0);
    await expect(poll(page).locator('.efs-poll-earlier')).toHaveCount(0);
    chain.step('Connected and not biomapped: no Vote, the verify link and Check again');

    // Verified in another tab: Check again reads the gate again, with no reload.
    eligible.value = true;
    await press(poll(page).locator('wa-button.efs-poll-eligibility-check'));
    await expect(poll(page).locator('wa-button.efs-poll-vote')).toHaveCount(2);
    await expect(poll(page).locator('.efs-poll-verify')).toHaveCount(0);
    await expect(poll(page).locator('.efs-poll-yours-line')).not.toContainText(/doesn't let/);
    expect(seen.filter((m) => /^(eth_send|wallet_)/.test(m))).toEqual([]);
    await chain.idle(500);
    chain.step('Biomapped meanwhile; Check again: the Vote buttons, no verify link');
  } finally {
    await chain.finish();
  }
});

test('a poll counting an earlier Biomapper generation keeps its label, says so, and never offers to verify; coming back to the page reads it again', async ({
  page,
}) => {
  const chain = await testChain(
    'client-count-earlier-generation',
    'The verified poll on the mocked 5234, where Biomapper has since begun a newer generation.',
  );
  try {
    const pins = await pinsOf();
    await withCountedPoll(chain, pins);
    const eligible = { value: false };
    await mockCount(page, pins, allPins(pins), { eligible, head: GENERATION + 1n });
    await open(page, chain);
    await expect(poll(page)).toContainText('Verified unique humans (Humanode Biomapper)');
    await expect(poll(page).locator('.efs-poll-gate')).toContainText(
      'This poll counts an earlier Biomapper generation: only accounts verified in that generation can vote in it.',
    );
    await expect(poll(page).locator('.efs-poll-gate')).not.toContainText(/current generation/);
    await connect(page);
    await expect(poll(page).locator('.efs-poll-yours-line')).toContainText(
      "This poll's gate doesn't let your account vote.",
    );
    await expect(poll(page).locator('.efs-poll-earlier')).toHaveText(
      "Verifying with Biomapper now won't let this account vote here: this poll counts an earlier generation.",
    );
    await expect(poll(page).locator('wa-button.efs-poll-vote')).toHaveCount(0);
    await expect(poll(page).locator('.efs-poll-verify')).toHaveCount(0);
    await expect(poll(page).locator('wa-button.efs-poll-eligibility-check')).toHaveCount(0);
    chain.step(
      'An earlier generation: said plainly; a refused account is offered neither Vote nor verify',
    );

    // An account that was verified in that generation (the gate now says so): back on the page,
    // its eligibility is read again and it can vote.
    eligible.value = true;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(poll(page).locator('wa-button.efs-poll-vote')).toHaveCount(2);
    await expect(poll(page).locator('.efs-poll-earlier')).toHaveCount(0);
    await chain.idle(500);
    chain.step('Back on the page: read again; an account verified in that generation votes');
  } finally {
    await chain.finish();
  }
});
