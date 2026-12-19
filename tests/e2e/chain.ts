// The write tests' chain and wallet, in one of three modes (EFS_CHAIN):
//
// - replay (default, every PR, all browsers): answers the page's JSON-RPC and wallet requests
//   from transcripts this client recorded. The wallet half is strict: a request made more often
//   than recorded (a second eth_sendTransaction, say) fails the test.
// - live (CI's live-chain job): a fresh @efs/fixture chain (anvil) per test, and a wallet that
//   signs through anvil's unlocked accounts, as a real wallet would through eth_sendTransaction.
// - record (`pnpm transcripts:record`): live, with the SDK's createRecorder around both halves;
//   writes tests/e2e/transcripts/<case>.json (the SDK's efs-sdk-rpc-transcript/1, with `seq` and
//   `marks`) and <case>.deployment.json. Never edit those files by hand: replay matches calls by
//   order, so the order belongs to this client and changes with it.
//
// The chain's head moves only with what moved it when recorded (sdk-v2 e229ea3 createReplay): a
// wallet write, or a mark for a head move the page didn't make (editAs, actAs, control.mine,
// control.automine). Those helpers exist in every mode and mark in record and replay alike, so a
// page that reads "latest" more often than the recording did gets the same head again, never the
// one a later write produced. Reads replay forgave are counted (`extraReads`) and printed.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { FixtureChain } from '@efs/fixture';
import { createRecorder, createReplay, type RpcTranscript } from '@efs/sdk/testing';
import { expect, type Page, test } from '@playwright/test';

type FetchLike = Parameters<typeof createRecorder>[0];

export type ChainMode = 'replay' | 'live' | 'record';
export const CHAIN_MODE: ChainMode = (() => {
  const mode = process.env.EFS_CHAIN ?? 'replay';
  if (mode !== 'replay' && mode !== 'live' && mode !== 'record') {
    throw new Error(`EFS_CHAIN must be replay, live or record (got ${mode})`);
  }
  return mode;
})();

const TRANSCRIPTS = 'tests/e2e/transcripts/';
/**
 * Record mode: how long the page's RPC must stay quiet before finish() writes the transcript. A
 * second over the longest gap measured between a page's reads (1,474 ms, 54 recorded cases; none
 * from 1.5 s to 3 s), so a quiet this long means its reads are done, not paused (writes.md).
 */
const RECORD_QUIET_MS = 2500;
/**
 * Record mode: the most finish() waits for that quiet, 6x the window (the longest wait measured
 * was 1.6 s). Past it the record run fails and writes nothing: a page still reading this long
 * after its test ended is polling or looping, and a transcript cut there could lack a read.
 */
const RECORD_QUIET_LIMIT_MS = 15_000;

/**
 * The one check that a replayed case is recorded (issue 163): no spec checks for its own
 * transcript. In replay, anywhere, a missing transcript or deployment fails the test, naming the
 * file, so one deleted or renamed by mistake turns CI red, never into a skip. There is no
 * opt-out: a new spec fails replay until the lead records it (EFS_CHAIN=live runs it meanwhile).
 * Live and record never read these files.
 */
function requireRecorded(name: string): void {
  const missing = [`${TRANSCRIPTS}${name}.json`, `${TRANSCRIPTS}${name}.deployment.json`].filter(
    (file) => !existsSync(file),
  );
  if (missing.length === 0) return;
  const why = `not recorded: replay needs ${missing.join(' and ')} (EFS_CHAIN=live runs it; the lead records it)`;
  throw new Error(`${why}. A missing transcript fails, never skips`);
}

/** The fake RPC origin TEST_CONFIG names; the page's requests to it are answered here. */
/** The page's RPC: the test config's, or a local test chain's (the dev accounts' network). */
const RPC_ORIGIN = /^(https:\/\/rpc\.example\.net|http:\/\/127\.0\.0\.1:8545)\//;

/** anvil account #6: not the fixture principal, so the default Lens leaves it out. */
const EDITOR_INDEX = 6;

type Rpc = (method: string, params?: readonly unknown[]) => Promise<unknown>;

/** One gate of a replay (a recorded write or mark), named so a miss decodes itself. */
interface Gate {
  readonly seq: number;
  readonly label: string;
  /** Who makes it: the page (its wallet or its RPC), or the test (a Node-side actor, a mine). */
  readonly owner: string;
}

const WALLET_WRITES = new Set(['eth_sendTransaction', 'wallet_sendCalls']);
const RPC_WRITES = new Set(['eth_sendRawTransaction']);

/**
 * The replay's gates in the order createReplay serves them (sdk-v2 e229ea3, testing/replay.js):
 * every call, wallet request and mark sorted by `seq` (stable), keeping the wallet's and the RPC's
 * writes and the marks. finish() checks the count against the SDK's own misses.
 */
function gatesOf(t: RpcTranscript): Gate[] {
  if (!t.calls.some((c) => c.seq !== undefined)) return [];
  const events: Gate[] = [];
  t.calls.forEach((c, i) => {
    for (const req of [c.request].flat() as { method?: string }[]) {
      if (req?.method && RPC_WRITES.has(req.method)) {
        events.push({ seq: c.seq ?? i, label: `rpc ${req.method}`, owner: 'the page (its RPC)' });
      }
    }
  });
  (t.wallet ?? []).forEach((c, i) => {
    if (!WALLET_WRITES.has(c.method)) return;
    const from = (c.params as readonly { from?: string }[] | undefined)?.[0]?.from ?? '?';
    events.push({
      seq: c.seq ?? i,
      label: `wallet ${c.method} from ${from}`,
      owner: 'the page (its wallet request)',
    });
  });
  for (const m of t.marks ?? []) {
    events.push({
      seq: m.seq,
      label: `mark ${JSON.stringify(m.label)}`,
      owner:
        m.label === 'rpc eth_sendTransaction'
          ? "the page (a dev account's RPC send)"
          : /^(mine|automine|setBalance|advance)\b/.test(m.label)
            ? 'the test (chain control)'
            : 'the test (a Node-side actor)',
    });
  }
  return events.sort((a, b) => a.seq - b.seq);
}

