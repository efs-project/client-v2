// Stands in for '@efs/sdk/integrations/biomapper' in the vote press test page (poll-press.spec.ts):
// one TEST-gated poll held in memory, with the result shapes the SDK documents. Only the calls the
// poll element makes on the way to a review. Each read and plan is counted; a plan can be held
// open (`hold`) so a test can change the world while it waits. sendVote is counted and never
// sends: a test that reaches it has failed.

const CHAIN = 31337;
export const COUNTER = '0x00000000000000000000000000000000000000c0';
export const POLL_ID = `0x${'a1'.repeat(32)}`;
const GATE = '0x00000000000000000000000000000000000000a7';
const AUTHOR = '0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc';
const basis = { chainId: CHAIN, blockNumber: 10n, blockHash: `0x${'bb'.repeat(32)}` };

export interface World {
  /** The poll file's revision: another one is another ballot. */
  revision: string;
  /** The connected account's vote on the chain: a choice, or none. */
  vote: number | null;
  eligibility: 'ELIGIBLE' | 'NOT_ELIGIBLE' | 'UNKNOWN';
  /** A read with no entry for the account (as one made before the account was known). */
  noVoter: boolean;
  /** openPoll hands back the very object it gave last time (an SDK that kept it). */
  sameObject: boolean;
  /** The gate's label as the SDK reads it ('UNKNOWN': its code couldn't be read). */
  gate: 'TEST' | 'UNKNOWN';
}

export const world: World = {
  revision: `0x${'01'.repeat(32)}`,
  vote: null,
  eligibility: 'ELIGIBLE',
  noVoter: false,
  sameObject: false,
  gate: 'TEST',
};

export const calls = { open: 0, plan: 0, retract: 0, send: 0 };
/** The OpenedPoll each plan was made from, and the last one openPoll gave. */
export const seen: { planned: unknown[]; opened: unknown } = { planned: [], opened: undefined };

let held: { promise: Promise<void>; release: () => void } | undefined;
/** The next plans wait until release(). */
export function hold(): void {
  let release = () => {};
  const promise = new Promise<void>((r) => {
    release = r;
  });
  held = { promise, release };
}
export function release(): void {
  const h = held;
  held = undefined;
  h?.release();
}

let openHeld: { promise: Promise<void>; release: () => void } | undefined;
/** The next opens wait until releaseOpen(); calls.open counts each as it starts. */
export function holdOpen(): void {
  let release = () => {};
  const promise = new Promise<void>((r) => {
    release = r;
  });
  openHeld = { promise, release };
}
export function releaseOpen(): void {
  const h = openHeld;
  openHeld = undefined;
  h?.release();
}

const CHOICES = [
  { label: 'Dawn', target: `0x${'d1'.repeat(32)}` },
  { label: 'Dusk', target: `0x${'d2'.repeat(32)}` },
];

let last: unknown;
function opened() {
  if (world.sameObject && last) return last;
  last = {
    file: { file: `0x${'f1'.repeat(32)}`, revision: world.revision, revisionPublisher: AUTHOR },
    poll: {
      format: 'efs-poll/1',
      question: 'Which theme?',
      choices: CHOICES,
      count: { kind: 'counter', chainId: CHAIN, counter: COUNTER, gate: GATE, scope: '0x00' },
    },
    author: AUTHOR,
    subject: `0x${'5b'.repeat(32)}`,
    pollId: POLL_ID,
    gate:
      world.gate === 'UNKNOWN'
        ? { address: GATE, label: 'UNKNOWN', reason: { code: 'RPC_UNAVAILABLE' } }
        : { address: GATE, codehash: '0x01', label: 'TEST', kind: 'eligibility', name: 'Test' },
    counter: { address: COUNTER, codehash: '0x02' },
    countChain: { chainId: CHAIN },
  };
  return last;
}

export async function openPoll() {
  calls.open++;
  if (openHeld) await openHeld.promise;
  const poll = opened();
  seen.opened = poll;
  return { kind: 'biomapper.poll', status: 'PRESENT', poll, basis, evidence: {} };
}

export async function pollResult(_efs: unknown, _poll: unknown, o: { voter?: string } = {}) {
  const counts = [1n, 2n];
  return {
    kind: 'biomapper.pollResult',
    status: 'PRESENT',
    source: 'counter',
    pollId: POLL_ID,
    countChain: { chainId: CHAIN },
    counts,
    total: 3n,
    winner: { index: 1, label: 'Dusk', target: CHOICES[1]?.target, decidedBy: 'votes' },
    ...(o.voter && !world.noVoter
      ? {
          voter: {
            account: o.voter,
            vote:
              world.vote === null
                ? { voted: false }
                : { voted: true, choice: world.vote, label: CHOICES[world.vote]?.label },
            eligibility: world.eligibility,
          },
        }
      : {}),
    basis,
    evidence: {},
  };
}

const reviewed = (i: number) => ({
  index: i,
  label: CHOICES[i]?.label ?? '',
  target: CHOICES[i]?.target,
});

async function planned(
  action: 'vote' | 'retract',
  input: { account: string; poll: unknown; choice?: number },
) {
  seen.planned.push(input.poll);
  if (held) await held.promise;
  // The SDK's own fresh read: the account's vote now, whatever the page showed.
  const previous = world.vote === null ? null : reviewed(world.vote);
  if (action === 'retract' && previous === null)
    return { kind: 'biomapper.votePlan', status: 'UNCHANGED', basis, evidence: {} };
  if (action === 'vote' && previous?.index === input.choice)
    return { kind: 'biomapper.votePlan', status: 'UNCHANGED', basis, evidence: {} };
  return {
    kind: 'biomapper.votePlan',
    status: 'PLANNED',
    plan: {
      kind: 'biomapper.vote',
      action,
      chainId: CHAIN,
      account: input.account,
      to: COUNTER,
      data: '0x',
      gas: 21000n,
      maxFeePerGas: 1n,
      maxPriorityFeePerGas: 1n,
      pollId: POLL_ID,
      ...(action === 'vote' ? { choice: input.choice } : {}),
    },
    review: {
      kind: 'biomapper.voteReview',
      text: '',
      pollId: POLL_ID,
      countChain: { chainId: CHAIN },
      question: 'Which theme?',
      ...(action === 'vote' && input.choice !== undefined
        ? { choice: reviewed(input.choice) }
        : {}),
      previous,
      account: input.account,
      counter: COUNTER,
      gate: { address: GATE, label: 'TEST', kind: 'eligibility', name: 'Test' },
      prompts: 1,
      gas: { estimate: 21000n, limit: 21000n },
      fee: {
        maxFeePerGas: 1n,
        maxPriorityFeePerGas: 1n,
        baseFee: 1n,
        fixedFee: false,
        expected: 21000n,
        max: 21000n,
      },
    },
    basis,
    evidence: {},
  };
}

export async function planVote(
  _efs: unknown,
  input: { account: string; poll: unknown; choice: number },
) {
  calls.plan++;
  return planned('vote', input);
}

export async function planRetract(_efs: unknown, input: { account: string; poll: unknown }) {
  calls.retract++;
  return planned('retract', input);
}

export async function sendVote() {
  calls.send++;
  return { kind: 'biomapper.voteSend', status: 'NOT_SENT', reason: { code: 'TEST' } };
}

export function createCountReader() {
  throw new Error('the vote harness has no count networks');
}

export function biomapperChain() {
  return undefined;
}

export const BIOMAPPER_CHAINS = {};
