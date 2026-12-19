// Tags and addresses in the File Browser: a tag's list (a topic, `cars/tesla`) and an address's
// (a home, `0x…`), read through the SDK's topicItems. Tags are made from Node (live and record):
// anvil #0 is the deployment's default Lens, anvil #5 is nobody's. Recorded against the fixture
// chain (its own transcripts), replayed in all browsers.

import { AxeBuilder } from '@axe-core/playwright';
import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect, objectLink, preview, SEEDED, save } from './edit-support.ts';
import { fileAtRoot, openRoot, row, showTagged } from './folder-support.ts';
import { choose, press } from './press.ts';
import { quiet } from './quiet.ts';
import { booted, dialogsAtRest, serveConfig, serveDeployment, showDetails } from './support.ts';
import { fillTagPath, tagPathField } from './tag-path.ts';

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

const topic = (page: Page) => page.locator('efs-files-topic');
const section = (page: Page, kind: 'lens' | 'public' | 'raw') =>
  topic(page).locator(`[data-section="${kind}"] .efs-topic-row`);
const crumbs = (page: Page) => page.locator('wa-breadcrumb wa-breadcrumb-item');
const radio = (page: Page, group: 'view' | 'scope', value: string) =>
  topic(page).locator(`wa-radio-group.efs-topic-${group} wa-radio[value="${value}"]`);

async function open(page: Page, chain: TestChain, route: string): Promise<void> {
  await chain.attach(page);
  await serveConfig(page);
  await serveDeployment(page, chain.deployment);
  await page.goto(route);
  await booted(page);
}

/**
 * Waits until no tag list or word page is reading (`data-reading`): its rows, paths, children
 * and names. Each step then starts from the same reads in every browser, so replays match.
 */
const settled = (page: Page) =>
  expect(
    page.locator(
      'efs-files-topic[data-reading], efs-files-word[data-reading], efs-files-file-tags[data-reading], efs-files-file-versions[data-reading], efs-files-tag-picker[data-reading]',
    ),
  ).toHaveCount(0);

/** Goes to `hash` in the same page (a link followed in the app). */
const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    location.hash = h;
  }, hash);

/** A text file `name` at the realm root by anvil `index`, tagged with each of `places`. */
async function taggedFile(
  chain: TestChain,
  index: number,
  name: string,
  places: readonly (readonly string[] | { readonly home: true })[],
) {
  await chain.actAs?.(index, async ({ files, root, lens, writer, efs, account, save }) => {
    const tags = await import('@efs/sdk/tags');
    const made = (await save(
      await files.planCreateFile(efs, writer, {
        folder: root,
        name,
        content: new TextEncoder().encode(`${name}\n`),
        lens,
      }),
    )) as { file: { subject: `0x${string}` } };
    const target = { kind: 'file', subject: made.file.subject } as const;
    for (const p of places) {
      const at = 'home' in p ? { kind: 'home' as const, address: account as `0x${string}` } : p;
      await save(await tags.planTag(efs, writer, { topic: at, targets: [target] }));
    }
    return { [name]: made.file.subject, [`account${index}`]: account };
  });
}

test('a tag lists what people tagged: Everyone by default, the public tier labelled and gated, rows filed below say where', async ({
  page,
}) => {
  const chain = await testChain(
    'client-tags-topic',
    'a.txt tagged /cars/tesla by anvil #0 (the default Lens); b.txt tagged /cars/tesla/model_y by anvil #5.',
  );
  try {
    await taggedFile(chain, 0, 'a.txt', [['cars', 'tesla']]);
    await taggedFile(chain, 5, 'b.txt', [['cars', 'tesla', 'model_y']]);
    await open(page, chain, './#/cars/tesla/');
    // What is tagged at a place is its Tagged View (data-views.ts).
    await showTagged(page);
    await expect(topic(page).locator('.efs-topic-title')).toHaveText(
      /Everything tagged\W+\/cars\/tesla/,
    );
    await expect(topic(page).locator('.efs-topic-mark')).toContainText('Tag');
    await expect(topic(page).locator('wa-radio-group.efs-topic-view')).toHaveJSProperty(
      'value',
      'everyone',
    );
    await expect(section(page, 'lens')).toHaveCount(1);
    // Authors show as their checksummed address (displayOf), never the padded principal.
    await expect(section(page, 'lens')).toContainText(/tagged by\W+Satoshi Nakamoto · 0xf39F…2266/);
    // Each file by its name (fileNames: its creator's entry at the root), never an invented one.
    await expect(section(page, 'lens').locator('.efs-entry-name')).toHaveText('a.txt');
    await expect(section(page, 'public').locator('.efs-entry-name')).toHaveText('b.txt');
    await expect(section(page, 'public')).toHaveCount(1);
    await expect(section(page, 'public')).toContainText(/1 person says it applies/);
    await expect(section(page, 'public')).toContainText(/filed at\W+\/cars\/tesla\/model_y/);
    await expect(topic(page).locator('[data-section="public"] h4')).toHaveText(
      'From everyone else · not checked by anyone you trust · recently added',
    );
    await expect(topic(page).locator('.efs-topic-count')).toHaveText(/About\W+2\W+tagged things/);
    // A tag with words is a shared path: its crumbs are its words, never "Tag" (PM 2026-12-09).
    await expect(crumbs(page)).toHaveText(['cars', 'tesla']);
    // Paths under this one (raw, every author's): model_y, with its count.
    const child = page.locator('efs-files-subpaths [data-section="subpaths"] .efs-subpath');
    await expect(child).toHaveCount(1);
    await expect(child).toContainText('/cars/tesla/model_y');
    await expect(child).toContainText(/about\W+1\W+tagged thing/);
    const axe = await new AxeBuilder({ page })
      .include('efs-files-topic')
      .withTags(AXE_TAGS)
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    chain.step('cars/tesla: Everyone, the Lens row named, the public row labelled and filed below');

    await settled(page);
    await press(radio(page, 'scope', 'here'));
    await expect(section(page, 'public')).toHaveCount(0);
    await expect(section(page, 'lens')).toHaveCount(1);
    chain.step('Only here: the row filed below leaves');

    await settled(page);
    await press(radio(page, 'scope', 'below'));
    await settled(page);
    await press(radio(page, 'view', 'mine'));
    await expect(section(page, 'lens')).toHaveCount(1);
    await expect(section(page, 'public')).toHaveCount(0);
    chain.step('People I trust: the Lens row only');

    await settled(page);
    await press(radio(page, 'view', 'raw'));
    await expect(section(page, 'raw')).toHaveCount(2);
    await expect(section(page, 'raw').first()).toContainText(/1 of 1 say it applies/);
    chain.step('Unfiltered: every row, with its counts');

    // A public-tier row opens behind the media gate; the list stays beside it.
    await settled(page);
    await press(radio(page, 'view', 'everyone'));
    await expect(section(page, 'public')).toHaveCount(1);
    await settled(page);
    await press(section(page, 'public').locator('button.efs-entry-open'));
    await expect.poll(() => new URL(page.url()).hash).toContain('/~efs/o/');
    await expect(topic(page)).toBeVisible();
    await expect(preview(page).locator('.efs-preview-gated')).toContainText(
      "Nobody you trust has checked this. Its contents aren't loaded until you ask.",
    );
    await expect(preview(page).locator('.efs-preview-text')).toHaveCount(0);
    await press(preview(page).locator('wa-button.efs-preview-show'));
    await expect(preview(page).locator('.efs-preview-text')).toContainText('b.txt');
    chain.step("Open the public row: gated; Show preview reads it; the tag's list stays");

    // A row from the Lens opens straight away.
    await settled(page);
    await press(section(page, 'lens').locator('button.efs-entry-open'));
    await expect(preview(page).locator('.efs-preview-text')).toContainText('a.txt');
    await expect(preview(page).locator('.efs-preview-gated')).toHaveCount(0);
    // Its tags (lensTagsOf), read when the section opens: /cars/tesla, from the Lens.
    await showDetails(page);
    await press(preview(page).locator('wa-details.efs-file-tags [slot="summary"]'));
    const fileTag = preview(page).locator('[data-section="lens"] .efs-file-tag');
    await expect(fileTag).toHaveCount(1);
    await expect(fileTag).toContainText('/cars/tesla');
    await expect(fileTag).toContainText(/tagged by\W+Satoshi Nakamoto · 0xf39F…2266/);
    chain.step('Open the Lens row: no gate');

    // A child opens its own tag.
    await settled(page);
    await go(page, '#/cars/tesla/');
    await expect(child).toHaveCount(1);
    await settled(page);
    await press(child.locator('button.efs-entry-open'));
    await expect.poll(() => new URL(page.url()).hash).toBe('#/cars/tesla/model_y/');
    await showTagged(page);
    // Its own list (the parent's also had one public row): the title says which tag is shown.
    await expect(topic(page).locator('.efs-topic-title')).toHaveText(
      /Everything tagged\W+\/cars\/tesla\/model_y/,
    );
    await expect(section(page, 'public')).toHaveCount(1);
    chain.step('Tags under this one: model_y opens its own tag');

    // The bar's first word opens its word's page; the plain tag opens from there, and back.
    await settled(page);
    await press(crumbs(page).nth(0));
    // The View in use rides along (view-slot.ts): Tagged.
    await expect.poll(() => new URL(page.url()).hash).toBe('#/cars/;tagged');
    const word = page.locator('efs-files-word');
    await expect(word.locator('.efs-topic-title')).toHaveText(
      /Everything tagged with the word\W+cars/,
    );
    const plainGroup = word.locator('.efs-word-group[data-root="yes"]');
    await expect(plainGroup).toContainText(/\/cars\W+\(just the word\)/);
    await expect(plainGroup).toContainText(/about\W+2\W+tagged things/);
    await expect(plainGroup.locator('.efs-topic-row')).toHaveCount(2);
    await settled(page);
    await press(plainGroup.locator('wa-button.efs-word-open'));
    await expect(topic(page).locator('.efs-topic-title')).toHaveText(/Everything tagged\W+\/cars/);
    await expect(section(page, 'public')).toHaveCount(1);
    await settled(page);
    await press(topic(page).locator('wa-button.efs-word-back'));
    await expect(plainGroup).toBeVisible();
    await chain.idle(500);
    chain.step('The bar: "cars" opens the word page; the plain /cars lists both; back to the page');
  } finally {
    await chain.finish();
  }
});

