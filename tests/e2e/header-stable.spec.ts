import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import {
  INDICATOR_STATES,
  type IndicatorState,
} from '../../apps/web/src/shell/indicator-states.ts';
import { testChain } from './chain.ts';
import {
  booted,
  DEPLOYMENT,
  replayRpc,
  rpcDown,
  serveConfig,
  serveDeployment,
  TEST_CONFIG,
} from './support.ts';

// The header's buttons never move on their own. Connect sits just before the network indicator
// in the header's end-aligned cluster, so any change of the indicator's width moved it: on main
// (CI run 48784631069) "Testnet · connecting to Example RPC…" became "Testnet · Example RPC" as
// the pin landed, Connect jumped 76 px, and a press across that moment lost its mouse-up. The
// indicator is now one width whatever it says (app.css `.efs-network-rest`); this checks every
// thing it can say (INDICATOR_STATES, by name: a new one fails typecheck here until it's driven),
// recording the Connect and Settings buttons' boxes in every frame from the first paint on.

const EVIDENCE = process.env.EFS_EVIDENCE ?? 'apps/web/dist-evidence';

/** The chunk that holds the reader (session/reader.ts), from the build's module provenance. */
function readerChunk(): string {
  const provenance = JSON.parse(readFileSync(`${EVIDENCE}/provenance.json`, 'utf8')) as {
    chunks: { fileName: string; modules: string[] }[];
  };
  const chunk = provenance.chunks.find((c) =>
    c.modules.some((m) => m.endsWith('/session/reader.ts')),
  );
  if (!chunk) throw new Error('no chunk holds session/reader.ts');
  return chunk.fileName;
}

interface Frame {
  readonly wallet: string;
  readonly settings: string;
  readonly said: string;
}