interface WalletRequest {
  readonly method: string;
  readonly params?: unknown;
}
type WalletAnswer =
  | { readonly result: unknown }
  | { readonly error: { readonly code?: number; readonly message: string } };

/** What a Node-side actor gets: the real SDK, as one anvil account. */
export interface ActAs {
  readonly efs: import('@efs/sdk').Efs;
  readonly writer: import('@efs/sdk/actions').EfsWriter;
  readonly files: typeof import('@efs/sdk/files');
  /** The account, lowercase. */
  readonly account: string;
  /** This account first, then the default Lens. */
  readonly lens: import('@efs/sdk').Lens;
  /** The realm's shared root (`/`, sdk-v2 eb9f626's RootRef): what the client's root view lists. */
  readonly root: import('@efs/sdk/files').RootRef;
  /** The deployment's seeded Directory: an ordinary folder since eb9f626, opened by its own link. */
  readonly seeded: import('@efs/sdk/files').FolderRef;
  /** Sends a PLANNED plan to COMPLETE and returns its review; throws otherwise. */
  save(plan: { status: string; parts?: unknown }): Promise<unknown>;
  /** The chain's RPC, and this account's EIP-1193 wallet (it sends; anvil signs): for a vote. */
  readonly rpc: Rpc;
  readonly wallet: { request(args: WalletRequest): Promise<unknown> };
}

export interface TestChain {
  readonly mode: ChainMode;
  /** The deployment document the page is served. */
  readonly deployment: string;
  /** Ids the test names: the seeded file, the editing account. */
  readonly ids: Readonly<Record<string, string>>;
  /** Every wallet request the page made, in order (all page loads). */
  readonly walletCalls: readonly string[];
  /** The gas limit each eth_sendTransaction the page made asked for (undefined: none set). */
  readonly sendGas: readonly (bigint | undefined)[];
  /** Live chain controls; undefined when replaying (the transcript already holds their effect). */
  readonly control:
    | {
        automine(on: boolean): Promise<void>;
        mine(blocks: number): Promise<void>;
        /**
         * Live only: the page's endpoint lags behind the block that included `tx`. `latest` (and
         * `eth_blockNumber`) answer with the block before it, and `safe`/`finalized` never above
         * it, until `catchUp()`. Every other call is served as usual (anvil keeps old state), so
         * this is an endpoint that is behind, never one that lies about state.
         */
        lagBefore(tx: string): Promise<void>;
        catchUp(): void;
        /** `account`'s balance, in wei (anvil_setBalance). Marked, like a head move. */
        setBalance(account: string, wei: bigint): Promise<void>;
        /** The chain's clock jumps `seconds` (evm_increaseTime): the next block is that much later. Marked. */
        advance(seconds: number): Promise<void>;
      }
    | undefined;
  /** The next eth_sendTransaction is broadcast, but the page gets "connection lost" instead. */
  dropNextSendResponse(): void;
  /** Live: refuse the nth eth_sendTransaction (1-based) in the wallet, before broadcast. */
  refuseSend(n: number): void;
  /** Live: the wallet reports this chain id (undefined: the chain's own again). */
  walletChainId(id: string | undefined): void;
  /** All modes: the test wallet in `page` says `event` (chainChanged, accountsChanged) with `value`. */
  walletEmits(page: Page, event: string, value: unknown): Promise<void>;
  /** All modes: the next eth_sendTransaction waits (in the wallet) until `release()`. */
  holdNextSend(): { readonly reached: Promise<void>; release(): void };
  /**
   * All modes: the next eth_accounts waits (in the wallet) until `release()`: a reload's quiet
   * reconnect that lands late, after the page's first reads as a guest.
   */
  holdNextAccounts(): { readonly reached: Promise<void>; release(): void };
  /** All modes: break IndexedDB writes in `page` once the next send has been answered. */
  breakJournalAfterSend(page: Page): Promise<void>;
  /** All modes: let `page` write to IndexedDB again. */
  restoreJournal(page: Page): Promise<void>;
  /**
   * Live and record: act on the chain from Node as anvil account `index`, through the real SDK.
   * Whatever ids `act` returns join the transcript's ids, so replay knows them.
   */
  readonly actAs:
    | ((
        index: number,
        act: (sdk: ActAs) => Promise<Record<string, string> | void>,
      ) => Promise<void>)
    | undefined;
  /** Live and record: replace the seeded readme's contents from Node as anvil account `index`. */
  readonly editAs:
    | ((
        index: number,
        content: string | Uint8Array,
        /** The media type the new revision declares (omitted: the file keeps its own). */
        opts?: { readonly mediaType?: string },
      ) => Promise<void>)
    | undefined;
  /** Transactions the wallet actually broadcast (sent, not refused). */
  readonly broadcasts: readonly string[];
  /**
   * Every eth_sendTransaction the page sent over the RPC (a dev account's save: the local chain
   * signs it), in all modes. Each is a head move, marked in record and replay alike.
   */
  readonly rpcSends: readonly number[];
  /**
   * Seeds `pnpm demo`'s dataset (tools/dev/demo.ts) from Node; its links join `ids` as
   * `demo.<name>` (folder, tag, word, address, image, satoshi, hal). Marked in replay.
   */
  readonly seedDemo: () => Promise<void>;
  /**
   * Seeds a content pack (tools/seed/content.ts format; `tools/dev/arcade.ts` seedPack) from Node
   * as the two editors, poll contracts included; each step's object id joins `ids` as
   * `pack.<step>`. Marked in replay. With `countChain`, the pack's polls are counted on that second
   * local chain (`startCountChain`).
   */
  readonly seedPack: (
    dir: string,
    countChain?: { readonly rpcUrl: string; readonly chainId: number },
  ) => Promise<void>;
  /**
   * A local chain's TEST-gate poll contracts, from Node: GatedPoll and the TestGate at their
   * CREATE2 addresses (deployed by anvil #0 where missing), and the page's wallet account (anvil
   * #6) let in at TEST_SCOPE, as `pnpm demo:humanode` lets its accounts in. Returns what the
   * page's config names (`devTestPoll`). Marked in replay.
   */
  readonly testPollGate: () => Promise<{
    readonly counter: string;
    readonly gate: string;
    readonly scope: string;
  }>;
  /**
   * Resolves once no RPC request is in flight and none has started for `ms`. Use it with the
   * page clock paused: then the SDK can only continue through answers already in flight (its
   * timers can't fire), so "idle" means its current step is done, not merely quiet for a while.
   */
  idle(ms?: number): Promise<void>;
  /** Routes the page's RPC origin and installs the EIP-6963 test wallet. Call before goto. */
  attach(page: Page): Promise<void>;
  /**
   * Installs Playwright's page clock (in place of `page.clock.install()`), at the recording's time
   * when replaying (see attach). Call before attach.
   *
   * Why attach shifts only Date, and doesn't simply use this for every page: Playwright's clock
   * also replaces `performance`, and its fake answers getEntriesByName with [] (playwright-core
   * 1.63), so the `efs:send` marks that prove "one press, one send" would read 0. Keep the two
   * apart: Date-only shift by default, Playwright's clock only for tests that need its timers.
   */
  startClock(page: Page): Promise<void>;
  /** Records the steps of this case (written into the transcript in record mode). */
  step(text: string): void;
  /** Replay: fails on any miss. Record: writes the transcript. Live: stops the chain. */
  finish(): Promise<void>;
}