test('a typed path folds and the address bar shows it (Cars/Tesla is cars/tesla); a refused word says so; a tag word ending .eth says it is not an address', async ({
  page,
}) => {
  const chain = await testChain('client-tags-words', 'No tags.');
  try {
    // The SDK's interim fold (e229ea3): an all-ASCII word is lowercased, and the link canonical.
    await open(page, chain, './#/Cars/Tesla/');
    await expect.poll(() => new URL(page.url()).hash).toBe('#/cars/tesla/');
    await expect(topic(page).locator('.efs-topic-title')).toHaveText(
      /Everything tagged\W+\/cars\/tesla/,
    );
    // Its reads finish before the next link, so the recording holds all of them: the tag's and
    // the listing's beside it, which has no mark of its own (quiet.ts).
    await quiet(page, chain);
    chain.step('Cars/Tesla: folded to cars/tesla, and the address bar shows the canonical link');

    // The word fold (efs/fold/1, sdk-v2 fcf5779): a non-ASCII word needs the fold's data, loaded
    // on demand when the link is read; then Straße folds to strasse, and the address bar says so.
    await go(page, '#/Straße/Tesla/');
    await expect.poll(() => new URL(page.url()).hash).toBe('#/strasse/tesla/');
    await expect(topic(page).locator('.efs-topic-title')).toHaveText(
      /Everything tagged\W+\/strasse\/tesla/,
    );
    await quiet(page, chain);
    chain.step('Straße/Tesla: the fold loaded on demand, folded, the canonical link shown');

    // The fold's never groups (sdk-v2 eb9f626, efs/fold/1 neverAction): bidi controls, invisibles
    // and a flag's stray tag characters are REMOVED, as are joiners out of context; the chain's
    // word grammar still refuses them (code 7), so no stored word holds one. A link spelling a
    // bidi override and a zero-width joiner opens the word without them, and the address bar
    // says so: the canonical link is the folded word.
    await go(page, '#/a%E2%80%AEb%E2%80%8Dc/');
    await expect.poll(() => new URL(page.url()).hash).toBe('#/abc/');
    // One word opens the word page (efs-files-word), its own title.
    const wordTitle = page.locator('efs-files-word:not([hidden]) .efs-topic-title');
    await expect(wordTitle).toHaveText(/Everything tagged with the word\W+abc\W*$/);
    expect((await wordTitle.textContent()) ?? '').not.toMatch(/[\u202A-\u202E\u200B-\u200D]/);
    await quiet(page, chain);
    chain.step('a, U+202E, b, U+200D, c: the fold removes both; abc opens, and the link says abc');

    // What the fold keeps and the grammar refuses: a private-use code point (code 7). The word is
    // named as the link spelled it, so the override beside it is there too: each hidden code
    // point is its own pill element (read as "hidden character U+202E"), never applied, and the
    // sentence reads in order.
    await go(page, '#/a%E2%80%AEb%EE%80%80c/');
    const invalid = preview(page).locator('.efs-preview-invalid');
    await expect(invalid).toHaveAttribute('data-rule', 'bad-word');
    const pills = invalid.locator('bdi.efs-bad-word .efs-hidden-char');
    await expect(pills).toHaveCount(2);
    await expect(pills.first()).toHaveText('[U+202E]');
    await expect(pills.nth(1)).toHaveText('[U+E000]');
    // MF2 isolates the argument, so the name is matched by pattern.
    await expect(pills.first()).toHaveAttribute('aria-label', /^hidden character\W+U\+202E\W*$/);
    await expect(invalid.locator('bdi.efs-bad-word')).toHaveText('a[U+202E]b[U+E000]c');
    const said = (await invalid.locator('p').textContent()) ?? '';
    expect(said).not.toMatch(/[\u202E\uE000]/);
    expect(said.replace(/\s+/g, ' ').trim()).toBe(
      "This link names a tag with a word the network doesn't accept: a[U+202E]b[U+E000]c (a character a tag word can't hold)",
    );
    // Never a word page for a word the chain can't hold.
    await expect(page.locator('efs-files-word:not([hidden])')).toHaveCount(0);
    await quiet(page, chain);
    chain.step('a, U+202E, b, U+E000, c: refused (code 7), shown as U+ codes, in order');
    // Codex's two cases (09:41): a + after the same hidden code points keeps the word as the link
    // spelled it (code 3), so both show, each its own pill, in order; and U+202E alone folds to
    // nothing (code 1, empty).
    await go(page, '#/a%E2%80%AEb%E2%80%8Dc%2B/');
    await expect(invalid).toHaveAttribute('data-rule', 'bad-word');
    await expect(pills).toHaveCount(2);
    await expect(pills.first()).toHaveText('[U+202E]');
    await expect(pills.nth(1)).toHaveText('[U+200D]');
    await expect(invalid.locator('bdi.efs-bad-word')).toHaveText('a[U+202E]b[U+200D]c+');
    const plus = (await invalid.locator('p').textContent()) ?? '';
    expect(plus).not.toMatch(/[\u202E\u200D]/);
    expect(plus.replace(/\s+/g, ' ').trim()).toBe(
      "This link names a tag with a word the network doesn't accept: a[U+202E]b[U+200D]c+ (a symbol other than - _ or .)",
    );
    await go(page, '#/%E2%80%AE/');
    await expect(pills).toHaveCount(1);
    await expect(pills.first()).toHaveText('[U+202E]');
    const empty = (await invalid.locator('p').textContent()) ?? '';
    expect(empty).not.toMatch(/\u202E/);
    expect(empty.replace(/\s+/g, ' ').trim()).toBe(
      "This link names a tag with a word the network doesn't accept: [U+202E] (it's empty or too long)",
    );
    await expect(page.locator('efs-files-word:not([hidden])')).toHaveCount(0);
    await quiet(page, chain);
    chain.step('a, U+202E, b, U+200D, c, +: refused (code 3); U+202E alone: empty (code 1)');

    // The list release's word rules (sdk-v2 59bb9fb): a word's ASCII is only a–z, 0–9, - _ and .
    // (so c++ is refused), and a word can't end with a dot or start with a hyphen.
    for (const [path, shown, reason] of [
      ['c%2B%2B', 'c++', 'a symbol other than - _ or .'],
      ['inc.', 'inc.', 'it ends with a dot'],
      ['-x', '-x', 'it starts with a hyphen'],
    ] as const) {
      await go(page, `#/${path}/`);
      await expect(invalid.locator('bdi.efs-bad-word')).toHaveText(shown);
      const reasonSaid = (await invalid.locator('p').textContent()) ?? '';
      expect(reasonSaid.replace(/\s+/g, ' ').trim()).toBe(
        `This link names a tag with a word the network doesn't accept: ${shown} (${reason})`,
      );
    }
    await expect(page.locator('efs-files-word:not([hidden])')).toHaveCount(0);
    await quiet(page, chain);
    chain.step(
      'c++, inc. and -x: refused by the list release word rules, each reason named; nothing read',
    );

    await go(page, '#/vitalik.eth/');
    const word = page.locator('efs-files-word');
    await expect(word.locator('.efs-topic-not-address')).toContainText(
      /This is the tag\W+vitalik\.eth\W+, not an address\./,
    );
    await expect(word.locator('.efs-topic-mark')).toContainText('Tag');
    // A word nobody has used: proven absent (the reader's own proof), so "no tag uses it yet",
    // never "couldn't be confirmed" or a refusal.
    await expect(word.locator('.efs-topic-empty')).toContainText(
      /No tag uses the word\W+vitalik\.eth\W+yet\./,
    );
    await expect(word.locator('efs-outcome, .efs-word-invalid')).toHaveCount(0);
    await quiet(page, chain);
    chain.step('vitalik.eth: a tag, said not to be an address; nothing tagged');
  } finally {
    await chain.finish();
  }
});

