// The page gone quiet: what a step (and a test) waits for before it ends, so a replay makes the
// same reads as its recording.
//
// A read still out when a test moves on, or ends, is made or not by timing alone: the recording
// holds it and a fast replay doesn't (or the other way round), and replay reports the difference
// as misses. Most views have no mark of their own while they read (the listing beside a tag, the
// Preview's facts, a place's README and look), so the views that do mark themselves are waited for
// first, then the page's RPC itself.

import { expect, type Page } from '@playwright/test';
import type { TestChain } from './chain.ts';

export interface QuietOptions {
  /** How long the page's RPC must stay quiet (chain.idle). Default 500 ms. */
  readonly ms?: number;
  /** The expect timeout for the marks (a recording against a live chain may need longer). */
  readonly timeout?: number;
}

/**
 * Waits until every view that marks itself while reading (`data-reading`: tag lists, word pages,
 * the tree, file tags and versions, the tag picker) has answered, no poll is busy
 * (`aria-busy`), and the page's RPC has been quiet for `ms` with nothing in flight.
 */
export async function quiet(
  page: Page,
  chain: Pick<TestChain, 'idle'>,
  options: QuietOptions = {},
): Promise<void> {
  const within = options.timeout === undefined ? {} : { timeout: options.timeout };
  await expect(page.locator('[data-reading]')).toHaveCount(0, within);
  await expect(page.locator('efs-files-poll[aria-busy="true"]')).toHaveCount(0, within);
  await chain.idle(options.ms ?? 500);
}
