// A guest following an ordinary file link gets the document without announcing the visit to an
// unrelated service or looking for a wallet (client-v2 issue 125). The operator config also names
// a count network and an IPFS gateway that a plain text file never needs, each at a controlled
// endpoint that records any hit and refuses it, so both are unavailable. From before navigation to
// the end of the route's reads, every request the page attempts (failed ones too) is recorded: only
// the client's own files, its config and deployment, and the Files RPC may appear. Anything else
// is refused here as well, so no public service is ever reached. Each link opens in a clean
// context, wallet trapped (support.ts trapWallet).
//
// The exact-revision case runs on the SDK's recorded fixture now, in every browser. The nested
// path and its revision run on the fixture chain (the e2e-live-chain job) and, once its transcript
// is recorded (the lead records), in replay.

import { existsSync } from 'node:fs';
import { link } from '@efs/sdk';
import { type Browser, type Page, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect, preview } from './edit-support.ts';
import {
  booted,
  DEPLOYMENT,
  distFiles,
  recordRequests,
  recordViolations,
  replayRpc,
  serveConfig,
  serveDeployment,
  TEST_CONFIG,
  trapWallet,
  unexpectedViolations,
  violations,
  walletTouches,
} from './support.ts';

const NESTED = 'client-guest-nested-link';
const recorded = (name: string) => existsSync(`tests/e2e/transcripts/${name}.json`);

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

/** The Files RPC TEST_CONFIG names (answered by the replay or the fixture chain). */
const FILES_RPC = new URL(TEST_CONFIG.networks[0]?.rpcs[0]?.url as string).origin;
/** Configured but unused: a count network's RPC and an IPFS gateway. `.invalid` never resolves. */
const COUNT_RPC = 'https://count-rpc.example.invalid/';
const UNUSED_GATEWAY = 'https://unused-gateway.example.invalid/';
/** The files network's chain number: the link's explicit head. */
const HEAD = String(TEST_CONFIG.networks[0]?.chainId);

const CONFIG = {
  ...TEST_CONFIG,
  networks: TEST_CONFIG.networks.map((n) => ({
    ...n,
    ipfsGateways: [{ url: UNUSED_GATEWAY, label: 'Unused gateway' }],
  })),
  countNetworks: [
    {
      id: 'unused-count',
      label: 'Unused count network',
      chainId: 777_001,
      rpcs: [{ url: COUNT_RPC, label: 'Unused count RPC' }],
    },
  ],
};

/** The nested document: inline, UTF-8 beyond ASCII. */
const PLAN = 'Grüße: café, naïve, 東京 ✓\n';

/** One guest's visit: its page, and what it attempted. */
interface Visit {
  readonly page: Page;
  /** Every request the page attempted, from before navigation (support.ts recordRequests). */
  readonly requests: URL[];
  /** Hits on the configured count RPC and the unused gateway. */
  readonly count: string[];
  readonly gateway: string[];
  /** Requests to anywhere else off this computer, refused before they left. */
  readonly elsewhere: string[];
}

/**
 * A clean guest context on `hash`: wallet trapped, every request recorded, the count RPC and the
 * gateway answering nothing, anything else off this computer refused. `serve` routes the chain
 * and the deployment (page routes win over these context ones).
 */
async function guest(
  browser: Browser,
  hash: string,
  serve: (page: Page) => Promise<void>,
): Promise<Visit> {
  const context = await browser.newContext();
  const count: string[] = [];
  const gateway: string[] = [];
  const elsewhere: string[] = [];
  const local = new URL(test.info().project.use.baseURL as string).origin;
  await context.route(
    (url) => url.origin !== local,
    (route) => {
      elsewhere.push(route.request().url());
      return route.abort('blockedbyclient');
    },
  );
  for (const [origin, hits] of [
    [COUNT_RPC, count],
    [UNUSED_GATEWAY, gateway],
  ] as const) {
    await context.route(
      (url) => url.origin === new URL(origin).origin,
      (route) => {
        hits.push(route.request().url());
        return route.abort('connectionrefused');
      },
    );
  }
  const page = await context.newPage();
  await trapWallet(page);
  await recordViolations(page);
  const requests = recordRequests(page);
  await serve(page);
  await serveConfig(page, CONFIG);
  await page.goto(`./${hash}`);
  await booted(page);
  return { page, requests, count, gateway, elsewhere };
}

/** The route's reads have all answered: the views' own (`data-reading`) and every poll's. */
async function settled(page: Page): Promise<void> {
  await expect(page.locator('[data-reading]')).toHaveCount(0);
  await expect(page.locator('efs-files-poll[aria-busy="true"]')).toHaveCount(0);
}

/** Requests to anything but the client's own files, its deployment and the Files RPC. */
function strays(requests: readonly URL[], origin: string): string[] {
  const own = new Set([
    '/',
    ...distFiles().map((f) => `/${f}`),
    '/deployments/testnet.json',
    '/deployments/testnet-release.json',
  ]);
  return requests
    .filter((u) => !(u.origin === origin && own.has(u.pathname)) && u.origin !== FILES_RPC)
    .map((u) => u.href);
}

/**
 * The verified text is shown, the route settled (then `quiet`, where the chain can say its RPC
 * went quiet), and nothing beyond what it needs was asked.
 */
