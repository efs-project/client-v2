// Folder listings (folder operations, reads): the realm's shared root lists its folder, folders open
// from rows and stay in this tab's memory, files open by their permanent link, and nothing reads as
// empty unless the SDK proved it. Anvil account #0 (the root's owner and the default Lens) creates
// `notes/` with `todo.txt`, and #6 (the test wallet) creates `mine/`, from Node (live and record);
// the replay carries the result. The fixture seed's files sit at the root (efs-fixture-seed/6);
// a test that needs docs/ makes it (withDocs).

import { existsSync, mkdirSync } from 'node:fs';
import { AxeBuilder } from '@axe-core/playwright';
import { link, suggestLens } from '@efs/sdk/links';
import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect, objectLink, preview } from './edit-support.ts';
import { fixtureAtRoot, frontTab, itemName, treeAsColumn, withDocs } from './folder-support.ts';
import { pick, press } from './press.ts';
import {
  booted,
  dialogsAtRest,
  rpcDown,
  serveConfig,
  serveDeployment,
  TEST_CONFIG,
} from './support.ts';

/**
 * The name lookup's check that a parent path exists: the SDK's folder page read asking for one row
 * (`limit: 1`, where a listing asks for 50), as its calldata spells it. Only that read carries it.
 */
const word = (n: number) => n.toString(16).padStart(64, '0');
const PARENT_READ = `${word(0x200)}${word(1)}${word(0xf4240)}`;

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
/** A site's home at a shared path, as `pnpm demo:humanode` configures it. */
const HOME = '#/humanode/';
/** The root's totals in the narrow tests (notes/ and the fixture seed's files), home or not. */
const ROOT_COUNTS = /^\W*1 folder\W+and\W+4 files\W*\.$/;
/** EFS_HOME_SHOTS=<dir>: the root's Overview with the site's home line, at 320 and 1440 px, goes there. */
const HOME_SHOTS = process.env.EFS_HOME_SHOTS;

/** Every request the page makes to the test chain's RPC, as it is made. */
function countRpc(page: Page): string[] {
  const calls: string[] = [];
  page.on('request', (r) => {
    if (/^(https:\/\/rpc\.example\.net|http:\/\/127\.0\.0\.1:8545)\//.test(r.url()))
      calls.push(r.url());
  });
  return calls;
}

const entries = (page: Page) => page.locator('efs-files-listing');
const row = (page: Page, name: string) =>
  entries(page).locator('.efs-entry', { has: page.locator('.efs-entry-name', { hasText: name }) });
const crumbs = (page: Page) => page.locator('wa-breadcrumb wa-breadcrumb-item');

/** `notes/todo.txt` under the realm's root, created by anvil #0 (live and record). */
/**
 * notes/ (with todo.txt) by anvil #0 and mine/ by #6, at the shared root (`#/`), or with
 * `seeded`, in the deployment's seeded Directory: a folder object a path link can start from.
 */
async function withNotes(chain: TestChain, at: 'root' | 'seeded' = 'root'): Promise<void> {
  await chain.actAs?.(0, async ({ files, root, seeded, lens, writer, efs, save }) => {
    const made = (await save(
      await files.planCreateFolder(efs, writer, {
        folder: at === 'seeded' ? seeded : root,
        name: 'notes',
        lens,
      }),
    )) as { created: import('@efs/sdk/files').FolderRef };
    await save(
      await files.planCreateFile(efs, writer, {
        folder: made.created,
        name: 'todo.txt',
        content: new TextEncoder().encode('buy milk\n'),
        lens,
      }),
    );
    return { notes: made.created.directory as string };
  });
  // The test wallet's account (anvil #6), which isn't in the default Lens.
  await chain.actAs?.(6, async ({ files, root, seeded, lens, writer, efs, save }) => {
    await save(
      await files.planCreateFolder(efs, writer, {
        folder: at === 'seeded' ? seeded : root,
        name: 'mine',
        lens,
      }),
    );
  });
  chain.step(
    at === 'seeded'
      ? 'anvil #0 creates notes/ and notes/todo.txt in the seeded Directory; #6 creates mine/'
      : 'anvil #0 creates notes/ and notes/todo.txt under the realm root; #6 creates mine/',
  );
}

/**
 * Side by side at 1440 and 1280 px (PM, 2026-12-08: at 1280 the Preview read one word per line and
 * names broke mid-word, "README.m / d"): every name in Entries on one line, ending in an ellipsis
 * if it must, its whole text its title; the Preview not shown at all while nothing is previewed
 * (James, 2026-12-10); nothing scrolls sideways. The folders here have no README and no poll, so
 * the Overview, Files and the Preview fit at their ideals at both widths (apps/files/pane-fits.ts,
 * shell/pane-widths.ts rule 1): Files at least its ideal (21 rem) and the Preview at least its own
 * (20 rem), each in a pane of its own. Ends at 1280 px, the suite's width.
 */
async function sideBySide(page: Page, previewing: boolean): Promise<void> {
  for (const width of [1440, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    await expect(page.locator('efs-pane-host wa-split-panel').first()).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const pane = document.querySelector('efs-pane-host .efs-pane[data-view="preview"]');
          return pane !== null;
        }),
      )
      .toBe(previewing);
    const m = await page.evaluate(() => {
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
      const width = (view: string) =>
        (document
          .querySelector(`efs-pane-host .efs-pane[data-view="${view}"]`)
          ?.getBoundingClientRect().width ?? 0) / rem;
      const names = [...document.querySelectorAll('efs-files-listing .efs-entry-name')].map((n) => {
        const style = getComputedStyle(n);
        return {
          name: n.textContent?.trim(),
          oneLine: n.getBoundingClientRect().height < 2 * Number.parseFloat(style.fontSize),
          ellipsis: style.whiteSpace === 'nowrap' && style.textOverflow === 'ellipsis',
          title: n.getAttribute('title'),
        };
      });
      return {
        entries: width('files'),
        preview: width('preview'),
        names,
        sideways: document.documentElement.scrollWidth - innerWidth,
      };
    });
    expect(m.names.length, `${width} px: rows listed`).toBeGreaterThan(0);
    for (const n of m.names) {
      expect(n, `${width} px: ${n.name}`).toEqual({
        ...n,
        oneLine: true,
        ellipsis: true,
        title: n.name,
      });
    }
    expect(m.entries, `${width} px: Files at least its ideal, 21 rem`).toBeGreaterThanOrEqual(20.9);
    if (previewing)
      expect(
        m.preview,
        `${width} px: the Preview at least its ideal, 20 rem`,
      ).toBeGreaterThanOrEqual(19.9);
    else expect(m.preview, `${width} px: no Preview`).toBe(0);
    expect(m.sideways, `${width} px: nothing scrolls sideways`).toBeLessThanOrEqual(0);
  }
}

async function open(page: Page, chain: TestChain, route: string): Promise<void> {
  await chain.attach(page);
  await serveConfig(page);
  await serveDeployment(page, chain.deployment);
  await page.goto(route);
  await booted(page);
}

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

