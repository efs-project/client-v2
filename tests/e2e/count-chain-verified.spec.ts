// A folder's poll counted on Humanode mainnet (5234), read from a mocked count RPC (PM 2026-12-09):
// what a visitor sees once James's deploy is there, and before it; and what a connected account the
// gate refuses is offered (PM 2026-12-10: no Vote, the verify link only where it helps, eligibility
// read again by "Check again" and on coming back to the page, never under a vote's review).
//
// The mock lives only in this spec's route handler: no dev command, generated config or content
// pack can produce it. It is a read-only node: it answers no eth_send* or wallet_* method, and no
// test here sends a vote (one opens a review and cancels it). It answers as Humanode would:
// chain 5234, a client that is not anvil or Hardhat, and at the SDK's pinned addresses the pinned
// code: GatedPoll and the BiomapperGate from tools/seed/poll/poll-artifacts.json, and Humanode's
// real BiomapperLog runtime (tests/e2e/fixtures, from sdk-v2 06aaa7d). With all three, the SDK's
// label is VERIFIED_HUMANS and the page says so; with no code at the counter, it is not.
//
// The files chain (the poll file) is recorded as usual; the count RPC is never recorded.
// The browser's own return event (window focus, visibilitychange) is exercised by no replayed test,
// only dispatched ones: it can't be in a transcript. The rehearsal checks it for real once.

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Page, type Route, test } from '@playwright/test';
import {
  decodeFunctionData,
  encodeErrorResult,
  encodeFunctionResult,
  type Hex,
  keccak256,
  stringToHex,
} from 'viem';
import { POLL_ARTIFACTS } from '../../tools/seed/poll/contracts.ts';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect, objectLink } from './edit-support.ts';
import { openPoll, selectedPoll } from './folder-support.ts';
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
 * generations, and a tally (no votes unless a case gives some). Anything else is an error, so a read the SDK adds shows.
 */
async function mockCount(
  page: Page,
  pins: Pins,
  code: Record<string, string>,
  o: {
    failTally?: boolean;
    /** The gate's eligible() for any account, read each call (a test flips it); 'fail' errors. */
    eligible?: { value: boolean | 'fail' };
    /** Biomapper's current generation, when a newer one than the poll's has begun. */
    head?: bigint;
    /** The connected account's vote (a choice's index), counted in the tally; none if absent. */
    voted?: number;
    /** Another account's vote (a choice's index): counted in the tally, not the connected one's. */
    other?: number;
    /** While set, every request that asks the gate waits for it (a re-read caught in flight). */
    hold?: { until?: Promise<void> | undefined };
    /** While true, every request fails (a count RPC that has gone away). */
    fail?: { value: boolean };
    /** While true, reading the gate's code fails (and only that: its eligible() still answers). */
    gateCode?: { fail: boolean };
    /** While above zero, each read of the latest block fails and counts it down (a head that fails). */
    latest?: { fail: number };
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
        if (p[0] === 'latest' && o.latest && o.latest.fail > 0) {
          o.latest.fail -= 1;
          seen.push('latest.failed');
          throw new Error('the mocked count RPC fails the latest block (this case)');
        }
        return { ...BLOCK, transactions: [] };
      case 'eth_getBlockByHash':
        return { ...BLOCK, transactions: [] };
      case 'eth_getCode':
        if (o.gateCode?.fail && String(p[0]).toLowerCase() === pins.gate) {
          seen.push('gate.code.failed');
          throw new Error("the mocked count RPC fails the gate's code (this case)");
        }
        return code[String(p[0]).toLowerCase()] ?? '0x';
      // Pricing a vote for its review (never sent: this node takes no transaction).
      case 'eth_estimateGas':
        // The counter asks the gate: a refused account's vote reverts NotEligible, as on chain. A
        // take-back never asks the gate (GatedPoll.retract), so it is priced as usual.
        if (
          o.eligible?.value === false &&
          decodeFunctionData({ abi: bio.gatedPollAbi, data: (p[0] as { data: Hex }).data })
            .functionName !== 'retract'
        ) {
          const tx = p[0] as { from: Hex };
          throw Object.assign(new Error('execution reverted'), {
            revert: encodeErrorResult({
              abi: bio.gatedPollAbi,
              errorName: 'NotEligible',
              args: [tx.from, pins.gate as Hex, `0x${'0'.repeat(64)}`],
            }),
          });
        }
        return '0x186a0';
      case 'eth_maxPriorityFeePerGas':
        return '0x0';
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
          seen.push('gate.eligible');
          if (o.eligible.value === 'fail') throw new Error('the mocked gate fails (this case)');
          return encodeFunctionResult({
            abi: bio.eligibilityAbi,
            functionName: 'eligible',
            result: o.eligible.value,
          });
        }
        if (at === pins.counter && code[pins.counter]) {
          const call = decodeFunctionData({ abi: bio.gatedPollAbi, data });
          // GatedPoll answers with the poll's own id (which the SDK checks), and the votes given.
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
              result: [
                bio.pollIdOf(key),
                Array.from(
                  { length: key.choices },
                  (_, i) => (i === o.voted ? 1n : 0n) + (i === o.other ? 1n : 0n),
                ),
                (o.voted === undefined ? 0n : 1n) + (o.other === undefined ? 0n : 1n),
              ],
            });
          }
          // The connected account's own vote (`voted`), else none.
          if (call.functionName === 'choiceOf')
            return encodeFunctionResult({
              abi: bio.gatedPollAbi,
              functionName: 'choiceOf',
              result: o.voted === undefined ? [false, 0] : [true, o.voted],
            });
        }
        return '0x';
      }
      default:
        seen.push(`unanswered:${m.method}`);
        throw new Error(`the mocked count RPC does not answer ${m.method}`);
    }
  };
  await page.route(COUNT_RPC, async (route: Route) => {
    const body = route.request().postDataJSON() as
      | { id: number; method: string; params?: unknown[] }
      | { id: number; method: string; params?: unknown[] }[];
    const asked = Array.isArray(body) ? body : [body];
    const asksGate = asked.some(
      (m) =>
        m.method === 'eth_call' &&
        String((m.params?.[0] as { to?: string } | undefined)?.to).toLowerCase() === pins.gate,
    );
    // Counted as it arrives (a held request is answered later).
    if (asksGate) seen.push('gate.asked');
    if (asksGate && o.hold?.until) await o.hold.until;
    const one = (m: { id: number; method: string; params?: unknown[] }) => {
      if (o.fail?.value)
        return { jsonrpc: '2.0', id: m.id, error: { code: -32603, message: 'mock: gone away' } };
      try {
        return { jsonrpc: '2.0', id: m.id, result: answer(m) };
      } catch (e) {
        const revert = (e as { revert?: Hex }).revert;
        return {
          jsonrpc: '2.0',
          id: m.id,
          error: revert
            ? { code: 3, message: (e as Error).message, data: revert }
            : { code: -32601, message: (e as Error).message },
        };
      }
    };
    // A request held until after the page gave up on it (aborted) can't be answered: fine.
    await route
      .fulfill({
        contentType: 'application/json',
        body: JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)),
      })
      .catch(() => undefined);
  });
  return seen;
}