test('the word fold loads on demand: an ASCII link never fetches it; a cold load of a non-ASCII tag link opens', async ({
  page,
}) => {
  const chain = await testChain('client-tags-fold', 'No tags.');
  try {
    // The fold's two lazy chunks (the SDK's fold and its data): fetched only for a non-ASCII word.
    const fold: string[] = [];
    page.on('request', (r) => {
      if (/\/(word-fold|fold-data)-[^/]*\.js$/.test(new URL(r.url()).pathname)) fold.push(r.url());
    });
    await open(page, chain, './#/cars/tesla/');
    await expect(topic(page).locator('.efs-topic-title')).toHaveText(
      /Everything tagged\W+\/cars\/tesla/,
    );
    await quiet(page, chain);
    expect(fold).toEqual([]);
    chain.step('cars/tesla/: an ASCII tag link opens with no fold chunk fetched');

    // A new document (not a hash change): the link is read before anything loaded the fold.
    await page.goto('about:blank');
    await page.goto('./#/École/notes/');
    await booted(page);
    await expect(topic(page).locator('.efs-topic-title')).toHaveText(
      /Everything tagged\W+\/école\/notes/,
    );
    await expect.poll(() => new URL(page.url()).hash).toBe('#/%C3%A9cole/notes/');
    expect(fold.length).toBeGreaterThan(0);
    await expect(preview(page).locator('.efs-preview-invalid')).toHaveCount(0);
    await quiet(page, chain);
    chain.step('École/notes/ cold: the fold loaded on demand, the tag opens, its link canonical');
  } finally {
    await chain.finish();
  }
});

test('a word page groups every place that uses the word, the plain tag first, never one mixed list', async ({
  page,
}) => {
  const chain = await testChain(
    'client-tags-word-page',
    'p.txt tagged /tesla, c.txt tagged /cars/tesla and k.txt tagged /companies/tesla, all by anvil #0.',
  );
  try {
    await taggedFile(chain, 0, 'p.txt', [['tesla']]);
    await taggedFile(chain, 0, 'c.txt', [['cars', 'tesla']]);
    await taggedFile(chain, 0, 'k.txt', [['companies', 'tesla']]);
    await open(page, chain, './#/tesla/');
    const word = page.locator('efs-files-word');
    await expect(word.locator('.efs-topic-title')).toHaveText(
      /Everything tagged with the word\W+tesla/,
    );
    const groups = word.locator('.efs-word-group');
    await expect(groups).toHaveCount(3);
    await expect(word.locator('.efs-word-count')).toHaveText(/3\W+places use it/);
    // The plain tag first; each place its own group, each with its own items.
    await expect(groups.first()).toHaveAttribute('data-root', 'yes');
    await expect(groups.first()).toContainText(/\/tesla\W+\(just the word\)/);
    for (const [path, file] of [
      ['/cars/tesla', 'c.txt'],
      ['/companies/tesla', 'k.txt'],
    ] as const) {
      const g = groups.filter({ hasText: path });
      await expect(g).toHaveCount(1);
      await expect(g.locator('.efs-topic-row')).toHaveCount(1);
      await expect(g.locator('.efs-topic-row .efs-entry-name')).toHaveText(file);
    }
    await expect(word.locator('.efs-topic-section')).toHaveCount(0);
    const axe = await new AxeBuilder({ page })
      .include('efs-files-word')
      .withTags(AXE_TAGS)
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    chain.step('tesla: three groups, the plain tag first, no mixed list');

    await settled(page);
    await press(groups.filter({ hasText: '/companies/tesla' }).locator('wa-button.efs-word-open'));
    // Its tag's list: the Tagged View, in the address.
    await expect.poll(() => new URL(page.url()).hash).toBe('#/companies/tesla/;tagged');
    await expect(section(page, 'lens')).toHaveCount(1);
    await chain.idle(500);
    chain.step('Open /companies/tesla: its own tag');
  } finally {
    await chain.finish();
  }
});

test("an address lists what's attached to it, the address first: its own rows unlabelled, everyone else's named", async ({
  page,
}) => {
  const chain = await testChain(
    'client-tags-home',
    "c.txt attached to anvil #5's address by #5; a.txt attached there by anvil #0.",
  );
  try {
    await taggedFile(chain, 5, 'c.txt', [{ home: true }]);
    const five = chain.ids.account5 as string;
    await chain.actAs?.(0, async ({ files, root, lens, writer, efs, save }) => {
      const tags = await import('@efs/sdk/tags');
      const made = (await save(
        await files.planCreateFile(efs, writer, {
          folder: root,
          name: 'a.txt',
          content: new TextEncoder().encode('a.txt\n'),
          lens,
        }),
      )) as { file: { subject: `0x${string}` } };
      await save(
        await tags.planTag(efs, writer, {
          topic: { kind: 'home', address: five as `0x${string}` },
          targets: [{ kind: 'file', subject: made.file.subject }],
        }),
      );
    });
    await open(page, chain, `./#/${five}`);
    await expect(topic(page).locator('.efs-topic-mark')).toContainText('Address');
    await expect(topic(page).locator('.efs-topic-title')).toHaveText(/Things tagged at\W+0x/);
    // Its own entries list above, like a folder's: nothing placed there yet.
    await expect(page.locator('efs-files-listing')).toContainText(
      'Nothing is placed at this address yet, in your view.',
    );
    await expect(topic(page).locator('wa-radio-group.efs-topic-scope')).toHaveCount(0);
    const rows = section(page, 'lens');
    await expect(rows).toHaveCount(2);
    await expect(rows.locator('.efs-topic-who').filter({ hasText: 'tagged by' })).toHaveCount(1);
    await expect(rows.locator('.efs-topic-who').filter({ hasText: /^$/ })).toHaveCount(1);
    const axe = await new AxeBuilder({ page })
      .include('efs-files-topic')
      .withTags(AXE_TAGS)
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    chain.step("The address: its own row unlabelled, #0's named");

    // Names under the address are looked up (openPath); nothing is named photos there.
    await settled(page);
    await go(page, `#/${five}/photos/cat.jpg`);
    await expect(preview(page).locator('.efs-preview-no-path')).toContainText(
      /Nothing named\W+photos\W+is on this path/,
    );
    expect(new URL(page.url()).hash).toContain('/photos/cat.jpg');
    await chain.idle(500);
    chain.step('Names under the address: photos is not there; it says which, and the path stays');
  } finally {
    await chain.finish();
  }
});

