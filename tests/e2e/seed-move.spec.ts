// The seed's move step on a real chain (tools/seed/engine.ts, planMoveEntries), through the seed's
// command line and the node double, as seed-library-marks.spec.ts runs it. A small pack: Editor
// A's README.md at /movetest/ with a second version and a tag, Editor B's own README.md at the
// same name, and (from a pack of its own) A's taken.md beside it. Then:
//   - a pack that moves A's README.md to taken.md stops UNSENT: that name holds another of A's
//     files (no transaction from either curator);
//   - a pack that renames it to wiki.md sends, reads back, and the chain says: README.md no longer
//     lists for A (B's still does), wiki.md is the SAME file object, its versions and its tag are
//     as they were;
//   - that pack again, from its record and from a fresh state folder: 0 tx, said plainly;
//   - the base pack, which doesn't know the rename (as humanode-library-cleanup doesn't know
//     humanode-library-wiki's), from a fresh state folder: it stops at A's README.md, which A
//     moved away, with 0 tx from either curator (the SDK's removed-entries read, engine.ts);
//   - nothing printed is a curator's key.
//
// Live only (the chains are not recorded), Chromium's run only (no page: once is enough).

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from '@playwright/test';
import { CHAIN_MODE } from './chain.ts';
import { expect } from './edit-support.ts';
import { curatorKeys, progressOf, runSeedCli, sendsOf, startSeedChain } from './seed-support.ts';

test.skip(CHAIN_MODE !== 'live', 'live only: the chains are not recorded');
test.skip(({ browserName }) => browserName !== 'chromium', 'no page: Chromium only');

/** The packs, beside each other in a temporary folder (a pack extends one beside it). */
function packs(): { readonly at: (name: string) => string; readonly root: string } {
  const root = mkdtempSync(join(tmpdir(), 'efs-seed-move-'));
  const write = (name: string, doc: unknown, texts: Record<string, string> = {}) => {
    mkdirSync(join(root, name));
    writeFileSync(join(root, name, 'seed.json'), JSON.stringify(doc, null, 2));
    for (const [f, t] of Object.entries(texts)) writeFileSync(join(root, name, f), t);
  };
  write(
    'base',
    {
      schema: 'efs-seed/1',
      curators: { a: { name: 'Editor A' }, b: { name: 'Editor B' } },
      steps: [
        { id: 'p', by: 'a', do: 'path', words: ['movetest'] },
        { id: 'readme', by: 'a', do: 'file', in: 'p', name: 'README.md', text: 'one.md' },
        { id: 'readme-2', by: 'a', do: 'edit', file: 'readme', text: 'two.md' },
        { id: 'b-readme', by: 'b', do: 'file', in: 'p', name: 'README.md', text: 'b.md' },
        { id: 'tag', by: 'a', do: 'tag', topic: ['movetest', 'start-here'], targets: ['readme'] },
      ],
    },
    {
      'one.md': '# Move test\n\nThe first version.\n',
      'two.md': '# Move test\n\nThe second version.\n',
      'b.md': "# B's own\n\nEditor B's page at the same name.\n",
    },
  );
  // A's taken.md, from a pack of its own: a file the move packs don't know (a pack that put two
  // of A's files at one name is refused before any chain is read, content.ts).
  write(
    'other',
    {
      schema: 'efs-seed/1',
      curators: { a: { name: 'Editor A' }, b: { name: 'Editor B' } },
      steps: [
        { id: 'p', by: 'a', do: 'path', words: ['movetest'] },
        { id: 'clash', by: 'a', do: 'file', in: 'p', name: 'taken.md', text: 'clash.md' },
      ],
    },
    { 'clash.md': '# Taken\n\nAnother file of the same curator.\n' },
  );
  const move = (name: string, to: string) =>
    write(name, {
      schema: 'efs-seed/1',
      extends: 'base',
      steps: [{ id: 'move', by: 'a', do: 'move', file: 'readme', name: to }],
    });
  move('clash-move', 'taken.md');
  move('wiki-move', 'wiki.md');
  return { root, at: (name) => join(root, name) };
}