test('links at a shared path (PM 2026-12-09): a place keeps its slash, a file opens by its readable name, case kept, and a name not there opens the sub-path', async ({
  page,
}) => {
  const chain = await testChain(
    'client-path-links',
    'Intro.txt and README.md named at the shared path guide/, and the folder manual/ at the root, by anvil #0.',
  );
  // Copy link's text, for the name link with `@` below.
  await page.addInitScript(() => {
    const copied: string[] = [];
    (window as unknown as { copied: string[] }).copied = copied;
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text: string) => void copied.push(text) },
    });
  });
  try {
    await chain.actAs?.(0, async ({ files, root, lens, writer, efs, save }) => {
      await save(await files.planCreateFolder(efs, writer, { folder: root, name: 'manual', lens }));
      await save(
        await files.planCreateFile(efs, writer, {
          folder: { kind: 'path', words: ['guide'] },
          name: 'Intro.txt',
          content: new TextEncoder().encode('Hello from the guide.\n'),
          lens,
        }),
      );
      await save(
        await files.planCreateFile(efs, writer, {
          folder: { kind: 'path', words: ['guide'] },
          name: 'README.md',
          content: new TextEncoder().encode('# The guide\n'),
          lens,
        }),
      );
      return {};
    });
    chain.step(
      'anvil #0 names Intro.txt and README.md at the shared path guide/ (registering it), and creates manual/ at the root',
    );
    const hash = () => new URL(page.url()).hash;
    const go = (to: string) =>
      page.evaluate((h) => {
        location.hash = h;
      }, to);
    const text = preview(page).locator('.efs-preview-text');

    // Without its slash, guide is a name first: nothing at the root has it, so the sub-path
    // opens, written with its slash.
    await open(page, chain, './#/guide');
    await expect.poll(hash).toBe('#/guide/');
    const intro = row(page, 'Intro.txt').locator('a.efs-entry-open');
    await expect(intro).toBeVisible();
    // Its row links by its readable name at the path, never by an id. A path with entries needs no
    // word about the name that wasn't there.
    await expect(intro).toHaveAttribute('href', /\/guide\/Intro\.txt$/);
    await expect(entries(page).locator('.efs-entries-not-named')).toHaveCount(0);
    // The Wiki links its README by the same readable link (PM review 2). It lists no files: they
    // are the Data pane's alone (James, 2026-12-13).
    const wiki = page.locator('efs-files-wiki');
    const readme = wiki.locator('.efs-readme-caption a');
    await expect(readme).toHaveAttribute('href', /\/guide\/README\.md$/);
    await expect(wiki.locator('.efs-view-list-section')).toHaveCount(0);
    // Each opens before the test goes back: a read still in flight when the page moves on is
    // sent or not by timing alone, and the replay would see it only some of the time.
    await press(readme);
    await expect.poll(hash).toBe('#/guide/README.md');
    await expect(preview(page)).toContainText('The guide');
    await go('#/guide/');
    chain.step(
      "#/guide: no name guide at the root, so the path guide/ opens; Intro.txt links as guide/Intro.txt in Files; the Wiki's README opens by its readable link, and the Wiki lists no files",
    );

    await press(intro);
    await expect(text).toHaveText('Hello from the guide.\n');
    await expect.poll(hash).toBe('#/guide/Intro.txt');
    chain.step('The row opens the file; the address bar keeps its readable link');

    // Loaded fresh: the file again, by its name, with its path listed beside it.
    await page.reload();
    await booted(page);
    await expect(text).toHaveText('Hello from the guide.\n');
    await expect(row(page, 'Intro.txt')).toBeVisible();
    await expect.poll(hash).toBe('#/guide/Intro.txt');
    chain.step('The readable link loaded fresh: the file, and guide/ beside it');

    // A name link carrying a suggested view: not applied at a shared path. The file opens in the
    // reader's view, the page says so in that exact line, no link on the page carries the `@`,
    // and Copy link copies what the reader sees: the link without it (PM ruling).
    const suggested = suggestLens({
      principals: [`0x${'0'.repeat(24)}976ea74026e726554db657fa54763abd0c3a0aa9`],
    } as never);
    await go(
      `#/${link({ kind: 'place', name: { parent: { kind: 'path', words: ['guide'] }, name: 'Intro.txt' }, suggested })}`,
    );
    await expect(text).toHaveText('Hello from the guide.\n');
    await expect(page.locator('.efs-suggested-not-applied')).toHaveText(
      "This link suggests a view. Suggested views aren't applied at shared paths yet: this is your view.",
    );
    await expect(page.locator('.efs-suggested-view')).toHaveCount(0);
    await expect(page.locator('a[href*="@"]')).toHaveCount(0);
    await expect.poll(hash).toMatch(/^#\/@[^/]+\/guide\/Intro\.txt$/);
    await press(page.locator('efs-files-view').getByRole('button', { name: 'Copy link' }));
    const copied = await page.evaluate(() => (window as unknown as { copied: string[] }).copied);
    expect(copied.map((u) => new URL(u).hash.replace(/^#[^/]*/, ''))).toEqual(['/guide/Intro.txt']);
    chain.step(
      "#/@[#6]/guide/Intro.txt: the file in the reader's view, said so; no link with the @; Copy link copies guide/Intro.txt",
    );

    // A name keeps its case: intro.txt is not its name, so the sub-path guide/intro.txt/ opens.
    await go('#/guide/intro.txt');
    await expect.poll(hash).toBe('#/guide/intro.txt/');
    await expect(entries(page)).toContainText('Nothing has been put at this path yet.');
    await expect(entries(page).locator('.efs-entries-not-named')).toHaveText(
      /Nothing is named\W+intro\.txt\W+at\W+\/guide\//,
    );
    await chain.idle(500);
    chain.step('#/guide/intro.txt: no file by that name (case kept), so its sub-path opens');

    // A name at the root that is a folder: that folder, by its own link.
    await go('#/manual');
    await expect.poll(hash).toMatch(/^#\/~efs\/o\/0x[0-9a-f]{64}$/);
    await expect(crumbs(page).last()).toContainText('manual');
    await chain.idle(500);
    chain.step('#/manual: the root names a folder manual, so it opens by its own link');
  } finally {
    await chain.finish();
  }
});

test("links at a shared path, the PM's review (2026-12-09): no slash under an unregistered path, a tag or an old form; a hidden name; a sender's Lens not applied at a path; reads that can't answer; a start link with a capital", async ({
  page,
}) => {
  const chain = await testChain(
    'client-path-links-review',
    'At the shared path guide/: anvil #0 names Gone.txt and removes it; anvil #6 (outside the default Lens) names Mine.txt.',
  );
  try {
    // The tree as a column (narrower, it is a drawer).
    await treeAsColumn(page);
    const guide = { kind: 'path' as const, words: ['guide'] };
    await chain.actAs?.(0, async ({ files, lens, writer, efs, account, save }) => {
      await save(
        await files.planCreateFile(efs, writer, {
          folder: guide,
          name: 'Gone.txt',
          content: new TextEncoder().encode('gone\n'),
          lens,
        }),
      );
      await save(
        await files.planRemoveEntries(efs, writer, {
          entries: [{ folder: guide, name: 'Gone.txt' }],
          lens,
        }),
      );
      return { p0: efs.lens.principalOf(account as never) as string };
    });
    await chain.actAs?.(6, async ({ files, lens, writer, efs, account, save }) => {
      await save(
        await files.planCreateFile(efs, writer, {
          folder: guide,
          name: 'Mine.txt',
          content: new TextEncoder().encode('Mine, by #6.\n'),
          lens,
        }),
      );
      return { p6: efs.lens.principalOf(account as never) as string };
    });
    chain.step('anvil #0 names guide/Gone.txt and removes it; anvil #6 names guide/Mine.txt');
    const hash = () => new URL(page.url()).hash;
    // Each step ends once every view's reads have answered (writes.md): the path's own (its names,
    // then "Also called"), and the folder tree's, which reads the drive's root the first time a
    // path shows. Moving on sooner leaves a read to start in one run and not another.
    const settled = () => expect(page.locator('[data-reading]')).toHaveCount(0);
    const go = (to: string) =>
      page.evaluate((h) => {
        location.hash = h;
      }, to);
    const notNamed = entries(page).locator('.efs-entries-not-named');
    const text = preview(page).locator('.efs-preview-text');

    // Blocker 1 and the retired old form: `files` is a path nobody registered, so nothing can be
    // named notes there; the sub-path opens, and says why.
    await open(page, chain, './#/files/notes');
    await expect.poll(hash).toBe('#/files/notes/');
    await expect(notNamed).toHaveText(/Nothing is named\W+notes\W+at\W+\/files\/\W+so this is/);
    await expect(entries(page)).toContainText('Nothing has been put at this path yet.');
    await settled();
    chain.step(
      '#/files/notes (an old form, a path nobody registered): files/notes/ opens, saying nothing is named notes at /files/',
    );

    // A tag link without its slash: the same.
    await go('#/cars/tesla');
    await expect.poll(hash).toBe('#/cars/tesla/');
    await expect(notNamed).toHaveText(/Nothing is named\W+tesla\W+at\W+\/cars\//);
    await settled();
    chain.step('#/cars/tesla: cars/tesla/ opens');

    // A non-ASCII name without the slash (the word fold, sdk-v2 fcf5779: Straße folds to strasse,
    // a word): not a name at the root, so the path of that word opens, and says so.
    await go('#/Straße');
    await expect(notNamed).toHaveText(/Nothing is named\W+Straße\W+at the top level/);
    await expect.poll(hash).toBe('#/strasse/');
    await settled();
    chain.step('#/Straße: no name Straße at the root; the path strasse/ opens, said so');

    // A hidden name: hidden for the reader, so the sub-path opens, said not named there.
    await go('#/guide/Gone.txt');
    await expect.poll(hash).toBe('#/guide/gone.txt/');
    await expect(notNamed).toHaveText(/Nothing is named\W+Gone\.txt\W+at\W+\/guide\//);
    await settled();
    chain.step(
      '#/guide/Gone.txt (removed by #0): guide/gone.txt/ opens, saying Gone.txt is not there',
    );

    // The sender's Lens arriving with a name link at a shared path: not applied yet (PM ruling,
    // 2026-12-09). The name is looked up in the reader's view (Mine.txt isn't in it), the page says
    // so with no link carrying the `@`, and the address keeps the `@` as given.
    const suggested = suggestLens({ principals: [chain.ids.p6, chain.ids.p0] } as never);
    const notApplied = page.locator('.efs-suggested-not-applied');
    await go(`#/${link({ kind: 'place', name: { parent: guide, name: 'Mine.txt' }, suggested })}`);
    await expect.poll(hash).toMatch(/^#\/@[^/]+\/guide\/mine\.txt\/$/);
    await expect(notNamed).toHaveText(/Nothing is named\W+Mine\.txt\W+at\W+\/guide\//);
    // A place link now (the fall-through): its tag lists read in the suggestion, its named
    // entries don't, and the second line says exactly that.
    await expect(notApplied).toHaveText(
      "The entries named at this path are in your view: suggested views aren't applied to them yet.",
    );
    await expect(row(page, 'Mine.txt')).toHaveCount(0);
    await expect(text).toHaveCount(0);
    await settled();
    chain.step(
      "#/@[#6, #0]/guide/Mine.txt: not applied; in the reader's view Mine.txt isn't there, so guide/mine.txt/ (the @ kept), saying so",
    );

    // Going elsewhere takes the line away, and coming back by the tree doesn't bring it back.
    await go('#/guide/');
    await expect(notNamed).toHaveCount(0);
    await expect(row(page, 'Mine.txt')).toHaveCount(0);
    // The opened paths sit under the drive's root, never beside it.
    const placed = page.locator(
      'efs-files-tree wa-tree-item.efs-drive-in-view wa-tree-item[data-action="path"][data-open="guide/mine.txt"]',
    );
    await expect(page.locator('efs-files-tree wa-tree > wa-tree-item.efs-tree-path')).toHaveCount(
      0,
    );
    // Labelled by their names, as folders are: no slashes (James, 2026-12-13).
    await expect(
      page.locator(
        'efs-files-tree wa-tree-item[data-action="path"][data-open="guide"] > .efs-tree-label',
      ),
    ).toHaveText('guide');
    await expect(placed.locator(':scope > .efs-tree-label')).toHaveText('mine.txt');
    // On one line, cut with an ellipsis where the column is narrower (app.css), its whole name its
    // accessible name and its tooltip (tree.ts; tree-resize.spec.ts drags the column).
    await expect(placed).toHaveAccessibleName('mine.txt');
    expect(
      await placed.locator(':scope > .efs-tree-label').evaluate((el) => {
        const s = getComputedStyle(el);
        return [s.whiteSpace, s.textOverflow, s.overflowX].join(' ');
      }),
    ).toBe('nowrap ellipsis hidden');
    await expect(placed.locator(':scope > wa-tooltip')).toHaveText('mine.txt');
    await press(placed);
    await expect.poll(hash).toBe('#/guide/mine.txt/');
    await expect(entries(page)).toContainText('Nothing has been put at this path yet.');
    await expect(notNamed).toHaveCount(0);
    await settled();
    chain.step("#/guide/, then the tree's /guide/mine.txt/: no line about the name either time");

    // A name under a path nobody registered, the parent's read refused by the node: Try again, the
    // link kept, never the sub-path (PM review 6). Only the one-row read of the parent is refused.
    const parentDown = (route: import('@playwright/test').Route) =>
      route.request().postData()?.includes(PARENT_READ) ? route.abort() : route.fallback();
    await page.route('**/*', parentDown);
    await go('#/zzfresh/place');
    const outcome = preview(page).locator('efs-outcome');
    await expect(outcome.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(hash()).toBe('#/zzfresh/place');
    await page.unroute('**/*', parentDown);
    await press(outcome.getByRole('button', { name: 'Try again' }));
    await expect.poll(hash).toBe('#/zzfresh/place/');
    await expect(notNamed).toHaveText(/Nothing is named\W+place\W+at\W+\/zzfresh\//);
    await settled();
    chain.step(
      "#/zzfresh/place with the parent's read refused: Try again, the link kept; once it answers, zzfresh/place/",
    );

    // A read that can't answer at all: Try again, and never the sub-path.
    const down = (route: import('@playwright/test').Route) =>
      route.request().postData()?.includes('"eth_call"') ? route.abort() : route.fallback();
    await page.route('**/*', down);
    await go('#/guide/Nope.txt');
    await expect(outcome.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(hash()).toBe('#/guide/Nope.txt');
    await page.unroute('**/*', down);
    await press(outcome.getByRole('button', { name: 'Try again' }));
    await expect.poll(hash).toBe('#/guide/nope.txt/');
    await expect(notNamed).toHaveText(/Nothing is named\W+Nope\.txt\W+at\W+\/guide\//);
    await settled();
    chain.step(
      '#/guide/Nope.txt with the node refusing reads: Try again, the link kept; once it answers, guide/nope.txt/',
    );

    // The site's start link is a name with a capital, loaded fresh where the panes are tabs: the
    // path it falls to is the start page. guide/ has no front page, so Data is the tab in front
    // (the Wiki would only say so). At 600 px the panes are tabs: under 40 rem of pane area, one
    // pane at a time (shell/pane-widths.ts ONE_PANE_UNDER_REM, PM 2026-12-11).
    await page.setViewportSize({ width: 600, height: 768 });
    await serveConfig(page, { ...TEST_CONFIG, home: '#/Guide' });
    await page.goto('./');
    await booted(page);
    await expect.poll(hash).toBe('#/guide/');
    await expect(page.getByRole('tab', { name: 'Data' })).toHaveAttribute('aria-selected', 'true');
    await chain.idle(500);
    await settled();
    chain.step('The start link #/Guide, loaded fresh: guide/ on its Data');
  } finally {
    await chain.finish();
  }
});

test('the bare root becomes the realm root and lists its shared folder; folders open from rows, files by their link', async ({
  page,
}) => {
  const chain = await testChain(
    'client-folders-list',
    'notes/todo.txt under the realm root, beside docs/ by anvil #0.',
  );
  // A message rendered without its arguments logs MF2's "Variable not available" (a closed
  // dialog's title once did, on every folder page).
  const unfilled: string[] = [];
  page.on('console', (m) => {
    if (m.text().includes('Variable not available')) unfilled.push(m.text().split('\n')[0] ?? '');
  });
  try {
    // First, as every case that borrows this transcript (layout, saves-no-shift) does: the
    // fixture's files at the shared root, so a replayed first actAs #0 is the same write for all.
    await fixtureAtRoot(chain);
    await withDocs(chain);
    await withNotes(chain);
    await open(page, chain, './');
    // The bare address is the default network's root already (links.md): it stays as it is.
    expect(new URL(page.url()).hash).toBe('');
    // The tab's title follows what's shown (docs/v1-parity.md, A1): just the product at the root.
    await expect(page).toHaveTitle('EFS');
    chain.step('The bare root becomes the realm root, which lists its shared folder');

    // The shared root has no owner, so every author's row names them (anvil #0, Satoshi). A guest's
    // Lens doesn't include #6, so mine/ isn't shown; once #6 connects, the place Lens puts them
    // first and their entry says "yours".
    await expect(row(page, 'docs')).toContainText('Folder');
    await expect(row(page, 'notes')).toContainText('Folder');
    await expect(row(page, 'notes').locator('.efs-entry-whose')).toHaveText(
      /Satoshi Nakamoto, address 0xf39F…2266/,
    );
    await expect(row(page, 'mine')).toHaveCount(0);
    await sideBySide(page, false);
    await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
    const wallet = page.locator('wa-dialog.efs-wallet-dialog');
    await expect(wallet).toContainText(/Your wallet is on .*Testnet/);
    await page.keyboard.press('Escape');
    await expect(row(page, 'mine').locator('.efs-entry-whose')).toHaveText('yours');
    await expect(row(page, 'notes').locator('.efs-entry-whose')).toHaveText(
      /Satoshi Nakamoto, address 0xf39F…2266/,
    );
    chain.step('Connect as #6: the place Lens is #6, then the default');

    // Sort (T1): the rows already read, in another order; nothing is read for it.
    const order = async () =>
      (await entries(page).locator('.efs-entry-name').allTextContents())
        .map((n) => n.trim())
        .filter((n) => ['docs', 'notes', 'mine'].includes(n));
    // A small menu button showing the order in use; the chosen order is checked in its menu.
    const sort = entries(page).locator('wa-dropdown.efs-entries-sort');
    await expect(sort.locator('wa-button.efs-entries-sort-button')).toContainText('As listed');
    await pick(sort, 'nameDesc');
    await expect.poll(order).toEqual(['notes', 'mine', 'docs']);
    await expect(sort.locator('wa-button.efs-entries-sort-button')).toContainText('Name, Z to A');
    await pick(sort, 'name');
    await expect.poll(order).toEqual(['docs', 'mine', 'notes']);
    await expect(sort.locator('wa-dropdown-item[value="name"]')).toHaveJSProperty('checked', true);
    await expect(sort.locator('wa-dropdown-item[value="nameDesc"]')).toHaveJSProperty(
      'checked',
      false,
    );
    await expect(entries(page).locator('.efs-entries-sort-partial')).toHaveCount(0);
    await pick(sort, 'listed');

    // Into the folder: the URL is the folder's own object link (routed through openObject).
    await press(row(page, 'notes').locator('button.efs-entry-open'));
    await expect(row(page, 'todo.txt')).toContainText('File');
    await expect(crumbs(page)).toHaveCount(2);
    await expect(crumbs(page).last()).toContainText('notes');
    await expect
      .poll(() => new URL(page.url()).hash)
      .toBe(`#/${objectLink(chain.ids.notes as string)}`);
    // No bidi isolates in the tab's title for a left-to-right name (tab strips draw them as
    // spaces): exactly "notes · EFS".
    await expect(page).toHaveTitle('notes · EFS');

    // A file opens by its permanent link, in the Preview; the listing stays where it was. The
    // Preview and the tab name it by the row it was opened from (F3, A1).
    await press(row(page, 'todo.txt').getByRole('link'));
    await expect.poll(() => new URL(page.url()).hash).toContain('/~efs/o/');
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('buy milk\n');
    await expect(itemName(page)).toHaveText('todo.txt');
    await expect(page).toHaveTitle(/^\W*todo\.txt\W*· EFS$/);
    await expect(row(page, 'todo.txt')).toBeVisible();
    await sideBySide(page, true);

    // The kind filter inside notes/: folders only. The file is counted, never silently dropped,
    // and a page with everything filtered out is never "empty".
    const filter = entries(page).locator('wa-dropdown.efs-entries-filter');
    await pick(filter, 'folder');
    // On: a dot and the kind it keeps, on the button, without opening it.
    await expect(filter.locator('wa-button.efs-entries-filter-button')).toContainText('Folders');
    await expect(filter.locator('.efs-filter-dot')).toBeVisible();
    await expect(row(page, 'todo.txt')).toHaveCount(0);
    await expect(entries(page)).toContainText(/1\W+other entries hidden by the filter/);
    await expect(entries(page)).toContainText('Nothing to show here.');
    await expect(entries(page)).not.toContainText('This folder is empty');

    // The breadcrumb goes back to the root, and the title with it.
    await press(crumbs(page).first());
    await expect(row(page, 'notes')).toBeVisible();
    await expect(crumbs(page)).toHaveCount(1);
    await expect(page).toHaveTitle('EFS');
    expect(unfilled).toEqual([]);
  } finally {
    await chain.finish();
  }
});

test("Entries as a list or as icons, the Preview simple with its details folded away: both the person's choice, remembered on this device across a reload", async ({
  page,
}) => {
  const chain = await testChain('client-folders-views', 'notes/todo.txt under the realm root.');
  try {
    await withNotes(chain);
    await open(page, chain, './');
    await press(row(page, 'notes').locator('button.efs-entry-open'));
    await expect(row(page, 'todo.txt')).toContainText('File');

    // A list by default; Icons makes each entry a tile, its icon over its name (feedback 1).
    const list = entries(page).locator('ul.efs-entries');
    const layout = entries(page).locator('wa-radio-group.efs-entries-layout');
    await expect(list).toHaveAttribute('data-layout', 'list');
    await expect(layout).toHaveJSProperty('value', 'list');
    await press(layout.locator('wa-radio[value="icons"]'));
    await expect(list).toHaveAttribute('data-layout', 'icons');
    const tile = row(page, 'todo.txt');
    const icon = await tile.locator('.efs-entry-open > wa-icon').boundingBox();
    const name = await tile.locator('.efs-entry-name').boundingBox();
    expect(icon && name && icon.y + icon.height <= name.y + 1, 'the icon above the name').toBe(
      true,
    );
    const grid = await new AxeBuilder({ page })
      .include('efs-files-listing')
      .withTags(TAGS)
      .analyze();
    expect(grid.violations).toEqual([]);
    chain.step("Icons: the folder's entries as tiles, each its icon over its name");

    // The Preview: one row, the name with the verified check beside it (the check is its help:
    // a press says what it means, and its name says it whole) and small chips; then the file;
    // the rest in a closed Show details (feedback 2; James, 2026-12-14). Codes only in details.
    await press(tile.getByRole('link'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('buy milk\n');
    await expect(itemName(page)).toHaveText('todo.txt');
    const headRow = page.locator('.efs-selected-head:not([hidden]) .efs-head-row');
    const badge = headRow.locator('wa-button.efs-help-face');
    await expect(badge).toContainText('Contents verified against the published fingerprint.');
    await expect(badge.locator('wa-icon')).toBeVisible();
    await expect(headRow.locator('code')).toHaveCount(0);
    await expect(headRow.locator('.efs-preview-carrier')).toHaveText('On chain');
    await press(badge);
    const help = headRow.locator('wa-popover.efs-help-popover');
    await expect(help).toContainText('Contents verified against the published fingerprint.');
    // Escape once it is open and holds focus: one pressed while it still opens reaches the
    // button, or closes it mid-show with focus nowhere (2 in 6 Chromium replays, 2026-12-14).
    await expect(help).toHaveAttribute('open');
    await expect(help).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(badge).toBeFocused();
    const details = preview(page).locator('wa-details.efs-preview-more');
    await expect(details).not.toHaveAttribute('open');
    for (const hidden of [
      '.efs-fingerprint',
      'dl.efs-preview-facts',
      '.efs-preview-tag',
      'efs-files-file-versions',
    ]) {
      await expect(preview(page).locator(hidden), `${hidden}: folded away`).toHaveCount(0);
    }
    await press(details.locator(':scope > [slot="summary"]'));
    await expect(preview(page).locator('.efs-fingerprint')).toBeVisible();
    await expect(preview(page).locator('dl.efs-preview-facts')).toContainText('SHA-256');
    // Who added it: in the details, as a person (not in the row).
    await expect(preview(page).locator('.efs-preview-author efs-person')).toHaveCount(1);
    await expect(preview(page).locator('.efs-preview-result .efs-outcome-code')).toHaveText(
      'VERIFIED',
    );
    await expect(preview(page).locator('.efs-preview-tag')).toBeVisible();
    await expect(preview(page).locator('efs-files-file-versions')).toBeAttached();
    await dialogsAtRest(page);
    const opened = await new AxeBuilder({ page })
      .include('efs-files-preview')
      .withTags(TAGS)
      .analyze();
    expect(opened.violations).toEqual([]);
    chain.step('The Preview: name, badge, file; Show details opened');

    // Both remembered on this device: after a reload the details are open and, once browsing
    // again, the entries are tiles.
    await page.reload();
    await booted(page);
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('buy milk\n');
    await expect(details).toHaveAttribute('open', '');
    // Closed again: the default, and nothing under it stays rendered.
    await press(details.locator(':scope > [slot="summary"]'));
    await expect(details).not.toHaveAttribute('open');
    await expect(preview(page).locator('dl.efs-preview-facts')).toHaveCount(0);
    await press(entries(page).locator('wa-button.efs-entries-browse'));
    await expect(row(page, 'notes')).toBeVisible();
    await expect(list).toHaveAttribute('data-layout', 'icons');
    await expect(layout).toHaveJSProperty('value', 'icons');

    // Back to a list: the default again.
    await press(layout.locator('wa-radio[value="list"]'));
    await expect(list).toHaveAttribute('data-layout', 'list');

    // At 320 px the icons fit: nothing scrolls sideways.
    await press(layout.locator('wa-radio[value="icons"]'));
    await page.setViewportSize({ width: 320, height: 640 });
    await press(page.getByRole('tab', { name: 'Data' }));
    await expect(list).toHaveAttribute('data-layout', 'icons');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(0);
  } finally {
    await chain.finish();
  }
});

test('a markdown file opened from its row shows formatted, its source one press away; raw HTML and script, data or http links stay text', async ({
  page,
}) => {
  const chain = await testChain('client-folders-markdown', 'notes/guide.md under the realm root.');
  try {
    await chain.actAs?.(0, async ({ files, root, lens, writer, efs, save }) => {
      const made = (await save(
        await files.planCreateFolder(efs, writer, { folder: root, name: 'notes', lens }),
      )) as { created: import('@efs/sdk/files').FolderRef };
      await save(
        await files.planCreateFile(efs, writer, {
          folder: made.created,
          name: 'guide.md',
          content: new TextEncoder().encode(
            '# Guide\n\nSome *emphasis* and a [site](https://example.org/).\n\n- one\n- two\n\n<script>window.pwned = 1</script>\n\n[run me](javascript:window.pwned=2) and [as data](data:text/html,hi) and [plain web](http://example.org/)\n',
          ),
          lens,
        }),
      );
      return { notes: made.created.directory as string };
    });
    chain.step('anvil #0 creates notes/ and notes/guide.md under the realm root');
    await open(page, chain, './');
    await press(row(page, 'notes').locator('button.efs-entry-open'));
    await press(row(page, 'guide.md').getByRole('link'));
    await expect.poll(() => new URL(page.url()).hash).toContain('/~efs/o/');

    // Formatted by its name (an inline file declares no media type): the EFS Markdown subset,
    // every value escaped, an https: link opened apart.
    const md = preview(page).locator('.efs-preview-markdown');
    await expect(md.getByRole('heading', { name: 'Guide' })).toBeVisible();
    await expect(md.locator('em')).toHaveText('emphasis');
    await expect(md.getByRole('link', { name: 'site' })).toHaveAttribute(
      'rel',
      'noopener noreferrer',
    );
    await expect(md.locator('li')).toHaveCount(2);
    await expect(md).toContainText('<script>window.pwned = 1</script>');
    await expect(md.locator('script')).toHaveCount(0);
    expect(await page.evaluate(() => (window as { pwned?: number }).pwned)).toBeUndefined();
    // A javascript:, data: or plain http: link is never a link: its words stay, as text.
    for (const name of ['run me', 'as data', 'plain web']) {
      await expect(md).toContainText(name);
      await expect(md.getByRole('link', { name })).toHaveCount(0);
    }
    await expect(md.locator('a')).toHaveCount(1);
    await press(md.getByText('run me'));
    expect(await page.evaluate(() => (window as { pwned?: number }).pwned)).toBeUndefined();
    chain.step(
      'guide.md shows formatted; its raw HTML stays text; script and data links stay text',
    );

    // Its source, one press away and back; the button keeps focus as its label changes.
    const toggle = preview(page).locator('wa-button.efs-preview-source');
    await expect(toggle).toHaveText('Show source');
    await press(toggle);
    await expect(preview(page).locator('.efs-preview-text')).toContainText('# Guide');
    await expect(md).toHaveCount(0);
    await expect(toggle).toHaveText('Show formatted');
    await expect(toggle).toBeFocused();
    await press(toggle);
    await expect(md.getByRole('heading', { name: 'Guide' })).toBeVisible();
    await expect(preview(page).locator('.efs-preview-text')).toHaveCount(0);
  } finally {
    await chain.finish();
  }
});

test('a file with an unsaved edit says "Unsaved changes" in its folder, from the editor\'s own store, until the edit is discarded', async ({
  page,
}) => {
  const chain = await testChain(
    'client-draft-marker',
    'notes/todo.txt under the realm root. A guest opens notes/, then todo.txt, and edits it (kept in this tab): its row says Unsaved changes, beside the editor and after going up to the root and back into notes/. Reopened, the edit is back; discarded, the row says nothing.',
  );
  try {
    await withNotes(chain);
    await open(page, chain, './#/');
    await press(row(page, 'notes').locator('button.efs-entry-open'));
    await expect(row(page, 'todo.txt')).toContainText('File');
    const marker = row(page, 'todo.txt').locator('.efs-entry-draft');
    await expect(marker).toHaveCount(0);
    chain.step('notes/: todo.txt, with no mark');

    await press(row(page, 'todo.txt').getByRole('link'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('buy milk\n');
    await press(preview(page).locator('wa-button.efs-edit-start'));
    // Not markdown: no formatted view in the editor.
    await expect(preview(page).locator('textarea.efs-edit-text')).toBeVisible();
    await expect(preview(page).locator('wa-button.efs-edit-formatted')).toHaveCount(0);
    await page.locator('textarea.efs-edit-text').fill('buy oat milk\n');
    // Kept as it is typed (the editor's draft store): the row beside it says so, in words, which
    // are its accessible name too (never only an icon).
    await expect(marker).toHaveText('Unsaved changes');
    await expect(row(page, 'todo.txt')).toContainText('Unsaved changes');
    chain.step('Edit todo.txt: its row says Unsaved changes');

    // Leave the file (up to the root by the breadcrumb), then back into notes/: the editor
    // closed, the edit stayed kept, and so did the mark.
    await press(crumbs(page).first());
    await expect(row(page, 'notes')).toBeVisible();
    await expect(page.locator('textarea.efs-edit-text')).toHaveCount(0);
    await press(row(page, 'notes').locator('button.efs-entry-open'));
    await expect(marker).toHaveText('Unsaved changes');
    chain.step('Up to the root, back into notes/: the edit is kept, and its row still says so');

    // Reopened: the edit is back. Discarded (after asking): the mark goes with it.
    await press(row(page, 'todo.txt').getByRole('link'));
    await expect(page.locator('textarea.efs-edit-text')).toHaveValue('buy oat milk\n');
    await press(preview(page).locator('wa-button.efs-edit-cancel'));
    await press(page.locator('wa-dialog.efs-edit-discard wa-button.efs-edit-discard-yes'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('buy milk\n');
    await expect(marker).toHaveCount(0);
    await chain.idle(500);
    chain.step('Reopen todo.txt: the edit is back; Discard: the row says nothing');
  } finally {
    await chain.finish();
  }
});

test('a file link opened fresh lists nothing until asked; a folder link survives a reload and is never "not present"', async ({
  page,
}) => {
  const chain = await testChain(
    'client-folders-fresh-link',
    'notes/todo.txt under the realm root.',
  );
  try {
    await withNotes(chain);
    await open(page, chain, `./#/${objectLink(chain.ids.file as string)}`);
    await expect(preview(page).locator('.efs-preview-text')).toBeVisible();
    await expect(entries(page)).toContainText('opened by its link');
    await expect(entries(page).locator('.efs-entry')).toHaveCount(0);
    chain.step('A file link: its Preview only, with no folder read');

    await press(entries(page).getByRole('button', { name: 'Browse the shared folder' }));
    await expect.poll(() => new URL(page.url()).hash).toBe('#/');
    await press(row(page, 'notes').locator('button.efs-entry-open'));
    await expect(row(page, 'todo.txt')).toBeVisible();

    // A folder's link is in the URL now, and survives a reload: openObject says it's a folder,
    // so it lists again, and is never read as a file ("Confirmed not present").
    await expect.poll(() => new URL(page.url()).hash).toContain('/~efs/o/');
    await page.reload();
    await booted(page);
    await expect(row(page, 'todo.txt')).toBeVisible();
    await expect(page.getByText('Confirmed not present')).toHaveCount(0);
    // A folder's link: nothing to preview, so no Preview pane (James, 2026-12-10).
    await expect(page.locator('efs-pane-host .efs-pane[data-view="preview"]')).toHaveCount(0);
    // With no trail after a reload, the walk up names it (folderNames): notes/ is in the root, and
    // the name leads back down, so Root > notes. No wallet, so no reader: the name says whose.
    await expect(crumbs(page)).toHaveCount(2);
    await expect(crumbs(page).last()).toContainText('notes');
    await expect(crumbs(page).last().locator('.efs-crumb-by')).toContainText(
      /named by\W*Satoshi Nakamoto · 0xf39F/i,
    );
    await press(crumbs(page).first());
    await expect.poll(() => new URL(page.url()).hash).toBe('#/');
    await expect(row(page, 'notes')).toBeVisible();
    chain.step('Browse, open notes/, reload: still notes/, named; Root goes back to the root');
  } finally {
    await chain.finish();
  }
});

test('a deployment document whose contracts have no code here says so, at a block, with Check again; never "unreachable"', async ({
  page,
}) => {
  const chain = await testChain(
    'client-pin-no-code',
    "The fixture chain, served a deployment document whose LedgerReads address has no code on it (a deploy not made yet, or the wrong network): the pin is MISMATCH with code: LedgerReads absent at a block (sdk-v2 ec8f7e7), and the client says there's no EFS deployment here as of that block. Check again pins again.",
  );
  try {
    const doc = JSON.parse(chain.deployment) as { readers: { ledgerReads: string } };
    doc.readers.ledgerReads = '0x000000000000000000000000000000000000dEaD';
    await chain.attach(page);
    await serveConfig(page);
    await serveDeployment(page, JSON.stringify(doc));
    await page.goto('./');
    await booted(page);
    const indicator = page.locator('efs-network-indicator');
    await expect(indicator).toContainText(/Testnet\W*· no EFS deployment/);
    const notice = page.getByRole('main').locator('.efs-reader-notice').first();
    await expect(notice.locator('p').first()).toHaveText(
      /^There's no EFS deployment at this address on\W*Testnet\W*\(as of block\W*\d+\W*\)\.$/,
    );
    await expect(notice).not.toContainText('reach');
    chain.step('Open the root: the pin finds no code at LedgerReads');
    await press(notice.locator('wa-button.efs-reader-retry'));
    await expect(indicator).toContainText(/no EFS deployment/);
    await expect(notice).toContainText("There's no EFS deployment at this address");
    chain.step('Check again: the pin reads again and finds the same');
  } finally {
    await chain.finish();
  }
});

test('an object link to nothing reads as not found yet, never as gone for good (openFile, then openObject): Try again reads it again; never a folder', async ({
  page,
}) => {
  const chain = await testChain('client-object-absent', 'An object link whose id nothing has.');
  try {
    const nothingHere = `0x${'5e'.repeat(32)}`;
    await open(page, chain, `./#/${objectLink(nothingHere)}`);
    const outcome = preview(page).locator('efs-outcome');
    // A statement about one block: a new id on an endpoint behind reads the same (PM, 2026-12-04).
    await expect(outcome).toContainText(
      'Not found here yet. It may be new, or this network may not have caught up.',
    );
    await expect(outcome).not.toContainText('Confirmed not present');
    // One chip, the reason: "ABSENT_PROVEN" under "may be new" would contradict it (PM).
    await expect(outcome.locator('.efs-outcome-reason')).toHaveText('NO_RECORD');
    await expect(outcome.locator('.efs-outcome-code')).toHaveCount(0);
    await expect(outcome).not.toContainText('ABSENT_PROVEN');
    await expect(entries(page).locator('.efs-entry')).toHaveCount(0);
    chain.step('openFile: no HEAD; openObject: no folder record, no subject');
    await press(outcome.getByRole('button', { name: 'Try again' }));
    await expect(outcome).toContainText('Not found here yet.');
    await chain.idle(500);
    chain.step('Try again: openObject again; still no record at this block');
  } finally {
    await chain.finish();
  }
});

test('a folder link opened before its folder exists: Try again finds it, and the trail and listing follow it there', async ({
  page,
}) => {
  const chain = await testChain(
    'client-object-absent-then-folder',
    'later/ (with hello.txt) created by anvil #0 after its link was opened.',
  );
  try {
    // Planned first, so its link is known; sent only once the page has read it as not there.
    let planned: { readonly status: string; readonly parts?: unknown } | undefined;
    await chain.actAs?.(0, async ({ files, root, lens, writer, efs }) => {
      const plan = await files.planCreateFolder(efs, writer, { folder: root, name: 'later', lens });
      if (plan.status !== 'PLANNED') throw new Error(`planCreateFolder: ${plan.status}`);
      planned = plan;
      return { later: plan.review.created.directory as string };
    });
    await open(page, chain, `./#/${objectLink(chain.ids.later as string)}`);
    const outcome = preview(page).locator('efs-outcome');
    await expect(outcome).toContainText('Not found here yet.');
    await expect(entries(page).locator('.efs-entry')).toHaveCount(0);
    chain.step('A folder link opened before its folder exists: not found here yet');

    await chain.actAs?.(0, async ({ files, lens, writer, efs, save }) => {
      const made = (await save(planned as NonNullable<typeof planned>)) as {
        created: import('@efs/sdk/files').FolderRef;
      };
      await save(
        await files.planCreateFile(efs, writer, {
          folder: made.created,
          name: 'hello.txt',
          content: new TextEncoder().encode('hi\n'),
          lens,
        }),
      );
    });
    await press(outcome.getByRole('button', { name: 'Try again' }));
    // A folder's link: nothing to preview, so no Preview pane (James, 2026-12-10).
    await expect(page.locator('efs-pane-host .efs-pane[data-view="preview"]')).toHaveCount(0);
    // The trail follows the link's new answer: later/ listed, Root > later.
    await expect(row(page, 'hello.txt')).toBeVisible();
    await expect(crumbs(page)).toHaveCount(2);
    await expect(crumbs(page).last()).toContainText('later');
    chain.step('Created elsewhere; Try again: a folder, listed, its trail Root > later');
  } finally {
    await chain.finish();
  }
});

test('a path link opens what its names lead to by its own link; a path leading nowhere says which name, and why', async ({
  page,
}) => {
  const chain = await testChain(
    'client-folders-path-link',
    'notes/todo.txt in the seeded Directory (a path link starts from a folder object).',
  );
  try {
    await withNotes(chain, 'seeded');
    const root = (JSON.parse(chain.deployment) as { root: { directoryRecordId: string } }).root
      .directoryRecordId;
    const at = (names: string) => `#/~efs/o/${root}/${names}`;
    const go = (hash: string) =>
      page.evaluate((h) => {
        location.hash = h;
      }, hash);
    const objectHash = /^#\/~efs\/o\/0x[0-9a-f]{64}$/;
    const noPath = preview(page).locator('.efs-preview-no-path');

    await open(page, chain, `./${at('notes/todo.txt')}`);
    await expect(preview(page).locator('.efs-preview-text')).toContainText('buy milk');
    await expect.poll(() => new URL(page.url()).hash).toMatch(objectHash);
    chain.step(
      'A path link to notes/todo.txt: openPath, then the file by its own link (URL replaced)',
    );

    await go(at('notes'));
    await expect(row(page, 'todo.txt')).toBeVisible();
    await expect.poll(() => new URL(page.url()).hash).toMatch(objectHash);
    // The trail is the folders the names came through: the seeded Directory (an ordinary folder
    // since `#/` is the shared root: nobody names it, so what's above it isn't known), then notes.
    // Root, "…", the Directory by its id, notes.
    await expect(crumbs(page)).toHaveCount(4);
    await expect(crumbs(page).nth(1)).toContainText('…');
    await expect(crumbs(page).last()).toContainText('notes');
    // A folder's link: nothing to preview, so no Preview pane (James, 2026-12-10).
    await expect(page.locator('efs-pane-host .efs-pane[data-view="preview"]')).toHaveCount(0);
    chain.step(
      'A path link to notes/: the folder by its own link, its trail Root > … > the Directory > notes',
    );

    await go(at('notes/nothing.txt'));
    await expect(noPath).toContainText(/Nothing named\W+nothing\.txt\W+is on this path/);
    expect(new URL(page.url()).hash).toContain('/notes/nothing.txt');
    chain.step('notes/nothing.txt: no entry by that name; it says which, and the path stays');

    await go(at('notes/todo.txt/more'));
    await expect(noPath).toContainText(/todo\.txt\W+on this path is a file/);
    chain.step('notes/todo.txt/more: todo.txt is a file, so the path stops there');

    await go(`#/~efs/o/${chain.ids.file}/more`);
    await expect(preview(page).locator('efs-outcome')).toContainText('INVALID');
    chain.step('A path from a file id: INVALID (a file has no names below it)');

    await go('#/~root/notes');
    await expect(preview(page)).toContainText("This link isn't a valid EFS link");
    await expect(preview(page)).toContainText('reserved-name');
    await chain.idle(500);
    chain.step('~root/notes: a reserved name, refused before any read');
  } finally {
    await chain.finish();
  }
});

test('an address link whose names lead nowhere says so on the pane it opens, and lists no other place (PM 2026-12-09)', async ({
  page,
}) => {
  const chain = await testChain(
    'client-home-link-nowhere',
    'notes/ and mine/ under the realm root; nothing at anvil #0 named Docs.',
  );
  try {
    await withNotes(chain);
    const go = (hash: string) =>
      page.evaluate((h) => {
        location.hash = h;
      }, hash);
    // One pane at a time, as on a narrow screen (600 px: under 40 rem of pane area,
    // shell/pane-widths.ts ONE_PANE_UNDER_REM): the pane a link opens on is the one seen.
    await page.setViewportSize({ width: 600, height: 768 });
    await open(page, chain, './');
    await press(page.getByRole('tab', { name: 'Data' }));
    await expect(row(page, 'notes')).toBeVisible();
    chain.step('The realm root, browsed: notes/ and mine/ listed');

    // anvil #0's address, with names below it that lead nowhere.
    await go('#/0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266/Docs/a.txt');
    await expect(preview(page).locator('.efs-preview-no-path')).toContainText(
      /Nothing named\W+Docs\W+is on this path/,
    );
    await expect(page.getByRole('tab', { name: 'Selected item' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    // Files lists no other place under this link: it says why, with the way back.
    await press(page.getByRole('tab', { name: 'Data' }));
    await expect(entries(page).locator('.efs-entries-no-place')).toHaveText(
      "This link doesn't open a folder here, so nothing is listed. The Preview says why.",
    );
    await expect(entries(page).locator('.efs-entry')).toHaveCount(0);
    chain.step(
      '#/<anvil #0>/Docs/a.txt: no Docs there; the Preview says so and is the pane shown; Entries lists nothing',
    );

    await press(entries(page).locator('.efs-entries-browse'));
    await expect.poll(() => new URL(page.url()).hash).toBe('#/');
    await press(page.getByRole('tab', { name: 'Data' }));
    await expect(row(page, 'notes')).toBeVisible();
    await chain.idle(500);
    chain.step('Browse the shared folder: the root listed again');
  } finally {
    await chain.finish();
  }
});

test("a path link carrying the sender's Lens reads its names in that Lens: an entry only the sender shows opens, said to be their view; without it, not there", async ({
  page,
}) => {
  const chain = await testChain(
    'client-folders-path-lens',
    "notes/todo.txt by anvil #0 in the seeded Directory; anvil #6 (outside the default Lens) adds notes/shared.txt in #0's notes/ and pet.txt at #0's address. A guest opens both by path links carrying the Lens [#6, #0].",
  );
  try {
    await withNotes(chain, 'seeded');
    await chain.actAs?.(0, async ({ efs, account }) => ({
      account0: account,
      p0: efs.lens.principalOf(account as never) as string,
    }));
    await chain.actAs?.(6, async ({ files, lens, writer, efs, account, save }) => {
      const notes = { kind: 'folder' as const, directory: chain.ids.notes as `0x${string}` };
      const home = { kind: 'home' as const, address: chain.ids.account0 as `0x${string}` };
      for (const [folder, name] of [
        [notes, 'shared.txt'],
        [home, 'pet.txt'],
      ] as const) {
        await save(
          await files.planCreateFile(efs, writer, {
            folder,
            name,
            content: new TextEncoder().encode(`${name} by #6\n`),
            lens,
          }),
        );
      }
      return { p6: efs.lens.principalOf(account as never) as string };
    });
    const root = (JSON.parse(chain.deployment) as { root: { directoryRecordId: string } }).root
      .directoryRecordId;
    // The sender's view: the sender first, then the folder's (and the address's) creator.
    const suggested = suggestLens({ principals: [chain.ids.p6, chain.ids.p0] } as never);
    const go = (hash: string) =>
      page.evaluate((h) => {
        location.hash = h;
      }, hash);
    const text = preview(page).locator('.efs-preview-text');
    const notice = page.locator('.efs-suggested-view');
    const noPath = preview(page).locator('.efs-preview-no-path');

    const pathLink = link({
      kind: 'path',
      folder: root as never,
      names: ['notes', 'shared.txt'],
      suggested,
    });
    await open(page, chain, `./#/${pathLink}`);
    await expect(text).toHaveText('shared.txt by #6\n');
    await expect(notice).toContainText("The sender's suggested view");
    // The file by its own link, still carrying the sender's Lens.
    await expect.poll(() => new URL(page.url()).hash).toMatch(/^#\/@.+\/~efs\/o\/0x[0-9a-f]{64}$/);
    chain.step(
      "A path link with the Lens [#6, #0]: #6's notes/shared.txt opens, said to be their view",
    );

    await go(`#/~efs/o/${root}/notes/shared.txt`);
    await expect(noPath).toContainText(/Nothing named\W+shared\.txt\W+is on this path/);
    await expect(notice).toHaveCount(0);
    chain.step("The same path in the reader's own view: shared.txt isn't there");

    const homeLink = link({
      kind: 'home',
      address: chain.ids.account0 as never,
      names: ['pet.txt'],
      suggested,
    });
    await go(`#/${homeLink}`);
    await expect(text).toHaveText('pet.txt by #6\n');
    await expect(notice).toContainText("The sender's suggested view");
    await expect.poll(() => new URL(page.url()).hash).toMatch(/^#\/@.+\/~efs\/o\/0x[0-9a-f]{64}$/);
    chain.step("A home link with names and the Lens [#6, #0]: #6's pet.txt at #0's address opens");

    await go(`#/${chain.ids.account0}/pet.txt`);
    await expect(noPath).toContainText(/Nothing named\W+pet\.txt\W+is on this path/);
    await expect(notice).toHaveCount(0);
    await chain.idle(500);
    chain.step("The same names at the address in the reader's own view: pet.txt isn't there");
  } finally {
    await chain.finish();
  }
});

for (const scheme of ['light', 'dark'] as const) {
  test(`320 px: the listing fits with no sideways scroll; keyboard opens a folder; axe clean (${scheme})`, async ({
    page,
  }) => {
    const chain = await testChain(
      `client-folders-narrow-${scheme}`,
      'notes/todo.txt under the realm root.',
    );
    try {
      await withNotes(chain);
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width: 320, height: 640 });
      // The site has a home (efs.config.json `home`, as `pnpm demo:humanode` sets it): the bare
      // address would open it, so the root is asked for by its own link, `#/`.
      await chain.attach(page);
      await serveConfig(page, { ...TEST_CONFIG, home: HOME });
      await serveDeployment(page, chain.deployment);
      const rpcCalls = countRpc(page);
      await page.goto('./#/');
      await booted(page);
      await press(page.getByRole('tab', { name: 'Data' }));
      await expect(row(page, 'notes')).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(0);

      // The root's Data head says where the site's home is (PM 2026-12-11, interim until root
      // marks): its path, a link to the configured home as is, and who set it. Config only: no
      // chain read, and never counted in the root's totals.
      await chain.idle(500);
      const before = rpcCalls.length;
      await press(page.getByRole('tab', { name: 'Data' }));
      const overview = page.locator('efs-files-overview');
      const home = overview.locator('.efs-overview-home');
      await expect(home).toHaveText(
        /^\s*This site's home is\W*\/humanode\/\W*\.\s*Set by this site, not by the folder\.\s*$/,
      );
      const homeLink = home.getByRole('link', { name: '/humanode/' });
      await expect(homeLink).toHaveAttribute('href', HOME);
      await expect(homeLink.locator('bdi')).toHaveAttribute('translate', 'no');
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(0);
      await chain.idle(500);
      expect(rpcCalls.length).toBe(before);
      if (HOME_SHOTS && scheme === 'light') {
        mkdirSync(HOME_SHOTS, { recursive: true });
        await page.screenshot({ path: `${HOME_SHOTS}/root-home-320.png` });
        // The same at 1440 px (the panes side by side), for the report; then back.
        await page.setViewportSize({ width: 1440, height: 900 });
        await expect(home).toBeVisible();
        await page.screenshot({ path: `${HOME_SHOTS}/root-home-1440.png` });
        await page.setViewportSize({ width: 320, height: 640 });
        await press(page.getByRole('tab', { name: 'Data' }));
      }
      await press(page.getByRole('tab', { name: 'Data' }));
      await row(page, 'notes').locator('button.efs-entry-open').focus();
      await page.keyboard.press('Enter');
      await expect(row(page, 'todo.txt')).toBeVisible();
      const violations = (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations.map(
        (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
      );
      expect(violations).toEqual([]);

      // Back at the root (kept in this tab's memory), the link opens the home. With the node
      // refusing from here on, nothing more reaches the transcript.
      await rpcDown(page);
      await press(crumbs(page).first());
      await expect.poll(() => new URL(page.url()).hash).toBe('#/');
      await frontTab(page, 'Data');
      await press(page.locator('efs-files-overview a.efs-overview-home-link'));
      await expect.poll(() => new URL(page.url()).hash).toBe(HOME);
    } finally {
      await chain.finish();
    }
  });
}

/** Issue 119's case, live until the lead records it (replay skips a case with no transcript). */
const WIKI_FILTER = 'client-wiki-filter';

test("the Wiki's page doesn't follow the Files filter (issue 119): All, Folders, All, the README throughout; an empty folder still has none", async ({
  page,
}) => {
  test.skip(
    CHAIN_MODE === 'replay' && !existsSync(`tests/e2e/transcripts/${WIKI_FILTER}.json`),
    'not recorded yet: live only',
  );
  const chain = await testChain(
    WIKI_FILTER,
    'README.md and notes.txt named at the shared path games/ by anvil #0 (no folders there).',
  );
  // Every state the Wiki is ever in, from the first frame: "no front page" must never show at
  // games/, not even for a moment between two reads.
  await page.addInitScript(() => {
    const w = window as unknown as { noFrontSeen: string[] };
    w.noFrontSeen = [];
    new MutationObserver(() => {
      if (document.querySelector('efs-files-wiki .efs-wiki-empty'))
        w.noFrontSeen.push(location.hash);
    }).observe(document, { childList: true, subtree: true });
  });
  const noFrontSeen = () =>
    page.evaluate(() => (window as unknown as { noFrontSeen: string[] }).noFrontSeen);
  try {
    await chain.actAs?.(0, async ({ files, lens, writer, efs, save }) => {
      const games = { kind: 'path', words: ['games'] } as const;
      for (const [name, text] of [
        ['README.md', '# The games\n'],
        ['notes.txt', 'Scores.\n'],
      ] as const)
        await save(
          await files.planCreateFile(efs, writer, {
            folder: games,
            name,
            content: new TextEncoder().encode(text),
            lens,
          }),
        );
      return {};
    });
    chain.step('anvil #0 names README.md and notes.txt at the shared path games/');

    const wiki = page.locator('efs-files-wiki');
    const body = wiki.locator('.efs-readme-body');
    const filter = entries(page).locator('wa-dropdown.efs-entries-filter');
    const settled = () => expect(page.locator('[data-reading]')).toHaveCount(0);
    await open(page, chain, './#/games/');
    await expect(row(page, 'notes.txt')).toBeVisible();
    await expect(body.locator('h3')).toHaveText('The games');
    chain.step('games/ under All: its README in the Wiki');

    await pick(filter, 'folder');
    await expect(row(page, 'notes.txt')).toHaveCount(0);
    await expect(entries(page)).toContainText('Nothing to show here.');
    await settled();
    await expect(body.locator('h3')).toHaveText('The games');
    await expect(wiki.locator('.efs-wiki-empty')).toHaveCount(0);
    chain.step('Folders: no rows in Files, and the Wiki keeps the README');

    await pick(filter, 'all');
    await expect(row(page, 'notes.txt')).toBeVisible();
    await settled();
    await expect(body.locator('h3')).toHaveText('The games');
    expect(await noFrontSeen(), 'never "no front page" at games/').toEqual([]);
    chain.step('All again: the rows, and the same README');

    // A place with no wiki page still says so, through the same filter: an unregistered path.
    await pick(filter, 'folder');
    await page.evaluate(() => {
      location.hash = '#/games/none-here/';
    });
    await expect(wiki.locator('.efs-wiki-empty')).toContainText(
      'This folder has no front page yet.',
    );
    chain.step('Folders, at a path nobody named anything at: "no front page", as ever');
  } finally {
    await chain.finish();
  }
});
