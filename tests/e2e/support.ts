import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { createRpcReplay, type RpcReplay, type RpcTranscript } from '@efs/sdk/testing';
import { expect, type Locator, type Page } from '@playwright/test';
import { press } from './press.ts';

const DIST = process.env.EFS_DIST ?? 'apps/web/dist';
const EVIDENCE = process.env.EFS_EVIDENCE ?? 'apps/web/dist-evidence';

/** The gated startup set (tools/build/check-graph.ts): file name → brotli bytes. */
export const startupFiles = (): string[] =>
  Object.keys(
    (
      JSON.parse(readFileSync(`${EVIDENCE}/startup.json`, 'utf8')) as {
        startupFiles: Record<string, number>;
      }
    ).startupFiles,
  );
export const releaseIdentity = (): string =>
  readFileSync(`${EVIDENCE}/release-id.txt`, 'utf8').trim();
export const distText = (path: string): string => readFileSync(`${DIST}/${path}`, 'utf8');

/** Every file the build ships, as paths relative to the site root. */
export function distFiles(dir = `${DIST}/`, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? distFiles(`${dir}${entry.name}/`, `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name}`],
  );
}

/** Any wallet access (injected provider or EIP-6963 discovery) is recorded. */
export async function trapWallet(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const touches: string[] = [];
    Object.defineProperty(window, '__efsWalletTouches', { value: touches });
    Object.defineProperty(window, 'ethereum', {
      configurable: true,
      get() {
        touches.push('window.ethereum');
        throw new Error('wallet touched during guest boot');
      },
    });
    window.addEventListener('eip6963:requestProvider', () =>
      touches.push('eip6963:requestProvider'),
    );
  });
}

export const walletTouches = (page: Page) =>
  page.evaluate(() => (window as unknown as { __efsWalletTouches: string[] }).__efsWalletTouches);

export function recordRequests(page: Page): URL[] {
  const urls: URL[] = [];
  page.on('request', (request) => urls.push(new URL(request.url())));
  return urls;
}

export interface Violation {
  readonly directive: string;
  readonly blocked: string;
  readonly sample: string;
}

/** Records CSP violations from the first script on. Read with `violations(page)`. */
export async function recordViolations(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: Array<{ directive: string; blocked: string; sample: string }> = [];
    Object.defineProperty(window, '__efsViolations', { value: seen });
    document.addEventListener('securitypolicyviolation', (event) =>
      seen.push({
        directive: event.effectiveDirective,
        blocked: event.blockedURI,
        sample: event.sample,
      }),
    );
  });
}

export const violations = (page: Page): Promise<Violation[]> =>
  page.evaluate(() => (window as unknown as { __efsViolations: Violation[] }).__efsViolations);

/**
 * The one violation we tolerate: <wa-page> renders `style="display: block; height: 0;"` on an
 * empty measuring div. The policy allows exactly that value ('unsafe-hashes'); a browser that
 * doesn't apply 'unsafe-hashes' to style attributes blocks it instead, harmlessly (a div is
 * already block, and empty). Browsers that don't report samples report it with an empty one.
 */
export function unexpectedViolations(list: readonly Violation[]): Violation[] {
  let waPageAttr = 0;
  return list.filter((v) => {
    if (
      v.directive === 'style-src-attr' &&
      (v.sample === 'display: block; height: 0;' || v.sample === '') &&
      waPageAttr === 0
    ) {
      waPageAttr++;
      return false;
    }
    return true;
  });
}

/** Records every custom element definition, in order. Read with `registrations(page)`. */
export async function recordRegistrations(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const names: string[] = [];
    Object.defineProperty(window, '__efsRegistrations', { value: names });
    if (!window.customElements) return;
    const define = customElements.define.bind(customElements);
    customElements.define = (name, ctor, options) => {
      names.push(name);
      return define(name, ctor, options);
    };
  });
}

export const registrations = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { __efsRegistrations: string[] }).__efsRegistrations);

/** Boot completed and the active app's panes are on screen. */
/**
 * Opens the Preview's "Show details" (feedback 2) if it is closed: the fingerprint and facts, the
 * extra actions (a new version, Tag), and the Tags, Versions, history and locations sections are
 * there. Open or closed is a setting on the device, so once opened it stays open for the rest of
 * the test, across reloads.
 */
