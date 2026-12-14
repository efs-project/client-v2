import { defineConfig, devices } from '@playwright/test';

// Static suite: tests the BUILT artifact (apps/web/dist, or $EFS_DIST) served as plain
// files at the root, under a deep, IPFS-like path prefix, and under a Swarm (Bee) path gateway's
// collection root. No Vite, no chain.
const DIST = process.env.EFS_DIST ?? 'apps/web/dist';
const ROOT_PORT = Number(process.env.EFS_E2E_ROOT_PORT ?? 41730);
const PREFIX_PORT = Number(process.env.EFS_E2E_PREFIX_PORT ?? 41731);
const SWARM_PORT = Number(process.env.EFS_E2E_SWARM_PORT ?? 41732);
export const PREFIX = '/ipfs/bafybeigdyrztktx5b5m2y4sogf2hf5uq3k5knv5c5k2pvx7aq5ekhnoyu/deep/path/';
/** A Bee path gateway serving the app as a collection, at its root (docs/design/hosting-swarm.md). */
export const SWARM_PREFIX =
  '/bzz/b09360f92e680471745d7e399f514c590b07609d741203f78ac021f03b4cdc9a/';

const serve = (port: number, prefix: string) => ({
  // With the public gateway's headers (static-serve.ts GATEWAY_HEADERS): nothing may frame the app
  // from another name, and the HTML player is framed from the page's own origin.
  command: `node tools/serve/static-serve.ts --dir ${DIST} --port ${port} --prefix ${prefix} --gateway-headers`,
  url: `http://127.0.0.1:${port}${prefix}index.html`,
  reuseExistingServer: false,
});

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${ROOT_PORT}/`,
    // No trace screenshots: while the display sleeps, macOS's window server keeps every trace frame of a
    // WebKit window until it wakes; long runs crashed this Mac that way twice on 2026-12-09 (PM).
    trace: { mode: 'retain-on-failure', screenshots: false },
  },
  webServer: [serve(ROOT_PORT, '/'), serve(PREFIX_PORT, PREFIX), serve(SWARM_PORT, SWARM_PREFIX)],
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] }, grepInvert: /@chromium-only/ },
    { name: 'webkit', use: { ...devices['Desktop Safari'] }, grepInvert: /@chromium-only/ },
  ],
});