async function readQuietly(
  visit: Visit,
  text: string,
  quiet: () => Promise<void> = async () => {},
): Promise<void> {
  const { page } = visit;
  await expect(preview(page).locator('.efs-preview-text')).toHaveText(text);
  await expect(preview(page)).toContainText('Contents verified against the published fingerprint');
  await settled(page);
  await quiet();
  const origin = new URL(page.url()).origin;
  expect(await walletTouches(page), 'wallet access or provider discovery').toEqual([]);
  expect(visit.count, 'the count RPC was asked').toEqual([]);
  expect(visit.gateway, 'the unused gateway was asked').toEqual([]);
  expect(visit.elsewhere, 'a service off this computer was asked').toEqual([]);
  expect(strays(visit.requests, origin), 'requests beyond the client, deployment and RPC').toEqual(
    [],
  );
  expect(unexpectedViolations(await violations(page)), 'a request the page policy blocked').toEqual(
    [],
  );
  // The recorder saw the Files RPC (a recorder that saw nothing would pass the checks above).
  expect(visit.requests.some((u) => u.origin === FILES_RPC)).toBe(true);
}

/** The recorder and the trap flag a request to the count RPC: the checks above can fail. */
async function flagsTheCountRpc(visit: Visit): Promise<void> {
  const origin = new URL(visit.page.url()).origin;
  await visit.page.evaluate(
    (url) => fetch(url, { method: 'POST', body: '{}' }).catch(() => undefined),
    COUNT_RPC,
  );
  await expect.poll(() => visit.count).toEqual([COUNT_RPC]);
  expect(strays(visit.requests, origin)).toEqual([COUNT_RPC]);
}

test('a guest opening an exact revision link reads its verified text, asks no unrelated service and touches no wallet', async ({
  browser,
}) => {
  test.skip(CHAIN_MODE !== 'replay', 'the SDK’s recorded fixture: replay only');
  const { seed } = JSON.parse(DEPLOYMENT) as { seed: { file: { headRecordId: string } } };
  let replay: Awaited<ReturnType<typeof replayRpc>> | undefined;
  const visit = await guest(
    browser,
    `#${HEAD}/${link({ kind: 'revision', recordId: seed.file.headRecordId as never })}`,
    async (page) => {
      await serveDeployment(page);
      replay = await replayRpc(page, ['pin-verified', 'open-inline']);
    },
  );
  try {
    await readQuietly(visit, 'Meeting at 10:00.\n');
    expect(replay?.misses).toEqual([]);
    await flagsTheCountRpc(visit);
  } finally {
    await visit.page.context().close();
  }
});

/** projects/notes/plan.txt in the seeded Directory, by anvil #0 (the default Lens). */
async function withPlan(chain: TestChain): Promise<void> {
  await chain.actAs?.(0, async ({ files, seeded, lens, writer, efs, save }) => {
    type Folder = import('@efs/sdk/files').FolderRef;
    const folder = async (parent: import('@efs/sdk/files').ParentRef, name: string) =>
      (
        (await save(await files.planCreateFolder(efs, writer, { folder: parent, name, lens }))) as {
          created: Folder;
        }
      ).created;
    const notes = await folder(await folder(seeded, 'projects'), 'notes');
    const made = (await save(
      await files.planCreateFile(efs, writer, {
        folder: notes,
        name: 'plan.txt',
        content: new TextEncoder().encode(PLAN),
        lens,
      }),
    )) as { revision: string };
    return { revision: made.revision };
  });
  chain.step('anvil #0 creates projects/notes/plan.txt in the seeded Directory');
}

test('a guest opening a nested file link, by path and by its exact revision, reads the verified text, asks no unrelated service and touches no wallet', async ({
  browser,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(NESTED), 'not recorded yet: live only');
  test.setTimeout(Math.max(90_000, test.info().timeout));
  const chain = await testChain(
    NESTED,
    'projects/notes/plan.txt (inline UTF-8) in the seeded Directory, by anvil #0. A guest opens it by a path link with an explicit chain head, then, in a clean context, by its exact revision link.',
  );
  const visits: Visit[] = [];
  try {
    await withPlan(chain);
    const folder = (JSON.parse(chain.deployment) as { root: { directoryRecordId: string } }).root
      .directoryRecordId;
    const serve = async (page: Page) => {
      await chain.attach(page);
      await serveDeployment(page, chain.deployment);
    };
    const byPath = link({
      kind: 'path',
      folder: folder as never,
      names: ['projects', 'notes', 'plan.txt'],
    });
    const byRevision = link({ kind: 'revision', recordId: chain.ids.revision as never });

    const path = await guest(browser, `#${HEAD}/${byPath}`, serve);
    visits.push(path);
    await readQuietly(path, PLAN, () => chain.idle(500));
    chain.step('A guest, by the path link: the verified text; only the client and its Files RPC');

    const revision = await guest(browser, `#${HEAD}/${byRevision}`, serve);
    visits.push(revision);
    await readQuietly(revision, PLAN, () => chain.idle(500));
    chain.step('A clean guest, by the exact revision: the same text, the same requests allowed');

    await flagsTheCountRpc(revision);
  } finally {
    for (const v of visits) await v.page.context().close();
    await chain.finish();
  }
});
