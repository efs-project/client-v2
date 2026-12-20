import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { choose, press } from './press.ts';
import { booted, openSettings, rpcDown, serveConfig, serveDeployment } from './support.ts';

const indicator = (page: Page) => page.locator('efs-network-indicator');
const rpcList = (page: Page) => page.locator('efs-endpoint-list').first();

async function addEndpoint(page: Page, url: string, label = ''): Promise<void> {
  const list = rpcList(page);
  const urlInput = list.locator('wa-input[name="url"] input');
  await urlInput.fill(url);
  await expect(urlInput).toHaveValue(url);
  await list.locator('wa-input[name="label"] input').fill(label);
  await press(list.getByRole('button', { name: 'Add' }));
}

test('appearance is saved, applied before first paint on reload, and follows the system', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('./');
  await booted(page);
  await expect(page.locator('html')).toHaveClass(/\bwa-dark\b/);
  await expect(page.locator('html')).toHaveClass(/\befs-theme-cypher\b/);

  await openSettings(page);
  await press(page.getByRole('radio', { name: 'Light' }));
  await expect(page.locator('html')).toHaveClass(/\bwa-light\b/);
  await choose(page.locator('wa-select[label="Theme"]'), page.locator('wa-option[value="paper"]'));
  await expect(page.locator('html')).toHaveClass(/\befs-theme-paper\b/);
  await expect(page.locator('html')).toHaveClass(/\bwa-brand-indigo\b/);

  // Captured when parsing ends, before any module script has run: the classic probe's work.
  await page.addInitScript(() => {
    document.addEventListener('readystatechange', () => {
      if (document.readyState === 'interactive') {
        (window as unknown as { __efsFirstClass: string }).__efsFirstClass =
          document.documentElement.className;
      }
    });
  });
  await page.reload();
  await booted(page);
  const first = await page.evaluate(
    () => (window as unknown as { __efsFirstClass: string }).__efsFirstClass,
  );
  expect(first).toMatch(/\bwa-light\b/);
  expect(first).toMatch(/\befs-theme-paper\b/);

  await openSettings(page);
  await press(page.getByRole('radio', { name: 'System' }));
  await expect(page.locator('html')).toHaveClass(/\bwa-dark\b/);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveClass(/\bwa-light\b/);
});

test('RPC endpoints: add, validate, reorder, disable; the SDK uses exactly that order', async ({
  page,
}) => {
  await serveConfig(page);
  await serveDeployment(page);
  const rpc = await rpcDown(page);
  const firstAfter = async (mark: number) => {
    await expect.poll(() => rpc.length).toBeGreaterThan(mark);
    return rpc[mark]?.origin;
  };
  /** The session has pinned (here: UNKNOWN) and no request is still in flight. */
  const settled = async () => {
    await expect(page.locator('efs-network-indicator wa-button')).toHaveAttribute(
      'data-status',
      'PINNED',
    );
    let last = -1;
    await expect
      .poll(
        () => {
          const same = rpc.length === last;
          last = rpc.length;
          return same;
        },
        { intervals: [250] },
      )
      .toBe(true);
  };
  await page.goto('./');
  await booted(page);
  // The SDK tries the operator's endpoint; nobody answers, so the header says so.
  expect(await firstAfter(0)).toBe('https://rpc.example.net');
  await expect(indicator(page)).toContainText('Testnet');
  await expect(indicator(page)).toContainText('unreachable');

  await openSettings(page);
  await expect(page.locator('[data-section="network"]')).toContainText(
    "Couldn't check the EFS deployment",
  );
  await expect(page.locator('[data-section="network"]')).toContainText('RPC_UNAVAILABLE');
  await addEndpoint(page, 'http://rpc.example.org/');
  await expect(rpcList(page).getByRole('alert')).toContainText(
    'Plain http:// is only allowed for a node on this computer',
  );
  await addEndpoint(page, 'https://user:pw@rpc.example.org/');
  await expect(rpcList(page).getByRole('alert')).toContainText('Remove the user name and password');

  await addEndpoint(page, 'http://127.0.0.1:8545', 'My node');
  await expect(rpcList(page).locator('li')).toHaveCount(2);
  await settled();
  let mark = rpc.length;
  await press(rpcList(page).getByRole('button', { name: /Move\W+My node\W+up/ }));
  // A new SDK instance, and its first request goes to the user's first endpoint.
  expect(await firstAfter(mark)).toBe('http://127.0.0.1:8545');

  // The choice survives a reload.
  await settled();
  mark = rpc.length;
  await page.reload();
  await booted(page);
  expect(await firstAfter(mark)).toBe('http://127.0.0.1:8545');

  // With every endpoint off, the SDK is closed, and the File Browser says why and links to the fix.
  await openSettings(page);
  for (const name of ['My node', 'Example RPC']) {
    await press(rpcList(page).locator('wa-switch', { hasText: name }));
  }
  await expect(indicator(page)).toContainText('no endpoint');
  mark = rpc.length;
  await page.keyboard.press('Escape');
  const main = page.getByRole('main');
  await expect(
    main.getByText('Every RPC endpoint for this network is turned off').first(),
  ).toBeVisible();
  await press(main.getByRole('button', { name: 'Open network settings' }).first());
  await expect(page.locator('[data-section="network"] h3')).toBeFocused();
  expect(rpc.length).toBe(mark);
});

