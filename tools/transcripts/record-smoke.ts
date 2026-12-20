// Record mode's own check (Issue 190): `pnpm transcripts:smoke`. CI runs it in e2e-live-chain.
//
// Nothing else exercises record mode: CI replays transcripts and runs live, and only the lead
// records. Its two no-write guards in finish() (tests/e2e/chain.ts) could break unseen and leave
// a truncated transcript behind, which replays green on the day it is made. So this runs
// tests/e2e/record-smoke.spec.ts in record mode on a real fixture chain (Chromium, about 50 s: the never-quiet case outlasts the 15 s cap):
// - record-smoke-timeout: cut by the test timeout. Expected status timedOut, and its sentinel
//   transcript unchanged;
// - record-smoke-busy: a page that reads every 500 ms. Expected status failed, with the recorder's
//   "never stayed quiet" message, and its sentinel unchanged;
// - record-smoke-write: an ordinary record. Expected status passed, and both files written fresh,
//   naming the case, with its one read.
// The six files live in tests/e2e/transcripts/ only while this runs; they are removed at the end,
// whatever happened. Playwright's traces go to test-results/record-smoke/, which e2e-live-chain
// uploads when it fails.
//
// Ports: the record run starts fixture chains in EFS_E2E_ANVIL_PORTS when given, as any e2e run.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DIR = 'tests/e2e/transcripts/';
const SPEC = 'tests/e2e/record-smoke.spec.ts';

interface Case {
  readonly name: string;
  /** The test's title in record-smoke.spec.ts. */
  readonly title: string;
  readonly status: 'timedOut' | 'failed' | 'passed';
  /** For a failed case: words its error must contain. */
  readonly error?: string;
  /** Whether a sentinel stands in for an existing transcript, which must stay as it was. */
  readonly sentinel: boolean;
}

export const CASES: readonly Case[] = [
  {
    name: 'record-smoke-timeout',
    title: 'a record run cut by the timeout writes nothing',
    status: 'timedOut',
    sentinel: true,
  },
  {
    name: 'record-smoke-busy',
    title: 'a page whose RPC never stays quiet writes nothing',
    status: 'failed',
    error: "the page's RPC never stayed quiet",
    sentinel: true,
  },
  {
    name: 'record-smoke-write',
    title: 'an ordinary record writes both files',
    status: 'passed',
    sentinel: false,
  },
];

/**
 * Printed before Playwright runs: its list reporter shows the cases meant to fail as failures,
 * and the run exits 1, so the log says first which ones those are and what decides.
 */
export function expectedLine(cases: readonly Case[]): string {
  const failing = cases.filter((c) => c.status !== 'passed');
  const verb = failing.length === 1 ? 'is' : 'are';
  const which = failing.map((c) => `${c.name}: ${c.status}`).join('; ');
  return `transcripts smoke: ${failing.length} of the ${cases.length} cases below ${verb} meant to fail (${which}). Only the verdict after them counts.`;
}

const files = (name: string): readonly string[] => [
  `${DIR}${name}.json`,
  `${DIR}${name}.deployment.json`,
];
const sentinelOf = (file: string): string => `${JSON.stringify({ sentinel: file })}\n`;

interface JsonResult {
  readonly status: string;
  readonly errors?: readonly { readonly message?: string }[];
}
interface JsonSpec {
  readonly title: string;
  readonly tests: readonly { readonly results: readonly JsonResult[] }[];
}
interface JsonSuite {
  readonly specs?: readonly JsonSpec[];
  readonly suites?: readonly JsonSuite[];
}

/** Each test's title and its one result, from Playwright's JSON report. */
export function resultsOf(report: {
  readonly suites?: readonly JsonSuite[];
}): Map<string, JsonResult> {
  const out = new Map<string, JsonResult>();
  const walk = (s: JsonSuite): void => {
    for (const spec of s.specs ?? []) {
      const result = spec.tests[0]?.results.at(-1);
      if (result) out.set(spec.title, result);
    }
    for (const child of s.suites ?? []) walk(child);
  };
  for (const s of report.suites ?? []) walk(s);
  return out;
}

