// Alice and Bob at one shared path (Codex's check, planning Reviews/2026-12-12-pm-to-codex-work-
// handoff.md; the four requirements of the iteration plan's "failing case", 2026-12-13): Alice
// (anvil #6, the page's wallet) and Bob (#5) each save hello.txt at /efs/notes/. They meet at one
// place, each with their own entry and marks; the Lens picks, and a Bob-first Lens falls back to
// Alice when Bob releases his. Alice links hers into /ethereum/notes/ after hiding /ethereum/ at
// the root: the save's automatic marks are the writer's, never a pin, never a second mark, never
// over her hide. Carol (#4) has written nothing. The folders open from the root (`#/`) in the page.
// Live (the e2e-live-chain job) and, once its transcript is recorded (the lead records), replay.
//
// Replay-safe by shape: every act runs in the same order in every mode (replay serves each as its
// recorded mark and never runs the callback), one at a time, and what an act reads from Node is
// used only inside later acts' callbacks, never by the test body.

import { existsSync } from 'node:fs';
import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, testChain } from './chain.ts';
import { expect, preview } from './edit-support.ts';
import { fixtureAtRoot, OPEN, openRoot, row } from './folder-support.ts';
import { press } from './press.ts';

const NAME = 'client-shared-folders-alice-bob';
const recorded = (name: string) => existsSync(`tests/e2e/transcripts/${name}.json`);

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

const folderRow = (page: Page, word: string) =>
  page.locator(`efs-files-subfolders section.efs-subfolders li.efs-subfolder[data-name="${word}"]`);
const text = (s: string) => new TextEncoder().encode(s);
const NOTES = { kind: 'path' as const, words: ['efs', 'notes'] };
const ETH_NOTES = { kind: 'path' as const, words: ['ethereum', 'notes'] };