type StoredRpcs = { network?: { overrides?: Record<string, { rpcs?: Endpoint[] }> } };
type Endpoint = { url: string; label?: string; enabled: boolean };

/** The settings record as stored (the efs-client database, platform/settings/store.ts). */
const storedSettings = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<StoredRpcs | undefined>((done, fail) => {
        const open = indexedDB.open('efs-client', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('settings');
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const get = db.transaction('settings').objectStore('settings').get('user');
          get.onsuccess = () => {
            db.close();
            done(get.result as StoredRpcs | undefined);
          };
          get.onerror = () => fail(get.error);
        };
      }),
  );
const storedRpcs = async (page: Page) =>
  (await storedSettings(page))?.network?.overrides?.testnet?.rpcs?.map((e) => [e.url, e.enabled]);

test('two endpoint presses with no redraw between them: both are kept (Issue 226)', async ({
  page,
}) => {
  await serveConfig(page);
  await serveDeployment(page);
  await rpcDown(page);
  await page.goto('./');
  await booted(page);
  await openSettings(page);
  await addEndpoint(page, 'http://127.0.0.1:8545', 'My node');
  await expect(rpcList(page).locator('li')).toHaveCount(2);
  await expect
    .poll(() => storedRpcs(page))
    .toEqual([
      ['https://rpc.example.net/', true],
      ['http://127.0.0.1:8545/', true],
    ]);

  // Both switches pressed in one task: the second press's change comes before the first save
  // has redrawn the list, so it is drawn from the same list as the first.
  await page.evaluate(() => {
    const list = document.querySelector('efs-endpoint-list');
    const switches = [...(list?.querySelectorAll<HTMLElement>('wa-switch') ?? [])];
    if (switches.length !== 2) throw new Error(`expected two switches, found ${switches.length}`);
    for (const s of switches) s.click(); // press-raw: both presses in one task, which press() can't give
  });
  await expect(indicator(page)).toContainText('no endpoint');
  await expect
    .poll(() => storedRpcs(page))
    .toEqual([
      ['https://rpc.example.net/', false],
      ['http://127.0.0.1:8545/', false],
    ]);
  const switchesOn = () =>
    rpcList(page)
      .locator('wa-switch')
      .evaluateAll((all) => all.map((s) => (s as HTMLElement & { checked: boolean }).checked));
  await expect.poll(switchesOn).toEqual([false, false]);

  await page.reload();
  await booted(page);
  await expect(indicator(page)).toContainText('no endpoint');
  expect(await storedRpcs(page)).toEqual([
    ['https://rpc.example.net/', false],
    ['http://127.0.0.1:8545/', false],
  ]);
  await openSettings(page);
  await expect.poll(switchesOn).toEqual([false, false]);
});

test('an imported list with one address twice keeps it once, off if a copy was off, and says so (Issue 226)', async ({
  page,
}) => {
  await serveConfig(page);
  await serveDeployment(page);
  await rpcDown(page);
  await page.goto('./');
  await booted(page);
  await openSettings(page);
  await page.locator('efs-settings-panel input[type="file"]').setInputFiles({
    name: 'efs-settings.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        schema: 'efs-settings/1',
        network: {
          overrides: {
            testnet: {
              rpcs: [
                { url: 'https://EXAMPLE.org', label: 'Mine', enabled: false },
                { url: 'https://example.org/', enabled: true },
              ],
            },
          },
        },
      }),
    ),
  });
  const places = page.locator('efs-settings-panel .efs-import-issues dt');
  const why = page.locator('efs-settings-panel .efs-import-issues dd');
  await expect(places).toHaveCount(1);
  await expect(places.nth(0)).toHaveText(/^\W*Testnet\W*:\W*RPC endpoints\W*, entry\W*2\W*$/);
  await expect(why.nth(0)).toHaveText(/^The same address as entry\W*1\W*: kept once/);
  await press(page.getByRole('button', { name: 'Replace settings' }));
  await expect(rpcList(page).locator('li')).toHaveCount(1);
  await expect(rpcList(page)).toContainText('Mine');
  await expect
    .poll(() =>
      rpcList(page)
        .locator('wa-switch')
        .evaluateAll((all) => all.map((s) => (s as HTMLElement & { checked: boolean }).checked)),
    )
    .toEqual([false]);
  await expect(indicator(page)).toContainText('no endpoint');
  expect(await storedRpcs(page)).toEqual([['https://example.org/', false]]);
});