test("an address lists its own entries like a folder: yours first, the owner's unlabelled; names under it open by their own link", async ({
  page,
}) => {
  const chain = await testChain(
    'client-tags-home-entries',
    'anvil #5 places docs/ (with note.txt) and pet.txt at its own address; anvil #6 places its own pet.txt there too.',
  );
  try {
    await chain.actAs?.(5, async ({ files, lens, writer, efs, account, save }) => {
      const home = { kind: 'home' as const, address: account as `0x${string}` };
      const docs = (
        (await save(
          await files.planCreateFolder(efs, writer, { folder: home, name: 'docs', lens }),
        )) as { created: import('@efs/sdk/files').FolderRef }
      ).created;
      for (const [folder, name] of [
        [docs, 'note.txt'],
        [home, 'pet.txt'],
      ] as const) {
        await save(
          await files.planCreateFile(efs, writer, {
            folder,
            name,
            content: new TextEncoder().encode(`${name} by #5\n`),
            lens,
          }),
        );
      }
      return { account5: account };
    });
    const five = chain.ids.account5 as string;
    await chain.actAs?.(6, async ({ files, lens, writer, efs, save }) => {
      await save(
        await files.planCreateFile(efs, writer, {
          folder: { kind: 'home', address: five as `0x${string}` },
          name: 'pet.txt',
          content: new TextEncoder().encode('pet.txt by #6\n'),
          lens,
        }),
      );
    });
    await openRoot(page, chain);
    await go(page, `#/${five}`);
    // You first, then the address: your pet.txt ("yours"), its docs/ (unlabelled).
    await expect(row(page, 'docs')).toBeVisible();
    await expect(row(page, 'docs').locator('.efs-entry-whose')).toHaveCount(0);
    await expect(row(page, 'pet.txt').locator('.efs-entry-whose')).toHaveText('yours');
    // Writable once the address's key is read: Add here, Remove on your own pet.txt; no
    // Block on #5's docs/ (it isn't your address).
    await expect(page.locator('efs-files-listing wa-button.efs-add')).toBeVisible();
    await expect(row(page, 'pet.txt').locator('wa-button.efs-entry-remove')).toBeVisible();
    await expect(row(page, 'docs').locator('wa-button.efs-entry-block')).toHaveCount(0);
    chain.step("The address: its entries, yours first, the owner's unlabelled; yours to change");

    await settled(page);
    await press(row(page, 'docs').locator('button.efs-entry-open'));
    await expect(row(page, 'note.txt')).toBeVisible();
    const crumbs = page.locator('wa-breadcrumb wa-breadcrumb-item');
    await expect(crumbs).toHaveCount(2);
    await expect(crumbs.first()).toContainText(/0x/);
    await expect(crumbs.last()).toContainText('docs');
    chain.step('docs/ opens below the address: the bar starts at the address');

    await settled(page);
    await go(page, `#/${five}/docs/note.txt`);
    await expect(preview(page).locator('.efs-preview-text')).toContainText('note.txt by #5');
    await expect.poll(() => new URL(page.url()).hash).toMatch(/~efs\/o\/0x[0-9a-f]{64}$/);
    await chain.idle(500);
    chain.step('A name under the address opens the file by its own link');
  } finally {
    await chain.finish();
  }
});

const tagDialog = (page: Page) =>
  page.locator('efs-files-folder-save.efs-preview-tag-dialog wa-dialog');
/** The dialog's own count of plans this opening made (`data-plans`): a second would mean a re-plan. */
const plansOf = (page: Page, which: 'efs-preview-tag-dialog' | 'efs-topic-tag-dialog') =>
  page.locator(`efs-files-folder-save.${which}`);

