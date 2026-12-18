// A YouTube watch link in the Preview, and "Add a video link" (docs/design/video-links.md;
// apps/files/watch-link.ts and video-view.ts). No test here, nor any CI run, ever loads YouTube:
// every request to a Google or YouTube host is caught. Before the person presses "Play video"
// there must be none at all; after it, exactly one, the player frame's own address, answered by a
// local stub.
//
// - A text/uri-list file holding exactly one watch address and CRLF is a card: its name, Play
//   video, one quiet line, and the external link (canonical address, new tab, no referrer, no
//   opener). Play inserts one frame, built from the id, with the fixed sandbox, allow and referrer
//   policy, and gives it the keyboard; Stop takes it away and gives the keyboard back to Play.
// - Without the site's opt-in (delivery.videoFrame, and the page policy naming the player) the card
//   offers only the external link, and nothing is requested from those hosts at all.
// - A near miss (a time in the address) and a text/plain file with the exact bytes stay plain text.
// - At 390 px it fits, and the keyboard (Shift+Tab to Play video, Enter) starts it.
// - "Add a video link": the cleaned address before saving, one line for what was left out, a
//   refused form, then one ordinary file create through the review.
// - axe, light and dark, on the card (opted in, opted out, at 390 px) and on the dialog: it only
//   reads the page, so the recorded chain calls are unchanged.
//
// Live only until their transcripts are recorded (the lead records them): replay skips each case
// while tests/e2e/transcripts/<case>.json doesn't exist.

import { existsSync, mkdirSync } from 'node:fs';
import { AxeBuilder } from '@axe-core/playwright';
import { type Page, type Route, test } from '@playwright/test';
import { withFrameSrc } from '../../tools/serve/player-frame.ts';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect, preview, save } from './edit-support.ts';
import {
  addNew,
  dialog,
  entries,
  fixtureAtRoot,
  OPEN,
  openRoot,
  row,
  seededRandom,
  send,
} from './folder-support.ts';
import { press } from './press.ts';
import { booted, dialogsAtRest, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

/** EFS_VIDEO_SHOTS=<dir>: the pictures of the card, the blocked card and the dialog go there. */
const SHOTS = process.env.EFS_VIDEO_SHOTS;

const recorded = (name: string) => existsSync(`tests/e2e/transcripts/${name}.json`);
const pending = (name: string) =>
  test.skip(
    CHAIN_MODE === 'replay' && !recorded(name),
    'not recorded yet: live only until the lead records its transcript',
  );

const ID = 'mOTi8iu3bfs';
const WATCH = `https://www.youtube.com/watch?v=${ID}`;
const EMBED = `https://www.youtube-nocookie.com/embed/${ID}?autoplay=1`;
const URI_LIST = 'text/uri-list';

/** Every host of Google's that a YouTube page or player talks to. */
const GOOGLE =
  /^https?:\/\/([a-z0-9-]+\.)*(youtube\.com|youtube-nocookie\.com|youtu\.be|ytimg\.com|googlevideo\.com|google\.com|gstatic\.com|googleapis\.com|googleusercontent\.com|ggpht\.com|doubleclick\.net)(:\d+)?\//i;
/** What the stub player answers: a page of its own, which itself asks for nothing. */
const STUB = '<!doctype html><title>Stub player</title><p>stub player</p>';

/**
 * Catches every request to those hosts, in every page and frame of the test's browser context.
 * Until `played()` none is answered (each is recorded and refused); after it, the one embed
 * address is answered by the stub and anything else is still refused.
 */
async function guard(page: Page) {
  const seen: string[] = [];
  let open = false;
  await page.context().route(GOOGLE, (route: Route) => {
    const url = route.request().url();
    seen.push(url);
    if (open && url === EMBED)
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: STUB });
    return route.abort();
  });
  return {
    seen,
    played: () => {
      open = true;
    },
  };
}

