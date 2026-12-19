// Shared steps for the folder tests (folder-writes.spec.ts, a11y-files.spec.ts): the page's
// seeded randomness, opening the realm root connected as anvil #6, entries prepared from Node,
// and the listing's and dialogs' locators. The chain and wallet come from chain.ts.

import type { Locator, Page } from '@playwright/test';
import type { TestChain } from './chain.ts';
import { expect } from './edit-support.ts';
import { press } from './press.ts';
import { booted, serveConfig, serveDeployment } from './support.ts';

export const entries = (page: Page) => page.locator('efs-files-listing');
export const row = (page: Page, name: string) =>
  entries(page).locator('.efs-entry', {
    // A poll's row (poll-row.ts) names its file under its question.
    has: page.locator('.efs-entry-name, .efs-poll-row-file', { hasText: name }),
  });
/** What opens a row: its name's link, or a poll row's own button. */
export const OPEN = '.efs-entry-open, .efs-poll-row';
/** The folder listing's dialog (the Preview and a tag's list have their own, for tags). */
export const dialog = (page: Page) => page.locator('efs-files-listing wa-dialog.efs-folder-save');
export const send = (page: Page) => dialog(page).locator('wa-button.efs-folder-send');
/** A path folder's row in the place's "Folders" group (marked folders, through subFolders). */
export const folderRow = (page: Page, word: string) =>
  page.locator(`efs-files-subfolders section.efs-subfolders li.efs-subfolder[data-name="${word}"]`);

/**
 * A Rename's name field, once the dialog has shown: on wa-after-show it selects the name up to
 * its last dot (folder-save.ts). Playwright's fill selects all, then inserts in a second step; a
 * fill that lands before the dialog has shown can have that selection moved in between, and
 * "final.txt" replaces only "draft" (WebKit, CI run 49053522556: "final.txt.txt").
 */
export async function renameName(page: Page) {
  const name = dialog(page).locator('wa-input.efs-folder-name input');
  await expect
    .poll(() =>
      name.evaluate((el) => {
        const input = el as HTMLInputElement;
        const dot = input.value.lastIndexOf('.');
        const stem = dot > 0 ? dot : input.value.length;
        return input.selectionStart === 0 && input.selectionEnd === stem;
      }),
    )
    .toBe(true);
  return name;
}

/**
 * What the Files View's Add menu holds, by its item's class, in the menu's order. "Write the wiki page"
 * only where the place has none; "Start a poll" is the Governance View's own button
 * (`startPollButton`), not in this menu (data-views.ts).
 */
export const ADD_ITEMS = [
  'efs-new-folder',
  'efs-new-file',
  'efs-readme-write',
  'efs-upload',
  'efs-new-video-link',
] as const;
export type AddItem = (typeof ADD_ITEMS)[number];
/** The Data pane's Add button (the menu's trigger). */
export const addButton = (page: Page) =>
  entries(page).locator('wa-dropdown.efs-add-menu > wa-button.efs-add');
export const addItem = (page: Page, item: AddItem) =>
  entries(page).locator(`wa-dropdown.efs-add-menu > wa-dropdown-item.${item}`);

/** The Data View buttons (Files, Governance, Media, Tagged), each by its id. */
export const viewButton = (page: Page, view: string) =>
  page.locator(`efs-files-data-views wa-radio.efs-data-view[data-view="${view}"]`);

/** Chooses a Data View by its button, and waits until it is the one checked. */
export async function chooseView(page: Page, view: string): Promise<void> {
  await press(viewButton(page, view));
  await expect(viewButton(page, view)).toHaveAttribute('aria-checked', 'true');
}

/** Fronts a pane's tab where the panes are tabs; side by side (no tab), nothing to do. */
export async function frontTab(page: Page, name: string): Promise<void> {
  const tab = page.getByRole('tab', { name, exact: true });
  if (await tab.isVisible()) await press(tab);
}

/**
 * The Selected item's name: its heading above the pane (a listed entry), else the Preview's own
 * title (a file opened by its object link). Only one of them is drawn.
 */
export const itemName = (page: Page) =>
  page
    .locator('.efs-selected-head:not([hidden]) .efs-selected-name')
    .or(page.locator('efs-files-preview .efs-preview-title'));

