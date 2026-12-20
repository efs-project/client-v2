// What the Selected item reads by itself (docs/design/reads.md): up to 200 MB, or 1 MiB under the
// browser's Save-Data; an unasked read of a file larger than the pane read by itself before that
// line, for its type (1 MiB for text), doesn't go looking in other locations (an
// interim measure until the SDK has a per-read transfer budget, sdk-v2 issue 99: not a byte bound),
// and a read for a selection no longer shown is aborted, none of its later attempts starting.
//
// big.txt (1 MiB + 1 byte, text/plain) by anvil #0 is stored at ipfs://<A>; #0 also publishes the
// same bytes at ipfs://<B>, so B is one of its other locations (the digest list). The test serves
// both gateways: the first answers A with bytes of the right length but the wrong fingerprint (a
// mismatch, so the reader moves on), and B with the real bytes.

import { createHash } from 'node:crypto';
import { expect, type Page, type Request, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { objectLink, preview } from './edit-support.ts';
import { press } from './press.ts';
import { booted, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

const SIZE = 1024 * 1024 + 1;
const BYTES = new Uint8Array(SIZE).fill(0x61); // "aaa…": valid UTF-8 text
const WRONG = new Uint8Array(SIZE).fill(0x62); // the same length, another fingerprint
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest();

/** A CIDv1 raw (base32, "b…") naming `digest`: a well-formed ipfs:// id. */
function cid(digest: Buffer): string {
  const bytes = Buffer.concat([Buffer.from([0x01, 0x55, 0x12, 0x20]), digest]);
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  let bits = 0;
  let value = 0;
  let out = 'b';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}
const OWN = cid(sha(WRONG)); // its own location: a well-formed id the first gateway answers wrongly
const OTHER = cid(sha(BYTES)); // its other location
const GATEWAY = 'https://ipfs.example.net';
const SECOND = 'https://ipfs2.example.net';

/** big.txt by #0 at ipfs://OWN, and its other location ipfs://OTHER. */
async function bigWithAnotherLocation(chain: TestChain): Promise<void> {
  await chain.actAs?.(0, async ({ files, root, lens, writer, efs, save }) => {
    const external = (locator: string) => ({
      kind: 'external' as const,
      length: BigInt(SIZE),
      sha256: `0x${sha(BYTES).toString('hex')}` as `0x${string}`,
      locator,
      verify: false,
    });
    const made = (await save(
      await files.planCreateFile(efs, writer, {
        folder: root,
        name: 'big.txt',
        content: external(`ipfs://${OWN}`),
        mediaType: 'text/plain',
        lens,
      }),
    )) as { file: { subject: string } };
    await save(await files.planAddLocation(efs, writer, { content: external(`ipfs://${OTHER}`) }));
    return { big: made.file.subject };
  });
}

interface Hit {
  readonly url: string;
  readonly request: Request;
}

/**
 * Serves both gateways. `own` is how the first answers OWN (default: wrong bytes at once);
 * the second gateway, when listed, answers OWN wrongly too. OTHER is the real bytes.
 */
async function gateways(
  page: Page,
  own: (fulfil: () => Promise<void>) => Promise<void> = (fulfil) => fulfil(),
): Promise<Hit[]> {
  const hits: Hit[] = [];
  const body = (b: Uint8Array) => ({
    status: 200,
    contentType: 'application/octet-stream',
    headers: { 'access-control-allow-origin': '*' },
    body: Buffer.from(b),
  });
  await page.route(/^https:\/\/ipfs2?\.example\.net\//, async (route) => {
    const url = route.request().url();
    hits.push({ url, request: route.request() });
    if (url.includes(OTHER)) return route.fulfill(body(BYTES));
    const fulfil = () => route.fulfill(body(WRONG)).catch(() => undefined); // gone if aborted
    return url.startsWith(GATEWAY) ? own(fulfil) : fulfil();
  });
  return hits;
}

const config = (second: boolean) => ({
  ...TEST_CONFIG,
  networks: TEST_CONFIG.networks.map((n) => ({
    ...n,
    ipfsGateways: second
      ? [{ url: `${GATEWAY}/` }, { url: `${SECOND}/` }]
      : [{ url: `${GATEWAY}/` }],
  })),
});

async function open(page: Page, chain: TestChain, second = false, saveData = false) {
  if (saveData) {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'connection', {
        configurable: true,
        get: () => ({ saveData: true }),
      });
    });
  }
  await chain.attach(page);
  await serveConfig(page, config(second));
  await serveDeployment(page, chain.deployment);
}

const own = (hits: readonly Hit[]) => hits.filter((h) => h.url.includes(OWN));
const other = (hits: readonly Hit[]) => hits.filter((h) => h.url.includes(OTHER));
const shown = (page: Page) =>
  expect(preview(page).locator('.efs-preview-text')).toContainText('aaaa');

test('an unasked read of a text file over 1 MiB fetches from no other location after a mismatch; "Look in other locations" reads them', async ({
  page,
}) => {
  const chain = await testChain(
    'client-load-threshold-other-locations',
    "anvil #0 creates big.txt at the realm root: 1 MiB + 1 byte, text/plain, stored at an ipfs:// id the test's gateway answers with the wrong bytes, and publishes the same bytes at a second ipfs:// id the gateway serves.",
  );
  try {
    await bigWithAnotherLocation(chain);
    chain.step('anvil #0 creates big.txt and publishes another location for it');
    const hits = await gateways(page);
    await open(page, chain);
    await page.goto(`./#/${objectLink(chain.ids.big as string)}`);
    await booted(page);
    // Read by itself (under the 200 MB line): its own location mismatches, and nothing else is tried.
    const retry = preview(page).getByRole('button', { name: 'Look in other locations' });
    await expect(retry).toBeVisible();
    expect(own(hits).length).toBe(1);
    expect(other(hits)).toEqual([]);
    chain.step('Open big.txt: its own location mismatches; no other location is fetched');

    // The person's press turns other locations back on: its own once more, then the other.
    await press(retry);
    await shown(page);
    expect(own(hits).length).toBe(2);
    expect(other(hits).length).toBe(1);
    chain.step('Look in other locations: the other location is read, and the file shows');
  } finally {
    await chain.finish();
  }
});

