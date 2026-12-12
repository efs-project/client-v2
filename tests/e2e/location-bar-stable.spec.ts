import { expect, type Page, test } from '@playwright/test';
import type { ViewSource } from '../../apps/web/src/shell/lens-state.ts';
import { press } from './press.ts';
import {
  booted,
  openSettings,
  replayRpc,
  serveConfig,
  serveDeployment,
  TEST_CONFIG,
} from './support.ts';

// The location bar's controls never move on their own. The view control (the Lens chip) sits at
// the bar's inline end, after Copy link and the pencil. Before the session opens it says "View"
// (87 px) or a stored list's ids; once open it names whose view it is, and it was sized by those
// words, up to its cap (min(24rem, 40% of the bar)): Copy link and the pencil jumped towards the
// start by up to 239 px as the names were read (on a slow RPC, the RPC's latency after they
// appeared), and at 768 px the wider chip wrapped the path onto a second line and the whole bar
// onto a line of its own below the navigation button, 59 px down, moving everything under it.
// The chip's box is now its cap whatever it says (app.css `.efs-pathbar-end`), its names cut to
// fit inside it and every name in its accessible name, and the bar takes the rest of its row
// whatever its words (`efs-files-view`).
//
// This records the bar's controls in every frame from the first paint, with the session (where
// the chip's names come from) held until released, for every source a view can come from
// (ViewSource, by name: a new one fails typecheck here until it's driven).

/** The anvil personas' addresses (platform/account-names.ts): long names, to fill the chip. */
const PERSONAS = [
  '0x70997970c51812dc3a010c7d01b50e0d17dc79c8', // Hal Finney
  '0x90f79bf6eb2c4f870365e785982e1f101e93b906', // Wei Dai
  '0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc', // Phil Zimmermann
  '0x15d34aaf54267db7d7c367839aaf71a00a2c6a65', // David Chaum
  '0x976ea74026e726554db657fa54763abd0c3a0aa9', // Adam Back
];

/**
 * Four folders, none folded: at 768 px they fit one line beside the chip's first words ("View"),
 * and wrapped to a second once the names were read.
 */
const PATH = 'humanode/documentation/guides/getting-started/';

interface Frame {
  readonly copy: string;
  readonly edit: string;
  readonly chip: string;
  readonly end: string;
  readonly bar: string;
  readonly row: string;
  readonly said: string;
}

type Control = Exclude<keyof Frame, 'said'>;
const CONTROLS: readonly Control[] = ['copy', 'edit', 'chip', 'end', 'bar', 'row'];

/** Records, every frame from the first that draws the location bar, its controls' boxes. */
async function recordBar(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const frames: Frame[] = [];
    (window as unknown as { __efsBarFrames: Frame[] }).__efsBarFrames = frames;
    const box = (selector: string) => {
      const el = document.querySelector(selector);
      if (!el) return 'none';
      const r = el.getBoundingClientRect();
      return `${r.x},${r.y},${r.width},${r.height}`;
    };
    let last = '';
    const frame = () => {
      if (document.querySelector('nav.efs-pathbar')) {
        const f: Frame = {
          copy: box('nav.efs-pathbar wa-copy-button.efs-copy-link'),
          edit: box('nav.efs-pathbar wa-button.efs-pathbar-edit'),
          chip: box('nav.efs-pathbar wa-button.efs-lens-button'),
          end: box('nav.efs-pathbar .efs-pathbar-end'),
          bar: box('nav.efs-pathbar'),
          // The location row (wa-page's subheader): its height moves everything below it.
          row: box('.efs-subheader'),
          said: `${(document.querySelector('.efs-lens-text') as HTMLElement | null)?.innerText ?? ''} || ${(document.querySelector('efs-files-view') as HTMLElement | null)?.innerText.replace(/\s+/g, ' ')} || ${box('.efs-pathbar-crumbs')}`,
        };
        const key = JSON.stringify(f);
        if (key !== last) frames.push(f);
        last = key;
      }
      requestAnimationFrame(painted);
    };
    // Read after each paint (a task queued in the frame runs once it's drawn), not in the frame's
    // callback: that runs before the frame's resize observers, whose changes are drawn with it.
    const painted = () => setTimeout(frame, 0);
    requestAnimationFrame(painted);
  });
}