/** No resource hint anywhere on the page names one of those hosts (a preconnect sends nothing we can catch). */
const hints = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('link[rel]')]
      .map((l) => `${l.getAttribute('rel')} ${l.getAttribute('href')}`)
      .filter((l) => /youtu|google|gstatic|ytimg/i.test(l)),
  );

/** The files a case reads: the link, a near miss, and the link's exact bytes as text/plain. */
async function videoFiles(chain: TestChain): Promise<void> {
  await chain.actAs?.(0, async ({ files, root, lens, writer, efs, save: done }) => {
    const made: Record<string, string> = {};
    for (const [name, text, mediaType] of [
      ['talk', `${WATCH}\r\n`, URI_LIST],
      ['near miss', `${WATCH}&t=30\r\n`, URI_LIST],
      ['as text', `${WATCH}\r\n`, 'text/plain'],
    ] as const) {
      const review = (await done(
        await files.planCreateFile(efs, writer, {
          folder: root,
          name,
          content: new TextEncoder().encode(text),
          mediaType,
          lens,
        }),
      )) as { file: { subject: string } };
      made[name] = review.file.subject;
    }
    return made;
  });
  chain.step(
    'anvil #0 creates talk, near miss (text/uri-list) and as text (text/plain) at the root',
  );
}

/** The root as a guest, with the video player opted in (config and page policy) or not. */
async function openAt(page: Page, chain: TestChain, optedIn: boolean): Promise<void> {
  await seededRandom(page);
  await chain.attach(page);
  await serveConfig(
    page,
    optedIn ? { ...TEST_CONFIG, delivery: { videoFrame: 'youtube-nocookie' } } : TEST_CONFIG,
  );
  await serveDeployment(page, chain.deployment);
  if (optedIn) {
    // What site:bake writes for this config: frame-src gains exactly the player's origin.
    await page.route(
      (url) => url.pathname.endsWith('/') || url.pathname.endsWith('/index.html'),
      async (route) => {
        if (route.request().resourceType() !== 'document') return route.fallback();
        const response = await route.fetch();
        await route.fulfill({
          response,
          body: withFrameSrc(await response.text(), { video: 'youtube-nocookie' }),
        });
      },
    );
  }
  await page.goto('./#/');
  await booted(page);
  await expect(row(page, 'talk')).toBeVisible();
}

const card = (page: Page) => preview(page).locator('section.efs-video');
const watch = (page: Page) => card(page).locator('wa-button.efs-video-watch');
const external = (page: Page) => card(page).locator('a.efs-video-open');
const frames = (page: Page) => page.locator('iframe.efs-video-frame');
const plainText = (page: Page) => preview(page).locator('pre.efs-preview-text');

/** The element with focus, through shadow roots: its tag and classes. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    return at ? `${at.localName}.${[...at.classList].join('.')}` : 'none';
  });

/** From the external link (just after it), Shift+Tab until Play video has focus (at most 5). */
async function tabToWatch(page: Page): Promise<void> {
  for (let i = 0; i < 5; i++) {
    if ((await focused(page)).startsWith('wa-button.efs-video-watch')) return;
    await page.keyboard.press('Shift+Tab');
  }
  throw new Error(`Tab never reached Play video (focus: ${await focused(page)})`);
}

async function openRow(page: Page, name: string): Promise<void> {
  await press(row(page, name).locator(OPEN));
}

async function externalLinkIsPlain(page: Page): Promise<void> {
  await expect(external(page)).toBeVisible();
  await expect(external(page)).toHaveAttribute('href', WATCH);
  await expect(external(page)).toHaveAttribute('target', '_blank');
  await expect(external(page)).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(external(page)).toContainText('Open on YouTube');
}

/**
 * The page in `scheme`, once the app has applied it and no dialog or transition is moving. A Web
 * Awesome button's colours change inside its shadow root, where document.getAnimations() (and so
 * dialogsAtRest) doesn't look: each shadow root is asked too, or a picture catches them part way.
 */