export async function showDetails(page: Page): Promise<void> {
  const details = page.locator('efs-files-preview wa-details.efs-preview-more');
  await expect(details).toBeVisible();
  if ((await details.getAttribute('open')) === null)
    await press(details.locator(':scope > [slot="summary"]'));
  await expect(details).toHaveAttribute('open', '');
  // `open` is set when the opening starts; the body then grows over its show duration, and what
  // is inside moves when it ends. A press during it can go down on one element and up on another,
  // so no click reaches either (versions.spec in WebKit, about 1 in 20: the Versions summary
  // moved 382 px between mousedown and mouseup). Done only once the opening has finished.
  await expect
    .poll(() => details.evaluate((d) => (d as HTMLElement & { isAnimating: boolean }).isAnimating))
    .toBe(false);
}

/**
 * Opens the Preview's Versions section if it is closed, and waits until its opening has finished
 * and no read of it is in flight. The same wait as showDetails': while the body grows it clips
 * what is inside, so a press on a row is scrolled to inside the half-open body, and when the
 * opening ends the row moves; a press can go down on a toggle and up on the section, and no click
 * reaches the toggle (Issue 242: lens-editor in Firefox, about 1 in 165).
 */
export async function openVersionsSection(page: Page): Promise<void> {
  const versions = page.locator('efs-files-preview efs-files-file-versions');
  const section = versions.locator(':scope > wa-details');
  if ((await section.getAttribute('open')) === null)
    await press(versions.locator('[slot="summary"]'));
  await expect(section).toHaveAttribute('open', '');
  await expect
    .poll(() => section.evaluate((d) => (d as HTMLElement & { isAnimating: boolean }).isAnimating))
    .toBe(false);
  await expect(page.locator('efs-files-file-versions[data-reading]')).toHaveCount(0);
}

/**
 * Waits until no Web Awesome dialog or drawer is opening or closing and nothing finite is
 * animating, so an axe scan measures the page at rest. A wa-dialog fades in after its `open`
 * attribute and its text are already there, and axe run during the fade measures the
 * half-transparent text as low contrast (wallet.spec "the dialog passes axe", 2026-12-13).
 *
 * It reads the dialog's own state rather than listening for `wa-after-show`, so nothing has to be
 * in place before the click that opens it, and no event can be missed: WA 3.15's dialog and
 * drawer show() call showModal() and add the `show` class to the inner <dialog> in one task, and
 * remove the class in the step that dispatches `wa-after-show` (`hide` likewise until it has
 * closed). A dialog rendered already open shows with no animation and no event, and passes at
 * once. The opacity check is for WebKit, whose getAnimations() doesn't list a dialog's fade
 * (drafts.spec). Animations that never end (the cypher backdrop's drift, a spinner) aren't
 * waited for.
 */
export async function dialogsAtRest(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    for (const el of document.querySelectorAll('wa-dialog, wa-drawer')) {
      const host = el as HTMLElement & { open?: boolean };
      const panel = host.shadowRoot?.querySelector('dialog');
      if (!panel) {
        if (host.open) return false;
        continue;
      }
      // Asked to open (or close) but not yet begun, or part way.
      if (Boolean(host.open) !== panel.open) return false;
      if (['show', 'hide', 'pulse'].some((c) => panel.classList.contains(c))) return false;
      if (panel.open && getComputedStyle(panel).opacity !== '1') return false;
    }
    return document
      .getAnimations()
      .every(
        (a) => a.playState !== 'running' || a.effect?.getComputedTiming().endTime === Infinity,
      );
  });
}

/**
 * dialogsAtRest, and then the page's colours holding still, for axe or a picture (PR 150's settle,
 * shared since issue 120). Web Awesome animates inside its shadow roots, where
 * document.getAnimations() doesn't look: a wa-details fades its body in, opacity 0 to 1 over about
 * 150 ms, with the document listing no animation the whole time (Firefox, measured), so axe read the
 * review's Details list part way at 2.4:1 (issue 120's replay). So every shadow root's animations
 * are waited for too (never-ending ones aside), then every element's computed color, background
 * and border colour, shadow roots included, must be the same across three pairs of frames: a slow
 * run may not have begun a colour transition when the animation check runs (PR 150's first CI
 * run). Bounded, so a page that never settles still reaches the check that follows.
 */
export async function coloursAtRest(page: Page): Promise<void> {
  await dialogsAtRest(page);
  await page.waitForFunction(() => {
    const roots: (Document | ShadowRoot)[] = [document];
    for (const root of roots)
      for (const el of root.querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot);
    return roots.every((root) =>
      root
        .getAnimations()
        .every(
          (a) => a.playState !== 'running' || a.effect?.getComputedTiming().endTime === Infinity,
        ),
    );
  });
  await page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => done(null)));
    const colours = () => {
      const roots: (Document | ShadowRoot)[] = [document];
      let all = '';
      for (const root of roots)
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot) roots.push(el.shadowRoot);
          const style = getComputedStyle(el);
          all += `${style.color} ${style.backgroundColor} ${style.borderColor} ${style.opacity}|`;
        }
      return all;
    };
    let last = colours();
    for (let i = 0, steady = 0; i < 200 && steady < 3; i++) {
      await frame();
      await frame();
      const now = colours();
      steady = now === last ? steady + 1 : 0;
      last = now;
    }
  });
}

