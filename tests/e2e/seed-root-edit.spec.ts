// The root page's Join in edit (tools/seed/content/root-community-links, PM 2026-12-17) on a real
// chain, through the seed's command line and the node double, as seed-move.spec.ts runs a pack.
// The whole pack: the library, its cleanup and its wiki.md moves, then the root's published
// wiki.md (an IPFS file, read back through a stub gateway inside the run: no network) and one
// edit of it by Editor A. Then:
//   - the first run sends, and the edit is a new version of that same file, by Editor A;
//   - the pack again from a fresh state folder proves every step from the chain, the root page
//     from its first revision and the edit as its child, and sends nothing from either curator;
//   - without --ipfs-gateway the run stops before its first send (the external step is read back
//     first, even though on a chain that has it the step sends nothing).
//
// Live only (the chains are not recorded), Chromium's run only (no page: once is enough).

import { createHash } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from '@playwright/test';
import { rawCidOf } from '../../tools/seed/content.ts';
import { CHAIN_MODE } from './chain.ts';
import { expect } from './edit-support.ts';
import { progressOf, runSeedCli, sendsOf, startSeedChain } from './seed-support.ts';

test.skip(CHAIN_MODE !== 'live', 'live only: the chains are not recorded');
test.skip(({ browserName }) => browserName !== 'chromium', 'no page: Chromium only');

const PACK = resolve(import.meta.dirname, '../../tools/seed/content/root-community-links');
const GATEWAY = 'https://gateway.example';

test('the root edit pack: sends once, then a fresh run proves the page and its edit from the chain and sends nothing', async () => {
  test.setTimeout(1_800_000);
  const c = await startSeedChain();
  const fresh = `${c.state}-fresh`;
  try {
    const page = readFileSync(join(PACK, 'files', 'README.md'));
    const cid = rawCidOf(createHash('sha256').update(page).digest());
    const gateway = { origin: GATEWAY, files: { [cid]: page.toString('base64') } };
    const withGateway = ['--ipfs-gateway', GATEWAY];

    // No gateway: refused before anything is sent.
    const none = await runSeedCli(c, { content: PACK, extra: ['--state', `${c.state}-none`] });
    expect(none.code, none.out).not.toBe(0);
    expect(await sendsOf(c)).toEqual({ a: 0, b: 0 });
    rmSync(`${c.state}-none`, { recursive: true, force: true });

    const first = await runSeedCli(c, { content: PACK, extra: withGateway, gateway });
    expect(first.code, first.out).toBe(0);
    const made = await progressOf(c);
    const root = made['root-readme']?.out;
    const edit = made['root-community-links']?.out;
    if (root?.kind !== 'file' || edit?.kind !== 'edit') throw new Error('first run outputs');
    expect(edit.subject).toBe(root.subject);
    expect(edit.revision).not.toBe(root.revision);
    const sent = await sendsOf(c);
    expect(sent.a).toBeGreaterThan(0);

    const again = await runSeedCli(c, {
      content: PACK,
      extra: [...withGateway, '--state', fresh],
      gateway,
    });
    expect(again.code, again.out).toBe(0);
    expect(await sendsOf(c)).toEqual(sent);
    const proved = JSON.parse(readFileSync(join(fresh, 'progress.json'), 'utf8')) as {
      steps: Record<
        string,
        { state: string; out?: { kind: string; subject: string; revision: string } }
      >;
    };
    expect(proved.steps['root-readme']?.out).toEqual(root);
    expect(proved.steps['root-community-links']?.out).toEqual(edit);
  } finally {
    rmSync(fresh, { recursive: true, force: true });
    rmSync(`${fresh}.backups`, { recursive: true, force: true });
    await c.stop();
  }
});