/**
 * Wide enough that the tree is a column beside the panes (93 rem, shell.ts NAVIGATION_ROOM_REM):
 * for the tree's own tests (narrower, it is a drawer behind the nav button).
 */
export async function treeAsColumn(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1512, height: 900 });
}

/** The Tagged View, where a place lists what is tagged there (data-views.ts): chosen if it isn't. */
export async function showTagged(page: Page): Promise<void> {
  const button = viewButton(page, 'tagged');
  await expect(button).toBeVisible();
  if ((await button.getAttribute('aria-checked')) !== 'true') await chooseView(page, 'tagged');
}

/** "Start a poll": the Governance View's one create action, a button of its own. */
export const startPollButton = (page: Page) =>
  entries(page).locator('wa-button.efs-add-only.efs-start-poll');

/** Opens Start a poll: the Governance View, then its own button. */
export async function startPollForm(page: Page): Promise<void> {
  await chooseView(page, 'governance');
  await press(startPollButton(page));
}

/** Chooses `item` from the Data pane's Add menu, by pointer. */
export async function addNew(page: Page, item: AddItem): Promise<void> {
  await press(addButton(page));
  await expect(addItem(page, item)).toBeVisible();
  await press(addItem(page, item));
}

/**
 * Chooses `item` from the Add menu by keyboard: Enter on Add opens the menu with its first item
 * focused, the arrow keys move down to `item`, Enter chooses it.
 */
export async function addByKeys(page: Page, item: AddItem): Promise<void> {
  await addButton(page).focus();
  await expect(addButton(page)).toBeFocused();
  await page.keyboard.press('Enter');
  const items = entries(page).locator('wa-dropdown.efs-add-menu > wa-dropdown-item');
  await expect(items.first()).toBeFocused();
  // The items this menu holds here (Write the wiki page only where there is no wiki.md or README.md), in order.
  const held = await items.evaluateAll((els) =>
    els.map((el) => [...el.classList].find((c) => c.startsWith('efs-')) ?? ''),
  );
  const at = held.indexOf(item);
  expect(at, `${item} in the Add menu`).toBeGreaterThanOrEqual(0);
  for (let i = 0; i < at; i++) await page.keyboard.press('ArrowDown');
  await expect(addItem(page, item)).toBeFocused();
  await page.keyboard.press('Enter');
}

/**
 * New files and folders get a random CREATE salt, which is in the planner's reads and the signed
 * transaction: a replay can only match a recording if the page draws the same bytes. So this spec
 * seeds the page's crypto.getRandomValues with a fixed sequence (record and replay alike). The
 * app is unchanged; nothing here is a protocol stand-in.
 *
 * Only the SDK's draws come from the sequence: its 32-byte salts and 16-byte ids. Everything else
 * (Web Awesome's 21-byte element ids) comes from the real generator, so a component added to the
 * page never shifts the next salt (a List/Icons switch once broke every create replay).
 */
export async function seededRandom(page: Page): Promise<void> {
  await page.addInitScript(() => {
    // The generator's state lives in the tab's sessionStorage, so a reload continues the sequence
    // and a reload-then-create can never reuse a salt.
    const KEY = 'efs-test-rng';
    let x = Number(sessionStorage.getItem(KEY) ?? 0x2545f491) | 0 || 0x2545f491;
    const real = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = <T extends ArrayBufferView | null>(array: T): T => {
      if (!array) return array;
      if (array.byteLength !== 16 && array.byteLength !== 32) {
        real(new Uint8Array(array.buffer as ArrayBuffer, array.byteOffset, array.byteLength));
        return array;
      }
      const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
      for (let i = 0; i < bytes.length; i++) {
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        bytes[i] = x & 0xff;
      }
      sessionStorage.setItem(KEY, String(x));
      return array;
    };
  });
}

/** Chains whose fixture files are named at the shared root already (fixtureAtRoot). */
const rooted = new WeakSet<TestChain>();

/**
 * The fixture seed's files (readme.txt, big.bin, remote.txt, kite.txt) named at the realm's shared
 * root by their author, anvil #0 (the default Lens's principal), in one send from Node: the same
 * files (one subject each, linked), at `#/`. Since the root became the SDK's shared root (RootRef),
 * the seed's own folder is the deployment's seeded Directory, an ordinary folder opened by its own
 * link, so `#/` starts empty. Once per chain; marked in replay like any actAs.
 */
