// The library-marks pack (PM 2026-12-13), run by the same publisher AFTER the library: the Humanode
// library (tools/seed/content/humanode-library) is published first, then the marks pack, then the
// marks pack again. The second marks run sends nothing (a mark the curator already has plans as
// UNCHANGED). The marks read back through subFolders under each curator's Lens.
//
// Live only (the chains are not recorded), Chromium's run only (no page: once is enough).

import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from '@playwright/test';
import { CHAIN_MODE } from './chain.ts';
import { expect } from './edit-support.ts';
import { curatorKeys, runSeedCli, sendsOf, startSeedChain } from './seed-support.ts';

test.skip(CHAIN_MODE !== 'live', 'live only: the chains are not recorded');
test.skip(({ browserName }) => browserName !== 'chromium', 'no page: Chromium only');

const CONTENT = resolve(import.meta.dirname, '../../tools/seed/content');

test('library, then library marks, then library marks again: the marks read back, and the second marks run sends nothing', async () => {
  test.setTimeout(900_000);
  const c = await startSeedChain();
  try {
    const library = await runSeedCli(c, { content: resolve(CONTENT, 'humanode-library') });
    expect(library.code, library.out).toBe(0);
    // The marks pack keeps its own progress: a state folder of its own, beside the library's.
    const marksState = { extra: ['--state', `${c.state}-marks`] };
    const before = await sendsOf(c);
    const marks = await runSeedCli(c, {
      content: resolve(CONTENT, 'humanode-library-marks'),
      ...marksState,
    });
    expect(marks.code, marks.out).toBe(0);
    const afterMarks = await sendsOf(c);
    expect(afterMarks.a).toBeGreaterThan(before.a);
    expect(afterMarks.b).toBeGreaterThan(before.b);

    const { accounts } = await curatorKeys();
    const { createEfs } = await import('@efs/sdk');
    const { subFolders } = await import('@efs/sdk/tags');
    const efs = createEfs({ rpcs: [c.anvilUrl], deployment: c.deployment as never });
    const marked = async (who: string, parent: readonly string[]) => {
      const page = await subFolders(efs, parent.length ? [...parent] : { kind: 'root' }, {
        lens: [who] as never,
        groups: ['marked'],
        counts: false,
      });
      expect(page.status).toBe('PRESENT');
      return page.status === 'PRESENT' ? page.rows.map((r) => r.word).sort() : [];
    };
    expect(await marked(accounts.a, [])).toEqual(['humanode']);
    expect(await marked(accounts.b, [])).toEqual(['humanode']);
    // Under /humanode/: the marks pack's pins (A themes, B getting-started), and start-here, which
    // each curator already shows from the library itself (its start-here-a and start-here-b tag
    // steps: a save walks the path's marks for its writer).
    expect(await marked(accounts.a, ['humanode'])).toEqual(['start-here', 'themes']);
    expect(await marked(accounts.b, ['humanode'])).toEqual(['getting-started', 'start-here']);

    // Again, from a fresh state folder too: the chain is the record, and nothing is sent.
    for (const state of [`${c.state}-marks`, `${c.state}-marks-fresh`]) {
      const again = await runSeedCli(c, {
        content: resolve(CONTENT, 'humanode-library-marks'),
        extra: ['--state', state],
      });
      expect(again.code, again.out).toBe(0);
      expect(await sendsOf(c)).toEqual(afterMarks);
      if (state.endsWith('fresh'))
        expect(again.out.match(/already shown by this curator \(nothing to send\)/g)).toHaveLength(
          4,
        );
    }
  } finally {
    await c.stop();
    for (const extra of ['-marks', '-marks-fresh'])
      for (const end of ['', '.backups'])
        rmSync(`${c.state}${extra}${end}`, { recursive: true, force: true });
  }
});
