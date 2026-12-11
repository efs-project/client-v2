// Places by their display names (place-names.ts): a shared path's words, labelled by someone in the
// reader's Lens (anvil #0, the deployment's default Lens), show their labels in the breadcrumb, the
// tree, the tag's title, the tab title and a file's tag chips, with the words one hover away and
// links keeping words. An unlabelled path shows its words. An address's home labelled by #0 shows
// its label, the address beside it. The root is the network's label (no label reads it). A save
// review names the path it writes to by its words, never by a label (a label is untrusted text
// anyone in the Lens can set).

import { existsSync } from 'node:fs';
import { link } from '@efs/sdk/links';
import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect, preview } from './edit-support.ts';
import { dialog, entries, openRoot, openRootAsGuest, row } from './folder-support.ts';
import { press } from './press.ts';
import { showDetails } from './support.ts';

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

/** Not recorded yet (the client lead records transcripts): replay skips, saying so. */
const recorded = (name: string) => existsSync(`tests/e2e/transcripts/${name}.json`);
const skipUnrecorded = (name: string) =>
  test.skip(CHAIN_MODE === 'replay' && !recorded(name), `${name} is not recorded yet`);

const CLOUDS = 'Clouds ☁️';
const CIRRUS = 'Cirrus high';
const HOME = 'Zero’s home';

const crumbs = (page: Page) => page.locator('efs-files-view wa-breadcrumb > wa-breadcrumb-item');
const crumbText = (page: Page) =>
  page.locator('efs-files-view wa-breadcrumb > wa-breadcrumb-item span[translate="no"]');
const topic = (page: Page) => page.locator('efs-files-topic');
const editorFor = (page: Page) => page.locator('efs-file-editor');

/** Every place's names and lists have been read (the location bar's and the lists' own). */
const settled = (page: Page) =>
  expect(
    page.locator(
      'efs-files-view[data-reading], efs-files-topic[data-reading], efs-files-file-tags[data-reading]',
    ),
  ).toHaveCount(0);

const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    location.hash = h;
  }, hash);

/**
 * a.txt at the root by anvil #0, tagged /clouds/cirrus and /plain/words; #0 labels the word
 * `clouds` and the place clouds/cirrus, and its own home, in English.
 */
async function seed(chain: TestChain): Promise<void> {
  await chain.actAs?.(0, async ({ files, root, lens, writer, efs, save, account }) => {
    const tags = await import('@efs/sdk/tags');
    const made = (await save(
      await files.planCreateFile(efs, writer, {
        folder: root,
        name: 'a.txt',
        content: new TextEncoder().encode('a\n'),
        lens,
      }),
    )) as { file: { subject: `0x${string}` } };
    const target = { kind: 'file', subject: made.file.subject } as const;
    await save(await tags.planTag(efs, writer, { topic: ['clouds', 'cirrus'], targets: [target] }));
    await save(await tags.planTag(efs, writer, { topic: ['plain', 'words'], targets: [target] }));
    await save(await tags.planLabel(efs, writer, { topic: ['clouds'], lang: 'en', text: CLOUDS }));
    await save(
      await tags.planLabel(efs, writer, { topic: ['clouds', 'cirrus'], lang: 'en', text: CIRRUS }),
    );
    await save(
      await tags.planLabel(efs, writer, {
        topic: { kind: 'home', address: account as `0x${string}` },
        lang: 'en',
        text: HOME,
      }),
    );
    return { 'a.txt': made.file.subject, account0: account };
  });
}