test('Tag from the Preview: suggestions from the word, a new tag said new, the review names what it creates; then Remove my tag', async ({
  page,
}) => {
  const chain = await testChain(
    'client-tags-tagging',
    'note.txt at the root by anvil #6; c.txt tagged /cars/tesla by anvil #0.',
  );
  try {
    await fileAtRoot(chain, 6, 'note.txt', 'note\n');
    await taggedFile(chain, 0, 'c.txt', [['cars', 'tesla']]);
    await openRoot(page, chain);
    await press(row(page, 'note.txt').locator('.efs-entry-open'));
    await expect(preview(page).locator('.efs-preview-text')).toContainText('note');
    await showDetails(page);
    await press(preview(page).locator('wa-button.efs-preview-tag'));
    const d = tagDialog(page);
    await expect(d).toHaveAttribute('open', '');

    // Typing a word lists the places that use it, with their counts.
    await fillTagPath(d, 'tesla');
    // The plain /tesla first (registered with /cars/tesla's words, nothing filed there), then
    // /cars/tesla.
    const suggestion = d.locator('.efs-tag-suggestion');
    await expect(suggestion).toHaveCount(2);
    await expect(suggestion.first()).toContainText('/tesla');
    await expect(suggestion.first()).toContainText(/about\W+0\W+tagged things, from everyone/);
    await expect(suggestion.nth(1)).toContainText('/cars/tesla');
    await expect(suggestion.nth(1)).toContainText(/about\W+1\W+tagged thing, from everyone/);
    // A path nobody has used is said to be new before anything is signed.
    await fillTagPath(d, 'notes/todo');
    await expect(d.locator('.efs-tag-new')).toContainText(/Nobody has used\W+\/notes\/todo\W+yet/);
    // A typed word is folded as it will be saved, and the picker says so: Review stays on.
    await fillTagPath(d, 'Notes');
    await expect(d.locator('.efs-tag-folded')).toContainText(/Saved as\W+\/notes/);
    await expect(d.locator('wa-button.efs-tag-review')).not.toHaveAttribute('disabled');
    // Its suggestions read (for "notes", 300 ms after typing) finishes before the next word: the
    // recording always holds it. Without this wait, a slow run sent it and a fast one didn't
    // (a replay miss on Firefox in CI 45944700804).
    await settled(page);
    // A non-ASCII word: the fold's data loads on demand, then it folds (efs/fold/1, sdk-v2
    // fcf5779), and the picker says what it is saved as.
    await fillTagPath(d, 'Straße');
    await expect(d.locator('.efs-tag-folded')).toContainText(/Saved as\W+\/strasse/);
    await expect(d.locator('wa-button.efs-tag-review')).not.toHaveAttribute('disabled');
    await settled(page);
    // A word the grammar refuses is named, and Review stays off.
    await fillTagPath(d, 'c++');
    await expect(d.locator('.efs-tag-refused')).toContainText(/rule\W+3/);
    await expect(d.locator('wa-button.efs-tag-review')).toHaveAttribute('disabled', '');
    // A bidi override is removed by the fold (sdk-v2 eb9f626): a\u202Eb is saved as ab, and
    // what the picker says holds no override, so nothing in it is reordered.
    await fillTagPath(d, 'a\u202Eb');
    await expect(d.locator('.efs-tag-folded')).toContainText(/Saved as\W+\/ab\W*$/);
    expect((await d.locator('.efs-tag-folded').textContent()) ?? '').not.toMatch(/\u202E/);
    await expect(d.locator('.efs-tag-refused')).toHaveCount(0);
    await expect(d.locator('wa-button.efs-tag-review')).not.toHaveAttribute('disabled');
    await settled(page);
    // A private-use code point the fold keeps is refused by the grammar (code 7): one pill,
    // never applied, and Review stays off.
    await fillTagPath(d, 'a\u202Eb\uE000');
    await expect(d.locator('.efs-tag-refused')).toContainText(/rule\W+7/);
    await expect(d.locator('.efs-tag-refused .efs-hidden-char')).toHaveCount(1);
    await expect(d.locator('.efs-tag-refused .efs-hidden-char')).toHaveText('[U+E000]');
    expect((await d.locator('.efs-tag-refused').textContent()) ?? '').not.toMatch(/[\u202E\uE000]/);
    await expect(d.locator('wa-button.efs-tag-review')).toHaveAttribute('disabled', '');
    // École folds to école: saved as such (the tag text rule is ruled; nothing waits on it now).
    await fillTagPath(d, 'École');
    await expect(d.locator('.efs-tag-folded')).toContainText(/Saved as\W+\/école/);
    await expect(d.locator('.efs-tag-unstable')).toHaveCount(0);
    await settled(page);
    await dialogsAtRest(page);
    const axe = await new AxeBuilder({ page })
      .include('efs-files-folder-save.efs-preview-tag-dialog')
      .withTags(AXE_TAGS)
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    chain.step(
      'Tag note.txt: suggestions for tesla; notes/todo is new; Notes saved as notes; Straße refused; École waits for the ruling',
    );

    // "Not this" is a different act: its review says what it hides, and where it doesn't reach.
    await fillTagPath(d, 'notes/todo');
    // The picker's lookup of the typed word is done before Review (it is debounced): every run
    // reads the same, whatever its speed.
    await settled(page);
    await press(d.locator('wa-radio-group.efs-tag-stance wa-radio[value="deny"]'));
    await press(d.locator('wa-button.efs-tag-review'));
    await expect(d.locator('.efs-tag-says')).toContainText(/Say\W+0x.+is not\W+\/notes\/todo/);
    await expect(d.locator('.efs-tag-reach')).toContainText(/It says nothing about\W+\/notes\b/);
    await expect(d.locator('wa-button.efs-folder-send')).toHaveText('Not this');
    await press(d.locator('wa-button', { hasText: 'Cancel' }));
    await expect(d).not.toHaveAttribute('open');
    chain.step('Not this: its review states its reach; Cancel sends nothing');

    await press(preview(page).locator('wa-button.efs-preview-tag'));
    await fillTagPath(d, 'notes/todo');
    await settled(page);
    await press(d.locator('wa-button.efs-tag-review'));
    await expect(d.locator('.efs-tag-says')).toContainText(/Tag\W+0x.+\/notes\/todo/);
    await expect(d.locator('.efs-tag-creates')).toContainText(
      /Creates\W+2\W+new tags:\W+\/notes, \/notes\/todo/,
    );
    await expect(d.locator('.efs-tag-public')).toContainText('Tags are public and permanent');
    // A first save at a shared path also writes a folder mark per new level (sdk-v2 eb9f626): the
    // review says how many and where, and that they are not tags (placement-review.ts).
    const marks = d.locator('.efs-review-placement');
    await expect(marks).toHaveCount(1);
    await expect(marks).toHaveAttribute('data-note', 'review.marks');
    await expect(marks).toContainText(
      /^\W*Also writes 2 folder marks, .*:\W+\/notes, \/notes\/todo\W+Marks are not tags\.\W*$/,
    );
    await press(d.locator('wa-button.efs-folder-send'));
    await expect(d).not.toHaveAttribute('open');
    await expect(save(page, 'confirming').or(save(page, 'saved'))).toHaveCount(1, {
      timeout: 20_000,
    });
    // One plan for this opening: nothing planned it again after Send.
    await expect(plansOf(page, 'efs-preview-tag-dialog')).toHaveAttribute('data-plans', '1');
    chain.step('Review: creates /notes and /notes/todo, public and permanent; Send');

    // The tag lists it as yours; Remove my tag takes it back.
    await go(page, '#/notes/todo/');
    await showTagged(page);
    const mine = section(page, 'lens');
    await expect(mine).toHaveCount(1);
    await expect(mine).toContainText('tagged by you');
    await expect(mine.locator('.efs-entry-name')).toHaveText('note.txt');
    await settled(page);
    await press(mine.locator('wa-button.efs-topic-untag'));
    const untag = page.locator('efs-files-folder-save.efs-topic-tag-dialog wa-dialog');
    await expect(untag.locator('.efs-tag-untag')).toContainText('Your tag goes');
    await expect(untag.locator('wa-button.efs-folder-send')).toHaveText('Remove my tag');
    await press(untag.locator('wa-button.efs-folder-send'));
    await expect(untag).not.toHaveAttribute('open');
    await expect(topic(page).locator('.efs-topic-empty')).toBeVisible({ timeout: 20_000 });
    await chain.idle(500);
    // Still one plan each, after everything settled: neither dialog planned again late.
    await expect(plansOf(page, 'efs-topic-tag-dialog')).toHaveAttribute('data-plans', '1');
    if ((await plansOf(page, 'efs-preview-tag-dialog').count()) > 0) {
      await expect(plansOf(page, 'efs-preview-tag-dialog')).toHaveAttribute('data-plans', '1');
    }
    chain.step('notes/todo lists it as yours; Remove my tag; the list reads again, empty');
  } finally {
    await chain.finish();
  }
});

test("a tag saved in another tab shows in the file's open Tags once this tab is visible again", async ({
  page,
}) => {
  const chain = await testChain(
    'client-tags-other-tab',
    'note.txt at the root by anvil #6, opened with its Tags open (none yet). Then #6 tags it /later from Node, standing in for another tab, and this tab becomes visible again: its Tags read again and list /later.',
  );
  try {
    await fileAtRoot(chain, 6, 'note.txt', 'note\n');
    await openRoot(page, chain);
    await press(row(page, 'note.txt').locator('.efs-entry-open'));
    await expect(preview(page).locator('.efs-preview-text')).toContainText('note');
    await showDetails(page);
    const fileTags = preview(page).locator('efs-files-file-tags');
    await press(fileTags.locator('[slot="summary"]'));
    await expect(fileTags.locator('.efs-file-tags-empty')).toBeVisible();
    await settled(page);
    chain.step("note.txt's Tags, open: none yet");

    // Another tab (here: Node, as the same account) tags the file.
    await chain.actAs?.(6, async ({ efs, writer, save: done }) => {
      const tags = await import('@efs/sdk/tags');
      await done(
        await tags.planTag(efs, writer, {
          topic: ['later'],
          targets: [{ kind: 'file', subject: chain.ids['note.txt@6'] as `0x${string}` }],
        }),
      );
    });
    // Coming back to this tab: it reads its open tag lists again.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(fileTags.locator('.efs-file-tag', { hasText: '/later' })).toHaveCount(1);
    await quiet(page, chain);
    chain.step('Tagged /later elsewhere; this tab visible again: its Tags list /later, no reload');
  } finally {
    await chain.finish();
  }
});

