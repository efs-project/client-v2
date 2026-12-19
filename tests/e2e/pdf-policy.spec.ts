// The page policy's frames (docs/design/untrusted-previews.md, docs/design/game-player.md): the
// build frames its own sealed pages ('self': pdf.html, always sandboxed with an opaque origin) and
// blob: (a verified PDF in the browser's own viewer); a site whose game player is "self" keeps
// exactly that; a site whose player is another origin names it in place of 'self'
// (tools/serve/player-frame.ts, what site:bake and serve:network write); a site that opts in to the
// video player (delivery.videoFrame) adds exactly https://www.youtube-nocookie.com and changes
// nothing else, with either player (docs/design/video-links.md; answered here by a local stub,
// never YouTube). No chain: the frames are made in the page itself, so these need no
// transcripts and run in every browser.
//
// Checked in each of the three cases: which frame sources load and which the policy blocks, and
// that object-src 'none' stays. Then, in the build's own page, a frame that is already a blob:
// document can't take itself to another address by a link (all three engines). Not pinned here,
// because the frame is unsandboxed on purpose (a sandbox turns browsers' PDF viewers off): content
// that follows a target=_top link after a click can move the whole tab, as any link in the app
// can (measured 2026-12-15; untrusted-previews.md).
//
// Last, the sealed PDF page's own policy (public/pdf.html; issue 131): pdf.js parses in a worker
// the page starts from a blob: URL it made, through its one Trusted Types policy; that policy
// refuses any other URL, a data: worker is refused (Trusted Types, and worker-src blob: behind
// them), and inside the worker a fetch, an import() and an importScripts of an outside address are
// all refused before any request, while a copy of the page with no policy makes that request (all
// three engines).

import { readdirSync } from 'node:fs';
import { expect, type Frame, type Page, test, type Worker } from '@playwright/test';
import { type SiteFrames, withFrameSrc } from '../../tools/serve/player-frame.ts';
import { press } from './press.ts';
import { booted } from './support.ts';

const ELSEWHERE = 'https://elsewhere.example/';
const PLAYER = 'https://play.example';
const VIDEO = 'https://www.youtube-nocookie.com';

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

/** The built page, with its policy as site:bake writes it for `frames` (none: the build's own). */
async function open(page: Page, frames?: SiteFrames): Promise<void> {
  if (frames !== undefined) {
    await page.route(
      (url) => url.pathname.endsWith('/') || url.pathname.endsWith('/index.html'),
      async (route) => {
        if (route.request().resourceType() !== 'document') return route.fallback();
        const response = await route.fetch();
        await route.fulfill({ response, body: withFrameSrc(await response.text(), frames) });
      },
    );
  }
  // Nothing leaves this computer: any other host answers here, and is counted.
  await page.route(/^https:\/\/(elsewhere|play)\.example\//, (route) =>
    route.fulfill({ status: 200, contentType: 'text/plain', body: 'framed' }),
  );
  // The video player's origin too: a stub, so no test ever reaches YouTube.
  await page.route(/^https:\/\/www\.youtube-nocookie\.com\//, (route) =>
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
    async ({ kinds, elsewhere, player, video }) => {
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
        video: `${video}/embed/mOTi8iu3bfs?autoplay=1`,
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
    { kinds, elsewhere: ELSEWHERE, player: PLAYER, video: VIDEO },
  );
}

const KINDS = ['blob', 'self', 'player', 'video', 'elsewhere', 'data'] as const;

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
    video: false,
    elsewhere: false,
    data: false,
  });
});

test("a site whose player is its own address: frame-src 'self' blob:, the build's own", async ({
  page,
}) => {
  await open(page, { player: 'self' });
  const d = await directives(page);
  expect(d.get('frame-src')).toBe("'self' blob:");
  expect(d.get('object-src')).toBe("'none'");
  expect(await framed(page, KINDS)).toEqual({
    blob: true,
    self: true,
    player: false,
    video: false,
    elsewhere: false,
    data: false,
  });
});