test('a labelled place shows its labels in the breadcrumb, tree, title and tag chips, the words one hover away; an unlabelled one its words; the root the network', async ({
  page,
}) => {
  skipUnrecorded('client-place-names');
  const chain = await testChain(
    'client-place-names',
    'a.txt at the root by anvil #0 (the default Lens), tagged /clouds/cirrus and /plain/words; #0 labels clouds "Clouds ☁️", clouds/cirrus "Cirrus high" and its home "Zero’s home" in English. Read as a guest.',
  );
  try {
    await seed(chain);
    await openRootAsGuest(page, chain);
    // The root is the network's label (efs.config.json), never the fixed "Root".
    await expect(crumbText(page)).toHaveText(['Testnet']);
    await expect(
      page.locator('efs-files-tree wa-tree-item.efs-tree-folder[data-name="Testnet"]'),
    ).toHaveCount(1);
    chain.step('The root: named by its network, Testnet');

    await go(page, '#/clouds/cirrus/');
    await expect(topic(page).locator('.efs-topic-title')).toContainText(`/${CLOUDS}/${CIRRUS}`);
    await settled(page);
    // Breadcrumb: each word by its label, the word as its title; the link keeps the words.
    await expect(crumbText(page)).toHaveText([CLOUDS, CIRRUS]);
    await expect(crumbText(page).nth(0)).toHaveAttribute('title', 'clouds');
    await expect(crumbText(page).nth(1)).toHaveAttribute('title', 'cirrus');
    await expect(crumbText(page).nth(0)).toHaveAttribute('dir', 'auto');
    expect(new URL(page.url()).hash).toBe('#/clouds/cirrus/');
    // The tag's page: the words stay beside the labels.
    await expect(topic(page).locator('.efs-topic-words')).toContainText('/clouds/cirrus');
    // The tree's node for the path.
    const node = page.locator('efs-files-tree wa-tree-item.efs-tree-path .efs-tree-label');
    await expect(node).toHaveText(`/${CLOUDS}/${CIRRUS}/`);
    await expect(node).toHaveAttribute('title', '/clouds/cirrus');
    // The tab's title.
    await expect(page).toHaveTitle(new RegExp(`^${CLOUDS}/${CIRRUS}`));
    chain.step('clouds/cirrus: labels in the breadcrumb, tree, title; the words beside them');

    // A crumb opens its place by its words.
    await press(crumbs(page).nth(0));
    await expect.poll(() => new URL(page.url()).hash).toBe('#/clouds/');
    await settled(page);
    chain.step('The first crumb opens #/clouds/ (words)');

    // An unlabelled path: its words, no title.
    await go(page, '#/plain/words/');
    await expect(crumbText(page)).toHaveText(['plain', 'words']);
    await settled(page);
    await expect(crumbText(page).nth(0)).not.toHaveAttribute('title');
    await expect(page).toHaveTitle(/^plain\/words/);
    chain.step('plain/words: no labels, its words');

    // #0's home: its label, the address in the crumb's title and beside the heading.
    const account = chain.ids.account0 ?? '';
    await go(page, `#/${link({ kind: 'home', address: account as never, names: [] })}`);
    await expect(crumbText(page).last()).toHaveText(HOME);
    await settled(page);
    await expect(crumbText(page).last()).toHaveAttribute('title', new RegExp(`^${account}$`, 'i'));
    await expect(topic(page).locator('.efs-topic-title')).toContainText(HOME);
    await expect(topic(page).locator('.efs-topic-words')).toHaveText(new RegExp(account, 'i'));
    await expect(page).toHaveTitle(new RegExp(`^${HOME}`));
    chain.step("#0's home: Zero’s home, the address beside it");

    // A file's tag chips: each by its names, the words as the chip's title.
    await go(page, '#/');
    await press(row(page, 'a.txt').locator('.efs-entry-open'));
    await expect(preview(page).locator('.efs-preview-text')).toContainText('a');
    await showDetails(page);
    const fileTags = preview(page).locator('efs-files-file-tags');
    await press(fileTags.locator('summary'));
    await settled(page);
    const chip = fileTags.locator('.efs-file-tag .efs-entry-name');
    await expect(chip).toHaveCount(2);
    const labelled = chip.filter({ hasText: `/${CLOUDS}/${CIRRUS}` });
    await expect(labelled).toHaveCount(1);
    await expect(labelled).toHaveAttribute('title', '/clouds/cirrus');
    await expect(chip.filter({ hasText: '/plain/words' })).not.toHaveAttribute('title');
    chain.step("a.txt's Tags: /Clouds ☁️/Cirrus high and /plain/words");
  } finally {
    await chain.finish();
  }
});

test("a labelled path's save review names it by its words, never its label", async ({ page }) => {
  skipUnrecorded('client-place-names-review');
  const chain = await testChain(
    'client-place-names-review',
    'As the first test, then connected as anvil #6: New text file at clouds/cirrus, reviewed, not sent.',
  );
  try {
    await seed(chain);
    await openRoot(page, chain);
    await go(page, '#/clouds/cirrus/');
    await expect(crumbText(page)).toHaveText([CLOUDS, CIRRUS]);
    await settled(page);
    await press(entries(page).locator('wa-button.efs-new-file'));
    await dialog(page).locator('wa-input.efs-folder-name input').fill('note.md');
    await press(dialog(page).locator('wa-button.efs-folder-write'));
    await editorFor(page).locator('textarea.efs-edit-text').fill('Note.\n');
    await press(editorFor(page).locator('wa-button.efs-edit-review-button'));
    const review = page.locator('wa-dialog.efs-edit-review');
    await expect(review).toContainText(/Creates\W+note\.md\W+in\W+\/clouds\/cirrus\//);
    await expect(review).not.toContainText(CLOUDS);
    await expect(review).not.toContainText(CIRRUS);
    await page.keyboard.press('Escape');
    chain.step('The review: note.md in /clouds/cirrus/, by its words; nothing sent');
  } finally {
    await chain.finish();
  }
});
