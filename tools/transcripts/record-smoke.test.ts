// How `pnpm transcripts:smoke` judges a run (record-smoke.ts). The run itself needs a fixture chain
// and a browser, so CI's e2e-live-chain runs it; here, only the verdict on a run's results.
import { describe, expect, it } from 'vitest';
import { CASES, expectedLine, problemsOf, resultsOf } from './record-smoke.ts';

const byName = (name: string) => {
  const c = CASES.find((x) => x.name === name);
  if (!c) throw new Error(name);
  return c;
};
const sentinel = (file: string) => `${JSON.stringify({ sentinel: file })}\n`;
/** A file system where each sentinel case still has its sentinels and the write case has `write`. */
const files =
  (write: string | undefined, changed: readonly string[] = []) =>
  (f: string): string | undefined => {
    if (f.includes('record-smoke-write')) return f.endsWith('.deployment.json') ? '{}' : write;
    return changed.includes(f) ? '{"calls":[]}' : sentinel(f);
  };
const written = JSON.stringify({
  case: 'record-smoke-write',
  calls: [{ request: { method: 'eth_blockNumber' }, response: {}, seq: 1 }],
});

describe('record mode smoke verdict', () => {
  it('passes when each case ends as expected and the files say so', () => {
    const read = files(written);
    expect(problemsOf(byName('record-smoke-timeout'), { status: 'timedOut' }, read)).toEqual([]);
    expect(
      problemsOf(
        byName('record-smoke-busy'),
        {
          status: 'failed',
          errors: [{ message: "x: the page's RPC never stayed quiet for 2500 ms" }],
        },
        read,
      ),
    ).toEqual([]);
    expect(problemsOf(byName('record-smoke-write'), { status: 'passed' }, read)).toEqual([]);
  });

  it('an overwritten sentinel fails, even with the expected status', () => {
    const file = 'tests/e2e/transcripts/record-smoke-timeout.json';
    expect(
      problemsOf(byName('record-smoke-timeout'), { status: 'timedOut' }, files(written, [file])),
    ).toEqual([`record-smoke-timeout: ${file} was overwritten`]);
  });

  it('a never-quiet case that passed, or failed for another reason, fails', () => {
    const c = byName('record-smoke-busy');
    expect(problemsOf(c, { status: 'passed' }, files(written))).toContain(
      'record-smoke-busy: status passed, expected failed',
    );
    expect(
      problemsOf(c, { status: 'failed', errors: [{ message: 'anvil down' }] }, files(written)),
    ).toEqual([`record-smoke-busy: its error doesn't say "the page's RPC never stayed quiet"`]);
  });

  it("an ordinary record must write its transcript, naming the case, with the page's read", () => {
    const c = byName('record-smoke-write');
    expect(problemsOf(c, { status: 'passed' }, files(undefined))).toContain(
      'record-smoke-write: tests/e2e/transcripts/record-smoke-write.json was not written',
    );
    expect(
      problemsOf(
        c,
        { status: 'passed' },
        files(JSON.stringify({ case: 'record-smoke-write', calls: [] })),
      ),
    ).toEqual(["record-smoke-write: the transcript lacks the page's eth_blockNumber"]);
    expect(problemsOf(c, undefined, files(written))).toEqual(['record-smoke-write: did not run']);
  });

  it("reads each test's last result from Playwright's JSON report, nested suites included", () => {
    const report = {
      suites: [
        {
          specs: [
            { title: 'a', tests: [{ results: [{ status: 'failed' }, { status: 'passed' }] }] },
          ],
          suites: [{ specs: [{ title: 'b', tests: [{ results: [{ status: 'timedOut' }] }] }] }],
        },
      ],
    };
    const results = resultsOf(report);
    expect(results.get('a')?.status).toBe('passed');
    expect(results.get('b')?.status).toBe('timedOut');
  });
});

describe('the line before the run', () => {
  it('names the cases meant to fail, and how each ends, before Playwright prints them as failures', () => {
    expect(expectedLine(CASES)).toBe(
      'transcripts smoke: 2 of the 3 cases below are meant to fail (record-smoke-timeout: timedOut; record-smoke-busy: failed). Only the verdict after them counts.',
    );
  });

  it('follows the cases, not a fixed count', () => {
    const one = CASES.filter((c) => c.name !== 'record-smoke-busy');
    expect(expectedLine(one)).toBe(
      'transcripts smoke: 1 of the 2 cases below is meant to fail (record-smoke-timeout: timedOut). Only the verdict after them counts.',
    );
  });
});
