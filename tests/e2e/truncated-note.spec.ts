// "Only the beginning is shown" (files.preview.truncated) only where the Preview shows the text
// itself (Issue 223): never under a playing HTML file made from all of its bytes; under a long
// plain text file, and under a game's source once shown. Each file is past PREVIEW_MAX_CHARS
// (200,000) and under PREVIEW_MAX_BYTES (1 MiB), so it is read with no "Load it".

import { type Page, test } from '@playwright/test';
import { withPlayerFrameSrc } from '../../tools/serve/player-frame.ts';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect, objectLink, preview } from './edit-support.ts';
import { fileAtRoot } from './folder-support.ts';
import { press } from './press.ts';
import { booted, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

const NOTE = 'Only the beginning is shown. Save a copy to get all of it.';
const LONG = 210_000;
const GAME = `<!doctype html><title>Big game</title><p>game</p><!--${'x'.repeat(LONG)}-->`;
const TEXT = `${'y'.repeat(LONG)}\n`;

async function openAt(page: Page, chain: TestChain, hash: string): Promise<void> {
  await chain.attach(page);
  await serveConfig(page, { ...TEST_CONFIG, delivery: { playerOrigin: 'self' } });
  await serveDeployment(page, chain.deployment);
  await page.route(
    (url) => url.pathname.endsWith('/') || url.pathname.endsWith('/index.html'),
    async (route) => {
      if (route.request().resourceType() !== 'document') return route.fallback();
      const response = await route.fetch();
      await route.fulfill({ response, body: withPlayerFrameSrc(await response.text(), 'self') });
    },
  );
  await page.goto(`./#/${hash}`);
  await booted(page);
}

test('a playing HTML file past the text cut: no note; its source shown: the note', async ({
  page,
}) => {
  const chain = await testChain('client-truncated-note-game', 'big.html (210 kB) by anvil #0.');
  try {
    await fileAtRoot(chain, 0, 'big.html', GAME);
    chain.step('anvil #0 creates big.html at the realm root');
    await openAt(page, chain, objectLink(chain.ids['big.html@0'] as string));
    await expect(preview(page).locator('iframe.efs-game-frame')).toHaveCount(1);
    await expect(preview(page)).not.toContainText(NOTE);
    chain.step('Open big.html: it plays, with no note');
    await press(preview(page).locator('wa-button.efs-preview-source'));
    await expect(preview(page).locator('pre.efs-preview-text')).toHaveCount(1);
    await expect(preview(page)).toContainText(NOTE);
  } finally {
    await chain.finish();
  }
});

test('a long plain text file: the note under its beginning', async ({ page }) => {
  const chain = await testChain('client-truncated-note-text', 'long.txt (210 kB) by anvil #0.');
  try {
    await fileAtRoot(chain, 0, 'long.txt', TEXT);
    chain.step('anvil #0 creates long.txt at the realm root');
    await openAt(page, chain, objectLink(chain.ids['long.txt@0'] as string));
    await expect(preview(page).locator('pre.efs-preview-text')).toHaveCount(1);
    await expect(preview(page)).toContainText(NOTE);
  } finally {
    await chain.finish();
  }
});