/** A folder with a README and its view poll counted on 5234 through the SDK's pins. */
/**
 * `own`: anvil #6 (the test wallet) then saves its own version of that same view.poll.json (the
 * same file, so the same subject) with this question: a Lens with #6 first reads #6's version,
 * one without reads #0's.
 */
async function withCountedPoll(
  chain: TestChain,
  pins: Pins,
  o: { readonly own?: string } = {},
): Promise<void> {
  let made:
    | { file: import('@efs/sdk/files').FileRef; revision: string; targets: [string, string] }
    | undefined;
  const pollFile = (
    bio: typeof import('@efs/sdk/integrations/biomapper'),
    question: string,
    [readme, about]: readonly [string, string],
  ) =>
    bio.encodePoll({
      format: bio.POLL_FORMAT,
      question,
      choices: [
        { label: 'The README', target: readme as never },
        { label: 'About', target: about as never },
      ],
      count: {
        kind: 'counter',
        chainId: HUMANODE,
        counter: pins.counter as never,
        gate: pins.gate as never,
        scope: bio.scopeOfGeneration(GENERATION) as never,
      },
    });
  await chain.actAs?.(0, async ({ files, root, lens, writer, efs, save }) => {
    const bio = await import('@efs/sdk/integrations/biomapper');
    const folder = (await save(
      await files.planCreateFolder(efs, writer, { folder: root, name: 'Counted poll', lens }),
    )) as { created: import('@efs/sdk/files').FolderRef };
    const readme = (await save(
      await files.planCreateFile(efs, writer, {
        folder: folder.created,
        name: 'README.md',
        content: new TextEncoder().encode('# Counted on Humanode\n'),
        mediaType: 'text/markdown',
        lens,
      }),
    )) as { revision: string };
    const about = (await save(
      await files.planCreateFile(efs, writer, {
        folder: folder.created,
        name: 'about.txt',
        content: new TextEncoder().encode('About this poll.\n'),
        lens,
      }),
    )) as { revision: string };
    const pollSaved = (await save(
      await files.planCreateFile(efs, writer, {
        folder: folder.created,
        name: 'view.poll.json',
        content: pollFile(bio, 'Which page first?', [readme.revision, about.revision]),
        mediaType: 'application/json',
        lens,
      }),
    )) as { file: import('@efs/sdk/files').FileRef; revision: string };
    made = {
      file: pollSaved.file,
      revision: pollSaved.revision,
      targets: [readme.revision, about.revision],
    };
    return { place: folder.created.directory as string };
  });
  chain.step(
    'anvil #0 creates Counted poll/ with a README, about.txt and its view poll, counted on 5234 through the SDK pins',
  );
  const own = o.own;
  if (own === undefined) return;
  await chain.actAs?.(6, async ({ files, writer, efs, save }) => {
    const bio = await import('@efs/sdk/integrations/biomapper');
    if (!made) throw new Error('withCountedPoll: no poll file');
    await save(
      await files.planEditFile(efs, writer, {
        file: made.file,
        base: { kind: 'revision', recordId: made.revision as never },
        content: pollFile(bio, own, made.targets),
      }),
    );
  });
  chain.step(`anvil #6 saves its own version of Counted poll/view.poll.json: "${own}"`);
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
  // The poll is drawn as the Selected item, chosen from the Governance View.
  await openPoll(page, 'view.poll.json');
}