async function settled(page: Page, scheme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme });
  await expect(page.locator('html')).toHaveClass(scheme === 'dark' ? /wa-dark/ : /wa-light/);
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
  // And the colours themselves hold still: a slow WebKit run had not yet begun the fields' colour
  // transitions when the check above ran, and axe read them part way (PR 150's first CI run).
  await page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => done(null)));
    const colours = () => {
      const roots: (Document | ShadowRoot)[] = [document];
      let all = '';
      for (const root of roots)
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot) roots.push(el.shadowRoot);
          const style = getComputedStyle(el);
          all += `${style.color} ${style.backgroundColor} ${style.borderColor}|`;
        }
      return all;
    };
    let last = colours();
    // Steady across three pairs of frames; bounded, so a page that never settles still reaches axe.
    for (let i = 0, steady = 0; i < 200 && steady < 3; i++) {
      await frame();
      await frame();
      const now = colours();
      steady = now === last ? steady + 1 : 0;
      last = now;
    }
  });
}

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/**
 * axe on `scope` (a selector), light and then dark (the app follows the system's scheme), once no
 * dialog is opening or closing. It only reads the page: no chain call, so a transcript holds. axe
 * draws 16-byte ids of its own, which would advance seededRandom's sequence and change the next
 * create's salt, so the real generator stands in while it runs (seededRandom sets an own property;
 * Crypto.prototype keeps the real one).
 */