export async function booted(page: Page): Promise<void> {
  await page.locator('html[data-efs-booted]').waitFor({ state: 'attached' });
  await page.locator('efs-pane-host').waitFor();
}

/**
 * Reloads a page whose browser still has a save open or confirming, and waits until the saves
 * notifications list it again. They come from the save journal a moment after boot
 * (shell/saves-state.ts: a verified session, the journal, then the ledger reads), floating over
 * the page (shell/saves-banner.ts), so they move nothing as they arrive.
 */
export async function reloadWithSaves(page: Page): Promise<void> {
  await page.reload();
  await booted(page);
  await expect(page.locator('efs-saves-banner .efs-save').first()).toBeVisible();
}

/** The saves notifications' listed rows. */
const bannerRows = (page: Page) => page.locator('efs-saves-banner .efs-save');

/**
 * Reloads a page whose browser still has `rows` saves open, and checks the saves notifications
 * move nothing when they arrive: the header's top right after boot, before the journal is read,
 * is its top once they list the saves again. (Until 2026-12-12 the banner sat above the header and
 * held empty rows from the first paint, `banner-hint.ts`; it floats over the page now.)
 */
export async function reloadHoldingBanner(page: Page, rows: number): Promise<void> {
  await page.reload();
  await booted(page);
  const header = page.locator('header.efs-header');
  const first = await header.evaluate((el) => ({
    top: el.getBoundingClientRect().top,
    listed: document.querySelectorAll('efs-saves-banner .efs-save').length,
  }));
  // Measured before the journal was read, or this proves nothing.
  expect(first.listed, 'the notifications listed saves already at boot').toBe(0);
  await expect(bannerRows(page)).toHaveCount(rows);
  const filled = await header.evaluate((el) => el.getBoundingClientRect().top);
  expect(filled, "the header's top at boot, then once the notifications came").toBe(first.top);
}

/**
 * The header's top: what a saves banner above it once pushed down. Nothing the notifications do
 * may move it.
 */
export const headerTop = (page: Page): Promise<number> =>
  page.locator('header.efs-header').evaluate((el) => el.getBoundingClientRect().top);

/**
 * The race CI lost (run 48751058397): the mouse goes down on `target` right after boot, before the
 * journal is read; the notifications then arrive; the mouse comes up. Were the page pushed down
 * meanwhile, the mouse-up would land elsewhere and the click be lost. Call right after booted().
 */