const poll = (page: Page) => selectedPoll(page);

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
    await expect(poll(page).locator('.efs-poll-counted')).toHaveText(/^\W*Humanode\W*$/);
    await expect(poll(page)).toContainText('Verified unique humans (Humanode Biomapper)');
    // Short on the page: a check and "Verified"; the whole meaning is the mark's name, and one press
    // beside the title shows what it means.
    const mark = poll(page).locator('.efs-poll-title-row .efs-poll-mark-result');
    await expect(mark).toHaveAttribute('data-check', 'true');
    await expect(mark.locator('span[aria-hidden="true"]')).toHaveText('Verified');
    await expect(mark.locator('wa-icon[name="circle-check"]')).toHaveCount(1);
    const about = poll(page).getByRole('button', {
      name: 'Verified unique humans (Humanode Biomapper)',
      exact: true,
    });
    await expect(about).toHaveCount(1);
    await press(about);
    await expect(poll(page).locator('.efs-poll-mark-about')).toBeVisible();
    await expect(poll(page).locator('.efs-poll-mark-about')).toContainText(
      "verified as one unique human in Biomapper's current generation",
    );
    await page.keyboard.press('Escape');
    // No test wording on the poll's own mark and lines (its gate, the reason, where it is counted).
    const own = poll(page).locator(
      '.efs-poll-mark, .efs-poll-who, .efs-poll-gate, .efs-poll-gate-reason, .efs-poll-counted',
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
    await expect(poll(page).locator('.efs-poll-counted')).toHaveText(/^\W*Humanode\W*$/);
    await expect(poll(page)).not.toContainText(/Verified unique humans/);
    // Exactly what a visitor sees before James's deploy (bidi isolates around names removed).
    await expect
      .poll(async () =>
        (await poll(page).innerText())
          .replace(/[\u2068\u2069]/g, '')
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean),
      )
      .toEqual([
        'Which page first?',
        'Custom gate',
        "The winner becomes this folder's look, right away.",
        "This poll's counter isn't deployed on Humanode yet, so there are no votes to show or cast.",
        // Who asked, who counts it (and that this app doesn't know its gate), where, and that it
        // stands: inside About, closed.
        'About this poll',
        // Its discussion doesn't depend on the counter; this poll is in a home, which has no
        // thread yet (the SDK's fileThread will give it one): closed, its summary only.
        'Discussion',
      ]);
    // Nothing to retry or connect for until the counter is there (the asker's "Remove from my
    // view" is the view's, not the poll's).
    // By role, as before the view control: a hidden control (the thread's) isn't one to press.
    // Not inside a closed wa-details: WebKit gives its slotted content a box, so Playwright counts
    // it visible, though nothing of it is drawn.
    await expect(
      poll(page).locator('wa-button:not(wa-details:not([open]) wa-button):visible'),
    ).toHaveCount(0);
    await press(poll(page).locator('wa-details.efs-poll-about > [slot="summary"]'));
    await expect(poll(page).getByRole('button', { name: /from my view/ })).toHaveCount(1);
    await expect(poll(page).locator('.efs-poll-who')).toHaveText(
      "Set by a gate this app doesn't know",
    );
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
/**
 * Connects the test wallet, with no full read of the poll out before or after (the poll is
 * aria-busy while one is). Before: CI run 48516352216 connected while the first read was still
 * out; it started again under the connected reader's Lens, and its calls differed from the
 * recording's. After: connecting changes two things the poll reads with, the voter and the Lens
 * (the reader goes first), set by the same change that renders "on Testnet" in the wallet dialog;
 * once that shows, the read for them has started. No test may act mid-read: a `return` re-read is
 * skipped while a full read is out.
 */
async function connect(page: Page): Promise<void> {
  await settled(page);
  await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
  await expect(page.locator('wa-dialog.efs-wallet-dialog')).toContainText(
    /Your wallet is on .*Testnet/,
  );
  await page.keyboard.press('Escape');
  await settled(page);
}

