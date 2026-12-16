// The page policy's frames (docs/design/untrusted-previews.md, docs/design/game-player.md): the
// build frames its own sealed pages ('self': pdf.html, always sandboxed with an opaque origin) and
// blob: (a verified PDF in the browser's own viewer); a site whose game player is "self" keeps
// exactly that; a site whose player is another origin names it in place of 'self'
// (tools/serve/player-frame.ts, what site:bake and serve:network write). No chain: the frames are made in the page itself, so these need no
// transcripts and run in every browser.
//
// Checked in each of the three cases: which frame sources load and which the policy blocks, and
// that object-src 'none' stays. Then, in the build's own page, a frame that is already a blob:
// document can't take itself to another address by a link (all three engines). Not pinned here,
// because the frame is unsandboxed on purpose (a sandbox turns browsers' PDF viewers off): content
// that follows a target=_top link after a click can move the whole tab, as any link in the app
// can (measured 2026-12-15; untrusted-previews.md).

import { expect, type Page, test } from '@playwright/test';
import { withPlayerFrameSrc } from '../../tools/serve/player-frame.ts';
import { press } from './press.ts';
import { booted } from './support.ts';

const ELSEWHERE = 'https://elsewhere.example/';
const PLAYER = 'https://play.example';

/** The page's meta policy, by directive. */
async function directives(page: Page): Promise<Map<string, string>> {
  const policy = await page
    .locator('meta[http-equiv="Content-Security-Policy"]')
    .getAttribute('content');
  return new Map(
    (policy ?? '').split(';').map((d) => {
      const [name = '', ...values] = d.trim().split(/\s+/);
      return [name, values.join(' ')] as const;
    }),
  );
}

/** The built page, with its policy as site:bake writes it for `player` (none: the build's own). */
async function open(page: Page, player?: string): Promise<void> {
  if (player !== undefined) {
    await page.route(
      (url) => url.pathname.endsWith('/') || url.pathname.endsWith('/index.html'),
      async (route) => {
        if (route.request().resourceType() !== 'document') return route.fallback();
        const response = await route.fetch();
        await route.fulfill({ response, body: withPlayerFrameSrc(await response.text(), player) });
      },
    );
  }
  // Nothing leaves this computer: any other host answers here, and is counted.
  await page.route(/^https:\/\/(elsewhere|play)\.example\//, (route) =>
    route.fulfill({ status: 200, contentType: 'text/plain', body: 'framed' }),
  );
  await page.goto('./#/~efs/app/files/');
  await booted(page);
}

/**
 * Which of `kinds` the policy lets a frame load: one iframe at a time, and a frame the policy
 * blocks raises a securitypolicyviolation for frame-src on this page while it is the only one
 * (Chromium reports a blocked data: frame with an empty blockedURI, so it is told by timing).
 */
async function framed(page: Page, kinds: readonly string[]): Promise<Record<string, boolean>> {
  return page.evaluate(
    async ({ kinds, elsewhere, player }) => {
      let blocked = 0;
      const listen = (e: SecurityPolicyViolationEvent) => {
        if (e.effectiveDirective === 'frame-src') blocked += 1;
      };
      document.addEventListener('securitypolicyviolation', listen);
      const blob = URL.createObjectURL(new Blob(['%PDF-1.4\n'], { type: 'application/pdf' }));
      const urls: Record<string, string> = {
        blob,
        self: new URL('efs.config.json', document.baseURI).href,
        player: `${player}/player.html`,
        elsewhere,
        data: 'data:text/plain,x',
      };
      const out: Record<string, boolean> = {};
      for (const kind of kinds) {
        const before = blocked;
        const frame = document.createElement('iframe');
        frame.src = urls[kind] as string;
        document.body.append(frame);
        await new Promise((r) => setTimeout(r, 700));
        frame.remove();
        out[kind] = blocked === before;
      }
      document.removeEventListener('securitypolicyviolation', listen);
      URL.revokeObjectURL(blob);
      return out;
    },
    { kinds, elsewhere: ELSEWHERE, player: PLAYER },
  );
}

const KINDS = ['blob', 'self', 'player', 'elsewhere', 'data'] as const;

test("the build: frame-src 'self' blob:, object-src 'none'; a frame loads its own address and blob:, nothing else", async ({
  page,
}) => {
  await open(page);
  const d = await directives(page);
  expect(d.get('frame-src')).toBe("'self' blob:");
  expect(d.get('object-src')).toBe("'none'");
  expect(d.has('child-src')).toBe(false);
  expect(await framed(page, KINDS)).toEqual({
    blob: true,
    self: true,
    player: false,
    elsewhere: false,
    data: false,
  });
});

test("a site whose player is its own address: frame-src 'self' blob:, the build's own", async ({
  page,
}) => {
  await open(page, 'self');
  const d = await directives(page);
  expect(d.get('frame-src')).toBe("'self' blob:");
  expect(d.get('object-src')).toBe("'none'");
  expect(await framed(page, KINDS)).toEqual({
    blob: true,
    self: true,
    player: false,
    elsewhere: false,
    data: false,
  });
});

test("a site whose player is another origin: frame-src <that origin> blob:, in place of 'self'", async ({
  page,
}) => {
  await open(page, PLAYER);
  const d = await directives(page);
  expect(d.get('frame-src')).toBe(`${PLAYER} blob:`);
  expect(d.get('object-src')).toBe("'none'");
  expect(await framed(page, KINDS)).toEqual({
    blob: true,
    self: false,
    player: true,
    elsewhere: false,
    data: false,
  });
});

test('a blob: frame cannot take itself to another address: its link is refused by frame-src', async ({
  page,
}) => {
  await open(page);
  const hits: string[] = [];
  page.on('request', (r) => {
    if (r.url().startsWith(ELSEWHERE)) hits.push(r.url());
  });
  // Not something the app makes (its blob: frames are typed application/pdf): an HTML document,
  // with no script, standing in for any frame content that follows a link of its own.
  await page.evaluate((elsewhere) => {
    const seen: string[] = [];
    Object.defineProperty(window, '__efsFrameBlocked', { value: seen });
    document.addEventListener('securitypolicyviolation', (e) => {
      if (e.effectiveDirective === 'frame-src') seen.push(e.blockedURI);
    });
    const html = `<a id="away" href="${elsewhere}away" target="_self">away</a>`;
    const frame = document.createElement('iframe');
    frame.id = 'probe';
    frame.src = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    document.body.append(frame);
  }, ELSEWHERE);
  const inside = page.frameLocator('#probe');
  await expect(inside.locator('#away')).toBeVisible();
  await press(inside.locator('#away'));
  // Refused by this page's frame-src, and said so (the link was followed, not missed).
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { __efsFrameBlocked: string[] }).__efsFrameBlocked),
    )
    .toEqual([ELSEWHERE.replace(/\/$/, '')]);
  expect(hits).toEqual([]);
  const url = await page.evaluate(() => {
    try {
      return (document.getElementById('probe') as HTMLIFrameElement).contentWindow?.location.href;
    } catch {
      return 'cross-origin';
    }
  });
  expect(url).not.toContain('elsewhere.example');
});