test('a change in one tab reaches the other; a stale save is refused, not merged', async ({
  context,
}) => {
  const first = await context.newPage();
  const second = await context.newPage();
  // The second tab never hears the first, so it saves from a stale revision.
  await second.addInitScript(() => {
    Object.defineProperty(window, 'BroadcastChannel', { value: undefined, configurable: true });
  });
  const third = await context.newPage();
  for (const page of [first, second, third]) {
    await page.goto('./');
    await booted(page);
  }

  await openSettings(first);
  await press(first.getByRole('radio', { name: 'Light' }));
  await expect(first.locator('html')).toHaveClass(/\bwa-light\b/);
  // A listening tab updates by itself.
  await expect(third.locator('html')).toHaveClass(/\bwa-light\b/);

  await openSettings(second);
  await press(second.getByRole('radio', { name: 'Dark' }));
  await expect(second.locator('[data-section="appearance"]').locator('..')).toContainText(
    'changed in another tab',
  );
  // The refused tab now shows the stored (first tab's) settings.
  await expect(second.locator('html')).toHaveClass(/\bwa-light\b/);
});

test('settings export, reset and import round-trip', async ({ page }) => {
  await serveConfig(page);
  await page.goto('./');
  await booted(page);
  await openSettings(page);
  await addEndpoint(page, 'wss://node.example.org/ws', 'Socket');
  await expect(rpcList(page).locator('li')).toHaveCount(2);

  const downloading = page.waitForEvent('download');
  await press(page.getByRole('button', { name: 'Export' }));
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('efs-settings.json');
  const exported = readFileSync(await download.path(), 'utf8');
  expect(JSON.parse(exported)).toMatchObject({ schema: 'efs-settings/1' });
  expect(exported).toContain('wss://node.example.org/ws');

  await press(page.getByRole('button', { name: 'Reset all settings' }));
  await press(page.getByRole('button', { name: 'Reset everything' }));
  await expect(rpcList(page).locator('li')).toHaveCount(1);

  await page.locator('efs-settings-panel input[type="file"]').setInputFiles({
    name: 'efs-settings.json',
    mimeType: 'application/json',
    buffer: Buffer.from(exported),
  });
  await press(page.getByRole('button', { name: 'Replace settings' }));
  await expect(rpcList(page).locator('li')).toHaveCount(2);
  await expect(rpcList(page)).toContainText('Socket');
});

/** Makes the last-seen store as the app does on a first visit (apps/files/last-seen-db.ts). */
const makeLastSeen = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('efs-last-seen', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('places');
        open.onsuccess = () => {
          open.result.close();
          resolve();
        };
        open.onerror = () => reject(open.error);
      }),
  );
const databases = (page: Page) =>
  page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name ?? '').sort());

test('Clear cached places deletes the last-seen store, and nothing else (never the save journal)', async ({
  page,
}) => {
  await serveConfig(page);
  await page.goto('./');
  await booted(page);
  await makeLastSeen(page);
  expect(await databases(page)).toContain('efs-last-seen');
  const others = (await databases(page)).filter((n) => n !== 'efs-last-seen');
  await openSettings(page);
  await press(page.getByRole('button', { name: 'Clear cached places' }));
  await expect(page.locator('efs-settings-panel')).toContainText('Cleared.');
  await expect.poll(() => databases(page)).toEqual(others);
});

test('Reset all settings also clears cached places', async ({ page }) => {
  await serveConfig(page);
  await page.goto('./');
  await booted(page);
  await makeLastSeen(page);
  await openSettings(page);
  await addEndpoint(page, 'wss://node.example.org/ws', 'Socket');
  await press(page.getByRole('button', { name: 'Reset all settings' }));
  await expect(page.locator('efs-settings-panel')).toContainText(/cached places are cleared/);
  // Cancel clears nothing.
  await press(page.getByRole('button', { name: 'Cancel' }));
  expect(await databases(page)).toContain('efs-last-seen');
  await press(page.getByRole('button', { name: 'Reset all settings' }));
  await press(page.getByRole('button', { name: 'Reset everything' }));
  await expect(rpcList(page).locator('li')).toHaveCount(1);
  await expect.poll(() => databases(page)).not.toContain('efs-last-seen');
  // The settings themselves are still kept where they always are.
  expect(await databases(page)).toContain('efs-client');
});