test('a typed spelling is kept and shown (typed names): the review says so, the chip and the tag show Music with its words beside, a rewrite says from what', async ({
  page,
}) => {
  const chain = await testChain(
    'client-tags-typed',
    'song.txt at the root by anvil #6 (the wallet), tagged Music/Jazz from the Preview: the save keeps the typed spelling. Then a rewrite (MUSIC/rock) is reviewed and cancelled.',
  );
  try {
    await fileAtRoot(chain, 6, 'song.txt', 'song\n');
    await openRoot(page, chain);
    await press(row(page, 'song.txt').locator('.efs-entry-open'));
    await expect(preview(page).locator('.efs-preview-text')).toContainText('song');
    await showDetails(page);
    await press(preview(page).locator('wa-button.efs-preview-tag'));
    const d = tagDialog(page);
    await expect(d).toHaveAttribute('open', '');
    await fillTagPath(d, 'Music/Jazz');
    await settled(page);
    await press(d.locator('wa-button.efs-tag-review'));
    // The review keeps each spelling (the effect's own words) and says how the word will show.
    const keep = d.locator('.efs-tag-typed-keep');
    await expect(keep).toHaveCount(2);
    await expect(keep.first()).toContainText(/Keep “\W*Music\W*” as typed/);
    await expect(keep.nth(1)).toContainText(/Keep “\W*Jazz\W*” as typed/);
    await expect(d.locator('.efs-tag-shown-as').first()).toContainText(
      /Saved as\W+music\W+shown as\W+Music/,
    );
    await expect(d.locator('.efs-tag-typed-replaces')).toHaveCount(0);
    await press(d.locator('wa-button.efs-folder-send'));
    await expect(d).not.toHaveAttribute('open');
    await expect(save(page, 'confirming').or(save(page, 'saved'))).toHaveCount(1, {
      timeout: 20_000,
    });
    chain.step('Music/Jazz: the review keeps "Music" and "Jazz" as typed; Send');

    // The file's tag chip shows the shown name, the stored words beside it.
    const fileTags = preview(page).locator('efs-files-file-tags');
    await press(fileTags.locator('[slot="summary"]'));
    const chip = fileTags.locator('.efs-file-tag');
    await expect(chip).toHaveCount(1, { timeout: 30_000 });
    await expect(chip.locator('.efs-entry-name')).toHaveText('/Music/Jazz');
    await expect(chip.locator('.efs-tag-words')).toHaveText('/music/jazz');
    await settled(page);
    chain.step('Tags: /Music/Jazz, its words /music/jazz beside it');

    // The tag's page: its title by the shown names; the link stays the words.
    await go(page, '#/music/jazz/');
    await expect(topic(page).locator('.efs-topic-title')).toContainText(/\/Music\/Jazz/);
    await expect(topic(page).locator('.efs-topic-words')).toContainText('/music/jazz');
    await expect.poll(() => new URL(page.url()).hash).toBe('#/music/jazz/');
    await settled(page);
    chain.step('#/music/jazz/: titled /Music/Jazz, the words beside it');

    // A rewrite of your spelling says so before saving, from what to what. Cancelled.
    await go(page, '#/');
    await press(row(page, 'song.txt').locator('.efs-entry-open'));
    await expect(preview(page).locator('.efs-preview-text')).toContainText('song');
    await showDetails(page);
    await press(preview(page).locator('wa-button.efs-preview-tag'));
    await expect(d).toHaveAttribute('open', '');
    await fillTagPath(d, 'MUSIC/rock');
    await settled(page);
    await press(d.locator('wa-button.efs-tag-review'));
    await expect(d.locator('.efs-tag-typed-replaces')).toContainText(
      /This changes how\W+music\W+shows on all your tags, from “\W*Music\W*” to “\W*MUSIC\W*”/,
    );
    // rock typed as stored: nothing kept, nothing said for it.
    await expect(d.locator('.efs-tag-typed-keep')).toHaveCount(1);
    await press(d.locator('wa-button', { hasText: 'Cancel' }));
    await expect(d).not.toHaveAttribute('open');
    await quiet(page, chain);
    chain.step('MUSIC/rock: the review says music changes from Music to MUSIC; Cancel');
  } finally {
    await chain.finish();
  }
});

test('Name this tag: your name in your language, said public in the review; the title shows it; then remove it', async ({
  page,
}) => {
  const chain = await testChain(
    'client-tags-name',
    'c.txt tagged /photos/sunsets by anvil #0; anvil #6 (the wallet) names the tag, then removes its name.',
  );
  const naming = page.locator('efs-files-folder-save.efs-topic-tag-dialog wa-dialog');
  const title = topic(page).locator('.efs-topic-title');
  try {
    await taggedFile(chain, 0, 'c.txt', [['photos', 'sunsets']]);
    await openRoot(page, chain);
    await go(page, '#/photos/sunsets/');
    await showTagged(page);
    await expect(section(page, 'lens')).toHaveCount(1);
    await settled(page);
    await expect(title).toContainText('/photos/sunsets');
    // Connected, with no name of yours yet: the button alone.
    await expect(topic(page).locator('.efs-topic-mine')).toHaveCount(0);
    await press(topic(page).locator('wa-button.efs-topic-name'));
    await expect(naming).toHaveAttribute('open', '');
    await expect(naming.locator('wa-input.efs-label-text')).toHaveAttribute(
      'label',
      /Your name for\W+\/photos\/sunsets\W+in\W+English/,
    );
    await expect(naming.locator('wa-button.efs-label-remove')).toHaveCount(0);
    // A literal "[U+202E]" in a label is text, never a hidden character: no pill.
    await naming.locator('wa-input.efs-label-text input').fill('Sunset photos [U+202E]');
    await press(naming.locator('wa-button.efs-label-review'));
    await expect(naming.locator('.efs-label-says')).toContainText(
      /Name\W+\/photos\/sunsets\W+“\W*Sunset photos \[U\+202E\]\W*”\W+in\W+English/,
    );
    await expect(naming.locator('.efs-label-public')).toContainText(
      'Names are public and permanent',
    );
    await expect(naming.locator('wa-button.efs-folder-send')).toHaveText('Save the name');
    chain.step('Name this tag: "Sunset photos" in English; the review says names are public');

    await press(naming.locator('wa-button.efs-folder-send'));
    await expect(naming).not.toHaveAttribute('open');
    await expect(title).toContainText('/photos/Sunset photos [U+202E]', { timeout: 20_000 });
    await expect(title.locator('.efs-hidden-char')).toHaveCount(0);
    await expect(topic(page).locator('.efs-topic-words')).toContainText('/photos/sunsets');
    await expect(topic(page).locator('.efs-topic-mine')).toContainText(
      /You call it\W+Sunset photos \[U\+202E\]\W+in\W+English/,
    );
    await settled(page);
    await expect(plansOf(page, 'efs-topic-tag-dialog')).toHaveAttribute('data-plans', '1');
    chain.step('Send: the title shows your name; the words stay below it');

    // Again: your name is offered to change, unchanged it can't be reviewed; Remove my name.
    await press(topic(page).locator('wa-button.efs-topic-name'));
    await expect(naming.locator('wa-input.efs-label-text')).toHaveJSProperty(
      'value',
      'Sunset photos [U+202E]',
    );
    await expect(naming.locator('wa-button.efs-label-review')).toHaveAttribute('disabled', '');
    await press(naming.locator('wa-button.efs-label-remove'));
    await expect(naming.locator('.efs-label-says')).toContainText(
      /Your name for\W+\/photos\/sunsets\W+in\W+English\W+goes/,
    );
    await expect(naming.locator('wa-button.efs-folder-send')).toHaveText('Remove my name');
    await press(naming.locator('wa-button.efs-folder-send'));
    await expect(naming).not.toHaveAttribute('open');
    await expect(topic(page).locator('.efs-topic-mine')).toHaveCount(0, { timeout: 20_000 });
    await expect(title).toContainText('/photos/sunsets');
    await settled(page);
    await chain.idle(500);
    chain.step('Remove my name: one send; the title is the words again');
  } finally {
    await chain.finish();
  }
});

/**
 * Whether anything in the Entries pane runs past the right edge: the page scrolling sideways, or
 * an element (a long path, an address) wider than the screen inside a pane that clips it.
 */