export async function fixtureAtRoot(chain: TestChain): Promise<void> {
  if (rooted.has(chain)) return;
  rooted.add(chain);
  const seed = (
    JSON.parse(chain.deployment) as { seed?: { files?: { name: string; subjectId: string }[] } }
  ).seed;
  await chain.actAs?.(0, async ({ files, root, lens, writer, efs, save: done }) => {
    const seeded = seed?.files ?? [];
    if (seeded.length === 0) throw new Error('fixtureAtRoot: the deployment names no seed files');
    await done(
      await files.planLinkEntries(efs, writer, {
        entries: seeded.map((f) => ({
          folder: root,
          name: f.name,
          target: { kind: 'file', subject: f.subjectId as never },
        })),
        lens,
      }),
    );
  });
  chain.step("anvil #0 names the fixture seed's files at the shared root (one send)");
}

/** The realm root (`#/`, the shared root) with the fixture's files named there, as a guest. */
export async function openRootAsGuest(page: Page, chain: TestChain): Promise<void> {
  await fixtureAtRoot(chain);
  await seededRandom(page);
  await chain.attach(page);
  await serveConfig(page);
  await serveDeployment(page, chain.deployment);
  await page.goto('./#/');
  await booted(page);
  await expect(row(page, 'readme.txt')).toBeVisible();
}

export async function openRoot(page: Page, chain: TestChain): Promise<void> {
  await openRootAsGuest(page, chain);
  await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
  await expect(page.locator('wa-dialog.efs-wallet-dialog')).toContainText(
    /Your wallet is on .*Testnet/,
  );
  await page.keyboard.press('Escape');
  chain.step('Open the realm root; connect as anvil #6');
}

/** A text file `name` at the realm root, created from Node as anvil `index`. */
export async function fileAtRoot(chain: TestChain, index: number, name: string, text: string) {
  await chain.actAs?.(index, async ({ files, root, lens, writer, efs, save: done }) => {
    const review = (await done(
      await files.planCreateFile(efs, writer, {
        folder: root,
        name,
        content: new TextEncoder().encode(text),
        lens,
      }),
    )) as { file: { subject: string } };
    return { [`${name}@${index}`]: review.file.subject };
  });
}

/**
 * docs/ by anvil #0 (the fixture seed's author) at the realm root, empty: the folder the seed made
 * before efs-fixture-seed/6 put its files at the root, for tests that need a folder to go into.
 */
export async function withDocs(chain: TestChain): Promise<void> {
  await chain.actAs?.(0, async ({ files, root, lens, writer, efs, save: done }) => {
    const made = (await done(
      await files.planCreateFolder(efs, writer, { folder: root, name: 'docs', lens }),
    )) as { created: import('@efs/sdk/files').FolderRef };
    return { docs: made.created.directory as string };
  });
  chain.step('anvil #0 creates docs/ at the realm root');
}

/** inbox/ and archive/ by anvil #6 at the root; note.txt and sub/ inside inbox/. */
export async function withInbox(chain: TestChain): Promise<void> {
  await chain.actAs?.(6, async ({ files, root, lens, writer, efs, save: done }) => {
    const folderIn = async (parent: import('@efs/sdk/files').ParentRef, name: string) =>
      (
        (await done(await files.planCreateFolder(efs, writer, { folder: parent, name, lens }))) as {
          created: import('@efs/sdk/files').FolderRef;
        }
      ).created;
    const inbox = await folderIn(root, 'inbox');
    await folderIn(root, 'archive');
    await done(
      await files.planCreateFile(efs, writer, {
        folder: inbox,
        name: 'note.txt',
        content: new TextEncoder().encode('note\n'),
        lens,
      }),
    );
    await folderIn(inbox, 'sub');
  });
}

export const picker = (page: Page) => page.locator('efs-files-folder-picker');
export const pickerRow = (page: Page, name: string) =>
  picker(page).locator('.efs-entry', { has: page.locator('.efs-entry-name', { hasText: name }) });
export const moveHere = (page: Page) => dialog(page).locator('wa-button.efs-move-here');

/** The poll shown as the Selected item: a poll is drawn there, never in a pane of its own. */
export const selectedPoll = (page: Page) =>
  page.locator('efs-pane-host .efs-selected-drawn efs-files-poll');