export async function pressAcrossBannerFill(page: Page, target: Locator): Promise<void> {
  expect(await bannerRows(page).count(), 'the banner listed saves already at mouse-down').toBe(0);
  const box = await target.boundingBox();
  if (!box) throw new Error('the target has no box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(bannerRows(page).first()).toBeVisible();
  await page.mouse.up();
}

/**
 * Opens the saves notifications where they are collapsed (one line where a row doesn't fit the
 * third of the window they may take, or "N more" past three rows), so every row and its buttons
 * show. Does nothing where nothing is collapsed.
 */
export async function openSaves(page: Page): Promise<void> {
  const closed = page.locator(
    'efs-saves-banner wa-details:is(.efs-saves-summary, .efs-saves-more):not([open])',
  );
  for (let left = await closed.count(); left > 0; left--) {
    // Its header (in its shadow root), as a person opens it.
    await press(closed.first().locator('[part~="header"]'));
    await expect(closed).toHaveCount(left - 1);
  }
}

/** The SDK's recorded fixtures: a real chain's deployment document and JSON-RPC transcripts. */
const SDK_FIXTURES = `${dirname(createRequire(import.meta.url).resolve('@efs/sdk/package.json'))}/fixtures/rpc/`;

/** The deployment the SDK's transcripts were recorded against (chain 31337). */
export const DEPLOYMENT = readFileSync(`${SDK_FIXTURES}deployment.json`, 'utf8');

/**
 * Its ledger: the core TEST_CONFIG names. The fixture chain deploys the same contracts at the same
 * addresses, so a live chain's ledger is this one too; it moves when the vendored contracts do.
 */
export const FIXTURE_CORE = (JSON.parse(DEPLOYMENT) as { ledger: string }).ledger.toLowerCase();

/** A one-network operator config (efs.config.json), served in place of the shipped empty one. */
export const TEST_CONFIG = {
  schema: 'efs-config/1',
  defaultNetwork: 'testnet',
  networks: [
    {
      id: 'testnet',
      label: 'Testnet',
      chainId: 31337,
      core: FIXTURE_CORE,
      deployment: 'deployments/testnet.json',
      release: 'deployments/testnet-release.json',
      rpcs: [{ url: 'https://rpc.example.net/', label: 'Example RPC' }],
      ipfsGateways: [{ url: 'https://ipfs.example.net/' }],
      arweaveGateways: [],
      swarmGateways: [],
    },
  ],
};

export type RpcCase =
  | 'pin-verified'
  | 'open-inline'
  | 'open-absent'
  | 'open-span'
  | 'open-external-https';

export function transcript(name: RpcCase): RpcTranscript {
  return JSON.parse(readFileSync(`${SDK_FIXTURES}${name}.json`, 'utf8')) as RpcTranscript;
}

/**
 * Answers the test RPC origin from recorded chain traffic, so the real SDK runs in the page with
 * no chain. Assert `replay.misses` is empty at the end: a miss means the SDK asked something the
 * recording doesn't cover.
 */
export async function replayRpc(page: Page, cases: readonly RpcCase[]): Promise<RpcReplay> {
  const replay = createRpcReplay(cases.map(transcript));
  await page.route(/^https:\/\/rpc\.example\.net\//, (route) =>
    route.fulfill({ json: replay.answer(JSON.parse(route.request().postData() ?? 'null')) }),
  );
  return replay;
}

/** Serves the deployment document TEST_CONFIG names (or `body` in its place). */
/** The ledger of the deployment each page was last served (serveDeployment), lowercase. */
const servedLedger = new WeakMap<Page, string>();

export async function serveDeployment(page: Page, body: string = DEPLOYMENT): Promise<void> {
  try {
    const ledger = (JSON.parse(body) as { ledger?: unknown }).ledger;
    if (typeof ledger === 'string') servedLedger.set(page, ledger.toLowerCase());
  } catch {
    // Not JSON: a test serving a broken document on purpose. The config keeps its own core.
  }
  await page.route(/\/deployments\/testnet\.json$/, (route) =>
    route.fulfill({ contentType: 'application/json', body }),
  );
}

/** Answers nothing on the test RPC origins: every request fails, as if the node were down. */
export async function rpcDown(page: Page): Promise<URL[]> {
  const seen: URL[] = [];
  await page.route(
    /^(https:\/\/rpc\.example\.net|http:\/\/127\.0\.0\.1:8545|https:\/\/node\.example\.org)\//,
    (route) => {
      seen.push(new URL(route.request().url()));
      return route.abort();
    },
  );
  return seen;
}

/**
 * Serves `config` as efs.config.json. A network naming FIXTURE_CORE (the SDK's recorded
 * deployment's ledger) names the ledger of the deployment this page is served instead, read when
 * the config is asked for: a live chain from the vendored fixture, or a transcript recorded on
 * one, deploys wherever its contracts' release puts the ledger, which moves when the vendored
 * contracts do (contracts-v2 7ac9150 moved it, and 93187802 again). A test that names another
 * core on purpose (a mismatch) keeps it.
 */
export async function serveConfig(page: Page, config: unknown = TEST_CONFIG): Promise<void> {
  await page.route(/\/efs\.config\.json$/, (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(withServedCore(config, servedLedger.get(page))),
    }),
  );
}

function withServedCore(config: unknown, ledger: string | undefined): unknown {
  const c = config as { networks?: readonly { core?: unknown }[] } | null;
  if (!ledger || !c || !Array.isArray(c.networks)) return config;
  return {
    ...c,
    networks: c.networks.map((n) => (n.core === FIXTURE_CORE ? { ...n, core: ledger } : n)),
  };
}

/** The header's settings control (the <wa-button> host, so slotted content is reachable). */
export const settingsButton = (page: Page) => page.locator('wa-button.efs-settings-button');

export async function openSettings(page: Page): Promise<void> {
  await press(settingsButton(page));
  await expect(page.locator('wa-drawer.efs-settings')).toHaveAttribute('open', '');
  // The drawer moves focus to its first section once it has finished opening.
  await expect(page.locator('[data-section="appearance"] h3')).toBeFocused();
}

export async function openAbout(page: Page): Promise<void> {
  await openSettings(page);
  await page.locator('.efs-digest').waitFor();
}

