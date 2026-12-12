// A link's Lens (its `@`) chooses which entries a reader sees: that is a shared view. It never
// chooses the names that present them (PM 2026-12-11, after the security review of 8bb6410): a tag's
// shown name read in the link's Lens would let whoever wrote the link label the tags its reader
// sees. So a tag's shown name is never read in a Lens the link brought; the words show.
//
// The setup, from Node: song.txt at the realm root by anvil #0 (the deployment's default Lens, the
// reader's own view), tagged by #0. #0 names the tag "Tunes" in English; anvil #5 (nobody's view)
// names it "Evil". The link names [#5, #0]: #0's file and tag, and #5 first for names.
//
// - A file's Tags (file-tags.ts, fixed in b026733), tag /music: the chip says /music, never /Evil.
// - A tag's page (topic.ts), tag /music/jazz (a one-word tag opens its word's page, which already
//   refused this): the title says /music/jazz and no line beside it says /music/Evil (before, the
//   title kept the words and the link's name went on the line below).
// The reader's own view (no `@`) shows #0's name, Tunes, with the words beside it, so the name is
// there to show and only the link's Lens is refused.
//
// File names in a tag's list and on a word page (topic.ts, word.ts) follow the same rule: under a
// Lens the link brought, a row's tagger (whom the link chose) doesn't name its file, nor does the
// link's Lens: the file's creator does (else the reader's own Lens). #5 links #0's song.txt into
// #5's home as Evil.txt and tags it /music/jazz; by #/@[#5, #0]/music/jazz/ and #/@[#5, #0]/jazz/
// the row says song.txt, never Evil.txt.
//
// Live only until their transcripts are recorded (the lead records them): replay skips each case
// while tests/e2e/transcripts/<case>.json doesn't exist.

import { existsSync } from 'node:fs';
import { link, suggestLens } from '@efs/sdk/links';
import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect, objectLink, preview } from './edit-support.ts';
import { press } from './press.ts';
import { booted, serveConfig, serveDeployment, showDetails } from './support.ts';

const FILE_TAGS = 'client-lens-labels-file-tags';
const TOPIC = 'client-lens-labels-topic';
const FILE_NAMES = 'client-lens-labels-file-names';

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

/** Skips `name` in replay until its transcript is recorded. */
const recorded = (name: string) =>
  test.skip(
    CHAIN_MODE === 'replay' && !existsSync(`tests/e2e/transcripts/${name}.json`),
    'not recorded yet: live only until the lead records its transcript',
  );

const topic = (page: Page) => page.locator('efs-files-topic');
const word = (page: Page) => page.locator('efs-files-word');

/** Waits until no tag list or file's Tags is reading (`data-reading`): rows, paths and names. */
const settled = (page: Page) =>
  expect(
    page.locator(
      'efs-files-topic[data-reading], efs-files-word[data-reading], efs-files-file-tags[data-reading]',
    ),
  ).toHaveCount(0);

/**
 * song.txt by #0 at the root, tagged `words` by #0; #0 names that tag "Tunes" and #5 "Evil", both
 * in English. Returns the file's subject and both principals.
 */
async function labelled(
  chain: TestChain,
  words: readonly string[],
): Promise<{ song: string; p0: string; p5: string }> {
  await chain.actAs?.(0, async ({ files, root, lens, writer, efs, account, save }) => {
    const tags = await import('@efs/sdk/tags');
    const made = (await save(
      await files.planCreateFile(efs, writer, {
        folder: root,
        name: 'song.txt',
        content: new TextEncoder().encode('song\n'),
        lens,
      }),
    )) as { file: { subject: `0x${string}` } };
    await save(
      await tags.planTag(efs, writer, {
        topic: words,
        targets: [{ kind: 'file', subject: made.file.subject }],
      }),
    );
    await save(await tags.planLabel(efs, writer, { topic: words, lang: 'en', text: 'Tunes' }));
    return { song: made.file.subject, p0: efs.lens.principalOf(account as never) };
  });
  await chain.actAs?.(5, async ({ writer, efs, account, save }) => {
    const tags = await import('@efs/sdk/tags');
    await save(await tags.planLabel(efs, writer, { topic: words, lang: 'en', text: 'Evil' }));
    return { p5: efs.lens.principalOf(account as never) };
  });
  const path = `/${words.join('/')}`;
  chain.step(`song.txt by #0, tagged ${path} by #0; #0 names it "Tunes", #5 names it "Evil"`);
  return {
    song: chain.ids.song as string,
    p0: chain.ids.p0 as string,
    p5: chain.ids.p5 as string,
  };
}