/** What is wrong with one case after the run; empty when it held. */
export function problemsOf(
  c: Case,
  result: JsonResult | undefined,
  read: (f: string) => string | undefined,
): string[] {
  const problems: string[] = [];
  if (!result) return [`${c.name}: did not run`];
  if (result.status !== c.status)
    problems.push(`${c.name}: status ${result.status}, expected ${c.status}`);
  if (c.error) {
    const said = (result.errors ?? []).map((e) => e.message ?? '').join('\n');
    if (!said.includes(c.error)) problems.push(`${c.name}: its error doesn't say "${c.error}"`);
  }
  for (const file of files(c.name)) {
    const now = read(file);
    if (c.sentinel) {
      if (now !== sentinelOf(file))
        problems.push(`${c.name}: ${file} was ${now === undefined ? 'deleted' : 'overwritten'}`);
    } else if (now === undefined) {
      problems.push(`${c.name}: ${file} was not written`);
    }
  }
  if (!c.sentinel) {
    const transcript = read(files(c.name)[0] ?? '');
    try {
      const t = JSON.parse(transcript ?? 'null') as {
        case?: string;
        calls?: readonly { request?: { method?: string } }[];
      };
      if (t.case !== c.name)
        problems.push(`${c.name}: the transcript names case ${String(t.case)}`);
      if (!t.calls?.some((call) => call.request?.method === 'eth_blockNumber'))
        problems.push(`${c.name}: the transcript lacks the page's eth_blockNumber`);
    } catch {
      problems.push(`${c.name}: the transcript isn't JSON`);
    }
  }
  return problems;
}

function main(): number {
  const all = CASES.flatMap((c) => files(c.name));
  const already = all.filter((f) => existsSync(f));
  if (already.length > 0) {
    console.error(`transcripts smoke: refusing, these already exist: ${already.join(', ')}`);
    return 1;
  }
  const out = mkdtempSync(join(tmpdir(), 'efs-record-smoke-'));
  const report = join(out, 'report.json');
  try {
    for (const c of CASES)
      if (c.sentinel) for (const f of files(c.name)) writeFileSync(f, sentinelOf(f));
    console.log(expectedLine(CASES));
    const run = spawnSync(
      'pnpm',
      [
        'exec',
        'playwright',
        'test',
        SPEC,
        '--project=chromium',
        '--workers=1',
        '--retries=0',
        '--reporter=list,json',
        // Traces stay where CI's failure artifact collects them.
        '--output=test-results/record-smoke',
      ],
      {
        stdio: 'inherit',
        env: {
          ...process.env,
          EFS_CHAIN: 'record',
          EFS_RECORD_SMOKE: '1',
          PLAYWRIGHT_JSON_OUTPUT_FILE: report,
        },
      },
    );
    // Playwright exits 1 here by design: two of the three cases are expected to fail.
    if (!existsSync(report)) {
      console.error(`transcripts smoke: Playwright wrote no report (exit ${String(run.status)})`);
      return 1;
    }
    const results = resultsOf(JSON.parse(readFileSync(report, 'utf8')));
    const read = (f: string): string | undefined =>
      existsSync(f) ? readFileSync(f, 'utf8') : undefined;
    const problems = CASES.flatMap((c) => problemsOf(c, results.get(c.title), read));
    for (const p of problems) console.error(`  ${p}`);
    console.log(
      problems.length === 0
        ? 'transcripts smoke: a timed-out record and a never-quiet page wrote nothing; an ordinary record wrote both files'
        : `transcripts smoke: ${problems.length} problem(s) with record mode`,
    );
    return problems.length === 0 ? 0 : 1;
  } finally {
    for (const f of all) rmSync(f, { force: true });
    rmSync(out, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main());