/** Selects the poll `name` from the Governance View: it opens as the Selected item. */
export async function openPoll(page: Page, name: string): Promise<void> {
  await chooseView(page, 'governance');
  await press(row(page, name).locator(OPEN));
  await expect(selectedPoll(page)).toBeVisible();
}

/**
 * New folder is not offered here (inside a folder object, or at an address): the Add menu keeps the
 * item, unavailable, with its reason. Closes the menu again.
 */
export async function expectNoNewFolder(page: Page): Promise<void> {
  await press(addButton(page));
  const item = addItem(page, 'efs-new-folder');
  await expect(item).toHaveAttribute('data-unavailable', '');
  await expect(item.locator('.efs-no-new-folder')).toContainText("New folder isn't offered here");
  await page.keyboard.press('Escape');
  await expect(item).toBeHidden();
}

/**
 * New text file `name` here, written as `text`, reviewed (`check` looks at the review first) and
 * sent; once saved it opens by its link, and the page goes back to where it was (a link followed in
 * the app), so the caller can read the row.
 */
export async function newTextFile(
  page: Page,
  name: string,
  text: string,
  check?: (review: Locator) => Promise<void>,
): Promise<void> {
  const back = new URL(page.url()).hash;
  const editor = page.locator('efs-files-preview efs-file-editor');
  await addNew(page, 'efs-new-file');
  await dialog(page).locator('wa-input.efs-folder-name input').fill(name);
  await press(dialog(page).locator('wa-button.efs-folder-write'));
  await expect(dialog(page)).not.toHaveAttribute('open');
  await editor.locator('textarea.efs-edit-text').fill(text);
  await press(editor.locator('wa-button.efs-edit-review-button'));
  const review = page.locator('wa-dialog.efs-edit-review');
  await expect(review).toContainText(/Creates/);
  await check?.(review);
  await press(review.locator('wa-button.efs-review-send'));
  await expect.poll(() => new URL(page.url()).hash).toContain('/~efs/o/');
  await page.evaluate((h) => {
    location.hash = h;
  }, back);
}

/** Where the page's sticky stack ends (px from the window's top): its parts that are sticky now. */
export function stickyBottom(page: Page): Promise<number> {
  return page.evaluate(() => {
    const wa = document.querySelector('wa-page');
    const parts = [
      ...(wa?.shadowRoot?.querySelectorAll(
        '[part~="banner"], [part~="header"], [part~="subheader"]',
      ) ?? []),
    ];
    const strip = wa
      ?.querySelector('efs-pane-host wa-tab-group.efs-pane-tabs')
      ?.shadowRoot?.querySelector('[part~="nav"]');
    if (strip) parts.push(strip);
    const sticky = parts.filter((p) => getComputedStyle(p).position === 'sticky');
    return Math.max(0, ...sticky.map((p) => p.getBoundingClientRect().bottom));
  });
}

/**
 * 'clear' when `control` is drawn in the window with nothing over it: its top below the sticky
 * stack ({@link stickyBottom}), its bottom inside the window, and its centre hitting the control
 * itself (not a floating banner or anything else on top). Otherwise what is wrong.
 */
export async function unobscured(page: Page, control: Locator): Promise<string> {
  const bottom = await stickyBottom(page);
  return control.evaluate((el, stack) => {
    const box = el.getBoundingClientRect();
    if (box.height === 0) return 'not drawn';
    if (box.top < stack) return `under the sticky stack (top ${box.top}, stack bottom ${stack})`;
    if (box.bottom > innerHeight)
      return `below the window (bottom ${box.bottom}, window ${innerHeight})`;
    const root = el.getRootNode() as Document | ShadowRoot;
    const hit = root.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    if (hit !== null && (hit === el || el.contains(hit))) return 'clear';
    return `covered by ${hit ? `${hit.tagName.toLowerCase()}.${[...hit.classList].join('.')}` : 'nothing'}`;
  }, bottom);
}

/**
 * The guard for a scan that covers what {@link stickyExempt} leaves out elsewhere: each of `names`
 * is listed, with its Tag and lens buttons, and each is {@link unobscured} now.
 */