const sideways = (page: Page) =>
  page.evaluate(() => {
    const scroll = Math.max(0, document.documentElement.scrollWidth - innerWidth);
    const past = [
      ...document.querySelectorAll(
        'efs-files-topic *, efs-files-word *, efs-files-listing *, efs-files-file-versions *',
      ),
    ]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.right > innerWidth + 0.5;
      })
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}${el.className ? `.${el.className}` : ''}`);
    return { scroll, past };
  });

test('320 px: a tag, a word page, an address view and a file with Versions open fit with no sideways scroll', async ({
  page,
}) => {
  const chain = await testChain(
    'client-views-320',
    'c.txt tagged /photos/sunsets and /sunsets by anvil #0; note.txt at anvil #0’s address; the seeded readme.txt gets a version of its own from anvil #2.',
  );
  try {
    await taggedFile(chain, 0, 'c.txt', [['photos', 'sunsets'], ['sunsets']]);
    await chain.editAs?.(2, 'Version by #2.\n');
    await chain.actAs?.(0, async ({ files, lens, writer, efs, account, save }) => {
      await save(
        await files.planCreateFile(efs, writer, {
          folder: { kind: 'home', address: account as `0x${string}` },
          name: 'a-rather-long-note-name-for-a-narrow-screen.txt',
          content: new TextEncoder().encode('note\n'),
          lens,
        }),
      );
      return { account0: account };
    });
    const zero = chain.ids.account0 as string;
    await page.setViewportSize({ width: 320, height: 640 });

    await open(page, chain, './#/photos/sunsets/');
    await press(page.getByRole('tab', { name: 'Data' }));
    await showTagged(page);
    await expect(section(page, 'public').or(section(page, 'lens'))).toHaveCount(1);
    await settled(page);
    expect(await sideways(page)).toEqual({ scroll: 0, past: [] });
    chain.step('The tag /photos/sunsets at 320 px: nothing runs past the edge');

    await go(page, '#/sunsets/');
    await expect(page.locator('efs-files-word .efs-word-group').first()).toBeVisible();
    await settled(page);
    expect(await sideways(page)).toEqual({ scroll: 0, past: [] });
    chain.step('The word page sunsets at 320 px');

    await go(page, `#/${zero}`);
    await expect(row(page, 'a-rather-long-note-name-for-a-narrow-screen.txt')).toBeVisible();
    await settled(page);
    await chain.idle(500);
    expect(await sideways(page)).toEqual({ scroll: 0, past: [] });
    chain.step("anvil #0's address at 320 px: its full address and a long name fit");

    // Versions (PM, 2026-11-26): each row's label, marks and button fit at 320 px.
    await go(page, `#/${objectLink(chain.ids.file as string)}`);
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(SEEDED);
    await showDetails(page);
    await press(preview(page).locator('efs-files-file-versions [slot="summary"]'));
    await expect(preview(page).locator('efs-files-file-versions li.efs-version')).toHaveCount(2);
    await settled(page);
    await chain.idle(500);
    expect(await sideways(page)).toEqual({ scroll: 0, past: [] });
    chain.step('readme.txt at 320 px with Versions open: its rows, marks and buttons fit');
  } finally {
    await chain.finish();
  }
});

test('Synonyms: "Same as…" lists the other tag as yours (a link, never merged), "Under…", the word level, then Remove yours', async ({
  page,
}) => {
  const chain = await testChain(
    'client-tags-same',
    'c.txt tagged /cars/tesla by anvil #0, who also says the word tesla is the same as tsla; anvil #6 (the wallet) joins /cars/tesla to /auto/tesla, puts it under /vehicles, then removes both.',
  );
  const d = page.locator('efs-files-folder-save.efs-topic-tag-dialog wa-dialog');
  const synonyms = topic(page).locator('[data-section="synonyms"]');
  try {
    await taggedFile(chain, 0, 'c.txt', [['cars', 'tesla']]);
    await chain.actAs?.(0, async ({ efs, writer, save }) => {
      const tags = await import('@efs/sdk/tags');
      await save(await tags.planSame(efs, writer, { topic: ['tesla'], other: ['tsla'] }));
    });
    await openRoot(page, chain);
    // Connecting re-reads the root's folders with your marks (subfolders.ts): let that read run
    // before leaving, or the recording has it or not by timing, and a replay that makes it fails.
    await chain.idle();
    await go(page, '#/cars/tesla/');
    await showTagged(page);
    await expect(section(page, 'lens')).toHaveCount(1);
    await settled(page);
    // The word level, from the default view's author: tesla is the same as tsla, a link of its own.
    await expect(synonyms).toContainText('Same word elsewhere');
    await expect(synonyms).toContainText(/Tags with the word\W+tesla\W+are the same as tags with/);
    await expect(synonyms.locator('.efs-synonym')).toHaveCount(1);
    await expect(synonyms.locator('.efs-synonym')).toContainText(
      /tsla[\s\S]*said by\W+Satoshi Nakamoto · 0xf39F/,
    );
    await expect(synonyms).not.toContainText('Also called');
    await expect(synonyms.locator('.efs-synonyms-more')).toHaveCount(0);
    chain.step('/cars/tesla: the word tesla is the same as tsla (said by #0); nothing else');

    await press(topic(page).locator('wa-button.efs-topic-same'));
    await expect(d).toHaveAttribute('open', '');
    await expect(tagPathField(d)).toHaveAttribute(
      'label',
      /The tag\W+\/cars\/tesla\W+is the same as/,
    );
    await expect(d.locator('.efs-tag-stance')).toHaveCount(0);
    await fillTagPath(d, 'cars/tesla');
    await expect(d.locator('.efs-folder-name-error')).toContainText("can't be joined to itself");
    await expect(d.locator('wa-button.efs-join-review')).toHaveAttribute('disabled', '');
    await fillTagPath(d, 'auto/tesla');
    await settled(page);
    await press(d.locator('wa-button.efs-join-review'));
    await expect(d.locator('.efs-label-says')).toContainText(
      /\/cars\/tesla\W+is the same as\W+\/auto\/tesla/,
    );
    await expect(d.locator('.efs-label-public')).toContainText(
      'others decide whether to follow you',
    );
    await expect(d.locator('wa-button.efs-folder-send')).toHaveText("Say they're the same");
    await press(d.locator('wa-button.efs-folder-send'));
    await expect(d).not.toHaveAttribute('open');
    const also = synonyms.locator('.efs-synonym', { hasText: '/auto/tesla' });
    await expect(also).toContainText('said by you', { timeout: 20_000 });
    await expect(synonyms).toContainText('Also called');
    await settled(page);
    await expect(plansOf(page, 'efs-topic-tag-dialog')).toHaveAttribute('data-plans', '1');
    chain.step('Same as /auto/tesla: the review says others decide; it lists as yours');

    await press(topic(page).locator('wa-button.efs-topic-under'));
    await fillTagPath(d, 'vehicles');
    await settled(page);
    await press(d.locator('wa-button.efs-join-review'));
    await expect(d.locator('.efs-label-says')).toContainText(
      /\/cars\/tesla\W+is under\W+\/vehicles/,
    );
    await expect(d.locator('wa-button.efs-folder-send')).toHaveText("Say it's under");
    await press(d.locator('wa-button.efs-folder-send'));
    await expect(d).not.toHaveAttribute('open');
    const under = topic(page).locator(
      '[data-section="broader"] [data-group="under"] .efs-synonym',
      {
        hasText: '/vehicles',
      },
    );
    await expect(under).toContainText('said by you', { timeout: 20_000 });
    await settled(page);
    chain.step('Under /vehicles: one send; "This tag is under" lists it as yours');

    await press(also.locator('wa-button.efs-synonym-remove'));
    await expect(d.locator('.efs-label-says')).toContainText(
      /Your\W+\/cars\/tesla\W+is the same as\W+\/auto\/tesla\W+goes/,
    );
    await expect(d.locator('wa-button.efs-folder-send')).toHaveText('Remove mine');
    await press(d.locator('wa-button.efs-folder-send'));
    await expect(d).not.toHaveAttribute('open');
    await expect(also).toHaveCount(0, { timeout: 20_000 });
    await settled(page);
    chain.step('Remove yours: one send; /auto/tesla is no longer listed');

    await press(under.locator('wa-button.efs-synonym-remove'));
    await expect(d.locator('.efs-label-says')).toContainText(
      /Your\W+\/cars\/tesla\W+is under\W+\/vehicles\W+goes/,
    );
    await press(d.locator('wa-button.efs-folder-send'));
    await expect(d).not.toHaveAttribute('open');
    await expect(under).toHaveCount(0, { timeout: 20_000 });
    await settled(page);
    await chain.idle(500);
    chain.step('Remove your "under": one send; /vehicles is no longer listed');
  } finally {
    await chain.finish();
  }
});