/** A fresh page load of `hash` (never a same-document hash change: every section reads anew). */
async function load(page: Page, chain: TestChain, hash: string, first: boolean): Promise<void> {
  if (first) {
    await chain.attach(page);
    await serveConfig(page);
    await serveDeployment(page, chain.deployment);
  } else {
    await page.goto('about:blank');
  }
  await page.goto(`./${hash}`);
  await booted(page);
}

test.describe(() => {
  recorded(FILE_TAGS);
  test("a file's Tags opened by a link with an @: the words, never a name the link's Lens gives", async ({
    page,
  }) => {
    const chain = await testChain(
      FILE_TAGS,
      'song.txt at the root by anvil #0, tagged /music by #0, which #0 names "Tunes" and #5 "Evil" (English). Opened by its object link with the Lens [#5, #0]: Tags shows /music. Then by its own link: /Tunes, the words beside it.',
    );
    try {
      const { song, p0, p5 } = await labelled(chain, ['music']);
      const suggested = suggestLens({ principals: [p5, p0] } as never);
      await load(
        page,
        chain,
        `#/${link({ kind: 'object', subject: song as never, suggested })}`,
        true,
      );
      await expect(preview(page).locator('.efs-preview-text')).toHaveText('song\n');
      await expect(page.locator('.efs-suggested-view')).toContainText(
        "The sender's suggested view",
      );
      await showDetails(page);
      const fileTags = preview(page).locator('efs-files-file-tags');
      await press(fileTags.locator('[slot="summary"]'));
      const chip = fileTags.locator('.efs-file-tag');
      await expect(chip).toHaveCount(1, { timeout: 30_000 });
      await settled(page);
      await expect(chip.locator('.efs-entry-name')).toHaveText('/music');
      await expect(chip.locator('.efs-tag-words')).toHaveCount(0);
      await expect(fileTags).not.toContainText('Evil');
      chain.step("The link with the Lens [#5, #0]: Tags shows /music, never #5's /Evil");

      // The reader's own view: #0's name shows, the words beside it.
      await load(page, chain, `#/${objectLink(song)}`, false);
      await expect(preview(page).locator('.efs-preview-text')).toHaveText('song\n');
      await showDetails(page);
      await press(fileTags.locator('[slot="summary"]'));
      await expect(chip).toHaveCount(1, { timeout: 30_000 });
      await settled(page);
      await expect(chip.locator('.efs-entry-name')).toHaveText('/Tunes');
      await expect(chip.locator('.efs-tag-words')).toHaveText('/music');
      chain.step("The reader's own view: Tags shows #0's /Tunes, /music beside it");
    } finally {
      await chain.finish();
    }
  });
});