/** The poll has been read (it shows its question) and no full read is out. */
async function settled(page: Page): Promise<void> {
  await expect(poll(page).locator('.efs-poll-title')).toBeVisible();
  await expect(poll(page)).not.toHaveAttribute('aria-busy', 'true');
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

    // Nothing changed yet: Check again says so (a polite status), and the page stays as it was.
    const check = poll(page).locator('wa-button.efs-poll-eligibility-check');
    const status = poll(page).locator('.efs-poll-recheck-status');
    await press(check);
    await expect(status).toHaveText('Checked again: no change.');
    await expect(poll(page).locator('wa-button.efs-poll-vote')).toHaveCount(0);
    chain.step('Check again with nothing changed: "Checked again: no change."');

    // Verified in another tab: Check again reads the gate again, with no reload; focus, which was
    // on Check again (now gone), goes to the first Vote button.
    eligible.value = true;
    await press(check);
    await expect(poll(page).locator('wa-button.efs-poll-vote')).toHaveCount(2);
    await expect(status).toHaveText('Checked again: your account can vote in this poll now.');
    await expect(poll(page).locator('.efs-poll-verify')).toHaveCount(0);
    await expect(poll(page).locator('.efs-poll-yours-line')).not.toContainText(/doesn't let/);
    await expect
      .poll(() =>
        page.evaluate(() => document.activeElement?.matches('wa-button.efs-poll-vote') ?? false),
      )
      .toBe(true);
    await expect(poll(page).locator('wa-button.efs-poll-vote').first()).toBeFocused();
    // The count RPC was sent nothing (it only reads); the wallet is never asked here.
    expect(seen.filter((m) => /^(eth_send|wallet_)/.test(m))).toEqual([]);
    await chain.idle(500);
    chain.step('Biomapped meanwhile; Check again: the Vote buttons, no verify link, focus on Vote');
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
    const hold: { until?: Promise<void> | undefined } = {};
    const seen = await mockCount(page, pins, allPins(pins), {
      eligible,
      head: GENERATION + 1n,
      hold,
    });
    await open(page, chain);
    await expect(poll(page)).toContainText('Verified unique humans (Humanode Biomapper)');
    // Said once, in the who line (the gate sentence that repeated it is gone).
    await expect(poll(page).locator('.efs-poll-who')).toHaveText(
      "Accounts verified by Humanode's Biomapper (an earlier generation) · one counted vote per verified account",
    );
    await expect(poll(page).locator('.efs-poll-gate')).toHaveCount(0);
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
    // One read per return: the tab shown again while the read for focus is still out (held at
    // the gate) starts no second one.
    eligible.value = true;
    const asked = () => seen.filter((m) => m === 'gate.asked').length;
    const before = asked();
    let release = () => {};
    hold.until = new Promise<void>((r) => {
      release = r;
    });
    await page.evaluate(() => {
      // A return: the window left (blur), then focused again (page-return.ts).
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
    });
    await expect.poll(asked).toBe(before + 1);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await chain.idle(300);
    release();
    hold.until = undefined;
    await expect(poll(page).locator('wa-button.efs-poll-vote')).toHaveCount(2);
    await expect(poll(page).locator('.efs-poll-earlier')).toHaveCount(0);
    await chain.idle(500);
    expect(asked()).toBe(before + 1);
    await chain.idle(500);
    chain.step('Back on the page: read again; an account verified in that generation votes');
  } finally {
    await chain.finish();
  }
});