async function axe(page: Page, scope: string): Promise<void> {
  await page.evaluate(() => {
    const w = window as typeof window & { efsSeeded?: Crypto['getRandomValues'] };
    w.efsSeeded = crypto.getRandomValues;
    crypto.getRandomValues = Crypto.prototype.getRandomValues.bind(crypto);
  });
  for (const scheme of ['light', 'dark'] as const) {
    await settled(page, scheme);
    const found = (await new AxeBuilder({ page }).include(scope).withTags(TAGS).analyze())
      .violations;
    expect(
      found.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`),
      `axe, ${scheme}`,
    ).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: null });
  await page.evaluate(() => {
    const w = window as typeof window & { efsSeeded?: Crypto['getRandomValues'] };
    if (w.efsSeeded) crypto.getRandomValues = w.efsSeeded;
    delete w.efsSeeded;
  });
}

/** The page now, light and dark (the app follows the system's scheme by default). */
async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const scheme of ['light', 'dark'] as const) {
    await settled(page, scheme);
    await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: null });
}

test.describe('a watch link in the Preview', () => {
  test('opted in: a card that asks for nothing until Play; then one frame, exactly as built; Stop; the keyboard path; plain text stays plain', async ({
    page,
  }) => {
    pending('client-video-card');
    const chain = await testChain(
      'client-video-card',
      'Three files at the root by anvil #0: a watch link, a near miss and the link as text/plain.',
    );
    try {
      const google = await guard(page);
      await videoFiles(chain);
      await openAt(page, chain, true);

      // A near miss and the exact bytes as text/plain: plain text, as today.
      await openRow(page, 'near miss');
      await expect(plainText(page)).toContainText(`${WATCH}&t=30`);
      await expect(card(page)).toHaveCount(0);
      await openRow(page, 'as text');
      await expect(plainText(page)).toContainText(WATCH);
      await expect(card(page)).toHaveCount(0);
      chain.step('Open near miss, then as text: each is plain text');

      await openRow(page, 'talk');
      await expect(card(page)).toBeVisible();
      await expect(card(page).locator('.efs-video-title')).toHaveText('talk');
      await expect(watch(page)).toBeVisible();
      await expect(watch(page)).toContainText('Play video');
      await expect(card(page).locator('.efs-video-loads')).toHaveText(
        'Playing loads the video from YouTube.',
      );
      await externalLinkIsPlain(page);
      await expect(plainText(page)).toHaveCount(0);
      await expect(frames(page)).toHaveCount(0);
      expect(google.seen).toEqual([]);
      expect(await hints(page)).toEqual([]);
      // No picture from there either: nothing in the card has a remote address.
      expect(
        await card(page).evaluate((el) =>
          [...el.querySelectorAll('[src], [srcset], [poster]')].map((e) => e.outerHTML),
        ),
      ).toEqual([]);
      await shot(page, 'card-1280');
      await axe(page, 'efs-files-preview section.efs-video');
      chain.step('Open talk: the card; nothing asked of YouTube or Google');

      google.played();
      await press(watch(page));
      await expect(frames(page)).toHaveCount(1);
      const frame = frames(page);
      await expect(frame).toHaveAttribute('src', EMBED);
      await expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin');
      await expect(frame).toHaveAttribute('allow', 'autoplay; fullscreen');
      await expect(frame).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      await expect(frame).toHaveAttribute('title', 'YouTube video');
      await expect(
        page.frameLocator('iframe.efs-video-frame').locator('text=stub player'),
      ).toBeVisible();
      expect(google.seen).toEqual([EMBED]);
      // 16:9, and never under 200 x 200.
      const box = await frame.boundingBox();
      expect(box && box.width >= 200 && box.height >= 200).toBe(true);
      if (box && box.width * 9 >= 200 * 16)
        expect(Math.abs(box.width / box.height - 16 / 9)).toBeLessThan(0.02);
      await expect.poll(() => focused(page)).toMatch(/^iframe\.efs-video-frame/);
      await externalLinkIsPlain(page);
      chain.step('Watch: one frame, its address built from the id; the stub answers');

      await press(card(page).locator('wa-button.efs-video-stop'));
      await expect(frames(page)).toHaveCount(0);
      await expect(watch(page)).toBeVisible();
      await expect.poll(() => focused(page)).toMatch(/^wa-button\.efs-video-watch/);
      chain.step('Stop: the card again, the keyboard on Watch');

      // The keyboard alone: focus on the link after Play, Shift+Tab back to it, Enter starts it.
      await external(page).focus();
      await tabToWatch(page);
      await page.keyboard.press('Enter');
      await expect(frames(page)).toHaveCount(1);
      await expect(frames(page)).toHaveAttribute('src', EMBED);
      expect(google.seen).toEqual([EMBED, EMBED]);
      chain.step('Shift+Tab to Watch, Enter: the frame again');
    } finally {
      await chain.finish();
    }
  });

  test('opted out: only the external link, and not one request to YouTube or Google', async ({
    page,
  }) => {
    pending('client-video-optout');
    const chain = await testChain(
      'client-video-optout',
      'The same three files; the site has no video player.',
    );
    try {
      const google = await guard(page);
      await videoFiles(chain);
      await openAt(page, chain, false);
      await openRow(page, 'talk');
      await expect(card(page)).toBeVisible();
      await expect(card(page).locator('.efs-video-title')).toHaveText('talk');
      await externalLinkIsPlain(page);
      await expect(watch(page)).toHaveCount(0);
      await expect(card(page).locator('.efs-video-loads')).toHaveCount(0);
      await expect(frames(page)).toHaveCount(0);
      await shot(page, 'blocked-1280');
      await axe(page, 'efs-files-preview section.efs-video');
      expect(google.seen).toEqual([]);
      expect(await hints(page)).toEqual([]);
      chain.step('Open talk: the card with the external link only; nothing asked of YouTube');
    } finally {
      await chain.finish();
    }
  });

  test('at 390 px the card fits, and the keyboard starts it', async ({ page }) => {
    pending('client-video-phone');
    const chain = await testChain(
      'client-video-phone',
      'The same three files, at a phone width, opted in.',
    );
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      const google = await guard(page);
      await videoFiles(chain);
      await openAt(page, chain, true);
      await openRow(page, 'talk');
      await expect(card(page)).toBeVisible();
      await card(page).scrollIntoViewIfNeeded();
      await expect(watch(page)).toBeInViewport();
      await externalLinkIsPlain(page);
      // No horizontal scroll.
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true);
      const box = await card(page).locator('.efs-video-card').boundingBox();
      expect(box && box.width >= 200 && box.height >= 200).toBe(true);
      await shot(page, 'card-390');
      await axe(page, 'efs-files-preview section.efs-video');
      expect(google.seen).toEqual([]);
      chain.step('Open talk at 390 px: the card fits');

      google.played();
      await external(page).focus();
      await tabToWatch(page);
      await page.keyboard.press('Enter');
      await expect(frames(page)).toHaveCount(1);
      await expect(frames(page)).toHaveAttribute('src', EMBED);
      await expect(external(page)).toBeVisible();
      expect(google.seen).toEqual([EMBED]);
      chain.step('Shift+Tab to Watch, Enter: one frame');
    } finally {
      await chain.finish();
    }
  });
});

test.describe('Add a video link', () => {
  test.skip(
    ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
    'the live chain runs in Chromium only',
  );

  test('the cleaned address before saving, what was left out, a refused form, then one ordinary save', async ({
    page,
  }) => {
    pending('client-video-add');
    const chain = await testChain(
      'client-video-add',
      'The realm root as anvil #6, then a video link added through the New menu.',
    );
    try {
      const google = await guard(page);
      await fixtureAtRoot(chain);
      await openRoot(page, chain);
      await addNew(page, 'efs-new-video-link');
      await expect(dialog(page)).toHaveAttribute('open');
      const address = dialog(page).locator('wa-input.efs-video-address');
      await expect(address).toBeFocused();
      const review = dialog(page).locator('wa-button.efs-folder-review');

      // A refused form: said in one short line; Review stays off.
      await address.locator('input').fill(`https://www.youtube.com/shorts/${ID}`);
      await expect(dialog(page).locator('.efs-video-refused')).toHaveText(
        'Paste a YouTube video address: https://www.youtube.com/watch?v=… or https://youtu.be/…',
      );
      await expect(review).toHaveAttribute('disabled', '');
      await shot(page, 'add-video-link-refused-1280');

      // A share link with a time: the canonical address, and the one line saying what went.
      await address.locator('input').fill(`https://youtu.be/${ID}?si=AbCdEf123&t=95`);
      await expect(dialog(page).locator('.efs-video-canonical')).toContainText(WATCH);
      await expect(dialog(page).locator('.efs-video-dropped')).toHaveText(
        'The start time and other details are left out.',
      );
      await expect(dialog(page).locator('.efs-video-refused')).toHaveCount(0);
      // Named: Review is on once both hold.
      await expect(review).toHaveAttribute('disabled', '');
      await dialog(page).locator('wa-input.efs-folder-name input').fill('Devcon talk');
      await expect(review).not.toHaveAttribute('disabled');
      await shot(page, 'add-video-link-dialog-1280');
      await axe(page, 'wa-dialog.efs-folder-save');
      chain.step('Add a video link: a refused form, then a share link cleaned, named Devcon talk');

      await press(review);
      await expect(dialog(page)).toContainText('Devcon talk');
      await expect(dialog(page).locator('.efs-video-canonical')).toContainText(WATCH);
      await expect(dialog(page)).toContainText('One approval in your wallet.');
      chain.step('Review: one ordinary file create (planCreateFile, text/uri-list)');
      await press(send(page));
      await expect(dialog(page)).not.toHaveAttribute('open');
      await expect(save(page, 'saved').or(save(page, 'confirming'))).toBeVisible();
      await expect(row(page, 'Devcon talk')).toBeVisible();
      chain.step('Send: one approval; Devcon talk is listed');

      // It opens as a watch link: what was saved is the exact form (the default site has no
      // player, so the card offers its external link).
      await openRow(page, 'Devcon talk');
      await expect(card(page)).toBeVisible();
      await externalLinkIsPlain(page);
      expect(google.seen).toEqual([]);
      await expect(entries(page)).toBeVisible();
      chain.step('Open Devcon talk: the card');
    } finally {
      await chain.finish();
    }
  });
});