test.describe(() => {
  recorded(TOPIC);
  test("a tag's page opened by a link with an @: titled by its words, no line beside it with the link's name", async ({
    page,
  }) => {
    const chain = await testChain(
      TOPIC,
      'song.txt at the root by anvil #0, tagged /music/jazz by #0, which #0 names "Tunes" and #5 "Evil" (English). #/@[#5, #0]/music/jazz/: titled /music/jazz, nothing names it Evil. Then #/music/jazz/: titled /music/Tunes, the words beside it.',
    );
    try {
      const { p0, p5 } = await labelled(chain, ['music', 'jazz']);
      const suggested = suggestLens({ principals: [p5, p0] } as never);
      const place = link({
        kind: 'place',
        place: { kind: 'path', words: ['music', 'jazz'] },
        suggested,
      });
      await load(page, chain, `#/${place}`, true);
      const title = topic(page).locator('.efs-topic-title');
      await expect(title).toHaveText(/Everything tagged\W+\/music\/jazz/);
      await settled(page);
      await expect(title).toHaveText(/Everything tagged\W+\/music\/jazz/);
      await expect(topic(page).locator('.efs-topic-words')).toHaveCount(0);
      await expect(topic(page).locator('header')).not.toContainText('Evil');
      chain.step("#/@[#5, #0]/music/jazz/: titled /music/jazz, no line naming it #5's Evil");

      // The reader's own view: #0's name is the title, the words beside it.
      await load(page, chain, '#/music/jazz/', false);
      await settled(page);
      await expect(title).toHaveText(/Everything tagged\W+\/music\/Tunes/);
      await expect(topic(page).locator('.efs-topic-words')).toHaveText('/music/jazz');
      chain.step("#/music/jazz/: titled #0's /music/Tunes, /music/jazz beside it");
    } finally {
      await chain.finish();
    }
  });
});

test.describe(() => {
  recorded(FILE_NAMES);
  test("a tag's list and a word page by a link with an @: a file's name is its creator's, never the name a tagger the link chose gave it", async ({
    page,
  }) => {
    const chain = await testChain(
      FILE_NAMES,
      "song.txt at the root by anvil #0. #5 links it into #5's home as Evil.txt and tags it /music/jazz. #/@[#5, #0]/music/jazz/: #5's row names it song.txt (its creator's name), never Evil.txt. #/@[#5, #0]/jazz/ (the word page): the same.",
    );
    try {
      await chain.actAs?.(0, async ({ files, root, lens, writer, efs, account, save }) => {
        const made = (await save(
          await files.planCreateFile(efs, writer, {
            folder: root,
            name: 'song.txt',
            content: new TextEncoder().encode('song\n'),
            lens,
          }),
        )) as { file: { subject: `0x${string}` } };
        return { song: made.file.subject, p0: efs.lens.principalOf(account as never) };
      });
      await chain.actAs?.(5, async ({ files, lens, writer, efs, account, save }) => {
        const tags = await import('@efs/sdk/tags');
        const target = { kind: 'file', subject: chain.ids.song as `0x${string}` } as const;
        await save(
          await files.planLinkEntries(efs, writer, {
            entries: [
              {
                folder: { kind: 'home', address: account as `0x${string}` },
                name: 'Evil.txt',
                target,
              },
            ],
            lens,
          }),
        );
        await save(
          await tags.planTag(efs, writer, { topic: ['music', 'jazz'], targets: [target] }),
        );
        return { p5: efs.lens.principalOf(account as never) };
      });
      chain.step("song.txt by #0; #5 links it into #5's home as Evil.txt and tags it /music/jazz");
      const suggested = suggestLens({
        principals: [chain.ids.p5 as string, chain.ids.p0 as string],
      } as never);

      const place = link({
        kind: 'place',
        place: { kind: 'path', words: ['music', 'jazz'] },
        suggested,
      });
      await load(page, chain, `#/${place}`, true);
      const rows = topic(page).locator('[data-section="lens"] .efs-topic-row');
      await expect(rows).toHaveCount(1, { timeout: 30_000 });
      await settled(page);
      await expect(rows.locator('.efs-entry-name')).toHaveText('song.txt');
      await expect(topic(page)).not.toContainText('Evil');
      chain.step("#/@[#5, #0]/music/jazz/: #5's row names the file song.txt, never Evil.txt");

      const wordLink = link({ kind: 'place', place: { kind: 'path', words: ['jazz'] }, suggested });
      await load(page, chain, `#/${wordLink}`, false);
      const items = word(page).locator('.efs-topic-row');
      await expect(items).toHaveCount(1, { timeout: 30_000 });
      await settled(page);
      await expect(items.locator('.efs-entry-name')).toHaveText('song.txt');
      await expect(word(page)).not.toContainText('Evil');
      chain.step('#/@[#5, #0]/jazz/: the word page names the file song.txt, never Evil.txt');
    } finally {
      await chain.finish();
    }
  });
});