test("a site whose player is another origin: frame-src <that origin> blob:, in place of 'self'", async ({
  page,
}) => {
  await open(page, { player: PLAYER });
  const d = await directives(page);
  expect(d.get('frame-src')).toBe(`${PLAYER} blob:`);
  expect(d.get('object-src')).toBe("'none'");
  expect(await framed(page, KINDS)).toEqual({
    blob: true,
    self: false,
    player: true,
    video: false,
    elsewhere: false,
    data: false,
  });
});

test('a site that opts in to the video player: its one origin added, with the player self, and nothing else changes', async ({
  page,
}) => {
  await open(page, { player: 'self', video: 'youtube-nocookie' });
  const d = await directives(page);
  expect(d.get('frame-src')).toBe(`'self' blob: ${VIDEO}`);
  expect(d.get('object-src')).toBe("'none'");
  expect(d.has('child-src')).toBe(false);
  expect(await framed(page, KINDS)).toEqual({
    blob: true,
    self: true,
    player: false,
    video: true,
    elsewhere: false,
    data: false,
  });
});

test('a site that opts in to the video player with its player on another origin: both named, the sealed pages still not here', async ({
  page,
}) => {
  await open(page, { player: PLAYER, video: 'youtube-nocookie' });
  const d = await directives(page);
  expect(d.get('frame-src')).toBe(`${PLAYER} blob: ${VIDEO}`);
  expect(d.get('object-src')).toBe("'none'");
  expect(await framed(page, KINDS)).toEqual({
    blob: true,
    self: false,
    player: true,
    video: true,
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

/**
 * In the built app's page: pdf.html framed sealed, as the Preview frames it (sandbox="allow-scripts",
 * an opaque origin), its policy edited by `edit` on the way in (none: the build's own bytes; a
 * function returning null drops the policy altogether).
 */
async function sealedPdfPage(page: Page, edit?: (policy: string) => string | null): Promise<Frame> {
  if (edit) {
    await page.route(
      (url) => url.pathname.endsWith('/pdf.html'),
      async (route) => {
        const response = await route.fetch();
        const html = await response.text();
        const body = html.replace(
          /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/,
          (_, p) => {
            const edited = edit(p);
            return edited === null
              ? ''
              : `<meta http-equiv="Content-Security-Policy" content="${edited}">`;
          },
        );
        if (body === html) throw new Error('pdf.html policy not edited');
        await route.fulfill({ response, body });
      },
    );
  }
  await open(page);
  await page.evaluate(() => {
    const el = document.createElement('iframe');
    el.id = 'sealed-pdf';
    el.setAttribute('sandbox', 'allow-scripts');
    el.title = 'PDF viewer';
    el.src = new URL('pdf.html', document.baseURI).href;
    document.body.prepend(el);
  });
  await expect.poll(() => page.frames().some((f) => f.url().endsWith('/pdf.html'))).toBe(true);
  const f = page.frames().find((x) => x.url().endsWith('/pdf.html')) as Frame;
  await f.waitForLoadState('load');
  expect(await f.evaluate(() => self.origin)).toBe('null');
  return f;
}

const DIST = process.env.EFS_DIST ?? 'apps/web/dist';
/** pdf.js as the build ships it (tools/build/frame-scripts.ts): its three hashed assets. */
const asset = (re: RegExp) => {
  const name = readdirSync(`${DIST}/assets`).find((f) => re.test(f));
  if (!name) throw new Error(`no asset ${re}`);
  return `assets/${name}`;
};
const LIB = asset(/^pdf\.min-[\w-]+\.mjs$/);
const WORKER = asset(/^pdf\.worker\.min-[\w-]+\.mjs$/);
const RENDERER = asset(/^pdf\.renderer\.min-[\w-]+\.mjs$/);
/** One empty page, with a cross-reference table: pdf.js reads it without a warning. */
const ONE_PAGE = (() => {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
  ];
  let out = '%PDF-1.4\n';
  const at: number[] = [];
  objects.forEach((o, i) => {
    at.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 4\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out;
})();
/** Addresses that can't resolve: a refusal is shown by the policy, never by the network. */
const OUTSIDE = 'https://example.invalid/';
/**
 * Appended to the test's own copy of pdf.js's worker (never the app's): a function, defined by the
 * module itself, that imports `url`. Firefox's debugger-evaluated code can't call import() (the
 * frame's process crashes), so the import() is made from the worker's own module code instead.
 */
const TRY_IMPORT = '\nself.__efsTryImport = (url) => import(url);\n';

/**
 * Before any of the frame's scripts run, in pdf.html only: each Trusted Types policy it makes and
 * each value its createScriptURL is asked for, in globalThis.__efsPolicies. The page's own rules
 * still decide: the wrapper only records and passes on.
 */
async function watchPolicies(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (!location.pathname.endsWith('/pdf.html') || !('trustedTypes' in globalThis)) return;
    type Rules = { createScriptURL?: (value: string) => string };
    const made: unknown[] = [];
    const asked: string[] = [];
    Object.defineProperty(globalThis, '__efsPolicies', { value: { made, asked } });
    const factory = (globalThis as unknown as { TrustedTypePolicyFactory: { prototype: object } })
      .TrustedTypePolicyFactory.prototype as {
      createPolicy(name: string, rules: Rules): unknown;
    };
    const create = factory.createPolicy;
    factory.createPolicy = function (name: string, rules: Rules) {
      const policy = create.call(this, name, {
        ...rules,
        createScriptURL: (value: string) => {
          asked.push(value);
          if (!rules.createScriptURL) throw new TypeError('no createScriptURL');
          return rules.createScriptURL(value);
        },
      });
      made.push(policy);
      return policy;
    };
  });
}

/** The page's two workers (Playwright's handles): pdf.js's parser, and its renderer (issue 131). */
interface Workers {
  readonly parser: Worker;
  readonly renderer: Worker;
}

/** Which of the page's two workers is which: the parser is the one that defines pdfjsWorker. */
async function workersOf(page: Page): Promise<Workers> {
  await expect.poll(() => page.workers().length).toBe(2);
  const parses = (w: Worker) =>
    w.evaluate(() => typeof (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker === 'object');
  const [a, b] = page.workers() as [Worker, Worker];
  return (await parses(a)) ? { parser: a, renderer: b } : { parser: b, renderer: a };
}

/**
 * Hands the framed page pdf.js (both workers with `workerTail` appended and the library with
 * `libTail`, a test's own copies) and ONE_PAGE, as pdf-view.ts does; once the page says its first
 * page is drawn, resolves with the workers the page started.
 */
async function handOff(page: Page, workerTail = '', libTail = ''): Promise<Workers> {
  await page.evaluate(
    async ({ lib, worker, renderer, pdf, workerTail, libTail }) => {
      const said: unknown[] = [];
      Object.defineProperty(window, '__pdfSaid', { value: said });
      const el = document.getElementById('sealed-pdf') as HTMLIFrameElement;
      addEventListener('message', (e) => {
        if (e.source === el.contentWindow) said.push(e.data);
      });
      const text = async (url: string) => (await fetch(url)).text();
      const bytes = new TextEncoder().encode(pdf).buffer;
      el.contentWindow?.postMessage(
        {
          type: 'efs-pdf',
          lib: new Blob([await text(lib), libTail], { type: 'text/javascript' }),
          worker: new Blob([await text(worker), workerTail], { type: 'text/javascript' }),
          renderer: new Blob([await text(renderer), workerTail], { type: 'text/javascript' }),
          bytes,
          label: 'PDF pages',
          pageFailed: "This page couldn't be shown.",
        },
        '*',
        [bytes],
      );
    },
    { lib: LIB, worker: WORKER, renderer: RENDERER, pdf: ONE_PAGE, workerTail, libTail },
  );
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __pdfSaid: unknown[] }).__pdfSaid))
    .toContainEqual({ type: 'efs-pdf-drawn' });
  return workersOf(page);
}