test('Kind filter on a tag and its word page: Files, Folders, Addresses and Other, each said with what it left out', async ({
  page,
}) => {
  const chain = await testChain(
    'client-tags-kinds',
    'At /cars/models, anvil #0 tags c.txt (a file), pics/ (a folder) and anvil #5 (an address).',
  );
  // The tag's own Kind filter (a path with entries has its listing's too, above it).
  const kind = (value: string, within = topic(page)) =>
    within.locator(`wa-option[value="${value}"]`);
  const names = () => topic(page).locator('.efs-topic-row .efs-entry-name').allTextContents();
  try {
    await chain.actAs?.(5, async ({ account }) => ({ account5: account }));
    const five = chain.ids.account5 as `0x${string}`;
    await chain.actAs?.(0, async ({ files, root, lens, writer, efs, save }) => {
      const tags = await import('@efs/sdk/tags');
      const file = (
        (await save(
          await files.planCreateFile(efs, writer, {
            folder: root,
            name: 'c.txt',
            content: new TextEncoder().encode('c\n'),
            lens,
          }),
        )) as { file: { subject: `0x${string}` } }
      ).file;
      const pics = (
        (await save(
          await files.planCreateFolder(efs, writer, { folder: root, name: 'pics', lens }),
        )) as { created: import('@efs/sdk/files').FolderRef }
      ).created;
      await save(
        await tags.planTag(efs, writer, {
          topic: ['cars', 'models'],
          targets: [
            { kind: 'file', subject: file.subject },
            pics,
            { kind: 'address', address: five },
          ],
        }),
      );
    });
    await open(page, chain, './#/cars/models/');
    await showTagged(page);
    await expect(topic(page).locator('.efs-topic-row')).toHaveCount(3);
    await settled(page);
    chain.step('/cars/models: a file, a folder and an address, all shown');

    await choose(topic(page).locator('wa-select.efs-topic-kind'), kind('file'));
    await expect(topic(page).locator('.efs-topic-row')).toHaveCount(1);
    await expect(topic(page).locator('.efs-topic-filtered')).toContainText(
      /2\W+other entries hidden by the filter/,
    );
    await settled(page);
    chain.step('Files: only the file; the other two are said as hidden by the filter');

    await choose(topic(page).locator('wa-select.efs-topic-kind'), kind('address'));
    await expect(topic(page).locator('.efs-topic-row')).toHaveCount(1);
    expect(await names()).toEqual([expect.stringMatching(/^0x/)]);
    await settled(page);
    chain.step('Addresses: only the address, its own choice');

    await choose(topic(page).locator('wa-select.efs-topic-kind'), kind('other'));
    await expect(topic(page).locator('.efs-topic-filtered')).toContainText(
      /3\W+other entries hidden by the filter/,
    );
    await expect(topic(page).locator('.efs-topic-row')).toHaveCount(0);
    // Things were left out: never "Nothing is tagged here".
    await expect(topic(page).locator('.efs-topic-empty')).toHaveCount(0);
    await settled(page);
    chain.step('Other: nothing of another app here; said as filtered, never as "nothing tagged"');

    // The word page's groups take the same filter.
    await go(page, '#/models/');
    const group = page.locator('efs-files-word .efs-word-group', { hasText: '/cars/models' });
    await expect(group.locator('.efs-entry')).toHaveCount(3);
    await settled(page);
    await choose(
      page.locator('efs-files-word wa-select.efs-topic-kind'),
      kind('folder', page.locator('efs-files-word')),
    );
    await expect(group.locator('.efs-entry')).toHaveCount(1);
    await expect(group.locator('.efs-entry')).toContainText('pics');
    await settled(page);
    await chain.idle(500);
    chain.step('The word page models: its /cars/models group, filtered to Folders, shows pics');
  } finally {
    await chain.finish();
  }
});

test('Include tags that mean the same: off by default; on, rows from related tags say which, a "not this" here wins, and Unfiltered stays its own', async ({
  page,
}) => {
  const chain = await testChain(
    'client-tags-merged',
    'anvil #0 (the default view): a.txt at /cars/tesla; b.txt and stray.txt at /autos/tesla, said the same as /cars/tesla, with "not this" for stray.txt at /cars/tesla; c.txt at /cars/tsla, with the word tesla the same as tsla.',
  );
  const rows = () => topic(page).locator('.efs-topic-row');
  const rowFor = (name: string) =>
    topic(page).locator('.efs-topic-row', {
      has: page.locator('.efs-entry-name', { hasText: name }),
    });
  try {
    await chain.actAs?.(0, async ({ files, root, lens, writer, efs, save }) => {
      const tags = await import('@efs/sdk/tags');
      const file = async (name: string) =>
        (
          (await save(
            await files.planCreateFile(efs, writer, {
              folder: root,
              name,
              content: new TextEncoder().encode(`${name}\n`),
              lens,
            }),
          )) as { file: { subject: `0x${string}` } }
        ).file;
      const as = (f: { subject: `0x${string}` }) => ({ kind: 'file', subject: f.subject }) as const;
      const a = await file('a.txt');
      const b = await file('b.txt');
      const c = await file('c.txt');
      const stray = await file('stray.txt');
      await save(await tags.planTag(efs, writer, { topic: ['cars', 'tesla'], targets: [as(a)] }));
      await save(
        await tags.planTag(efs, writer, { topic: ['autos', 'tesla'], targets: [as(b), as(stray)] }),
      );
      await save(await tags.planTag(efs, writer, { topic: ['cars', 'tsla'], targets: [as(c)] }));
      await save(
        await tags.planSame(efs, writer, { topic: ['autos', 'tesla'], other: ['cars', 'tesla'] }),
      );
      await save(await tags.planSame(efs, writer, { topic: ['tesla'], other: ['tsla'] }));
      await save(
        await tags.planDeny(efs, writer, { topic: ['cars', 'tesla'], targets: [as(stray)] }),
      );
    });
    await open(page, chain, './#/cars/tesla/');
    await showTagged(page);
    await expect(rows()).toHaveCount(1);
    await expect(rowFor('a.txt')).toHaveCount(1);
    await expect(topic(page).locator('wa-switch.efs-topic-merged')).not.toHaveAttribute('checked');
    await settled(page);
    chain.step("/cars/tesla, off by default: the tag's own list (a.txt)");

    await press(topic(page).locator('wa-switch.efs-topic-merged'));
    await expect(rowFor('b.txt')).toHaveCount(1, { timeout: 20_000 });
    await expect(rowFor('c.txt')).toHaveCount(1);
    await expect(rowFor('a.txt').locator('.efs-topic-via')).toHaveCount(0);
    await expect(rowFor('b.txt').locator('.efs-topic-via')).toContainText(
      /same as\W+\/autos\/tesla/,
    );
    await expect(rowFor('c.txt').locator('.efs-topic-via')).toContainText(/same word:\W+tsla/);
    // A "not this" at the page asked for wins over the related tag's yes.
    await expect(rowFor('stray.txt')).toHaveCount(0);
    await expect(topic(page).locator('.efs-topic-merged-missing')).toHaveCount(0);
    await settled(page);
    chain.step(
      'On: b.txt (same as /autos/tesla) and c.txt (same word: tsla) join; stray.txt stays out',
    );

    await press(radio(page, 'view', 'raw'));
    await expect(topic(page).locator('wa-switch.efs-topic-merged')).toHaveAttribute('disabled');
    await expect(topic(page).locator('.efs-topic-merged-raw')).toContainText(
      "Unfiltered shows this tag's own list only.",
    );
    await expect(rowFor('b.txt')).toHaveCount(0);
    await settled(page);
    await chain.idle(500);
    chain.step("Unfiltered: no merge (no Lens, so no synonyms); the tag's own list");
  } finally {
    await chain.finish();
  }
});
