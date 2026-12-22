// Every browser spec is listed once, as run live or not (tools/testing/e2e-suites.ts): a new file
// can't slip into the live command by a shared word in its name, nor be left out of it unseen.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../build/paths.ts';
import { LIVE, NOT_LIVE } from '../testing/e2e-suites.ts';

const SUFFIX = '.spec.ts';
const specs = readdirSync(`${ROOT}tests/e2e`)
  .filter((name) => name.endsWith(SUFFIX))
  .map((name) => name.slice(0, -SUFFIX.length));

describe('browser specs, live or not', () => {
  it('lists every spec once', () => {
    expect([...LIVE, ...NOT_LIVE].sort()).toEqual([...specs].sort());
  });
  it('leaves no live-only test out of the live command', () => {
    // A whole file of screenshots runs by hand: its skip asks for EFS_SHOTS too.
    const liveOnly = specs.filter((name) => {
      const source = readFileSync(`${ROOT}tests/e2e/${name}${SUFFIX}`, 'utf8');
      return source
        .replace("!process.env.EFS_SHOTS || CHAIN_MODE !== 'live'", '')
        .includes("CHAIN_MODE !== 'live'");
    });
    expect(liveOnly.length).toBeGreaterThan(0);
    expect(liveOnly.filter((name) => !LIVE.includes(name))).toEqual([]);
  });
});