export async function rowControlsClear(page: Page, names: readonly string[]): Promise<void> {
  for (const name of names) {
    const entry = row(page, name);
    await expect(entry, `${name} is listed`).toHaveCount(1);
    for (const control of ['wa-button.efs-entry-tag', 'wa-button.efs-lens-toggle']) {
      const button = entry.locator(control);
      await expect(button, `${name} has ${control}`).toHaveCount(1);
      expect(await unobscured(page, button), `${name}'s ${control}`).toBe('clear');
    }
  }
}

/** The attribute {@link stickyExempt} puts on the entries the page's sticky stack covers. */
export const UNDER_STICKY = 'data-e2e-under-sticky';

/**
 * Marks the listing entries the page's sticky stack covers right now, for an axe scan to leave out
 * (`.exclude(`[${UNDER_STICKY}]`)`), and returns their names. A row scrolled under the sticky
 * header is ordinary scrolling (focus is kept clear by the scroll padding: shell/sticky-inset.ts),
 * but axe's target-size rule reads its controls as "partially obscured", so a scan taken scrolled
 * down fails or passes on where the scroll happened to stop. Every other entry, and every rule, is
 * still scanned. Three guards keep the exemption from hollowing the scan:
 * - only an entry the stack's bottom edge crosses, or one wholly under it, is marked, measured
 *   from the stack's own parts (the same parts sticky-inset.ts sums) at the moment of the scan;
 * - `subject`, the row the test is about, must be wholly clear of the stack and in the window, so
 *   it is scanned (the test fails rather than exempt its own subject);
 * - at most as many entries as the stack's height can cover are marked (rows wholly under it,
 *   plus the one its edge crosses), and the names are printed.
 * Call {@link clearStickyExempt} after the scan. Leaving a row out leaves out every rule on it.
 * The one test that uses it ("a part declined mid-upload, scrolled down", folder-writes) leaves out
 * realm-root rows (readme.txt, big.bin, remote.txt when last run). a11y-files' "New folder by
 * keyboard" scans those rows whole in its first scan ('listing'): the realm root, every wcag22aa
 * rule, guarded there by {@link rowControlsClear} (each row's Tag and lens buttons in the window
 * with nothing over them), so it fails, saying why, the day that scan stops covering them.
 */
export async function stickyExempt(page: Page, subject: Locator): Promise<string[]> {
  const subjectBox = await subject.boundingBox();
  const stack = await stickyBottom(page);
  const found = await page.evaluate(
    ([attr, bottom]) => {
      const marked: { name: string; height: number }[] = [];
      for (const li of document.querySelectorAll('efs-files-listing li.efs-entry')) {
        const box = li.getBoundingClientRect();
        // In the window and reaching up under the stack's bottom edge: crossed by it or wholly under.
        if (box.height > 0 && box.bottom > 0 && box.top < bottom) {
          li.setAttribute(attr, '');
          const name = li.querySelector('.efs-entry-name, .efs-poll-row-file')?.textContent ?? '';
          marked.push({ name: name.trim(), height: box.height });
        }
      }
      return { bottom, marked, window: innerHeight };
    },
    [UNDER_STICKY, stack] as const,
  );
  expect(subjectBox, 'the subject row is drawn').not.toBeNull();
  const box = subjectBox as { y: number; height: number };
  expect(box.y, 'the subject row is wholly clear of the sticky stack').toBeGreaterThanOrEqual(
    found.bottom,
  );
  expect(box.y + box.height, 'the subject row is in the window').toBeLessThanOrEqual(found.window);
  const shortest = Math.min(Infinity, ...found.marked.map((m) => m.height));
  const most = found.marked.length === 0 ? 0 : Math.floor(found.bottom / shortest) + 1;
  expect(found.marked.length, 'no more entries than the stack can cover').toBeLessThanOrEqual(most);
  console.log(
    `axe: left out ${found.marked.length} entr${found.marked.length === 1 ? 'y' : 'ies'} under the sticky stack (its bottom at ${Math.round(found.bottom)} px): ${found.marked.map((m) => m.name).join(', ') || 'none'}`,
  );
  return found.marked.map((m) => m.name);
}

/** Takes off the marks {@link stickyExempt} put on. */
export async function clearStickyExempt(page: Page): Promise<void> {
  await page.evaluate((attr) => {
    for (const el of document.querySelectorAll(`[${attr}]`)) el.removeAttribute(attr);
  }, UNDER_STICKY);
}