const framesOf = (page: Page) =>
  page.evaluate(() => (window as unknown as { __efsBarFrames: Frame[] }).__efsBarFrames);

/** Holds every request `pattern` matches until `open()`. */
async function hold(page: Page, pattern: RegExp): Promise<{ open: () => void }> {
  let open!: () => void;
  const held = new Promise<void>((resolve) => {
    open = resolve;
  });
  await page.route(pattern, async (route) => {
    await held;
    await route.fallback();
  });
  return { open };
}

const chip = (page: Page) => page.locator('nav.efs-pathbar wa-button.efs-lens-button');
/** The chip's button itself (inside the wa-button), for its accessible name. */
const chipButton = (page: Page) =>
  page.locator('nav.efs-pathbar .efs-pathbar-end').getByRole('button');
const chipText = (page: Page) => page.locator('nav.efs-pathbar .efs-lens-text');

/**
 * The settings with `lens` as the test network's own list, through Settings' import (the stored
 * record's own reader), in a page load before the one measured.
 */
async function importLens(page: Page, lens: readonly string[]): Promise<void> {
  await serveConfig(page);
  await page.goto(`./#/${PATH}`);
  await booted(page);
  await openSettings(page);
  await page.locator('efs-settings-panel input[type="file"]').setInputFiles({
    name: 'efs-settings.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({ schema: 'efs-settings/1', network: { overrides: { testnet: { lens } } } }),
    ),
  });
  await expect(page.locator('efs-settings-panel .efs-import-issues')).toHaveCount(0);
  await press(page.getByRole('button', { name: 'Replace settings' }));
  await page.keyboard.press('Escape');
  await expect(page.locator('wa-drawer.efs-settings')).not.toHaveAttribute('open');
}

/** An account's principal id, as a stored list holds it: its address, padded to 32 bytes. */
const principal = (address: string) => `0x${'0'.repeat(24)}${address.slice(2)}`;

interface Drive {
  readonly config?: unknown;
  /** Done in a page load before the one measured (in English: it presses Settings by name). */
  readonly prepare?: (page: Page) => Promise<void>;
  readonly at: string;
  /** The chip's words at the first paint, with the session held (in English). */
  readonly first: RegExp;
  /** A name it shows once the session has opened. */
  readonly names: RegExp;
  /** A name in its accessible name once open, though the names shown stop short of it. */
  readonly heard: RegExp;
  /**
   * The same page as the others but for whose view it is, so the same boxes. A link's own Lens
   * adds "the sender's suggested view" under the bar (views.ts), from the first paint.
   */
  readonly samePage: boolean;
}

const VIEW = /^View$/;

/**
 * How each source of the view is reached, from a fresh page load. Each serves the network's
 * config at once and holds its deployment document (the session's start, before which the chip
 * can't name anyone) until the bar has painted.
 */
const DRIVE: Record<ViewSource, Drive> = {
  // The deployment's own default Lens (the fixture's: anvil #0).
  deployment: {
    at: `#/${PATH}`,
    first: VIEW,
    names: /Satoshi Nakamoto/,
    heard: /Satoshi Nakamoto/,
    samePage: true,
  },
  site: {
    config: {
      ...TEST_CONFIG,
      networks: TEST_CONFIG.networks.map((n) => ({ ...n, lensList: PERSONAS })),
    },
    at: `#/${PATH}`,
    first: VIEW,
    names: /Hal Finney/,
    heard: /Adam Back/,
    samePage: true,
  },
  yours: {
    prepare: (page) => importLens(page, [...PERSONAS].reverse().map(principal)),
    at: `#/${PATH}`,
    // The stored list is known before the session: its ids show until the session names them.
    first: /^0x0000…0aa9/,
    names: /Adam Back/,
    heard: /Hal Finney/,
    samePage: true,
  },
  link: {
    at: `#/@${PERSONAS.join(',')}/${PATH}`,
    // The link's own list is known before the session, as a stored one is.
    first: /^0x0000…79c8/,
    names: /Hal Finney/,
    heard: /Adam Back/,
    samePage: false,
  },
};