test("a re-read that fails keeps the poll, its choice and the person's line; Check again says it couldn't", async ({
  page,
}) => {
  const chain = await testChain(
    'client-count-reread-fails',
    'The verified poll on the mocked 5234, a refused account, and the count RPC going away.',
  );
  try {
    const pins = await pinsOf();
    await withCountedPoll(chain, pins);
    const eligible = { value: false };
    const fail = { value: false };
    const hold: { until?: Promise<void> | undefined } = {};
    // One verified account has voted The README (a look poll with no votes sets nothing: James
    // 2026-12-13), so there is a choice for the failing re-read to keep.
    const seen = await mockCount(page, pins, allPins(pins), { eligible, fail, hold, other: 0 });
    await open(page, chain);
    await connect(page);
    // The look the poll chose by that vote, on the Wiki's view bar.
    const caption = page.locator('.efs-view-bar');
    await expect(caption).toHaveAttribute('data-look', /The README/);
    await expect(poll(page).locator('.efs-poll-yours-line')).toContainText(/doesn't let/);
    chain.step('Connected, refused; the poll chose The README');

    // The count RPC goes away; the person comes back to the page: the re-read fails, silently,
    // and nothing shown is taken away.
    fail.value = true;
    await page.evaluate(() => {
      // A return: the window left (blur), then focused again (page-return.ts).
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
    });
    await chain.idle(500);
    await expect(poll(page).locator('.efs-poll-unavailable')).toHaveCount(0);
    await expect(poll(page).locator('.efs-poll-choice')).toHaveCount(2);
    await expect(caption).toHaveAttribute('data-look', /The README/);
    await expect(poll(page).locator('.efs-poll-recheck-status')).toHaveText('');
    // Check again says it couldn't, and still keeps everything.
    await press(poll(page).locator('wa-button.efs-poll-eligibility-check'));
    await expect(poll(page).locator('.efs-poll-recheck-status')).toHaveText(
      "Couldn't check right now.",
    );
    await expect(poll(page).locator('.efs-poll-choice')).toHaveCount(2);
    await expect(caption).toHaveAttribute('data-look', /The README/);
    await expect(poll(page).locator('.efs-poll-verify-link')).toBeVisible();
    chain.step(
      'The count RPC gone: the poll, its choice and the verify line stay; "Couldn\'t check"',
    );

    // The RPC back, nothing changed: a return re-read that lands clears the old "Couldn't check".
    fail.value = false;
    await page.evaluate(() => {
      // A return: the window left (blur), then focused again (page-return.ts).
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
    });
    await expect(poll(page).locator('.efs-poll-recheck-status')).toHaveText('');
    await expect(poll(page).locator('.efs-poll-verify-link')).toBeVisible();
    chain.step('The RPC back, back on the page: the old "Couldn\'t check" line goes');

    // Verified meanwhile, back on the page with a slow gate: the person puts focus elsewhere
    // before the read lands, and it stays there (the Check again it was on is gone).
    eligible.value = true;
    const asked = () => seen.filter((m) => m === 'gate.asked').length;
    const before = asked();
    let release = () => {};
    hold.until = new Promise<void>((r) => {
      release = r;
    });
    await poll(page).locator('wa-button.efs-poll-eligibility-check').focus();
    await page.evaluate(() => {
      // A return: the window left (blur), then focused again (page-return.ts).
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
    });
    await expect.poll(asked).toBe(before + 1);
    const wallet = page.locator('efs-wallet wa-button.efs-wallet-button');
    await wallet.focus();
    release();
    hold.until = undefined;
    await expect(poll(page).locator('wa-button.efs-poll-vote')).toHaveCount(2);
    await expect(poll(page).locator('.efs-poll-recheck-status')).toHaveText(
      'Checked again: your account can vote in this poll now.',
    );
    await chain.idle(300);
    expect(
      await page.evaluate(
        () => document.activeElement?.matches('efs-wallet wa-button.efs-wallet-button') ?? false,
      ),
    ).toBe(true);
    chain.step('Verified meanwhile; back with focus moved on: Vote, and focus stays put');
  } finally {
    await chain.finish();
  }
});

test('a refused account that voted keeps Take back (no Vote or Change); a re-read never lands under the review, and runs once it is cancelled', async ({
  page,
}) => {
  const chain = await testChain(
    'client-count-refused-voted',
    'The verified poll on the mocked 5234; the connected account voted About, and the gate refuses it now.',
  );
  try {
    const pins = await pinsOf();
    await withCountedPoll(chain, pins);
    const eligible = { value: false };
    const hold: { until?: Promise<void> | undefined } = {};
    const seen = await mockCount(page, pins, allPins(pins), { eligible, voted: 1, hold });
    await open(page, chain);
    await connect(page);
    const you = poll(page).locator('.efs-poll-yours-line');
    // Their vote is a word on its choice's row.
    await expect(poll(page).locator('.efs-poll-choice[data-yours]')).toContainText('About');
    await expect(poll(page).locator('.efs-poll-choice[data-yours] .efs-poll-yours')).toHaveText(
      /Your vote/,
    );
    await expect(you).toContainText("This poll's gate doesn't let your account vote.");
    await expect(poll(page).locator('wa-button.efs-poll-vote')).toHaveCount(0);
    const retract = poll(page).locator('wa-button.efs-poll-retract');
    await expect(retract).toBeVisible();
    chain.step('Voted About, refused now: Take back, and no Vote or Change');

    // Back on the page while the gate is slow: the re-read is in flight when Take back is pressed.
    let release = () => {};
    hold.until = new Promise<void>((r) => {
      release = r;
    });
    const asked = seen.filter((m) => m === 'gate.eligible').length;
    eligible.value = true;
    await page.evaluate(() => {
      // A return: the window left (blur), then focused again (page-return.ts).
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
    });
    await press(retract);
    const review = page.locator('wa-dialog.efs-poll-review');
    await expect(review).toHaveAttribute('open', '');
    await expect(review.locator('.efs-poll-cost')).toContainText(/Humanode mainnet.*real funds/);
    chain.step('A re-read in flight, then Take back: the review opens');

    // The held read comes back: it never changes what is under the review.
    release();
    hold.until = undefined;
    // And a return during the review starts no read.
    await page.evaluate(() => {
      // A return: the window left (blur), then focused again (page-return.ts).
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
    });
    await chain.idle(500);
    await expect(review).toHaveAttribute('open', '');
    await expect(poll(page).locator('wa-button.efs-poll-vote')).toHaveCount(0);
    await expect(you).toContainText("This poll's gate doesn't let your account vote.");
    expect(seen.filter((m) => m === 'gate.eligible').length).toBeLessThanOrEqual(asked + 1);
    chain.step('During the review: nothing read lands, and the page is as it was');

    // Cancelled, nothing sent: the dropped re-read runs, and the gate now lets the account in.
    await press(review.locator('wa-button.efs-poll-cancel'));
    await expect(review).toHaveCount(0);
    await expect(
      poll(page).locator('.efs-poll-choice[data-index="0"] wa-button.efs-poll-vote'),
    ).toContainText('Change');
    await expect(you).not.toContainText(/doesn't let/);
    expect(seen.filter((m) => /^(eth_send|wallet_)/.test(m))).toEqual([]);
    await chain.idle(500);
    chain.step('Cancelled: read again, the account can vote: Change, and Take back');
  } finally {
    await chain.finish();
  }
});

test("a refusal said by a vote's plan goes once a re-read finds the account may vote", async ({
  page,
}) => {
  const chain = await testChain(
    'client-count-refusal-cleared',
    "The verified poll on the mocked 5234; the gate can't be read at first, then refuses the vote, then lets the account in.",
  );
  try {
    const pins = await pinsOf();
    await withCountedPoll(chain, pins);
    const eligible: { value: boolean | 'fail' } = { value: 'fail' };
    const seen = await mockCount(page, pins, allPins(pins), { eligible });
    await open(page, chain);
    await connect(page);
    const you = poll(page).locator('.efs-poll-yours-line');
    await expect(you).toContainText("Couldn't check whether your account may vote.");
    await expect(poll(page).locator('wa-button.efs-poll-vote')).toHaveCount(2);
    chain.step("The gate can't be read: Vote stays (the plan decides), with Check again");

    // The gate answers now, and refuses: the plan says so and sends nothing.
    eligible.value = false;
    await press(poll(page).locator('.efs-poll-choice[data-index="1"] wa-button.efs-poll-vote'));
    const outcome = poll(page).locator('.efs-poll-outcome');
    await expect(outcome).toContainText("This poll's gate doesn't let your account vote.");
    chain.step('Vote: the plan reads the gate, which refuses: said, nothing sent');

    // Let in meanwhile: Check again reads it, and the refusal goes with the change.
    eligible.value = true;
    await press(poll(page).locator('wa-button.efs-poll-eligibility-check'));
    await expect(poll(page).locator('.efs-poll-recheck-status')).toHaveText(
      'Checked again: your account can vote in this poll now.',
    );
    await expect(outcome).toHaveCount(0);
    await expect(poll(page).locator('wa-button.efs-poll-vote')).toHaveCount(2);
    expect(seen.filter((m) => /^(eth_send|wallet_)/.test(m))).toEqual([]);
    await chain.idle(500);
    chain.step('Check again: may vote now; the refusal is gone');
  } finally {
    await chain.finish();
  }
});

test("the wallet's network never changes the reader's Lens: on another chain the poll is read with #6 first already, and coming to this network changes nothing", async ({
  page,
}) => {
  // Who is reading is the connected address, whatever network the wallet is on (PM 2026-12-11);
  // only a save needs this network. This case pinned the old rule (the guest's Lens until the
  // wallet came here); it now pins the new one.
  const chain = await testChain(
    'client-count-lens-change',
    "Counted poll/view.poll.json has two versions of the one file: anvil #0's (\"Which page first?\") and anvil #6's. The test wallet (#6) connects on chain 1: saving is off, but #6 is the reader, so the Lens has #6 first and #6's version is read. The wallet then comes to this network: the same reader, the same Lens, the same version.",
  );
  try {
    const pins = await pinsOf();
    await withCountedPoll(chain, pins, { own: 'Which page first, for #6?' });
    await mockCount(page, pins, allPins(pins), { eligible: { value: true } });
    chain.walletChainId('0x1');
    await open(page, chain);
    await settled(page);
    await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).toContainText(
      /your wallet is on chain .*1/,
    );
    await page.keyboard.press('Escape');
    await settled(page);
    const question = poll(page).locator('.efs-poll-title');
    await expect(question).toHaveText('Which page first, for #6?');
    chain.step("Connected on chain 1: #6 is the reader; the Lens has #6 first, #6's version");

    // The same account, on this network now: nothing about the reader changes.
    chain.walletChainId(undefined);
    await chain.walletEmits(page, 'chainChanged', '0x7a69');
    await settled(page);
    await chain.idle(500);
    await expect(question).toHaveText('Which page first, for #6?');
    chain.step("The wallet comes to this network: the same Lens, #6's version still");
  } finally {
    await chain.finish();
  }
});

/** The test wallet comes to the count chain (5234) after connecting here: no switch is asked. */
async function walletOnHumanode(page: Page, chain: TestChain): Promise<void> {
  chain.walletChainId(`0x${HUMANODE.toString(16)}`);
  await chain.walletEmits(page, 'chainChanged', `0x${HUMANODE.toString(16)}`);
  await settled(page);
}

test('eligible when the review opens, refused by the read just before the wallet: nothing is sent, and it says so', async ({
  page,
}) => {
  const chain = await testChain(
    'client-count-refused-before-send',
    'The verified poll on the mocked 5234; the gate lets the connected account in as the review opens, then refuses it: the read just before the wallet sees that, and no transaction is asked for.',
  );
  try {
    const pins = await pinsOf();
    await withCountedPoll(chain, pins);
    const eligible = { value: true };
    const seen = await mockCount(page, pins, allPins(pins), { eligible });
    await open(page, chain);
    await connect(page);
    await walletOnHumanode(page, chain);
    await press(poll(page).locator('.efs-poll-choice[data-index="1"] wa-button.efs-poll-vote'));
    const review = page.locator('wa-dialog.efs-poll-review');
    await expect(review).toHaveAttribute('open', '');
    chain.step('The gate lets #6 in: Vote About, the review opens');

    // The gate refuses the account now: the read just before the wallet sees it.
    const asked = seen.filter((m) => m === 'gate.eligible').length;
    eligible.value = false;
    await press(review.locator('wa-button.efs-poll-send'));
    await expect(review).toHaveCount(0);
    await expect(poll(page).locator('.efs-poll-outcome')).toContainText(
      "Nothing was sent. This poll's gate doesn't let your account vote now",
    );
    expect(seen.filter((m) => m === 'gate.eligible').length).toBeGreaterThan(asked);
    expect(chain.walletCalls.filter((m) => m === 'eth_sendTransaction')).toEqual([]);
    await chain.idle(500);
    expect(chain.walletCalls.filter((m) => m === 'eth_sendTransaction')).toEqual([]);
    chain.step('Send: the gate refuses #6 now; no transaction asked for, said plainly');
  } finally {
    await chain.finish();
  }
});

test('eligible when the review opens, the gate unreadable by the read just before the wallet: Vote still shows, nothing is sent, and it says so', async ({
  page,
}) => {
  test.skip(
    CHAIN_MODE === 'replay' &&
      !existsSync('tests/e2e/transcripts/client-count-unknown-before-send.json'),
    'not recorded yet: live only',
  );
  const chain = await testChain(
    'client-count-unknown-before-send',
    "The verified poll on the mocked 5234; the gate lets the connected account in as the review opens, then can't be read: the read just before the wallet sees UNKNOWN, no transaction is asked for, and Vote is still shown.",
  );
  try {
    const pins = await pinsOf();
    await withCountedPoll(chain, pins);
    const eligible: { value: boolean | 'fail' } = { value: true };
    const seen = await mockCount(page, pins, allPins(pins), { eligible });
    await open(page, chain);
    await connect(page);
    await walletOnHumanode(page, chain);
    await press(poll(page).locator('.efs-poll-choice[data-index="1"] wa-button.efs-poll-vote'));
    const review = page.locator('wa-dialog.efs-poll-review');
    await expect(review).toHaveAttribute('open', '');
    chain.step('The gate lets #6 in: Vote About, the review opens');

    // The gate can't be read now: the read just before the wallet gets UNKNOWN for the account.
    const asked = seen.filter((m) => m === 'gate.eligible').length;
    eligible.value = 'fail';
    await press(review.locator('wa-button.efs-poll-send'));
    await expect(review).toHaveCount(0);
    await expect(poll(page).locator('.efs-poll-outcome')).toContainText(
      "Nothing was sent. Whether this poll's gate lets your account vote couldn't be read just now",
    );
    expect(seen.filter((m) => m === 'gate.eligible').length).toBeGreaterThan(asked);
    // The display keeps the published policy: an unreadable gate is not "no", so Vote stays.
    await expect(poll(page).locator('.efs-poll-yours-line')).toContainText(
      "Couldn't check whether your account may vote.",
    );
    await expect(poll(page).locator('wa-button.efs-poll-vote')).toHaveCount(2);
    // Vote again on an unreadable gate: the plan's own read says the same, no review opens.
    await press(poll(page).locator('.efs-poll-choice[data-index="1"] wa-button.efs-poll-vote'));
    await expect(poll(page).locator('.efs-poll-outcome')).toContainText(
      "Nothing was sent. Whether this poll's gate lets your account vote couldn't be read just now",
    );
    await expect(review).toHaveCount(0);
    expect(chain.walletCalls.filter((m) => m === 'eth_sendTransaction')).toEqual([]);
    await chain.idle(500);
    expect(chain.walletCalls.filter((m) => m === 'eth_sendTransaction')).toEqual([]);
    chain.step(
      "Send: the gate can't be read; no transaction asked for, said plainly; Vote still shown",
    );
  } finally {
    await chain.finish();
  }
});

test("the gate's code unreadable by the open just before the wallet, its eligible() still answering yes: nothing is sent (Codex 13:28)", async ({
  page,
}) => {
  test.skip(
    CHAIN_MODE === 'replay' &&
      !existsSync('tests/e2e/transcripts/client-count-gate-code-before-send.json'),
    'not recorded yet: live only',
  );
  const chain = await testChain(
    'client-count-gate-code-before-send',
    "The verified poll on the mocked 5234; the review opens on a TEST-labelled gate; just before the wallet the open can't read the gate's code (label UNKNOWN) while the tally's eligible() still says yes: no transaction is asked for, and it says the gate couldn't be read.",
  );
  try {
    const pins = await pinsOf();
    await withCountedPoll(chain, pins);
    const gateCode = { fail: false };
    const seen = await mockCount(page, pins, allPins(pins), {
      eligible: { value: true },
      gateCode,
    });
    await open(page, chain);
    await connect(page);
    await walletOnHumanode(page, chain);
    await press(poll(page).locator('.efs-poll-choice[data-index="1"] wa-button.efs-poll-vote'));
    const review = page.locator('wa-dialog.efs-poll-review');
    await expect(review).toHaveAttribute('open', '');
    chain.step('The gate lets #6 in: Vote About, the review opens');

    // Only the gate's code read fails now: the fresh open's label is UNKNOWN, eligibility ELIGIBLE.
    gateCode.fail = true;
    const eligibleBefore = seen.filter((m) => m === 'gate.eligible').length;
    await press(review.locator('wa-button.efs-poll-send'));
    await expect(review).toHaveCount(0);
    await expect(poll(page).locator('.efs-poll-outcome')).toContainText(
      "Nothing was sent. Whether this poll's gate lets your account vote couldn't be read just now",
    );
    expect(seen).toContain('gate.code.failed');
    // The tally still asked eligible() and was answered: eligibility alone would have said yes.
    expect(seen.filter((m) => m === 'gate.eligible').length).toBeGreaterThan(eligibleBefore);
    expect(chain.walletCalls.filter((m) => m === 'eth_sendTransaction')).toEqual([]);
    await chain.idle(500);
    expect(chain.walletCalls.filter((m) => m === 'eth_sendTransaction')).toEqual([]);
    chain.step("Send: the gate's code couldn't be read; no transaction asked for, said plainly");
  } finally {
    await chain.finish();
  }
});

test("the count chain's head unreadable by the open just before the wallet, the tally then read at latest: nothing is sent (Codex 13:28)", async ({
  page,
}) => {
  test.skip(
    CHAIN_MODE === 'replay' &&
      !existsSync('tests/e2e/transcripts/client-count-head-before-send.json'),
    'not recorded yet: live only',
  );
  const chain = await testChain(
    'client-count-head-before-send',
    "The verified poll on the mocked 5234; the review opens; just before the wallet the open's read of the count chain's head fails once (no count block pinned), and the tally, read at latest, succeeds: no transaction is asked for, and it says to refresh.",
  );
  try {
    const pins = await pinsOf();
    await withCountedPoll(chain, pins);
    const latest = { fail: 0 };
    const seen = await mockCount(page, pins, allPins(pins), { eligible: { value: true }, latest });
    await open(page, chain);
    await connect(page);
    await walletOnHumanode(page, chain);
    await press(poll(page).locator('.efs-poll-choice[data-index="1"] wa-button.efs-poll-vote'));
    const review = page.locator('wa-dialog.efs-poll-review');
    await expect(review).toHaveAttribute('open', '');
    chain.step('The gate lets #6 in: Vote About, the review opens');

    // The next read of the count chain's latest block fails: the fresh open's. The tally after it
    // reads latest itself, and succeeds.
    latest.fail = 1;
    const tallies = seen.filter((m) => m === 'gate.eligible').length;
    await press(review.locator('wa-button.efs-poll-send'));
    await expect(review).toHaveCount(0);
    await expect(poll(page).locator('.efs-poll-outcome')).toContainText(
      'This poll may have changed since you saw it, or it couldn',
    );
    expect(latest.fail).toBe(0);
    expect(seen).toContain('latest.failed');
    expect(seen.filter((m) => m === 'gate.eligible').length).toBeGreaterThan(tallies);
    expect(chain.walletCalls.filter((m) => m === 'eth_sendTransaction')).toEqual([]);
    await chain.idle(500);
    expect(chain.walletCalls.filter((m) => m === 'eth_sendTransaction')).toEqual([]);
    chain.step('Send: no count block pinned by the open; no transaction asked for; refresh');
  } finally {
    await chain.finish();
  }
});

test('a take-back by an account the gate refuses still goes to the wallet (it never depends on eligibility)', async ({
  page,
}) => {
  const chain = await testChain(
    'client-count-refused-retract-sends',
    'The verified poll on the mocked 5234; the connected account voted About and the gate refuses it now: Take back, Send: the wallet is asked to send it.',
  );
  try {
    const pins = await pinsOf();
    await withCountedPoll(chain, pins);
    await mockCount(page, pins, allPins(pins), { eligible: { value: false }, voted: 1 });
    await open(page, chain);
    await connect(page);
    await walletOnHumanode(page, chain);
    await expect(poll(page).locator('.efs-poll-yours-line')).toContainText(
      "This poll's gate doesn't let your account vote.",
    );
    await press(poll(page).locator('wa-button.efs-poll-retract'));
    const review = page.locator('wa-dialog.efs-poll-review');
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-poll-send'));
    await expect(review).toHaveCount(0);
    await expect
      .poll(() => chain.walletCalls.filter((m) => m === 'eth_sendTransaction').length)
      .toBe(1);
    chain.step('Refused, voted About: Take back, Send: one transaction asked for');
  } finally {
    await chain.finish();
  }
});