test("Alice and Bob at /efs/notes/hello.txt: one place, each their own entry; the Lens picks and falls back on release; a save's marks are the writer's, never a pin, never doubled, never over a hide; the folders open from #/", async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(NAME), 'not recorded yet: live only');
  const chain = await testChain(
    NAME,
    'Alice (#6) hides /ethereum/, saves /efs/notes/hello.txt and links it into /ethereum/notes/; Bob (#5) saves his own /efs/notes/hello.txt, later removes it; Carol (#4) reads.',
  );
  try {
    // Set by the acts when they run (live, record); read only inside later acts' callbacks.
    const who = { alice: '', bob: '', carol: '' };
    let aliceFile = '';
    let bobFile = '';
    // The fixture's names at the shared root first (openRoot below finds them made), so anvil #0's
    // act comes before the others in every mode.
    await fixtureAtRoot(chain);
    await chain.actAs?.(4, async ({ account }) => {
      who.carol = account;
    });
    await chain.actAs?.(6, async ({ efs, writer, files, lens, account, save }) => {
      who.alice = account;
      const { planFolderMark } = await import('@efs/sdk/tags');
      // An explicit "not this" first: Alice hides /ethereum/ at the root.
      await save(await planFolderMark(efs, writer, { path: ['ethereum'], act: 'notThis' }));
      const made = (await save(
        await files.planCreateFile(efs, writer, {
          folder: NOTES,
          name: 'hello.txt',
          content: text("Alice's hello.\n"),
          lens,
        }),
      )) as { file: { subject: string } };
      aliceFile = made.file.subject;
      await save(
        await files.planLinkEntries(efs, writer, {
          entries: [
            {
              folder: ETH_NOTES,
              name: 'hello.txt',
              target: { kind: 'file', subject: aliceFile as never },
            },
          ],
          lens,
        }),
      );
      return { aliceFile };
    });
    await chain.actAs?.(5, async ({ efs, writer, files, lens, account, save }) => {
      who.bob = account;
      const made = (await save(
        await files.planCreateFile(efs, writer, {
          folder: NOTES,
          name: 'hello.txt',
          content: text("Bob's hello.\n"),
          lens,
        }),
      )) as { file: { subject: string } };
      bobFile = made.file.subject;
      return { bobFile };
    });
    chain.step(
      'Alice hides /ethereum/, saves /efs/notes/hello.txt, links it into /ethereum/notes/; Bob saves his own /efs/notes/hello.txt',
    );

    await chain.actAs?.(4, async ({ efs, files }) => {
      const { alice: A, bob: B, carol: C } = who;
      const { subFolders } = await import('@efs/sdk/tags');
      const rows = async (
        parent: Parameters<typeof subFolders>[1],
        lens: readonly string[],
        group: 'marked' | 'hidden',
        me?: string,
      ) => {
        const p = await subFolders(efs, parent, {
          lens: lens as never,
          groups: [group],
          counts: false,
          ...(me ? { me: me as `0x${string}` } : {}),
        });
        expect(p.status).toBe('PRESENT');
        return p.status === 'PRESENT' ? p.rows : [];
      };
      // (1) Found from the root, both levels: [true, true, false] for A, B+A and C.
      const finds = async (lens: readonly string[]) =>
        (await rows({ kind: 'root' }, lens, 'marked')).some((r) => r.word === 'efs') &&
        (await rows(['efs'], lens, 'marked')).some((r) => r.word === 'notes');
      expect([await finds([A]), await finds([B, A]), await finds([C])]).toEqual([
        true,
        true,
        false,
      ]);

      // (2) One place, two entries: the Lens picks; Alice's file is the same subject at both of
      // her paths.
      const pick = async (folder: typeof NOTES, lens: readonly string[]) => {
        const l = await files.lookupEntry(
          efs,
          { folder, name: 'hello.txt' },
          {
            lens: lens as never,
          },
        );
        expect(l.status).toBe('PRESENT');
        if (l.status !== 'PRESENT') throw new Error('hello.txt not found');
        return l;
      };
      const subject = (l: Awaited<ReturnType<typeof pick>>) =>
        (l.selected.target as { subject?: string } | null)?.subject?.toLowerCase();
      const bobFirst = await pick(NOTES, [B, A]);
      expect(bobFirst.conflict).toBe(true);
      expect(bobFirst.candidates).toHaveLength(2);
      expect(subject(bobFirst)).toBe(bobFile.toLowerCase());
      expect(subject(await pick(NOTES, [A, B]))).toBe(aliceFile.toLowerCase());
      expect(subject(await pick(ETH_NOTES, [A]))).toBe(aliceFile.toLowerCase());

      // (3) A save's marks are the writer's: one row per child, automatic ("walk"), never a pin.
      for (const [me, lens] of [
        [A, [A]],
        [B, [B]],
      ] as const) {
        const atRoot = (await rows({ kind: 'root' }, lens, 'marked', me)).filter(
          (r) => r.word === 'efs',
        );
        expect(atRoot).toHaveLength(1);
        expect(atRoot[0]?.mine?.state).toBe('walk');
        expect(atRoot[0]?.pinned).toBe(false);
      }
      // Carol wrote nothing: no mark of hers anywhere above.
      expect(
        (await rows({ kind: 'root' }, [A], 'marked', C)).find((r) => r.word === 'efs')?.mine?.state,
      ).toBe('none');

      // (4) Her hide holds: the link's walk didn't mark /ethereum/ over it.
      expect((await rows({ kind: 'root' }, [A], 'marked', A)).map((r) => r.word)).not.toContain(
        'ethereum',
      );
    });
    // The root has no list of hidden children (subFolders reads none there), so her own head
    // is checked by asking for the hide again: unchanged, nothing to send.
    await chain.actAs?.(6, async ({ efs, writer }) => {
      const { planFolderMark } = await import('@efs/sdk/tags');
      const again = await planFolderMark(efs, writer, { path: ['ethereum'], act: 'notThis' });
      expect(again.status).toBe('REFUSED');
      expect('code' in again ? again.code : undefined).toBe('UNCHANGED');
    });

    // In the page, as Alice: the root lists efs (not the folder she hid); efs opens, then notes,
    // and her hello.txt is the one shown (her Lens: herself first).
    await openRoot(page, chain);
    await expect(folderRow(page, 'efs')).toBeVisible();
    await expect(folderRow(page, 'ethereum')).toHaveCount(0);
    await press(folderRow(page, 'efs').locator('button.efs-entry-open'));
    await expect(page).toHaveURL(/#\/efs\/$/);
    await press(folderRow(page, 'notes').locator('button.efs-entry-open'));
    await expect(page).toHaveURL(/#\/efs\/notes\/$/);
    await press(row(page, 'hello.txt').locator(OPEN).first());
    await expect(preview(page).locator('.efs-preview-text')).toHaveText("Alice's hello.\n");
    chain.step('As Alice: #/ lists efs, not ethereum; efs, then notes, open; hello.txt is hers');

    // Bob releases his: a Bob-first Lens falls back to Alice's, not to nothing.
    await chain.actAs?.(5, async ({ efs, writer, files, lens, save }) => {
      await save(
        await files.planRemoveEntries(efs, writer, {
          entries: [{ folder: NOTES, name: 'hello.txt' }],
          lens,
        }),
      );
    });
    chain.step('Bob removes his /efs/notes/hello.txt');
    await chain.actAs?.(4, async ({ efs, files }) => {
      const { alice: A, bob: B } = who;
      const l = await files.lookupEntry(
        efs,
        { folder: NOTES, name: 'hello.txt' },
        {
          lens: [B, A] as never,
        },
      );
      expect(l.status).toBe('PRESENT');
      if (l.status !== 'PRESENT') return;
      expect((l.selected.target as { subject?: string } | null)?.subject?.toLowerCase()).toBe(
        aliceFile.toLowerCase(),
      );
      expect(l.conflict).toBe(false);
    });
  } finally {
    await chain.finish();
  }
});