test('under Save-Data a file over 1 MiB waits for "Load it", which reads its other locations', async ({
  page,
}) => {
  const chain = await testChain(
    'client-load-threshold-save-data',
    'As above, with the browser saying Save-Data: big.txt waits for "Load it"; "Load it" reads its own location (wrong bytes), then the other one.',
  );
  try {
    await bigWithAnotherLocation(chain);
    chain.step('anvil #0 creates big.txt and publishes another location for it');
    const hits = await gateways(page);
    await open(page, chain, false, true);
    await page.goto(`./#/${objectLink(chain.ids.big as string)}`);
    await booted(page);
    await expect(preview(page)).toContainText(/1,048,577\W*bytes.*1,048,576\W*bytes/);
    expect(hits).toEqual([]);
    chain.step('Open big.txt under Save-Data: it waits, nothing fetched');
    await press(preview(page).locator('wa-button', { hasText: 'Load it' }));
    await shown(page);
    expect(own(hits).length).toBe(1);
    expect(other(hits).length).toBe(1);
    chain.step('Load it: own location, then the other one; the file shows');
  } finally {
    await chain.finish();
  }
});

test('a read for a selection no longer shown is aborted, and none of its later attempts start: switching, after a retry, and Back', async ({
  page,
}) => {
  const chain = await testChain(
    'client-load-threshold-abort',
    'As above, with two gateways: the first answers big.txt slowly (wrong bytes after a wait). The selection moves to readme.txt while the first gateway is answering: the read is aborted, and the second gateway is never asked. Then the same after a retry (Look in other locations), and after Back.',
  );
  try {
    await bigWithAnotherLocation(chain);
    chain.step('anvil #0 creates big.txt and publishes another location for it');
    // The first gateway answers OWN only after a wait; without an abort, the second would be
    // asked next.
    const hits = await gateways(page, async (fulfil) => {
      await new Promise((r) => setTimeout(r, 1500));
      await fulfil();
    });
    await open(page, chain, true);
    const big = `./#/${objectLink(chain.ids.big as string)}`;
    const readme = `./#/${objectLink(chain.ids.file as string)}`;
    const first = () => hits.filter((h) => h.url.startsWith(GATEWAY) && h.url.includes(OWN));
    const second = () => hits.filter((h) => h.url.startsWith(SECOND));
    const tryAgain = () => preview(page).getByRole('button', { name: 'Look in other locations' });
    /** The first gateway's request number `count` for big.txt has started (it is still waiting). */
    const waiting = async (count: number) => {
      await expect.poll(() => first().length).toBe(count);
      return first().at(-1)?.request as Request;
    };
    /**
     * `request` failed (was aborted: Chromium and Firefox say "aborted", WebKit "cancelled"), and in
     * the next 3 s no request of any kind started.
     */
    const abortedAndNothingLater = async (request: Request) => {
      await expect.poll(() => request.failure()?.errorText ?? '').toMatch(/abort|cancel/i);
      const seen = hits.length;
      await page.waitForTimeout(3000);
      expect(hits.slice(seen).map((h) => h.url)).toEqual([]);
    };

    // Not aborted: the first gateway's wrong answer leads to the second (the attempt the
    // switches below must stop), and its wrong answer to the retry button.
    await page.goto(big);
    await booted(page);
    await expect(tryAgain()).toBeVisible();
    expect(first().length).toBe(1);
    expect(second().length).toBe(1);
    expect(other(hits)).toEqual([]);
    chain.step('Open big.txt and wait: both gateways asked, both wrong; no other location');

    // 1. Switching: the selection moves while the first gateway is answering.
    await page.goto(readme);
    await expect(preview(page)).toContainText('Meeting at 10:00.');
    await page.goto(big);
    let request = await waiting(2);
    await page.goto(readme);
    await abortedAndNothingLater(request);
    expect(second().length).toBe(1);
    await expect(preview(page)).toContainText('Meeting at 10:00.');
    chain.step('Open big.txt, then readme.txt mid-read: aborted, the second gateway never asked');

    // 2. After a retry: the person's Look in other locations read is aborted the same way.
    await page.goto(big);
    await expect(tryAgain()).toBeVisible();
    const asked = second().length;
    let n = first().length;
    await press(tryAgain());
    request = await waiting(n + 1);
    await page.goto(readme);
    await abortedAndNothingLater(request);
    expect(second().length).toBe(asked);
    expect(other(hits)).toEqual([]);
    chain.step('Retry big.txt, then readme.txt mid-read: aborted, nothing later');

    // 3. Back: the selection goes back to readme.txt mid-read.
    n = first().length;
    const before = second().length;
    await page.goto(big);
    request = await waiting(n + 1);
    await page.goBack();
    await abortedAndNothingLater(request);
    expect(second().length).toBe(before);
    await expect(preview(page)).toContainText('Meeting at 10:00.');
    chain.step('Open big.txt, then Back mid-read: aborted, nothing later');
  } finally {
    await chain.finish();
  }
});