export interface FakeWallet {
  readonly name: string;
  readonly rdns: string;
  readonly account: string;
  readonly chainId: number;
  /** Refuse eth_requestAccounts (EIP-1193 4001). */
  readonly refuse?: boolean;
  /**
   * The chains the wallet knows: a switch to any other is refused with 4902 until
   * wallet_addEthereumChain adds it (which, like MetaMask, then switches to it). Unset: every chain.
   */
  readonly knownChains?: readonly number[];
  /** False: the wallet grants this site no account now (eth_accounts answers []). */
  readonly granted?: boolean;
}

/**
 * Installs fake EIP-6963 wallets that answer like a real one and record every call
 * (`walletCalls(page)`), so tests can prove nothing touches a wallet before Connect.
 */
export async function installWallets(page: Page, wallets: readonly FakeWallet[]): Promise<void> {
  await page.addInitScript((list) => {
    const calls: string[] = [];
    Object.defineProperty(window, '__efsWalletCalls', { value: calls });
    const added: unknown[] = [];
    Object.defineProperty(window, '__efsWalletAdded', { value: added });
    const providers = list.map((w) => {
      let chainId = w.chainId;
      const known = w.knownChains ? new Set(w.knownChains) : undefined;
      const listeners = new Map<string, Set<(v: unknown) => void>>();
      const emit = (event: string, value: unknown) => {
        for (const fn of listeners.get(event) ?? []) fn(value);
      };
      const provider = {
        async request({ method, params }: { method: string; params?: unknown }) {
          calls.push(`${w.rdns}:${method}`);
          if (method === 'eth_requestAccounts') {
            if (w.refuse) throw Object.assign(new Error('User rejected'), { code: 4001 });
            return [w.account];
          }
          if (method === 'eth_accounts') return w.granted === false ? [] : [w.account];
          if (method === 'eth_chainId') return `0x${chainId.toString(16)}`;
          if (method === 'wallet_switchEthereumChain') {
            const wanted = Number.parseInt((params as [{ chainId: string }])[0].chainId, 16);
            if (known && !known.has(wanted))
              throw Object.assign(new Error('Unrecognized chain'), { code: 4902 });
            chainId = wanted;
            setTimeout(() => emit('chainChanged', `0x${wanted.toString(16)}`), 0);
            return null;
          }
          if (method === 'wallet_addEthereumChain') {
            const chain = (params as [{ chainId: string }])[0];
            added.push(chain);
            const wanted = Number.parseInt(chain.chainId, 16);
            known?.add(wanted);
            chainId = wanted;
            setTimeout(() => emit('chainChanged', chain.chainId), 0);
            return null;
          }
          throw Object.assign(new Error(`unsupported ${method}`), { code: 4200 });
        },
        on(event: string, fn: (v: unknown) => void) {
          if (!listeners.has(event)) listeners.set(event, new Set());
          listeners.get(event)?.add(fn);
        },
        removeListener(event: string, fn: (v: unknown) => void) {
          listeners.get(event)?.delete(fn);
        },
      };
      return {
        info: { uuid: crypto.randomUUID(), name: w.name, icon: '', rdns: w.rdns },
        provider,
      };
    });
    window.addEventListener('eip6963:requestProvider', () => {
      calls.push('eip6963:requestProvider');
      for (const detail of providers) {
        window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }));
      }
    });
  }, wallets);
}

/** The chains the fake wallets were asked to add (wallet_addEthereumChain's parameter). */
export const walletAdded = (page: Page): Promise<unknown[]> =>
  page.evaluate(() => (window as unknown as { __efsWalletAdded: unknown[] }).__efsWalletAdded);

export const walletCalls = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { __efsWalletCalls: string[] }).__efsWalletCalls);

/** Every data-status the header's wallet button shows from the first render on, per page load. A
 * status that never shows RESTORING proves no restore started: RESTORING is the state a wallet
 * session starts in when it has a remembered connection to try (shell/wallet-state.ts). */
export async function recordButton(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.defineProperty(window, '__efsButtonSeen', { value: seen });
    const note = () => {
      const button = document.querySelector('efs-wallet wa-button.efs-wallet-button');
      const status = button?.getAttribute('data-status');
      const text = button?.textContent?.trim() ?? '';
      const entry = `${status}:${text.includes('Connect') ? 'Connect' : ''}`;
      if (status && seen.at(-1) !== entry) seen.push(entry);
    };
    new MutationObserver(note).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
  });
}
export const buttonSeen = (page: Page) =>
  page.evaluate(() => (window as unknown as { __efsButtonSeen: string[] }).__efsButtonSeen);