const fault = (message: string, code?: number) =>
  Object.assign(new Error(message), code === undefined ? {} : { code });

function anvilRpc(url: string): Rpc {
  let id = 0;
  return async (method, params = []) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    });
    const body = (await response.json()) as {
      result?: unknown;
      error?: { code?: number; message: string };
    };
    if (body.error) throw fault(body.error.message, body.error.code);
    return body.result;
  };
}

/**
 * A wallet over anvil: the editing account, already unlocked there, so eth_sendTransaction is
 * signed by anvil exactly as a wallet would sign it. No EIP-5792 (the SDK goes part by part).
 */
/** What the live test wallet is told to do (record mode captures its answers for replay). */
interface WalletBehaviour {
  /** The next broadcast's answer is lost. */
  drop: boolean;
  /** Refuse these sends (1-based, counting every eth_sendTransaction) with 4001, unsent. */
  readonly refuse: Set<number>;
  /** Report this chain id instead of the chain's (a wallet switched away). */
  chainId?: string | undefined;
  sends: number;
}

function anvilWallet(rpc: Rpc, account: string, state: WalletBehaviour) {
  return {
    async request({ method, params }: WalletRequest): Promise<unknown> {
      switch (method) {
        case 'eth_requestAccounts':
        case 'eth_accounts':
          return [account];
        case 'eth_chainId':
          return state.chainId ?? rpc('eth_chainId');
        case 'wallet_switchEthereumChain':
          return null;
        case 'eth_sendTransaction': {
          state.sends++;
          if (state.refuse.has(state.sends)) throw fault('User rejected the request.', 4001);
          const hash = await rpc(method, params as unknown[]);
          if (state.drop) {
            state.drop = false;
            // Broadcast, but the answer never reaches the page.
            throw fault('the connection to the wallet was lost');
          }
          return hash;
        }
        default:
          throw fault(`the test wallet does not support ${method}`, 4200);
      }
    },
  };
}

/**
 * A free loopback port in `EFS_E2E_ANVIL_PORTS` ("LO-HI"), for a machine where the fixture's own
 * range (8600–8999) holds someone else's chains; unset, the fixture picks from its range.
 */
async function anvilPort(): Promise<number | undefined> {
  const range = process.env.EFS_E2E_ANVIL_PORTS;
  if (!range) return undefined;
  const [lo, hi] = range.split('-').map(Number);
  if (!Number.isInteger(lo) || !Number.isInteger(hi) || (lo as number) > (hi as number)) {
    throw new Error(`EFS_E2E_ANVIL_PORTS must be LO-HI (got ${range})`);
  }
  const { createServer } = await import('node:net');
  const free = (port: number) =>
    new Promise<boolean>((resolve) => {
      const server = createServer();
      server.once('error', () => resolve(false));
      server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
    });
  for (let port = lo as number; port <= (hi as number); port++) if (await free(port)) return port;
  throw new Error(`no free port in EFS_E2E_ANVIL_PORTS ${range}`);
}

async function startChain(): Promise<FixtureChain> {
  const { startFixtureChain } = await import('@efs/fixture');
  const port = await anvilPort();
  return startFixtureChain({
    ...(process.env.ANVIL_PATH ? { anvilPath: process.env.ANVIL_PATH } : {}),
    ...(port !== undefined ? { port } : {}),
  });
}