test("an imported file says every part it won't keep, where and why, before anything is replaced", async ({
  page,
}) => {
  await serveConfig(page);
  await page.goto('./');
  await booted(page);
  await openSettings(page);
  await page.locator('efs-settings-panel input[type="file"]').setInputFiles({
    name: 'efs-settings.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        schema: 'efs-settings/1',
        appearance: { mode: 'sepia' },
        network: {
          overrides: {
            testnet: {
              rpcs: [
                { url: 'http://rpc.example.org/', label: 'Plain' },
                { url: 'wss://node.example.org/ws', label: 'Socket' },
              ],
            },
          },
        },
      }),
    ),
  });
  // Each part not kept, in Settings' own words (the network by its label), with why.
  const places = page.locator('efs-settings-panel .efs-import-issues dt');
  const why = page.locator('efs-settings-panel .efs-import-issues dd');
  await expect(places).toHaveCount(2);
  await expect(places.nth(0)).toHaveText('Color mode');
  await expect(why.nth(0)).toHaveText('Not a value this client accepts.');
  await expect(places.nth(1)).toHaveText(/^\W*Testnet\W*:\W*RPC endpoints\W*, entry\W*1\W*$/);
  await expect(why.nth(1)).toContainText(
    'Plain http:// is only allowed for a node on this computer',
  );
  await press(page.getByRole('button', { name: 'Replace settings' }));
  await expect(rpcList(page)).toContainText('Socket');
  await expect(rpcList(page)).not.toContainText('Plain');
});

test('bundling steps into one approval is on by default; turning it off is saved and kept', async ({
  page,
}) => {
  await page.goto('./');
  await booted(page);
  await openSettings(page);
  const bundle = page.locator('wa-switch.efs-bundle-steps');
  await expect(bundle).toHaveText(/Bundle steps into one approval when the wallet can/);
  await expect(bundle).toHaveAttribute('checked', '');

  await press(bundle);
  await expect(bundle).not.toHaveAttribute('checked');
  const downloading = page.waitForEvent('download');
  await press(page.getByRole('button', { name: 'Export' }));
  const exported = JSON.parse(readFileSync(await (await downloading).path(), 'utf8'));
  expect(exported).toMatchObject({ saving: { bundle: false } });

  await page.reload();
  await booted(page);
  await openSettings(page);
  await expect(page.locator('wa-switch.efs-bundle-steps')).not.toHaveAttribute('checked');
});

test('a click on the page closes Settings without reaching the page; Escape closes it too; focus returns to the Settings button', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('./');
  await booted(page);
  const drawer = page.locator('wa-drawer.efs-settings');
  const button = page.getByRole('button', { name: 'Settings', exact: true });
  // Every click the document sees, by whether the drawer (or something in it) was its target.
  await page.evaluate(() => {
    const seen: boolean[] = [];
    (window as unknown as { __efsClicks: boolean[] }).__efsClicks = seen;
    document.addEventListener(
      'click',
      (event) =>
        seen.push(
          event.target instanceof Element &&
            event.target.closest('wa-drawer.efs-settings') !== null,
        ),
      true,
    );
  });
  const at = page.url();

  await openSettings(page);
  await expect(drawer).toHaveJSProperty('open', true);
  // Far from the drawer (it is at the inline end): the page's own content is under the pointer.
  await page.mouse.click(120, 400); // press-raw: a click on the page at a point, not on a control
  await expect(drawer).toHaveJSProperty('open', false);
  await expect(button).toBeFocused();
  expect(page.url()).toBe(at);
  const clicks = await page.evaluate(
    () => (window as unknown as { __efsClicks: boolean[] }).__efsClicks,
  );
  // The opening click on the Settings button is the one click outside the drawer; the click on
  // the page landed on the drawer's own backdrop, never on what was under the pointer.
  expect(clicks.filter((inDrawer) => !inDrawer)).toHaveLength(1);
  expect(clicks.filter((inDrawer) => inDrawer).length).toBeGreaterThan(0);

  await openSettings(page);
  await expect(drawer).toHaveJSProperty('open', true);
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveJSProperty('open', false);
  await expect(button).toBeFocused();
});