test("the sealed PDF page starts its own two workers, from the blob: URLs it made, and pdf.js parses and draws there, not on the page's thread", async ({
  page,
}) => {
  await watchPolicies(page);
  const f = await sealedPdfPage(page);
  const { parser: worker, renderer } = await handOff(page);
  const policy = await f.evaluate(
    () =>
      document
        .querySelector('meta[http-equiv="Content-Security-Policy"]')
        ?.getAttribute('content') ?? '',
  );
  expect(policy).toMatch(/^default-src 'none'; worker-src blob:; /);
  expect(policy).toMatch(/; require-trusted-types-for 'script'; trusted-types efs-pdf-worker$/);
  // Two workers, each from a blob: URL of the frame's opaque origin: the two URLs its one policy
  // was asked for, each once, the parser's first (issue 131).
  expect(page.workers()).toHaveLength(2);
  expect(worker.url()).toMatch(/^blob:null\//);
  expect(renderer.url()).toMatch(/^blob:null\//);
  expect(renderer.url()).not.toBe(worker.url());
  const made = await f.evaluate(() => {
    const p = (
      globalThis as unknown as { __efsPolicies: { made: { name: string }[]; asked: string[] } }
    ).__efsPolicies;
    return { names: p.made.map((x) => x.name), asked: p.asked };
  });
  expect(made).toEqual({ names: ['efs-pdf-worker'], asked: [worker.url(), renderer.url()] });
  // pdf.js's parser is loaded in the worker, and not in the page (no fake worker there).
  expect(
    await worker.evaluate(
      () =>
        typeof (globalThis as unknown as { pdfjsWorker?: { WorkerMessageHandler?: unknown } })
          .pdfjsWorker?.WorkerMessageHandler,
    ),
  ).toBe('function');
  expect(
    await f.evaluate(() => typeof (globalThis as unknown as { pdfjsWorker?: unknown }).pdfjsWorker),
  ).toBe('undefined');
  // The renderer is not the parser: it has the worker's own fonts, and no pdfjsWorker.
  expect(
    await renderer.evaluate(() => ({
      parser: typeof (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker,
      fonts: typeof (globalThis as { fonts?: unknown }).fonts,
    })),
  ).toEqual({ parser: 'undefined', fonts: 'object' });
});

test('its Trusted Types policy refuses any other URL, either of its own a second time, and no other policy can be made', async ({
  page,
}) => {
  await watchPolicies(page);
  const f = await sealedPdfPage(page);
  const { parser, renderer } = await handOff(page);
  const tried = await f.evaluate(async (outside) => {
    const violations: string[] = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      violations.push(`${e.effectiveDirective} ${e.blockedURI}`),
    );
    type Policy = { createScriptURL(value: string): unknown };
    const p = (globalThis as unknown as { __efsPolicies: { made: Policy[]; asked: string[] } })
      .__efsPolicies;
    const policy = p.made[0] as Policy;
    const attempt = (fn: () => unknown) => {
      try {
        fn();
        return 'made';
      } catch (e) {
        return (e as Error).name;
      }
    };
    const blob = URL.createObjectURL(new Blob(['postMessage(1)'], { type: 'text/javascript' }));
    const tt = (
      globalThis as unknown as { trustedTypes: { createPolicy(n: string, r: object): unknown } }
    ).trustedTypes;
    const out = {
      again: attempt(() => policy.createScriptURL(p.asked[0] as string)),
      againRenderer: attempt(() => policy.createScriptURL(p.asked[1] as string)),
      otherBlob: attempt(() => policy.createScriptURL(blob)),
      outside: attempt(() => policy.createScriptURL(`${outside}worker.js`)),
      data: attempt(() => policy.createScriptURL('data:text/javascript,postMessage(1)')),
      // A plain string: Trusted Types refuse it at the constructor.
      plainWorker: attempt(() => new Worker(blob)),
      samePolicyName: attempt(() => tt.createPolicy('efs-pdf-worker', {})),
      otherPolicyName: attempt(() => tt.createPolicy('efs-other', {})),
      defaultPolicy: attempt(() => tt.createPolicy('default', {})),
    };
    await new Promise((r) => setTimeout(r, 300));
    return { ...out, violations };
  }, OUTSIDE);
  expect(tried).toEqual({
    again: 'TypeError',
    againRenderer: 'TypeError',
    otherBlob: 'TypeError',
    outside: 'TypeError',
    data: 'TypeError',
    plainWorker: 'TypeError',
    samePolicyName: 'TypeError',
    otherPolicyName: 'TypeError',
    defaultPolicy: 'TypeError',
    violations: expect.arrayContaining(['require-trusted-types-for trusted-types-sink']),
  });
  // Still its own two workers: none of these started another.
  expect(page.workers().sort((a, b) => a.url().localeCompare(b.url()))).toEqual(
    [parser, renderer].sort((a, b) => a.url().localeCompare(b.url())),
  );
});

interface WorkerTry {
  /** started (it posted back), refused (an error event), threw (the constructor), or silent. */
  readonly outcome: 'started' | 'refused' | 'threw' | 'silent';
  readonly error: string;
  /** Each securitypolicyviolation in the frame: its effective directive and blocked URI. */
  readonly violations: readonly string[];
}

/**
 * Inside the frame: a Worker from `kind` (a blob: URL the page makes, or a data: URL), as anything
 * running there could. With `policy`, its URL goes through a Trusted Types policy of that name (a
 * copy whose trusted-types allows it), so the attempt gets past Trusted Types to worker-src.
 */
function tryWorker(f: Frame, kind: 'blob' | 'data', policy?: string): Promise<WorkerTry> {
  return f.evaluate(
    async ({ kind, policy }) => {
      const violations: string[] = [];
      document.addEventListener('securitypolicyviolation', (e) =>
        violations.push(`${e.effectiveDirective} ${e.blockedURI}`),
      );
      const raw =
        kind === 'blob'
          ? URL.createObjectURL(new Blob(['postMessage("started")'], { type: 'text/javascript' }))
          : 'data:text/javascript,postMessage("started")';
      // The probe policy, made once per frame (a name can't be taken twice).
      const g = globalThis as unknown as {
        __efsProbe?: { createScriptURL(s: string): string };
        trustedTypes: {
          createPolicy(
            n: string,
            r: { createScriptURL(s: string): string },
          ): { createScriptURL(s: string): string };
        };
      };
      if (policy)
        g.__efsProbe ??= g.trustedTypes.createPolicy(policy, { createScriptURL: (s) => s });
      const url = policy && g.__efsProbe ? g.__efsProbe.createScriptURL(raw) : raw;
      let error = '';
      const outcome = await new Promise<WorkerTry['outcome']>((resolve) => {
        // The page's Worker, not Playwright's type of the same name.
        let worker: InstanceType<typeof globalThis.Worker>;
        try {
          worker = new globalThis.Worker(url);
        } catch (e) {
          error = (e as Error).name;
          resolve('threw');
          return;
        }
        worker.onmessage = () => resolve('started');
        worker.onerror = () => resolve('refused');
        setTimeout(() => resolve('silent'), 3000);
      });
      // A violation is reported in a task of its own.
      await new Promise((r) => setTimeout(r, 300));
      return { outcome, error, violations };
    },
    { kind, policy },
  );
}

const PROBE = 'efs-worker-probe';
/** The page's policy with a second Trusted Types policy allowed, `PROBE` (still required). */
const lettingProbe = (policy: string) =>
  policy.replace('trusted-types efs-pdf-worker', `trusted-types efs-pdf-worker ${PROBE}`);

test('a data: worker is refused: by Trusted Types at the constructor, and by worker-src blob: behind them', async ({
  page,
}) => {
  const f = await sealedPdfPage(page);
  const plain = await tryWorker(f, 'data');
  expect(plain.outcome).toBe('threw');
  expect(plain.error).toBe('TypeError');
  expect(plain.violations).toEqual(['require-trusted-types-for trusted-types-sink']);
});

test('past Trusted Types (a copy allowing a second policy), worker-src blob: refuses a data: worker and lets a blob: one start', async ({
  page,
}) => {
  const f = await sealedPdfPage(page, lettingProbe);
  const data = await tryWorker(f, 'data', PROBE);
  expect(data.outcome).toBe('refused');
  expect(data.violations).toEqual(['worker-src data']);
  const blob = await tryWorker(f, 'blob', PROBE);
  expect(blob.outcome).toBe('started');
  expect(blob.violations).toEqual([]);
});

/** In the worker: a fetch, an import() and an importScripts of `outside`, each outcome. */
async function reachOut(worker: Worker): Promise<Record<string, string>> {
  const run = (code: string) => worker.evaluate(code) as Promise<string>;
  return {
    fetch: await run(
      `(async () => { try { await fetch(${JSON.stringify(`${OUTSIDE}fetch`)}); return 'fetched'; } catch (e) { return e.name; } })()`,
    ),
    import: await run(
      `(async () => { try { await self.__efsTryImport(${JSON.stringify(`${OUTSIDE}module.mjs`)}); return 'imported'; } catch (e) { return e.name; } })()`,
    ),
    importScripts: await run(
      `(() => { try { importScripts(${JSON.stringify(`${OUTSIDE}classic.js`)}); return 'imported'; } catch (e) { return e.name; } })()`,
    ),
  };
}

/** Every request to OUTSIDE from this browser context, answered here (it would never resolve). */
async function countOutside(page: Page): Promise<string[]> {
  const hits: string[] = [];
  await page.context().route(/^https:\/\/example\.invalid\//, (route) => {
    hits.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
  });
  return hits;
}

test("inside each of the page's workers: a fetch, an import() and an importScripts of an outside address are refused, before any request", async ({
  page,
}) => {
  const hits = await countOutside(page);
  const f = await sealedPdfPage(page);
  const { parser, renderer } = await handOff(page, TRY_IMPORT);
  for (const [name, worker] of [
    ['parser', parser],
    ['renderer', renderer],
  ] as const)
    expect(await reachOut(worker), name).toEqual({
      // connect-src (default-src 'none'), the page's policy, kept by its blob: worker.
      fetch: 'TypeError',
      // script-src: its hash and blob: only.
      import: 'TypeError',
      // Trusted Types: importScripts takes only a TrustedScriptURL, and the worker has no policy.
      importScripts: 'TypeError',
    });
  expect(hits).toEqual([]);
  expect(await f.evaluate(() => self.origin)).toBe('null');
});

test('the same worker in a copy of the page with no policy makes each request: the refusals above are the policy', async ({
  page,
}) => {
  const hits = await countOutside(page);
  await sealedPdfPage(page, () => null);
  const { parser: worker } = await handOff(page, TRY_IMPORT);
  expect(await reachOut(worker)).toEqual({
    fetch: 'fetched',
    import: 'imported',
    importScripts: 'imported',
  });
  expect(hits.sort()).toEqual(
    [`${OUTSIDE}classic.js`, `${OUTSIDE}fetch`, `${OUTSIDE}module.mjs`].sort(),
  );
});

/**
 * Appended to the test's own copies of pdf.js's library and worker (never the app's), so it runs
 * as the page's own module code in each realm, as code inside pdf.js would: a string turned into
 * code by Function(), new Function() and eval(), each outcome, and each policy violation reported,
 * in globalThis.__efsEval.
 */
const TRY_EVAL = `
;(() => {
  const violations = [];
  globalThis.addEventListener?.('securitypolicyviolation', (e) =>
    violations.push(e.effectiveDirective + ' ' + e.blockedURI),
  );
  const outcome = (run) => {
    try {
      return String(run());
    } catch (e) {
      return e.name;
    }
  };
  globalThis.__efsEval = {
    Function: outcome(() => Function('return 1')()),
    newFunction: outcome(() => new Function('return 1')()),
    eval: outcome(() => eval('1')),
    violations,
  };
})();
`;

type EvalTried = { Function: string; newFunction: string; eval: string; violations: string[] };
/** A frame or a worker: what both can do here. */
type Realm = { evaluate<R>(fn: () => R): Promise<R> };
const evalTried = (realm: Realm) =>
  realm.evaluate(() => (globalThis as unknown as { __efsEval: EvalTried }).__efsEval);
const REFUSED = { Function: 'EvalError', newFunction: 'EvalError', eval: 'EvalError' };

/**
 * In the page and inside its worker, each string-eval form refused (EvalError), each refusal
 * reported as `directive` where the engine reports it: Chromium and Firefox report all three in
 * both realms; WebKit throws the same EvalError and reports fewer (none in a worker, none under
 * script-src alone), so its count is not pinned.
 */
async function expectRefused(page: Page, f: Frame, workers: Workers, directive: string) {
  // A violation is reported in a task of its own.
  await page.waitForTimeout(300);
  const engine = test.info().project.name;
  for (const [realm, tried] of [
    ['page', await evalTried(f)],
    ['parser', await evalTried(workers.parser)],
    ['renderer', await evalTried(workers.renderer)],
  ] as const) {
    const { violations, ...outcomes } = tried;
    expect(outcomes, realm).toEqual(REFUSED);
    for (const v of violations) expect(v, realm).toBe(directive);
    if (engine !== 'webkit') expect(violations, realm).toHaveLength(3);
  }
}

test("a string turned into code is refused in the page and inside its worker, by the page's own policy: Function(), new Function(), eval()", async ({
  page,
}) => {
  const f = await sealedPdfPage(page);
  const workers = await handOff(page, TRY_EVAL, TRY_EVAL);
  // Trusted Types refuse it first: a string to code is one of their sinks, with no default policy.
  await expectRefused(page, f, workers, 'require-trusted-types-for trusted-types-sink');
  expect(await f.evaluate(() => self.origin)).toBe('null');
});

test("with Trusted Types taken out of a copy of the policy, script-src alone (no 'unsafe-eval') refuses it, in the page and its worker", async ({
  page,
}) => {
  const f = await sealedPdfPage(page, (policy) => {
    const edited = policy.replace(
      "; require-trusted-types-for 'script'; trusted-types efs-pdf-worker",
      '',
    );
    if (edited === policy) throw new Error('Trusted Types not found in the policy');
    return edited;
  });
  const workers = await handOff(page, TRY_EVAL, TRY_EVAL);
  await expectRefused(page, f, workers, 'script-src eval');
});

test('the same, in a copy of the page with no policy, runs each: the refusals above are the policy', async ({
  page,
}) => {
  await sealedPdfPage(page, () => null);
  const { parser, renderer } = await handOff(page, TRY_EVAL, TRY_EVAL);
  const f = page.frames().find((x) => x.url().endsWith('/pdf.html')) as Frame;
  for (const tried of [await evalTried(f), await evalTried(parser), await evalTried(renderer)]) {
    expect(tried).toEqual({ Function: '1', newFunction: '1', eval: '1', violations: [] });
  }
});