/** The test chain for one case (`name` keys its transcript). */
export async function testChain(name: string, note: string): Promise<TestChain> {
  const startedAt = Date.now();
  /**
   * A plain await (not a Playwright call) that names itself if it would outlive the test. A
   * Playwright call cut by the test timeout reports itself; a plain promise gives only a bare "Test
   * timeout". This rejects 1.5 s before the test's own timeout, saying what was waited on.
   *
   * With less than that left (an await begun in the test's last moments), it just waits:
   * rejecting at once would claim a wait that never happened, and from a `finally` its throw
   * would replace the test's own error, the stuck call's log.
   */
  const within = async <T>(label: string, work: Promise<T>): Promise<T> => {
    const { timeout } = test.info();
    const wait = timeout - (Date.now() - startedAt) - 1500;
    if (timeout === 0 || wait <= 0) return work;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stuck = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new Error(
              `still waiting on ${label} ${Date.now() - startedAt} ms into the test (timeout ${timeout} ms): a plain await, not a Playwright call`,
            ),
          ),
        wait,
      );
    });
    try {
      return await Promise.race([work, stuck]);
    } finally {
      clearTimeout(timer);
    }
  };
  const calls: string[] = [];
  const sendGas: (bigint | undefined)[] = [];
  const steps: string[] = [];
  /** Failures of the test's own chain or wallet plumbing: any one fails the test in finish(). */
  const harnessErrors: unknown[] = [];
  let lastRpc = Date.now();
  let inFlight = 0;
  const drop: WalletBehaviour = { drop: false, refuse: new Set(), sends: 0 };
  /** The send to hold, and how to let it go. */
  let hold: { reached: () => void; released: Promise<void> } | undefined;
  /** holdNextAccounts(): the next eth_accounts waits for this. */
  let accountsHold: { reached: () => void; released: Promise<void> } | undefined;
  /** Live: the block the page's endpoint is stuck at (control.lagBefore), if it lags. */
  let lagAt: bigint | undefined;
  /** Where the last holdNextSend() got to: a stuck test says which side stopped. */
  let holdState: 'none' | 'armed' | 'reached' | 'released' = 'none';
  /** Pages whose journal breaks once the next send is answered. */
  const breakAfterSend = new Set<Page>();
  const broadcasts: string[] = [];
  let editAs: TestChain['editAs'];
  let actAs: TestChain['actAs'];
  let seedDemo: TestChain['seedDemo'] = async () => {};
  let seedPack: TestChain['seedPack'] = async () => {};
  let testPollGate: TestChain['testPollGate'];
  /** Called after the page's RPC eth_sendTransaction is answered: the head moved. */
  let markRpcSend: () => void = () => {};
  const rpcSends: number[] = [];

  let answerRpc: (body: unknown) => Promise<unknown>;
  let askWallet: (r: WalletRequest) => Promise<unknown>;
  let deployment: string;
  let ids: Record<string, string>;
  let control: TestChain['control'];
  let finish: () => Promise<void>;
  /** Replay: the page's clock at attach (ms), the first head the recording served. */
  let pageTime: number | undefined;
  /** Pages whose clock this test installed (startClock): attach leaves their time alone. */
  const clocked = new WeakSet<Page>();

  if (CHAIN_MODE === 'replay') {
    requireRecorded(name);
    const transcript = JSON.parse(
      readFileSync(`${TRANSCRIPTS}${name}.json`, 'utf8'),
    ) as RpcTranscript;
    deployment = readFileSync(`${TRANSCRIPTS}${name}.deployment.json`, 'utf8');
    ids = { ...transcript.ids };
    pageTime = firstHeadTime(transcript);
    const replay = createReplay(transcript);
    answerRpc = async (body) => replay.answer(body);
    askWallet = (r) => replay.provider.request(r as never);
    // Head moves the page didn't make: the recorded mark, served in its place.
    editAs = async (index) => replay.mark(`editAs #${index}`);
    seedDemo = async () => replay.mark('seedDemo');
    seedPack = async () => replay.mark('seedPack');
    testPollGate = async () => {
      const [{ pollContracts }, { TEST_SCOPE }] = await Promise.all([
        import('../../tools/seed/poll/contracts.ts'),
        import('../../tools/seed/engine.ts'),
      ]);
      replay.mark('testPollGate');
      return { ...pollContracts('test', 0), scope: TEST_SCOPE };
    };
    markRpcSend = () => replay.mark('rpc eth_sendTransaction');
    actAs = async (index) => replay.mark(`actAs #${index}`);
    control = {
      automine: async (on) => replay.mark(`automine ${on}`),
      mine: async (blocks) => replay.mark(`mine ${blocks}`),
      lagBefore: async () => {
        throw new Error('a lagging endpoint is live only: replay serves recorded heads');
      },
      catchUp: () => undefined,
      setBalance: async (account, wei) => replay.mark(`setBalance ${account} ${wei}`),
      advance: async (seconds) => replay.mark(`advance ${seconds}`),
    };
    const gates = gatesOf(transcript);
    finish = async () => {
      // Every gate never served (a missing write or mark) is a miss too.
      const served = replay.epoch;
      const misses = replay.finish();
      const extra = Object.values(replay.extraReads).reduce((a, b) => a + b, 0);
      if (extra > 0) console.log(`${name}: ${extra} extra reads forgiven by replay`);
      // Soft, so the test's own error stays reported beside it (see finish() below).
      expect
        .soft(
          misses.length,
          `replay misses (re-record with pnpm transcripts:record if the client's calls changed):\n${misses.join('\n')}\n${decode(served, misses).join('\n')}`,
        )
        .toBe(0);
    };
    /** What a miss needs to be decoded without a trace: which gate, whose, and how far the test got. */
    const decode = (served: number, misses: readonly string[]): string[] => {
      const unserved = gates.slice(served);
      const lines = unserved.map(
        (g, i) =>
          `unserved gate ${served + i + 1} of ${gates.length}: seq ${g.seq}, ${g.label}; made by ${g.owner}`,
      );
      const never = misses.filter((m) => m.startsWith('never served')).length;
      if (never !== unserved.length) {
        lines.push(
          `(gate list out of step with the SDK's: ${unserved.length} here, ${never} there)`,
        );
      }
      lines.push(
        `steps reached: ${steps.length} of ${transcript.steps.length} recorded; last: ${JSON.stringify(steps.at(-1) ?? '(none)')}`,
      );
      if (holdState === 'armed') {
        lines.push(
          'holdNextSend(): armed, but no eth_sendTransaction reached the wallet (never sent)',
        );
      } else if (holdState === 'reached') {
        lines.push('holdNextSend(): a send reached the wallet and was never released');
      }
      return lines;
    };
  } else {
    const chain = await within('starting the fixture chain (anvil, deploy, seed)', startChain());
    const rpc = anvilRpc(chain.rpcUrl);
    const account = (chain.accounts.unlocked[EDITOR_INDEX] as string).toLowerCase();
    const readme = chain.seed.files.find((f) => f.name === 'readme.txt');
    if (!readme) throw new Error('the fixture seed has no readme.txt');
    deployment = `${JSON.stringify(chain.deployment, null, 2)}\n`;
    ids = { file: readme.subjectId, account };
    actAs = async (index, act) => {
      const [{ createEfs }, { createWriter, memoryJournal }, files] = await Promise.all([
        import('@efs/sdk'),
        import('@efs/sdk/actions'),
        import('@efs/sdk/files'),
      ]);
      const efs = createEfs({ rpcs: [chain.rpcUrl], deployment: chain.deployment as never });
      const who = (chain.accounts.unlocked[index] as string).toLowerCase();
      const wallet = anvilWallet(rpc, who, { drop: false, refuse: new Set(), sends: 0 });
      const writer = await createWriter(efs, {
        authorizer: { kind: 'eip1193', profile: 'direct', provider: wallet, account: who as never },
        journal: memoryJournal(),
      });
      const root = (
        chain.deployment as unknown as {
          root: { directoryRecordId: string; subjectId: string; principalId: string };
        }
      ).root;
      const save = async (plan: { status: string; parts?: unknown }) => {
        if (plan.status !== 'PLANNED')
          throw new Error(
            `actAs: ${JSON.stringify(plan, (_, v) => (typeof v === 'bigint' ? `${v}` : v))}`,
          );
        const done = await writer.runSequence(plan.parts as never);
        if (done.state !== 'COMPLETE') throw new Error(`actAs: ${done.state}`);
        return (plan as unknown as { review: unknown }).review;
      };
      const out = await act({
        efs,
        writer,
        files,
        account: who,
        lens: efs.lens.mineFirst(who as never),
        root: { kind: 'root' },
        seeded: {
          kind: 'folder',
          directory: root.directoryRecordId,
          subject: root.subjectId,
          owner: root.principalId,
        } as never,
        save,
        rpc,
        wallet,
      });
      if (out) Object.assign(ids, out);
    };
    editAs = async (index, contentIn, opts = {}) => {
      const [{ createEfs }, { createWriter, memoryJournal }, { openFile, planEditFile }] =
        await Promise.all([
          import('@efs/sdk'),
          import('@efs/sdk/actions'),
          import('@efs/sdk/files'),
        ]);
      const efs = createEfs({ rpcs: [chain.rpcUrl], deployment: chain.deployment as never });
      const who = (chain.accounts.unlocked[index] as string).toLowerCase();
      const wallet = anvilWallet(rpc, who, { drop: false, refuse: new Set(), sends: 0 });
      const writer = await createWriter(efs, {
        authorizer: { kind: 'eip1193', profile: 'direct', provider: wallet, account: who as never },
        journal: memoryJournal(),
      });
      const file = { kind: 'file', subject: readme.subjectId as `0x${string}` } as const;
      const opened = await openFile(efs, file);
      if (opened.status !== 'PRESENT') throw new Error(`editAs: ${opened.status}`);
      const plan = await planEditFile(efs, writer, {
        file,
        base: { kind: 'revision', recordId: opened.file.revision },
        content: typeof contentIn === 'string' ? new TextEncoder().encode(contentIn) : contentIn,
        ...(opts.mediaType === undefined ? {} : { mediaType: opts.mediaType }),
      });
      if (plan.status !== 'PLANNED') throw new Error(`editAs: ${plan.status}`);
      const done = await writer.runSequence(plan.parts);
      if (done.state !== 'COMPLETE') throw new Error(`editAs: ${done.state}`);
    };
    control = {
      automine: async (on) => {
        await rpc('evm_setAutomine', [on]);
      },
      mine: async (blocks) => {
        await rpc('anvil_mine', [`0x${blocks.toString(16)}`]);
      },
      lagBefore: async (tx) => {
        const receipt = (await within(
          `control.lagBefore: the receipt of ${tx}`,
          rpc('eth_getTransactionReceipt', [tx]),
        )) as {
          blockNumber?: string;
        } | null;
        if (!receipt?.blockNumber) throw new Error(`no receipt for ${tx}: not mined yet`);
        lagAt = BigInt(receipt.blockNumber) - 1n;
      },
      catchUp: () => {
        lagAt = undefined;
      },
      setBalance: async (account, wei) => {
        await rpc('anvil_setBalance', [account, `0x${wei.toString(16)}`]);
      },
      advance: async (seconds) => {
        await rpc('evm_increaseTime', [seconds]);
      },
    };
    const toAnvil: FetchLike = (url, init) => fetch(url, init as RequestInit);
    const base = anvilWallet(rpc, account, drop);
    const record = CHAIN_MODE === 'record';
    const recorder = record ? createRecorder(toAnvil, base as never) : undefined;
    const send = recorder?.fetch ?? toAnvil;
    const forward = async (body: unknown): Promise<unknown> => {
      // The SDK's FetchLike: its recorder answers with text(), not json().
      const response = await send(chain.rpcUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return JSON.parse(await response.text());
    };
    /** One request to an endpoint that is behind at `at` (control.lagBefore). */
    const behind = async (
      req: { id?: unknown; method?: string; params?: unknown[] },
      at: bigint,
    ) => {
      const hex = `0x${at.toString(16)}`;
      if (req.method === 'eth_blockNumber') return { jsonrpc: '2.0', id: req.id, result: hex };
      const tag = req.params?.[0];
      if (
        req.method === 'eth_getBlockByNumber' &&
        typeof tag === 'string' &&
        !tag.startsWith('0x')
      ) {
        const asked = (await forward(req)) as { result?: { number?: string } | null };
        const n = asked.result?.number ? BigInt(asked.result.number) : undefined;
        // Never above the lag: `latest` and `pending` are the lagging head, safe and finalized
        // are as they are unless they would be newer than it.
        if (tag !== 'latest' && tag !== 'pending' && n !== undefined && n <= at) return asked;
        return forward({ ...req, params: [hex, ...(req.params?.slice(1) ?? [])] });
      }
      return forward(req);
    };
    answerRpc = async (body) => {
      const at = lagAt;
      if (at === undefined) return forward(body);
      const items = (Array.isArray(body) ? body : [body]) as { id?: unknown; method?: string }[];
      const answers = await Promise.all(items.map((it) => behind(it, at)));
      return Array.isArray(body) ? answers : answers[0];
    };
    askWallet = (r) => (recorder?.provider ?? base).request(r as never);
    // Head moves the page didn't make, marked where they happen (replay serves them in place).
    const mark = (label: string) => recorder?.mark(label);
    markRpcSend = () => mark('rpc eth_sendTransaction');
    seedDemo = async () => {
      const { seedDemo: seed } = await import('../../tools/dev/demo.ts');
      const links = await seed(chain as never, (l) => l);
      for (const [key, value] of Object.entries(links)) ids[`demo.${key}`] = value;
      mark('seedDemo');
    };
    testPollGate = async () => {
      const [{ allowInTestGate, ensurePollContracts }, { TEST_SCOPE }] = await Promise.all([
        import('../../tools/seed/poll/contracts.ts'),
        import('../../tools/seed/engine.ts'),
      ]);
      const deployer = (chain.accounts.unlocked[0] as string).toLowerCase();
      const chainId = Number(await rpc('eth_chainId'));
      const where = await ensurePollContracts(
        rpc,
        'test',
        chainId,
        {
          wallet: anvilWallet(rpc, deployer, { drop: false, refuse: new Set(), sends: 0 }),
          from: deployer,
        },
        () => undefined,
      );
      const voter = anvilWallet(rpc, account, { drop: false, refuse: new Set(), sends: 0 });
      await allowInTestGate(rpc, voter, account, TEST_SCOPE, account);
      mark('testPollGate');
      return { ...where, scope: TEST_SCOPE };
    };
    seedPack = async (dir, countChain) => {
      const { seedPack: seed } = await import('../../tools/dev/arcade.ts');
      const out = await seed(chain as never, dir, countChain);
      for (const [key, value] of Object.entries(out)) ids[`pack.${key}`] = value;
      mark('seedPack');
    };
    const actOn = actAs;
    const editOn = editAs;
    const controlOn = control;
    actAs = async (index, act) => {
      await actOn?.(index, act);
      mark(`actAs #${index}`);
    };
    editAs = async (index, content, opts) => {
      await editOn?.(index, content, opts);
      mark(`editAs #${index}`);
    };
    control = {
      automine: async (on) => {
        await controlOn?.automine(on);
        mark(`automine ${on}`);
      },
      mine: async (blocks) => {
        await controlOn?.mine(blocks);
        mark(`mine ${blocks}`);
      },
      lagBefore: async (tx) => controlOn?.lagBefore(tx),
      catchUp: () => controlOn?.catchUp(),
      setBalance: async (account, wei) => {
        await controlOn?.setBalance(account, wei);
        mark(`setBalance ${account} ${wei}`);
      },
      advance: async (seconds) => {
        await controlOn?.advance(seconds);
        mark(`advance ${seconds}`);
      },
    };
    finish = async () => {
      try {
        if (!recorder) return;
        // A test that timed out stopped part-way: its recording lacks every step after the cut, so
        // it's never written, and the case's existing transcript stays as it was (issue 190). The
        // `finally` below still stops the chain, in the background (see there).
        if (test.info().status === 'timedOut') return;
        // Record what a late read asks too, not only what came before the test's last wait. A
        // replay fails on a read the recording lacks, never on a recorded one it doesn't make, so
        // the recording must be the superset. A read the page starts just after the last
        // assertion (the topic view's synonyms read after the Wiki's line, client-wiki-filter)
        // was recorded or not by luck, and replay, served at once, always makes it. So wait for
        // the page's RPC to stay quiet for RECORD_QUIET_MS, at most RECORD_QUIET_LIMIT_MS. A page
        // that never goes quiet fails the record run and writes nothing: a transcript cut at the
        // cap could lack a read.
        const deadline = Date.now() + RECORD_QUIET_LIMIT_MS;
        let quietNow = false;
        while (!quietNow && Date.now() < deadline) {
          const quiet = Date.now() - lastRpc;
          quietNow = inFlight === 0 && quiet >= RECORD_QUIET_MS;
          if (!quietNow)
            await new Promise((resolve) =>
              setTimeout(resolve, Math.max(20, RECORD_QUIET_MS - quiet)),
            );
        }
        if (!quietNow) {
          expect
            .soft(
              false,
              `${name}: the page's RPC never stayed quiet for ${RECORD_QUIET_MS} ms within ${RECORD_QUIET_LIMIT_MS} ms of the test's end (${inFlight} in flight), so no transcript was written: find what keeps reading`,
            )
            .toBe(true);
          return;
        }
        const transcript: RpcTranscript = recorder.transcript({
          case: name,
          note,
          contractsCommit: chain.contracts.commit,
          ids,
          steps,
        } as never);
        mkdirSync(TRANSCRIPTS, { recursive: true });
        writeFileSync(`${TRANSCRIPTS}${name}.json`, `${JSON.stringify(transcript, null, 2)}\n`);
        writeFileSync(`${TRANSCRIPTS}${name}.deployment.json`, deployment);
      } finally {
        const stopping = chain.stop();
        if (test.info().status === 'timedOut') {
          // After the test timed out, a Playwright call cut by the timeout reports its call log
          // (what it waited for) only if the test then returns at once: a `finally` that waits
          // 100 ms already loses it (measured, Playwright 1.63), leaving a bare "Test timeout"
          // (read-floor case (b), CI run 45830906590). So the stop goes on in the background;
          // anvil also stops itself (the fixture's 900 s limit) if it never finishes.
          stopping.catch((error: unknown) => {
            console.error(`${name}: stopping the fixture chain after the timeout failed`, error);
          });
        } else {
          await within('stopping the fixture chain (finish)', stopping);
        }
      }
    };
  }

  return {
    mode: CHAIN_MODE,
    deployment,
    ids,
    walletCalls: calls,
    sendGas,
    control: control
      ? (() => {
          const c = control;
          return {
            automine: (on: boolean) => within(`control.automine(${on})`, c.automine(on)),
            mine: (blocks: number) => within(`control.mine(${blocks})`, c.mine(blocks)),
            // Its receipt read is named inside; the rest is synchronous.
            lagBefore: (tx: string) => c.lagBefore(tx),
            catchUp: () => c.catchUp(),
            setBalance: (account: string, wei: bigint) =>
              within(`control.setBalance(${account})`, c.setBalance(account, wei)),
            advance: (seconds: number) => within(`control.advance(${seconds})`, c.advance(seconds)),
          };
        })()
      : undefined,
    dropNextSendResponse() {
      drop.drop = true;
    },
    refuseSend(n) {
      drop.refuse.add(n);
    },
    walletChainId(id) {
      drop.chainId = id;
    },
    async walletEmits(page, event, value) {
      await page.evaluate(
        ([e, v]) =>
          (
            window as unknown as { __efsTestWalletEmit(e: string, v: unknown): void }
          ).__efsTestWalletEmit(e as string, v),
        [event, value] as const,
      );
    },
    holdNextSend() {
      let reached: () => void = () => {};
      let release: () => void = () => {};
      const reachedP = within(
        'holdNextSend(): a send reaching the wallet',
        new Promise<void>((resolve) => (reached = resolve)),
      );
      // Unobserved until the test awaits it: never an unhandled rejection meanwhile.
      reachedP.catch(() => undefined);
      const released = new Promise<void>((resolve) => (release = resolve));
      hold = { reached, released };
      holdState = 'armed';
      return { reached: reachedP, release };
    },
    holdNextAccounts() {
      let reached: () => void = () => {};
      let release: () => void = () => {};
      const reachedP = within(
        'holdNextAccounts(): an eth_accounts reaching the wallet',
        new Promise<void>((resolve) => (reached = resolve)),
      );
      reachedP.catch(() => undefined);
      const released = new Promise<void>((resolve) => (release = resolve));
      accountsHold = { reached, released };
      return { reached: reachedP, release };
    },
    async breakJournalAfterSend(page) {
      breakAfterSend.add(page);
    },
    async restoreJournal(page) {
      await page.evaluate(() => {
        (window as unknown as { __efsBreakJournal?: boolean }).__efsBreakJournal = false;
      });
    },
    editAs: editAs
      ? (index, content, opts) =>
          within(
            `editAs #${index}`,
            (editAs as NonNullable<TestChain['editAs']>)(index, content, opts),
          )
      : undefined,
    actAs: actAs
      ? (index, act) =>
          within(`actAs #${index}`, (actAs as NonNullable<TestChain['actAs']>)(index, act))
      : undefined,
    broadcasts,
    rpcSends,
    seedDemo: () => within('seedDemo (the demo content, from Node)', seedDemo()),
    seedPack: (dir, countChain) => within(`seedPack ${dir} (from Node)`, seedPack(dir, countChain)),
    testPollGate: () => within('testPollGate (the poll contracts, from Node)', testPollGate()),
    async idle(ms = 300) {
      await within(
        `chain.idle(${ms}): the page's RPC going quiet`,
        (async () => {
          for (;;) {
            const quiet = Date.now() - lastRpc;
            if (inFlight === 0 && quiet >= ms) return;
            await new Promise((resolve) => setTimeout(resolve, Math.max(20, ms - quiet)));
          }
        })(),
      );
    },
    step(text) {
      steps.push(text);
    },
    async finish() {
      // Soft, never thrown: finish() runs in a test's `finally`, and a throw there would replace
      // the test's own error (a stuck click's call log, an expect's diff), the one clue that says
      // which step stopped and why. Both are reported; either fails the test.
      expect
        .soft(
          harnessErrors.length,
          `the test chain failed:\n${harnessErrors.map(String).join('\n')}`,
        )
        .toBe(0);
      await finish();
    },
    async startClock(page) {
      clocked.add(page);
      await page.clock.install(pageTime === undefined ? {} : { time: pageTime });
    },
    async attach(page) {
      // The recorded heads are as old as the recording, and the SDK refuses a send once this
      // device's clock is past the plan's deadline (its basis block + 900 s, sdk-v2 daf14c8): a
      // replay would refuse every save 15 minutes after recording. So the page's Date starts at
      // the first head the recording served and runs from there. Only Date is shifted: timers and
      // `performance` (its marks count sends) stay the browser's own. A page with Playwright's
      // clock (startClock) already has the recording's time.
      if (pageTime !== undefined && !clocked.has(page))
        await page.addInitScript(shiftDate, pageTime - Date.now());
      await page.route(RPC_ORIGIN, async (route) => {
        lastRpc = Date.now();
        inFlight++;
        try {
          let json: unknown;
          try {
            const body = JSON.parse(route.request().postData() ?? 'null') as unknown;
            json = await answerRpc(body);
            // A dev account's save goes over the RPC (the chain signs it): count it and mark the
            // head move, in record and replay alike.
            const items = (Array.isArray(body) ? body : [body]) as { method?: string }[];
            for (const it of items) {
              if (it?.method !== 'eth_sendTransaction') continue;
              rpcSends.push(rpcSends.length + 1);
              markRpcSend();
            }
          } catch (error) {
            // The harness itself failed (anvil down, a broken transcript): fail the test.
            harnessErrors.push(error);
            await route.abort('failed').catch(() => undefined);
            return;
          }
          await route.fulfill({ json }).catch((error: unknown) => {
            // Only a page that has navigated away (the reload test) may drop an answer.
            if (!/closed|detached|navigat|already handled/i.test(String(error))) {
              harnessErrors.push(error);
            }
          });
        } finally {
          inFlight--;
          lastRpc = Date.now();
        }
      });
      await page.exposeFunction('__efsTestWallet', async (r: WalletRequest) => {
        calls.push(r.method);
        if (r.method === 'eth_sendTransaction') {
          const gas = (r.params as readonly { gas?: string }[] | undefined)?.[0]?.gas;
          sendGas.push(gas === undefined ? undefined : BigInt(gas));
        }
        try {
          if (r.method === 'eth_accounts' && accountsHold) {
            const held = accountsHold;
            accountsHold = undefined;
            held.reached();
            await held.released;
          }
          if (r.method === 'eth_sendTransaction' && hold) {
            const held = hold;
            hold = undefined;
            holdState = 'reached';
            held.reached();
            await held.released;
            holdState = 'released';
          }
          const result = await askWallet(r);
          if (r.method === 'eth_sendTransaction') {
            broadcasts.push(String(result));
            if (breakAfterSend.delete(page)) {
              await page.evaluate(() => {
                (window as unknown as { __efsBreakJournal?: boolean }).__efsBreakJournal = true;
              });
            }
          }
          return { result } satisfies WalletAnswer;
        } catch (error) {
          const { code, message } = error as { code?: number; message: string };
          return {
            error: code === undefined ? { message } : { code, message },
          } satisfies WalletAnswer;
        }
      });
      await page.addInitScript(() => {
        // Lets a test break IndexedDB writes (a browser dropping storage mid-save).
        const win = window as unknown as { __efsBreakJournal?: boolean };
        for (const method of ['put', 'add', 'delete'] as const) {
          const original = IDBObjectStore.prototype[method] as (...a: unknown[]) => IDBRequest;
          IDBObjectStore.prototype[method] = function (this: IDBObjectStore, ...args: unknown[]) {
            if (win.__efsBreakJournal) throw new DOMException('storage was lost', 'UnknownError');
            return original.apply(this, args);
          } as never;
        }
      });
      await page.addInitScript(() => {
        const call = (window as unknown as { __efsTestWallet(r: unknown): Promise<WalletAnswer> })
          .__efsTestWallet;
        const listeners: Record<string, Set<(value: unknown) => void>> = {};
        const provider = {
          async request(r: { method: string; params?: unknown }) {
            const answer = await call(r);
            if ('error' in answer) {
              throw Object.assign(
                new Error(answer.error.message),
                answer.error.code === undefined ? {} : { code: answer.error.code },
              );
            }
            return answer.result;
          },
          on(event: string, listener: (value: unknown) => void) {
            const set = listeners[event] ?? new Set();
            listeners[event] = set;
            set.add(listener);
          },
          removeListener(event: string, listener: (value: unknown) => void) {
            listeners[event]?.delete(listener);
          },
        };
        // A wallet's own events, sent by a test (walletEmits): never by the browser.
        (
          window as unknown as { __efsTestWalletEmit(e: string, v: unknown): void }
        ).__efsTestWalletEmit = (event, value) => {
          for (const listener of listeners[event] ?? []) listener(value);
        };
        const detail = Object.freeze({
          info: Object.freeze({
            uuid: '00000000-0000-4000-8000-000000000006',
            name: 'Test Wallet',
            icon: '',
            rdns: 'net.example.testwallet',
          }),
          provider,
        });
        window.addEventListener('eip6963:requestProvider', () =>
          window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail })),
        );
      });
    },
  };
}