test('the move step: refused unsent onto another file, renames and reads back, then sends nothing again, and a pack that does not know the rename stops', async () => {
  test.setTimeout(900_000);
  const c = await startSeedChain();
  const p = packs();
  const states: string[] = [];
  const state = (name: string) => {
    const s = `${c.state}-${name}`;
    states.push(s);
    return ['--state', s];
  };
  try {
    const keys = await curatorKeys();
    const noKeys = (out: string) => {
      for (const k of [keys.a, keys.b]) {
        expect(out).not.toContain(k.slice(2));
        expect(out.toLowerCase()).not.toContain(k.slice(2).toLowerCase());
      }
    };
    const base = await runSeedCli(c, { content: p.at('base') });
    expect(base.code, base.out).toBe(0);
    noKeys(base.out);
    const made = await progressOf(c);
    const readme = made.readme?.out;
    const edit = made['readme-2']?.out;
    const other = await runSeedCli(c, { content: p.at('other'), extra: state('other') });
    expect(other.code, other.out).toBe(0);
    const clash = (
      JSON.parse(readFileSync(join(`${c.state}-other`, 'progress.json'), 'utf8')) as {
        steps: Record<string, { out?: { kind: string; subject: string } }>;
      }
    ).steps.clash?.out;
    if (readme?.kind !== 'file' || edit?.kind !== 'edit' || clash?.kind !== 'file')
      throw new Error('base pack outputs');

    const { accounts } = await curatorKeys();
    const { createEfs } = await import('@efs/sdk');
    const files = await import('@efs/sdk/files');
    const { tagAt } = await import('@efs/sdk/tags');
    const efs = createEfs({ rpcs: [c.anvilUrl], deployment: c.deployment as never });
    const folder = { kind: 'path', words: ['movetest'] } as const;
    const onlyA = efs.lens.from([accounts.a as never]);
    const principalA = efs.lens.principalOf(accounts.a as never).toLowerCase();
    /** A's rows at /movetest/, by name: what each names. */
    const rowsOfA = async () => {
      const all = await files.listFolderAll(efs, folder as never, { lens: onlyA });
      expect(all.status).toBe('PRESENT');
      if (all.status !== 'PRESENT') return {};
      return Object.fromEntries(
        all.rows
          .filter((r) => r.author.toLowerCase() === principalA)
          .map((r) => [
            r.name,
            r.target?.kind === 'file' ? r.target.subject.toLowerCase() : r.kind,
          ]),
      );
    };
    /** The file's versions for A, newest first. */
    const versions = async () => {
      const out: string[] = [];
      let target: unknown = { kind: 'file', subject: readme.subject };
      for (;;) {
        const r = await files.openFile(efs, target as never, { lens: onlyA });
        expect(r.status).toBe('PRESENT');
        if (r.status !== 'PRESENT') return out;
        out.push(String(r.file.revision).toLowerCase());
        if (!r.file.parent) return out;
        target = { kind: 'revision', recordId: r.file.parent, file: readme.subject };
      }
    };
    const tagged = async () => {
      const t = await tagAt(
        efs,
        ['movetest', 'start-here'],
        { kind: 'file', subject: readme.subject } as never,
        { lens: [accounts.a] as never },
      );
      return t.status === 'PRESENT' ? t.applies : t.status;
    };
    const before = {
      rows: await rowsOfA(),
      versions: await versions(),
      tagged: await tagged(),
    };
    expect(before.rows).toEqual({
      'README.md': readme.subject.toLowerCase(),
      'taken.md': clash.subject.toLowerCase(),
    });
    expect(before.versions).toEqual([edit.revision.toLowerCase(), readme.revision.toLowerCase()]);
    expect(before.tagged).toBe(true);

    // Onto another of A's files: refused before anything is sent, by either curator.
    const sends = await sendsOf(c);
    const refused = await runSeedCli(c, { content: p.at('clash-move'), extra: state('clash') });
    expect(refused.code, refused.out).not.toBe(0);
    expect(refused.out).toMatch(
      /move \(move, curator a\): the chain already has this curator's move there, but it is not this step's\. On chain: taken\.md holds this curator's file 0x[0-9a-f]{64}\./,
    );
    expect(refused.out).toMatch(/Nothing was sent\./);
    noKeys(refused.out);
    expect(await sendsOf(c)).toEqual(sends);
    expect(await rowsOfA()).toEqual(before.rows);

    // README.md to wiki.md: one send, read back by the seed, and again here.
    const renamed = await runSeedCli(c, { content: p.at('wiki-move'), extra: state('wiki') });
    expect(renamed.code, renamed.out).toBe(0);
    noKeys(renamed.out);
    expect(renamed.out).toMatch(
      /move \(move, curator a\): read back: README\.md no longer lists for this curator, wiki\.md is file 0x[0-9a-f]{64}, 2 versions as before/,
    );
    expect(renamed.out).toMatch(/move \(move, curator a\): saved \(1 tx, [0-9,]+ gas\)/);
    const afterRename = await sendsOf(c);
    expect(afterRename).toEqual({ a: sends.a + 1, b: sends.b });
    expect(await rowsOfA()).toEqual({
      'wiki.md': readme.subject.toLowerCase(),
      'taken.md': clash.subject.toLowerCase(),
    });
    expect(await versions()).toEqual(before.versions);
    expect(await tagged()).toBe(true);
    // B's own README.md is untouched: under a Lens of both, the old name shows B's file now.
    const both = await files.listFolderAll(efs, folder as never, {
      lens: efs.lens.from([accounts.a as never, accounts.b as never]),
    });
    expect(both.status).toBe('PRESENT');
    if (both.status === 'PRESENT') {
      const old = both.rows.find((r) => r.name === 'README.md');
      const principalB = efs.lens.principalOf(accounts.b as never).toLowerCase();
      expect(old?.author.toLowerCase()).toBe(principalB);
      expect(both.rows.find((r) => r.name === 'wiki.md')?.author.toLowerCase()).toBe(principalA);
    }

    // Again, from its record, then from a fresh state folder (the chain is the record): 0 tx.
    const again = await runSeedCli(c, {
      content: p.at('wiki-move'),
      extra: ['--state', `${c.state}-wiki`],
    });
    expect(again.code, again.out).toBe(0);
    expect(again.out).toMatch(/move \(move, curator a\): already saved/);
    const fresh = await runSeedCli(c, { content: p.at('wiki-move'), extra: state('fresh') });
    expect(fresh.code, fresh.out).toBe(0);
    expect(fresh.out).toMatch(
      /move \(move, curator a\): already renamed, nothing to send: README\.md is no longer this curator's, and wiki\.md is this file/,
    );
    noKeys(again.out + fresh.out);
    expect(await sendsOf(c)).toEqual(afterRename);

    // The pack before the rename, from a fresh state folder: README.md is free for A again, but A
    // moved its entry away, so the step stops unsent and a person decides.
    const unaware = await runSeedCli(c, { content: p.at('base'), extra: state('unaware') });
    expect(unaware.code, unaware.out).not.toBe(0);
    expect(unaware.out).toMatch(
      /readme \(file, curator a\): curator a once had README\.md in this folder and has since moved or removed it \(RELEASED\)\. Publishing it there again would undo that: a person decides\. Nothing was sent for it\./,
    );
    noKeys(unaware.out);
    expect(await sendsOf(c)).toEqual(afterRename);
    expect(await rowsOfA()).toEqual({
      'wiki.md': readme.subject.toLowerCase(),
      'taken.md': clash.subject.toLowerCase(),
    });
  } finally {
    await c.stop();
    rmSync(p.root, { recursive: true, force: true });
    for (const s of states)
      for (const end of ['', '.backups']) rmSync(`${s}${end}`, { recursive: true, force: true });
  }
});