/** Waits a few frames, so a box that would move after the words change has moved. */
const settle = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let n = 5;
        const step = () => (--n > 0 ? requestAnimationFrame(step) : resolve());
        requestAnimationFrame(step);
      }),
  );

/**
 * Loads each source's page with the session held, then lets it open: within each load, and across
 * the loads of the same page, every control has one box. No horizontal scroll at any moment.
 */
async function everyFrame(
  page: Page,
  width: number,
  sources: readonly ViewSource[],
  english: boolean,
): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await recordBar(page);
  const all: Frame[] = [];
  for (const source of sources) {
    const drive = DRIVE[source];
    await page.goto('about:blank');
    await page.unrouteAll({ behavior: 'wait' });
    await drive.prepare?.(page);
    await page.goto('about:blank');
    await page.unrouteAll({ behavior: 'wait' });
    await serveConfig(page, drive.config);
    await replayRpc(page, ['pin-verified']);
    // Routes run last-registered first: the hold, then the document.
    await serveDeployment(page);
    const doc = await hold(page, /\/deployments\/testnet\.json$/);
    await page.goto(`./${drive.at}`);
    await booted(page);
    // Painted with the names unread, then read.
    if (english) await expect(chipText(page), source).toHaveText(drive.first);
    else await expect(chip(page), source).toBeVisible();
    await settle(page);
    doc.open();
    await expect(chipText(page), source).toContainText(drive.names);
    await expect(chipButton(page), `${source}: every name heard`).toHaveAccessibleName(drive.heard);
    if (drive.heard.source !== drive.names.source)
      await expect(chipText(page), `${source}: cut to fit`).not.toContainText(drive.heard);
    await settle(page);
    const frames = await framesOf(page);
    expect(new Set(frames.map((f) => f.said)).size, `${source}: the words changed`).toBeGreaterThan(
      1,
    );
    for (const c of CONTROLS) {
      expect
        .soft([...new Set(frames.map((f) => f[c]))], `${source}: ${c}'s box in every frame`)
        .toHaveLength(1);
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
      `${source}: scrolls sideways`,
    ).toBe(false);
    if (process.env.DUMP) console.log(`DUMP ${width} ${source}\n${frames.map((f) => `${f.said} | ${f.bar}`).join('\n')}`);
    if (drive.samePage) all.push(...frames);
  }
  for (const c of CONTROLS) {
    expect
      .soft([...new Set(all.map((f) => f[c]))], `${c}'s box with every source's names`)
      .toHaveLength(1);
  }
}

const SOURCES = Object.keys(DRIVE) as ViewSource[];

for (const width of [768, 1280, 1440, 320]) {
  test(`${width} px: the location bar's controls and height never move, from the first paint while the view's names are read`, async ({
    page,
  }) => {
    await everyFrame(page, width, SOURCES, true);
  });
}

/**
 * WebKit maps pseudo-locale tags to real ones (en-XA -> en-US, ar-XB -> ar), so there the test
 * advertises the tag through navigator.languages, as a browser configured for it would (i18n.spec).
 */
async function requestLocale(page: Page, browserName: string, tag: string): Promise<void> {
  if (browserName !== 'webkit') return;
  await page.addInitScript((value) => {
    Object.defineProperty(navigator, 'languages', { get: () => [value] });
    Object.defineProperty(navigator, 'language', { get: () => value });
  }, tag);
}

for (const locale of ['en-XA', 'ar-XB']) {
  test.describe(locale, () => {
    test.use({ locale });
    for (const width of [768, 1440, 320]) {
      test(`${locale}, ${width} px: the location bar never moves, and nothing scrolls sideways`, async ({
        page,
        browserName,
      }) => {
        await requestLocale(page, browserName, locale);
        // Not `yours`: its setup presses Settings by its English name.
        await everyFrame(page, width, ['deployment', 'site', 'link'], false);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
      });
    }
  });
}