/** Records, every frame from the first that draws the header, the two buttons' boxes. */
async function recordHeader(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const frames: Frame[] = [];
    (window as unknown as { __efsHeaderFrames: Frame[] }).__efsHeaderFrames = frames;
    const box = (el: Element | null) => {
      if (!el) return undefined;
      const r = el.getBoundingClientRect();
      return `${r.x},${r.y},${r.width},${r.height}`;
    };
    let last = '';
    const frame = () => {
      const wallet = box(document.querySelector('efs-wallet wa-button.efs-wallet-button'));
      const settings = box(document.querySelector('wa-button.efs-settings-button'));
      const said = (document.querySelector('efs-network-indicator') as HTMLElement | null)
        ?.innerText;
      if (wallet && settings && said !== undefined) {
        const key = `${wallet} ${settings} ${said}`;
        if (key !== last) frames.push({ wallet, settings, said });
        last = key;
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

const framesOf = (page: Page) =>
  page.evaluate(() => (window as unknown as { __efsHeaderFrames: Frame[] }).__efsHeaderFrames);

const indicator = (page: Page) => page.locator('efs-network-indicator');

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

const RPC = /^https:\/\/rpc\.example\.net\//;

/**
 * How each state is reached, from a fresh page load: what's served, then the indicator's words
 * once there. The `live` states all start at "connecting" at the first paint, on TEST_CONFIG's one
 * network ("Testnet"); the others are the site's configuration, from the first paint.
 */
const DRIVE: Record<IndicatorState, (page: Page) => Promise<RegExp>> = {
  async connecting(page) {
    // Opening (the deployment document held), then pinning (the RPC held), then verified.
    await serveConfig(page);
    await replayRpc(page, ['pin-verified']);
    const rpc = await hold(page, RPC);
    const doc = await hold(page, /\/deployments\/testnet\.json$/);
    await serveDeployment(page);
    await page.goto('./#/~efs/app/files/');
    await booted(page);
    await expect(indicator(page)).toContainText('connecting to');
    doc.open();
    await expect(indicator(page).locator('wa-button')).toHaveAttribute('data-status', 'PINNING');
    rpc.open();
    return /Testnet\W*· \W*Example RPC/;
  },
  async verified(page) {
    await serveConfig(page);
    await serveDeployment(page);
    await replayRpc(page, ['pin-verified']);
    await page.goto('./#/~efs/app/files/');
    return /Testnet\W*· \W*Example RPC/;
  },
  async noDeployment(page) {
    // The fixture chain's recording (folders.spec.ts): LedgerReads has no code at this address.
    // Only the first pin is replayed (that test then pins again), so no finish(): it would count
    // the recording's later reads as misses.
    const chain = await testChain('client-pin-no-code', 'No code at LedgerReads.');
    const doc = JSON.parse(chain.deployment) as { readers: { ledgerReads: string } };
    doc.readers.ledgerReads = '0x000000000000000000000000000000000000dEaD';
    await chain.attach(page);
    await serveConfig(page);
    await serveDeployment(page, JSON.stringify(doc));
    await page.goto('./');
    return /no EFS deployment/;
  },
  async mismatch(page) {
    const forged = JSON.parse(DEPLOYMENT) as Record<string, unknown>;
    forged.layoutId = `0x${'11'.repeat(32)}`;
    await serveConfig(page);
    await serveDeployment(page, JSON.stringify(forged));
    await replayRpc(page, ['pin-verified']);
    await page.goto('./#/~efs/app/files/');
    return /unexpected deployment/;
  },
  async unreachable(page) {
    await serveConfig(page);
    await serveDeployment(page);
    await rpcDown(page);
    await page.goto('./#/~efs/app/files/');
    return /unreachable/;
  },
  async deploymentProblem(page) {
    // A deployment document for another chain (the wrong network): refused before any RPC.
    const config = structuredClone(TEST_CONFIG);
    config.networks[0] = {
      ...config.networks[0],
      chainId: 11155111,
    } as (typeof config.networks)[0];
    await serveConfig(page, config);
    await serveDeployment(page);
    await rpcDown(page);
    await page.goto('./#/~efs/app/files/');
    return /setup problem/;
  },
  async loadFailed(page) {
    const chunk = readerChunk();
    await page.route(
      (url) => url.pathname.endsWith(`/${chunk}`),
      (route) => route.abort(),
    );
    await serveConfig(page);
    await serveDeployment(page);
    await page.goto('./#/~efs/app/files/');
    return /didn.t load/;
  },
  async none(page) {
    // The shipped efs.config.json names no network.
    await page.goto('./#/~efs/app/files/');
    return /^\W*No network\W*$/;
  },
  async unknownRealm(page) {
    await serveConfig(page);
    await page.goto('./#1/');
    return /Network not set up here/;
  },
  async configInvalid(page) {
    await serveConfig(page, { schema: 'efs-config/1', networks: 'none' });
    await page.goto('./#/~efs/app/files/');
    return /Network configuration error/;
  },
  async noEndpoints(page) {
    const config = structuredClone(TEST_CONFIG);
    config.networks[0] = { ...config.networks[0], rpcs: [] } as (typeof config.networks)[0];
    await serveConfig(page, config);
    await page.goto('./#/~efs/app/files/');
    return /no endpoint/;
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

for (const width of [768, 1280, 1440]) {
  test(`${width} px: Connect and Settings never move, from the first paint through every network state`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await recordHeader(page);
    // Every live state's frames, across page loads: one box each for the two buttons.
    const live: Frame[] = [];
    for (const [state, drive] of Object.entries(DRIVE) as [
      IndicatorState,
      (typeof DRIVE)[IndicatorState],
    ][]) {
      // A fresh document each time (a hash-only goto would keep the last one).
      await page.goto('about:blank');
      await page.unrouteAll({ behavior: 'wait' });
      const says = await drive(page);
      await booted(page);
      await expect(indicator(page), state).toContainText(says);
      await settle(page);
      const frames = await framesOf(page);
      expect(frames.length, `${state}: frames recorded`).toBeGreaterThan(0);
      // Within one page load, first paint to settled: never moved.
      const one = (key: 'wallet' | 'settings') => [...new Set(frames.map((f) => f[key]))];
      expect(one('wallet'), `${state}: Connect's box in every frame`).toHaveLength(1);
      expect(one('settings'), `${state}: Settings' box in every frame`).toHaveLength(1);
      if (INDICATOR_STATES[state].live) live.push(...frames);
    }
    // Across the live states (each begun at the same first paint): the same boxes in all.
    expect(
      [...new Set(live.map((f) => f.wallet))],
      "Connect's box in every live state",
    ).toHaveLength(1);
    expect(
      [...new Set(live.map((f) => f.settings))],
      "Settings' box in every live state",
    ).toHaveLength(1);
  });
}
