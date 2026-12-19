// Record mode's own check (Issue 190). Run only by `pnpm transcripts:smoke`
// (tools/transcripts/record-smoke.ts), which writes the sentinels, runs this file in record mode,
// and then checks each test's status and the files. Skipped everywhere else: in replay and live
// these cases have nothing to check.
//
// What it proves, on a real fixture chain, about the recorder's finish() in chain.ts:
// - a record run cut by the test timeout writes nothing, and the case's existing transcript stays;
// - a page whose RPC never stays quiet fails at the cap and writes nothing;
// - an ordinary record writes both files.
// The pages are empty pages on a fake origin and read the chain by fetch, so no app code is involved: what changes
// here is only ever the recorder.
import { test } from '@playwright/test';
import { CHAIN_MODE, testChain } from './chain.ts';

test.skip(
  process.env.EFS_RECORD_SMOKE !== '1' || CHAIN_MODE !== 'record',
  "record mode's own check: run by pnpm transcripts:smoke",
);

/** An empty page on a fake origin of its own: the page's reads go to the harness's route. */
async function blank(page: import('@playwright/test').Page): Promise<void> {
  await page.route('https://smoke.example.net/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>smoke</title>' }),
  );
  await page.goto('https://smoke.example.net/');
}

/** One eth_blockNumber to the page's RPC, as the page's own read (the harness's route answers it). */
function read(page: import('@playwright/test').Page): Promise<void> {
  return page.evaluate(async () => {
    // text/plain: a simple request, so no preflight reaches the route.
    await fetch('https://rpc.example.net/', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
    }).catch(() => undefined);
  });
}

test('a record run cut by the timeout writes nothing', async ({ page }) => {
  // Long enough for the fixture chain to start; the wait below is a Playwright call, so the
  // timeout cuts it and the test's finally runs finish() with status timedOut.
  test.setTimeout(15_000);
  const chain = await testChain(
    'record-smoke-timeout',
    "record mode's own check: cut by the timeout",
  );
  try {
    await chain.attach(page);
    await blank(page);
    await read(page);
    await page.waitForTimeout(60_000);
  } finally {
    await chain.finish();
  }
});

test('a page whose RPC never stays quiet writes nothing', async ({ page }) => {
  const chain = await testChain('record-smoke-busy', "record mode's own check: never quiet");
  try {
    await chain.attach(page);
    await blank(page);
    // A read now and every 500 ms after, for longer than finish()'s cap. The body waits until the
    // reads are under way: finish() measures quiet from the last read, so a body that ended before
    // the first one would find the page quiet already.
    await read(page);
    await page.evaluate(() => {
      setInterval(() => {
        void fetch('https://rpc.example.net/', {
          method: 'POST',
          headers: { 'content-type': 'text/plain' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
        }).catch(() => undefined);
      }, 500);
    });
    await page.waitForTimeout(1_200);
  } finally {
    await chain.finish();
  }
});

test('an ordinary record writes both files', async ({ page }) => {
  const chain = await testChain(
    'record-smoke-write',
    "record mode's own check: an ordinary record",
  );
  try {
    await chain.attach(page);
    await blank(page);
    await read(page);
  } finally {
    await chain.finish();
  }
});