/**
 * The first head the recording served (its eth_getBlockByNumber answer's timestamp), in ms, plus a
 * second: the page saw that head no earlier than it was made. Undefined when none was recorded.
 */
function firstHeadTime(transcript: RpcTranscript): number | undefined {
  const asList = <T>(x: T | readonly T[]): readonly T[] => (Array.isArray(x) ? x : [x as T]);
  for (const call of transcript.calls) {
    const answers = new Map(
      asList(call.response as { id?: unknown; result?: unknown }).map((r) => [
        JSON.stringify(r.id),
        r.result,
      ]),
    );
    for (const req of asList(call.request as { id?: unknown; method?: string })) {
      if (req.method !== 'eth_getBlockByNumber') continue;
      const block = answers.get(JSON.stringify(req.id)) as { timestamp?: string } | undefined;
      if (typeof block?.timestamp === 'string')
        return Number(BigInt(block.timestamp)) * 1000 + 1000;
    }
  }
  return undefined;
}

/**
 * Runs in the page (an init script, before any of its own): `Date` reads `offset` ms from the
 * browser's clock. `new Date(x)`, `Date.parse`, `Date.UTC` and `instanceof Date` are unchanged.
 */
function shiftDate(offset: number): void {
  const Real = Date;
  const now = () => Real.now() + offset;
  function Shifted(this: unknown, ...args: unknown[]): Date | string {
    if (!new.target) return new Real(now()).toString();
    return args.length === 0
      ? new Real(now())
      : new (Real as unknown as new (...a: unknown[]) => Date)(...args);
  }
  Shifted.prototype = Real.prototype;
  Object.assign(Shifted, { now, parse: Real.parse, UTC: Real.UTC });
  (globalThis as { Date: unknown }).Date = Shifted;
}
