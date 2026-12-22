// Runs the live browser specs (e2e-suites.ts LIVE, by name) on Chromium. Further arguments go to
// Playwright as they are (`pnpm test:e2e:live --grep …`).
import { spawnSync } from 'node:child_process';
import { ROOT } from '../build/paths.ts';
import { LIVE } from './e2e-suites.ts';

const run = spawnSync(
  'pnpm',
  [
    'exec',
    'playwright',
    'test',
    ...LIVE.map((name) => `tests/e2e/${name}\\.spec\\.ts$`),
    '--project=chromium',
    ...process.argv.slice(2),
  ],
  { cwd: ROOT, stdio: 'inherit', env: { ...process.env, EFS_CHAIN: 'live' } },
);
process.exit(run.status ?? 1);
