import { EfsFault } from '@efs/sdk';
import { type SequenceProgress, WALLET_ANSWER_CODES } from '@efs/sdk/actions';
import { describe, expect, it } from 'vitest';
import en from '../ui/messages/en.json' with { type: 'json' };
import { afterDiscard } from './discard.ts';
import {
  answerCopy,
  feeLine,
  feeScheduleCopy,
  finalityWait,
  GENERIC_STOP_CODES,
  holderRow,
  isFault,
  nonceShown,
  OWN_STOP_CODES,
  pressAnswer,
  pressOutcome,
  SAVE_MESSAGE,
  saveAction,
  saveMessage,
  saveOutcome,
  saveValues,
  secondFeeShown,
  sentTx,
  shownOutcome,
  thrownOutcome,
} from './save-outcome.ts';
import { rowSave, saveLevel } from './save-row-state.ts';

const p = (over: Partial<SequenceProgress>): SequenceProgress =>
  ({
    kind: 'efs.sequence',
    sequenceId: `0x${'01'.repeat(32)}`,
    account: `0x${'ab'.repeat(20)}`,
    state: 'NOT_STARTED',
    final: false,
    total: 1,
    committed: 0,
    ...over,
  }) as SequenceProgress;

// Only (code, retry) pairs the SDK emits (sdk-v2 57f76f0, src/actions): never invented ones.
const R = {
  userRejected: { code: 'USER_REJECTED', retry: 'never' },
  busy: { code: 'BUSY', retry: 'transient' },
  walletMismatch: {
    code: 'WALLET_MISMATCH',
    retry: 'transient',
    wallet: {
      expected: { chainId: 31337, account: `0x${'ab'.repeat(20)}` },
      actual: { chainId: 1, account: `0x${'ab'.repeat(20)}` },
    },
  },
  cas: {
    code: 'STALE',
    retry: 'after-replan',
    revert: { selector: '0x12345678', error: 'E_CAS', args: [1n, 2n] },
  },
  // sdk-v2 9a44046: on a Realm with the read-set guard, a moved head is refused before the CAS.
  guardStale: {
    code: 'STALE',
    retry: 'after-replan',
    revert: {
      selector: '0x381bf267',
      error: 'E_READSET_STALE',
      args: [`0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`],
    },
  },
  staleOther: {
    code: 'STALE',
    retry: 'after-replan',
    revert: { selector: '0x87654321', error: 'E_DEADLINE' },
  },
  staleUnknownSelector: {
    code: 'STALE',
    retry: 'after-replan',
    revert: { selector: '0xdeadbeef' },
  },
  staleNoRevert: { code: 'STALE', retry: 'after-replan', detail: 'revert E_CAS (text only)' },
  // The tag release: a HEAD at another file's revision is refused at write time (the Files
  // validator's code 8, wrapped by the index call).
  headLaw: {
    code: 'STALE',
    retry: 'after-replan',
    revert: { selector: '0x94b0e1fa', error: 'E_INDEX_CALL' },
  },
  overCap: { code: 'OVER_TX_GAS_CAP', retry: 'after-replan' },
  // Every connection that answered caps eth_estimateGas (sdk-v2 e94943a): still RPC_ERROR, transient.
  rpcGasCap: { code: 'RPC_ERROR', retry: 'transient', rpcGasCap: 50_000_000n },
  // sdk-v2 4043ce7 (src/actions/send.ts): what a part the SDK can't split further stops with.
  overCapSplit: {
    code: 'OVER_TX_GAS_CAP',
    retry: 'after-replan',
    gas: { estimate: 41_000_000n, cap: 16_777_216n, suggestedParts: 3 },
  },
  // sdk-v2 4043ce7 (src/actions/send.ts insufficientFunds): a single send names its gas limit;
  // a batch doesn't.
  funds: { code: 'INSUFFICIENT_FUNDS', retry: 'after-reconcile', funds: { gasLimit: 1_152_000n } },
  fundsBatch: { code: 'INSUFFICIENT_FUNDS', retry: 'after-reconcile' },
  // sdk-v2 f1c5625 (src/actions/send.ts): Send again with under 60 s before the plan's deadline.
  fundsLate: {
    code: 'ALREADY_ATTEMPTED',
    retry: 'after-reconcile',
    detail:
      'refused for funds, with under 60 s left before its deadline: it is not sent again as the same plan; once reconcile proves it never went out (EXPIRED), Send again plans it anew',
  },
  // sdk-v2 4043ce7 (src/actions/schedule.ts): the document's schedule, and the chain's (null: one
  // the SDK doesn't know).
  feeSchedule: {
    code: 'UNSUPPORTED_PROFILE',
    retry: 'never',
    feeSchedule: {
      document: 'prague',
      chain: 'amsterdam',
      schedules: ['amsterdam'],
      freshSlotGas: 110_020n,
    },
  },
  feeScheduleUnknown: {
    code: 'UNSUPPORTED_PROFILE',
    retry: 'never',
    feeSchedule: { document: 'prague', chain: null, schedules: [], freshSlotGas: 54_321n },
  },
  unsupportedProfile: { code: 'UNSUPPORTED_PROFILE', retry: 'never' },
  // sdk-v2 daf14c8: past the plan's deadline on this device's clock, no block since.
  stalled: {
    code: 'CHAIN_STALLED',
    retry: 'transient',
    stall: { headBlock: 83n, headTimestamp: 1_765_000_000n, secondsSinceHead: 1_234 },
  },
  stalledJustNow: {
    code: 'CHAIN_STALLED',
    retry: 'transient',
    stall: { headBlock: 83n, headTimestamp: 1_765_000_000n, secondsSinceHead: 45 },
  },
  limit: { code: 'LIMIT_EXCEEDED', retry: 'after-replan' },
  journalTransient: { code: 'JOURNAL_UNAVAILABLE', retry: 'transient' },
  journalReconcile: { code: 'JOURNAL_UNAVAILABLE', retry: 'after-reconcile' },
  rpcError: { code: 'RPC_ERROR', retry: 'transient' },
  rpcUnavailable: { code: 'RPC_UNAVAILABLE', retry: 'transient' },
  responseLost: { code: 'RESPONSE_LOST', retry: 'after-reconcile' },
  reorged: { code: 'REORGED', retry: 'after-reconcile' },
  // sdk-v2 #32: a reorged part proven dropped, and the decline made transient.
  reorgedDropped: { code: 'REORGED_DROPPED', retry: 'transient' },
  userRejectedTransient: { code: 'USER_REJECTED', retry: 'transient' },
  // sdk-v2 #33 (src/actions/reconcile): a part sent but proven not committed past its deadline.
  expired: { code: 'EXPIRED', retry: 'transient' },
  notVerified: { code: 'NOT_VERIFIED_DEPLOYMENT', retry: 'never' },
  aborted: { code: 'ABORTED', retry: 'never' },
  // sdk-v2 31ee83a: the same publication's earlier attempt is still open (or committed, not final).
  alreadyAttempted: {
    code: 'ALREADY_ATTEMPTED',
    retry: 'after-reconcile',
    detail: 'the same publication is already on its way (attempt 0x0d…)',
    twin: {
      planId: `0x${'0d'.repeat(32)}`,
      stage: 'SUBMITTED',
      sequenceId: `0x${'02'.repeat(32)}`,
      relation: 'same-save',
    },
  },
} as const;
const reason = (r: (typeof R)[keyof typeof R]) => r as never;

describe('saveOutcome', () => {
  it('says saved only when complete AND final; otherwise confirming', () => {
    expect(saveOutcome(p({ state: 'COMPLETE', final: true, committed: 1 }))).toEqual({
      kind: 'saved',
    });
    expect(saveOutcome(p({ state: 'COMPLETE', final: false, committed: 1 }))).toEqual({
      kind: 'confirming',
    });
    for (const state of ['NOT_STARTED', 'IN_FLIGHT', 'PARTIAL', 'ABANDONED'] as const) {
      expect(saveOutcome(p({ state, final: true })).kind).not.toMatch(/^(saved|confirming)$/);
    }
  });

  it('a confirming save says how long finality takes, where the operator says so', () => {
    expect(finalityWait({ kind: 'confirming' }, 15)).toEqual({
      id: 'save.confirmingFor',
      values: { minutes: '15' },
    });
    expect(en['save.confirmingFor']).toMatch(/\{\$minutes\}/);
    // No estimate configured: the table's "Saved · confirming" stands.
    expect(finalityWait({ kind: 'confirming' }, undefined)).toBeUndefined();
    // Never for a save that is already final, or one that isn't through.
    expect(finalityWait({ kind: 'saved' }, 15)).toBeUndefined();
    expect(finalityWait({ kind: 'checking' }, 15)).toBeUndefined();
  });

  it("a reorg is the network's doing: state first, then the code", () => {
    // REORGED while the part is in flight again: it may still land; no action.
    expect(saveOutcome(p({ state: 'IN_FLIGHT', reason: reason(R.reorged) }))).toEqual({
      kind: 'undone-checking',
    });
    expect(saveAction({ kind: 'undone-checking' })).toBeUndefined();
    // Proven dropped: re-sending (resume) is the person's click.
    for (const state of ['PARTIAL', 'NOT_STARTED'] as const) {
      expect(saveOutcome(p({ state, reason: reason(R.reorgedDropped) }))).toEqual({
        kind: 'undone',
      });
    }
    expect(saveAction({ kind: 'undone' })).toBe('send-again');
    // The state decides first: a save already complete again is saved, whatever the reason says.
    expect(
      saveOutcome(p({ state: 'COMPLETE', committed: 1, final: true, reason: reason(R.reorged) })),
    ).toEqual({ kind: 'saved' });
  });

  it('a part proven not committed past its deadline is "didn\'t go through in time", never "not sent"', () => {
    expect(saveOutcome(p({ reason: reason(R.expired) }))).toEqual({
      kind: 'expired',
      committed: 0,
      total: 1,
    });
    expect(saveMessage({ kind: 'expired', committed: 0, total: 1 })).toBe('save.expired');
    const part = saveOutcome(
      p({ state: 'PARTIAL', committed: 2, total: 4, reason: reason(R.expired) }),
    );
    expect(part).toEqual({ kind: 'expired', committed: 2, total: 4 });
    expect(saveMessage(part)).toBe('save.expiredPart');
    expect(saveAction(part)).toBe('send-again');
    // Not started and no reason recorded (listed after a reload): it didn't go through.
    expect(saveOutcome(p({ state: 'NOT_STARTED' }))).toEqual({ kind: 'not-through' });
    expect(saveAction({ kind: 'not-through' })).toBe('send-again');
  });

  it('a save held back for its twin is "held", never "not sent", with nothing to press', () => {
    const twin = R.alreadyAttempted.twin;
    // Its retry is "after-reconcile", which would otherwise offer Try again ("not sent").
    expect(saveOutcome(p({ reason: reason(R.alreadyAttempted) }))).toEqual({
      kind: 'held',
      committed: 0,
      total: 1,
      twin,
    });
    expect(
      saveOutcome(
        p({ state: 'PARTIAL', committed: 1, total: 3, reason: reason(R.alreadyAttempted) }),
      ),
    ).toEqual({ kind: 'held', committed: 1, total: 3, twin });
    const held = { kind: 'held', committed: 0, total: 1, twin } as const;
    expect(saveAction(held)).toBeUndefined();
    expect(saveMessage(held)).toBe('save.held');
    expect(en['save.held']).not.toMatch(/nothing was saved/i);
    // Without a twin named (an older SDK), still held, never "not sent".
    const { twin: _twin, ...bare } = R.alreadyAttempted;
    expect(saveOutcome(p({ reason: bare as never }))).toEqual({
      kind: 'held',
      committed: 0,
      total: 1,
    });
  });

  it('decides by code before retry: a gas-cap refusal is "too large", not "stale"', () => {
    expect(saveOutcome(p({ reason: reason(R.overCap) }))).toEqual({
      kind: 'too-large',
      committed: 0,
      total: 1,
    });
    expect(
      saveOutcome(p({ state: 'PARTIAL', committed: 1, total: 3, reason: reason(R.overCap) })),
    ).toEqual({ kind: 'too-large', committed: 1, total: 3 });
  });

  it('"not sent" names the code that stopped it, so a screenshot says why', () => {
    const o = { kind: 'not-sent', code: 'RPC_ERROR', canRetry: true } as const;
    expect(saveMessage(o)).toBe('save.notSent');
    expect(saveValues(o, String, String, 'en')).toEqual({ code: 'RPC_ERROR' });
  });

  it('a part too large for one transaction says how many it needs, never "failed"', () => {
    const none = saveOutcome(p({ total: 2, reason: reason(R.overCapSplit) }));
    expect(none).toEqual({ kind: 'too-large', committed: 0, total: 2, parts: 3 });
    expect(saveMessage(none)).toBe('save.tooLargeSplit');
    expect(saveValues(none, String, String, 'en')).toMatchObject({ parts: 3 });
    // Earlier parts are on chain: never "nothing was saved".
    const some = saveOutcome(
      p({ state: 'PARTIAL', committed: 2, total: 5, reason: reason(R.overCapSplit) }),
    );
    expect(saveMessage(some)).toBe('save.tooLargeSplitPart');
    expect(saveValues(some, String, String, 'en')).toEqual({
      committed: 2,
      total: 5,
      part: 3,
      parts: 3,
    });
    // Recorded by an older SDK (no count): the old words, and partly saved stays partly saved.
    expect(saveMessage(saveOutcome(p({ reason: reason(R.overCap) })))).toBe('save.tooLarge');
    expect(
      saveMessage(
        saveOutcome(p({ state: 'PARTIAL', committed: 1, total: 3, reason: reason(R.overCap) })),
      ),
    ).toBe('save.partialStuck');
    for (const id of ['save.tooLargeSplit', 'save.tooLargeSplitPart'] as const) {
      expect(en[id]).not.toMatch(/fail/i);
      expect(en[id]).toContain('too large for one transaction');
    }
    expect(saveAction(none)).toBeUndefined();
  });

  it("connections that cap the estimate say the cap and the part's need, never a vendor; the same plan goes again", () => {
    // The part's planned whole gas (amsterdam), from the plan the dialog holds.
    const parts = [{ gas: 15_000_000, total: 58_734_112 }];
    const none = saveOutcome(p({ reason: reason(R.rpcGasCap) }), parts);
    expect(none).toEqual({
      kind: 'gas-cap',
      committed: 0,
      total: 1,
      cap: 50_000_000n,
      need: 58_734_112n,
    });
    expect(saveMessage(none)).toBe('save.gasCap');
    // "About" rounds up to the next million: never said as less than it is.
    expect(saveValues(none, String, String, 'en')).toMatchObject({
      cap: 50_000_000,
      need: 59_000_000,
    });
    expect(saveAction(none)).toBe('retry');
    // No whole gas (a clamp profile): the batch estimate.
    expect(saveOutcome(p({ reason: reason(R.rpcGasCap) }), [{ gas: 60_000_000 }])).toMatchObject({
      need: 60_000_000n,
    });
    // The banner's resume holds no plan: the cap alone.
    const banner = saveOutcome(p({ reason: reason(R.rpcGasCap) }));
    expect(banner).not.toHaveProperty('need');
    expect(saveMessage(banner)).toBe('save.gasCapNoNeed');
    // Partly saved: the part that stopped (the first not committed), and Continue.
    const some = saveOutcome(
      p({
        state: 'PARTIAL',
        committed: 2,
        total: 4,
        current: { index: 2 },
        reason: reason(R.rpcGasCap),
      }),
      [{ total: 1 }, { total: 1 }, { total: 77_100_000 }, { total: 1 }],
    );
    expect(saveMessage(some)).toBe('save.gasCapPart');
    expect(saveValues(some, String, String, 'en')).toEqual({
      committed: 2,
      total: 4,
      part: 3,
      cap: 50_000_000,
      need: 78_000_000,
    });
    expect(saveAction(some)).toBe('continue');
    expect(
      saveMessage(
        saveOutcome(p({ state: 'PARTIAL', committed: 1, total: 2, reason: reason(R.rpcGasCap) })),
      ),
    ).toBe('save.gasCapPartNoNeed');
    for (const id of [
      'save.gasCap',
      'save.gasCapNoNeed',
      'save.gasCapPart',
      'save.gasCapPartNoNeed',
    ] as const) {
      expect(en[id]).toContain('Add a connection without that limit in Settings');
      expect(en[id]).not.toMatch(/publicnode|tenderly|alchemy|infura|geth|reth/i);
    }
    // The PM's words, exactly.
    expect(en['save.gasCap']).toBe(
      "Your network connections won't simulate a transaction this large: they cap it at {$cap :integer} gas, and this part needs about {$need :integer}. Add a connection without that limit in Settings, then try again.",
    );
  });

  it('a wallet short of funds names the gas limit, never a cost, and offers Send again', () => {
    const one = saveOutcome(p({ state: 'IN_FLIGHT', reason: reason(R.funds) }));
    expect(one).toEqual({ kind: 'funds', gasLimit: 1_152_000n });
    expect(saveMessage(one)).toBe('save.funds');
    expect(saveValues(one, String, String, 'en')).toEqual({ gasLimit: 1_152_000 });
    // A batch: the wallet set each call's gas, so there's no limit to name.
    const batch = saveOutcome(p({ state: 'IN_FLIGHT', reason: reason(R.fundsBatch) }));
    expect(batch).toEqual({ kind: 'funds' });
    expect(saveMessage(batch)).toBe('save.fundsNoLimit');
    expect(saveValues(batch, String, String, 'en')).toEqual({});
    // Send again sends the same plan again (sdk-v2 f1c5625): after a top-up it goes at once.
    expect(saveAction(one)).toBe('send-again');
    expect(saveAction(batch)).toBe('send-again');
    for (const id of [
      'save.funds',
      'save.fundsNoLimit',
      'save.fundsChecking',
      'save.fundsCheckingNoLimit',
    ] as const) {
      expect(en[id]).toContain('a save is charged only the gas it uses');
      expect(en[id]).not.toMatch(/costs?\b|fail|minutes/i);
    }
    expect(en['save.funds']).toContain('Add funds, then send it again.');
  });

  it('Send again too close to the deadline waits for EXPIRED, with nothing to press', () => {
    const late = saveOutcome(p({ state: 'IN_FLIGHT', reason: reason(R.fundsLate) }));
    expect(late).toEqual({ kind: 'funds-late' });
    expect(saveMessage(late)).toBe('save.fundsLate');
    expect(saveAction(late)).toBeUndefined();
    // A twin still open is the network deciding about that save, not this deadline.
    expect(saveOutcome(p({ state: 'IN_FLIGHT', reason: reason(R.alreadyAttempted) }))).toEqual({
      kind: 'checking',
    });
  });

  it("a wallet's answer is said at once, for exactly the SDK's four codes", () => {
    expect([...WALLET_ANSWER_CODES].sort()).toEqual([
      'INSUFFICIENT_FUNDS',
      'RESPONSE_LOST',
      'WALLET_CHAIN_DISCONNECTED',
      'WALLET_DISCONNECTED',
    ]);
    expect(answerCopy(reason(R.funds))).toEqual({
      id: 'save.fundsChecking',
      values: { gasLimit: 1_152_000 },
    });
    expect(answerCopy(reason(R.fundsBatch))).toEqual({
      id: 'save.fundsCheckingNoLimit',
      values: {},
    });
    for (const code of ['WALLET_DISCONNECTED', 'WALLET_CHAIN_DISCONNECTED'] as const) {
      expect(answerCopy({ code, retry: 'after-reconcile' } as never).id).toBe('save.walletLost');
    }
    expect(answerCopy({ code: 'RESPONSE_LOST', retry: 'after-reconcile' } as never).id).toBe(
      'save.checking',
    );
  });

  it('a stalled network: nothing sent, the minutes since its last block, the same save again', () => {
    const long = saveOutcome(p({ reason: reason(R.stalled) }));
    expect(long).toEqual({ kind: 'stalled', minutes: 20 });
    expect(saveMessage(long)).toBe('save.stalled');
    expect(saveValues(long, String, String, 'en')).toEqual({ minutes: 20 });
    expect(saveAction(long)).toBe('retry');
    // Under two minutes the count says nothing useful: "since this save was prepared".
    const recent = saveOutcome(p({ reason: reason(R.stalledJustNow) }));
    expect(recent).toEqual({ kind: 'stalled' });
    expect(saveMessage(recent)).toBe('save.stalledRecent');
    expect(saveValues(recent, String, String, 'en')).toEqual({});
    // Parts already on chain: said as a partial save that can go on, never "nothing was saved".
    expect(
      saveOutcome(p({ state: 'PARTIAL', committed: 1, total: 2, reason: reason(R.stalled) })),
    ).toEqual({ kind: 'partial', committed: 1, total: 2, canContinue: true });
    for (const id of ['save.stalled', 'save.stalledRecent'] as const)
      expect(en[id]).toContain('Nothing was saved.');
    expect(en['save.stalled']).toContain('{$minutes :integer}');
  });

  it("a fee schedule that is not the chain's names both, and nothing was sent", () => {
    const known = saveOutcome(p({ reason: reason(R.feeSchedule) }));
    expect(known).toEqual({ kind: 'fee-schedule', document: 'prague', schedules: ['amsterdam'] });
    expect(saveMessage(known)).toBe('save.feeSchedule');
    expect(saveValues(known, String, String, 'en')).toEqual({
      document: 'prague',
      chain: 'amsterdam',
    });
    expect(feeScheduleCopy({ document: 'prague', schedules: ['amsterdam'] }, 'en')).toEqual({
      id: 'save.feeSchedule',
      values: { document: 'prague', chain: 'amsterdam' },
    });
    // One price can fit several schedules (22,108 is both prague's and shanghai's): all are named.
    expect(
      feeScheduleCopy({ document: 'amsterdam', schedules: ['prague', 'shanghai'] }, 'en'),
    ).toEqual({
      id: 'save.feeSchedule',
      values: { document: 'amsterdam', chain: 'prague or shanghai' },
    });
    const unknown = saveOutcome(p({ reason: reason(R.feeScheduleUnknown) }));
    expect(unknown).toEqual({ kind: 'fee-schedule', document: 'prague', schedules: [] });
    expect(saveMessage(unknown)).toBe('save.feeScheduleUnknown');
    expect(saveValues(unknown, String, String, 'en')).toEqual({ document: 'prague' });
    expect(saveAction(known)).toBeUndefined();
    // Without the schedules, or with parts on chain: not named (never "nothing was sent" then).
    expect(saveOutcome(p({ reason: reason(R.unsupportedProfile) }))).toEqual({
      kind: 'not-sent',
      code: 'UNSUPPORTED_PROFILE',
      canRetry: false,
    });
    expect(
      saveOutcome(p({ state: 'PARTIAL', committed: 1, total: 2, reason: reason(R.feeSchedule) })),
    ).toEqual({ kind: 'partial', committed: 1, total: 2, canContinue: false });
    for (const id of ['save.feeSchedule', 'save.feeScheduleUnknown'] as const) {
      expect(en[id]).toContain('{$document}');
      expect(en[id]).toContain('Nothing was sent.');
    }
    expect(en['save.feeSchedule']).toContain('{$chain}');
  });

  it('a part declined mid-save is "You declined part k", with Continue (retry is "never")', () => {
    const o = saveOutcome(
      p({ state: 'PARTIAL', committed: 2, total: 5, reason: reason(R.userRejected) }),
    );
    expect(o).toEqual({ kind: 'declined', committed: 2, total: 5, part: 3 });
    expect(saveAction(o)).toBe('continue');
    // sdk-v2 #32 makes the decline "transient": the same outcome, decided by code.
    expect(
      saveOutcome(
        p({ state: 'PARTIAL', committed: 2, total: 5, reason: reason(R.userRejectedTransient) }),
      ),
    ).toEqual({ kind: 'declined', committed: 2, total: 5, part: 3 });
    // Before anything was sent it's a plain refusal, sent again from the review.
    expect(saveOutcome(p({ reason: reason(R.userRejected) }))).toEqual({ kind: 'refused' });
    expect(saveAction({ kind: 'refused' })).toBe('retry');
  });

  it('a race lost by the finishing part is "changed", never "Continue" (it would fail again)', () => {
    const lost = saveOutcome(
      p({ state: 'PARTIAL', committed: 2, total: 3, reason: reason(R.cas) }),
    );
    expect(lost).toEqual({ kind: 'changed', committed: 2 });
    expect(saveAction(lost)).toBe('reopen');
    expect(saveMessage(lost)).toBe('save.changedPartly');
    expect(saveOutcome(p({ reason: reason(R.cas) }))).toEqual({ kind: 'changed', committed: 0 });
  });

  it('the read-set guard refusing a moved head (E_READSET_STALE) is the same race: "changed"', () => {
    expect(saveOutcome(p({ reason: reason(R.guardStale) }))).toEqual({
      kind: 'changed',
      committed: 0,
    });
    const lost = saveOutcome(
      p({ state: 'PARTIAL', committed: 1, total: 2, reason: reason(R.guardStale) }),
    );
    expect(lost).toEqual({ kind: 'changed', committed: 1 });
    expect(saveAction(lost)).toBe('reopen');
  });

  it('decides the race on the structured revert only, never on the detail text', () => {
    expect(saveOutcome(p({ reason: reason(R.staleOther) }))).toEqual({
      kind: 'stale',
      error: 'E_DEADLINE',
    });
    expect(saveOutcome(p({ reason: reason(R.staleUnknownSelector) }))).toEqual({ kind: 'stale' });
    expect(saveOutcome(p({ reason: reason(R.staleNoRevert) }))).toEqual({ kind: 'stale' });
    expect(saveMessage({ kind: 'stale', error: 'E_DEADLINE' })).toBe('save.refusedByLedger');
    // The HEAD law refused at write time: the network refused it, named; never "changed".
    const headLaw = saveOutcome(p({ reason: reason(R.headLaw) }));
    expect(headLaw).toEqual({ kind: 'stale', error: 'E_INDEX_CALL' });
    expect(saveMessage(headLaw)).toBe('save.refusedByLedger');
    // A stale plan in the middle of a save can't be continued.
    const stuck = saveOutcome(
      p({ state: 'PARTIAL', committed: 1, total: 2, reason: reason(R.staleOther) }),
    );
    expect(stuck).toEqual({ kind: 'partial', committed: 1, total: 2, canContinue: false });
    expect(saveAction(stuck)).toBe('abandon');
    expect(saveMessage(stuck)).toBe('save.partialStuck');
  });

  it('a wallet switched away names the account and network to switch back to', () => {
    const short = (a: string) => `${a.slice(0, 6)}…`;
    const chainName = (id: number) => (id === 31337 ? 'Testnet' : `chain ${id}`);
    // Part 1 of 2 already out: said as partial, "The rest wasn't sent", never "Nothing was sent".
    const o = saveOutcome(
      p({ state: 'PARTIAL', committed: 1, total: 2, reason: reason(R.walletMismatch) }),
    );
    expect(o).toEqual({
      kind: 'wallet-mismatch',
      committed: 1,
      total: 2,
      account: `0x${'ab'.repeat(20)}`,
      chainId: 31337,
    });
    expect(saveAction(o)).toBe('continue');
    expect(saveMessage(o)).toBe('save.walletMismatchToPart');
    expect(saveValues(o, short, chainName, 'en')).toEqual({
      committed: 1,
      total: 2,
      account: '0xabab…',
      chain: 'Testnet',
    });
    // Nothing committed: the whole save is unsent, and only then is it said so.
    const none = saveOutcome(
      p({ state: 'NOT_STARTED', committed: 0, total: 2, reason: reason(R.walletMismatch) }),
    );
    expect(saveMessage(none)).toBe('save.walletMismatchTo');
    expect(saveValues(none, short, chainName, 'en')).toEqual({
      account: '0xabab…',
      chain: 'Testnet',
    });
    // Without the expected wallet: the same rule.
    const bare = { kind: 'wallet-mismatch', committed: 1, total: 3 } as const;
    expect(saveMessage(bare)).toBe('save.walletMismatchPart');
    expect(saveValues(bare, short, chainName, 'en')).toEqual({ committed: 1, total: 3 });
    expect(saveMessage({ ...bare, committed: 0 })).toBe('save.walletMismatch');
    for (const id of ['save.walletMismatchPart', 'save.walletMismatchToPart'] as const) {
      expect(en[id]).toMatch(
        /^Partially saved \(\{\$committed :integer\} of \{\$total :integer\}\)\./,
      );
      expect(en[id]).toContain("The rest wasn't sent.");
      expect(en[id]).not.toMatch(/nothing was sent/i);
    }
  });

  it('continues by retry only for codes this version does not name', () => {
    for (const r of [R.rpcError, R.rpcUnavailable, R.responseLost]) {
      const o = saveOutcome(p({ state: 'PARTIAL', committed: 2, total: 5, reason: reason(r) }));
      expect(o).toEqual({ kind: 'partial', committed: 2, total: 5, canContinue: true });
    }
    for (const r of [R.limit, R.notVerified, R.aborted]) {
      const o = saveOutcome(p({ state: 'PARTIAL', committed: 2, total: 5, reason: reason(r) }));
      expect(o).toMatchObject({ kind: 'partial', canContinue: false });
    }
    // Listed after a reload: no reason yet.
    expect(saveAction(saveOutcome(p({ state: 'PARTIAL', committed: 1, total: 2 })))).toBe(
      'continue',
    );
  });

  it('names the other refusals; unknown ones stay "not sent", retried only when the SDK says so', () => {
    expect(saveOutcome(p({ reason: reason(R.busy) })).kind).toBe('busy');
    expect(saveOutcome(p({ reason: reason(R.journalTransient) })).kind).toBe('no-journal');
    expect(saveOutcome(p({ reason: reason(R.journalReconcile) })).kind).toBe('no-journal');
    expect(saveOutcome(p({ reason: reason(R.rpcError) }))).toEqual({
      kind: 'not-sent',
      code: 'RPC_ERROR',
      canRetry: true,
    });
    const never = saveOutcome(p({ reason: reason(R.notVerified) }));
    expect(never).toEqual({ kind: 'not-sent', code: 'NOT_VERIFIED_DEPLOYMENT', canRetry: false });
    expect(saveAction(never)).toBeUndefined();
  });

  it('a wallet that lost its connection mid-send is "checking whether it went out", no action', () => {
    // sdk-v2 #33: 4900/4901 stay AMBIGUOUS (a wallet can disconnect after relaying).
    for (const code of ['WALLET_DISCONNECTED', 'WALLET_CHAIN_DISCONNECTED']) {
      const o = saveOutcome(
        p({ state: 'IN_FLIGHT', reason: { code, retry: 'after-reconcile' } as never }),
      );
      expect(o).toEqual({ kind: 'wallet-lost' });
      expect(saveAction(o)).toBeUndefined();
    }
  });

  it('no action while the network decides, or once saved', () => {
    expect(saveAction({ kind: 'saved' })).toBeUndefined();
    expect(saveAction({ kind: 'confirming' })).toBeUndefined();
    expect(saveAction({ kind: 'checking' })).toBeUndefined();
    expect(saveOutcome(p({ state: 'IN_FLIGHT', reason: reason(R.responseLost) }))).toEqual({
      kind: 'checking',
    });
  });

  it('a thrown fault is offered again only when the SDK proves this call sent nothing', () => {
    const id = `0x${'0d'.repeat(32)}` as const;
    // Real faults, as runSequence/resume throw them (sdk-v2 #32).
    const nothingAtAll = new EfsFault('INVARIANT', 'wallet refused before sending', {
      sequence: { sequenceId: id, mayHaveSent: false, sequenceMayHaveSent: false },
    });
    expect(thrownOutcome(nothingAtAll)).toEqual({
      kind: 'again',
      outcome: { kind: 'not-sent', code: 'INVARIANT', canRetry: true },
      sequenceId: id,
    });
    // This call sent nothing, but earlier parts may be on chain: never "nothing was saved".
    const earlierParts = new EfsFault('INVARIANT', 'journal read failed', {
      sequence: { sequenceId: id, mayHaveSent: false, sequenceMayHaveSent: true },
    });
    expect(thrownOutcome(earlierParts)).toEqual({
      kind: 'again',
      outcome: { kind: 'nothing-new' },
      sequenceId: id,
    });
    expect(saveAction({ kind: 'nothing-new' })).toBe('retry');
    // No record yet: a fresh save, nothing sent.
    const noRecord = new EfsFault('JOURNAL_UNAVAILABLE', 'no journal', {
      sequence: { sequenceId: undefined as never, mayHaveSent: false, sequenceMayHaveSent: false },
    });
    expect(thrownOutcome(noRecord)).toEqual({ kind: 'again', outcome: { kind: 'no-journal' } });
    // May have sent: unconfirmed, whatever else it says.
    const mayHave = new EfsFault('JOURNAL_UNAVAILABLE', 'IndexedDB dropped after broadcast', {
      sequence: { sequenceId: id, mayHaveSent: true, sequenceMayHaveSent: true },
    });
    expect(thrownOutcome(mayHave)).toEqual({
      kind: 'unconfirmed',
      noJournal: true,
      sequenceId: id,
    });
    // Older faults and plain errors carry no proof.
    expect(thrownOutcome(new EfsFault('INVARIANT', 'no sequence facts'))).toEqual({
      kind: 'unconfirmed',
      noJournal: false,
    });
    expect(thrownOutcome(new TypeError('x'))).toEqual({ kind: 'unconfirmed', noJournal: false });
  });

  it('recognizes a thrown SDK fault by code', () => {
    const fault = Object.assign(new Error('no journal'), {
      name: 'EfsFault',
      code: 'JOURNAL_UNAVAILABLE',
    });
    expect(isFault(fault, 'JOURNAL_UNAVAILABLE')).toBe(true);
    expect(isFault(fault, 'MISUSE')).toBe(false);
    expect(isFault(new Error('x'), 'JOURNAL_UNAVAILABLE')).toBe(false);
  });

  it('RESPLIT asks before more approvals: "needs N (it was M). Continue?", Continue resumes (sdk-v2 a03ba84)', () => {
    // The real shape: a part cut for the cap after part 1 committed; the review said 2, now 3.
    const resplit = p({
      state: 'PARTIAL',
      committed: 1,
      total: 3,
      reason: { code: 'RESPLIT', retry: 'after-review', prompts: { before: 2, now: 3 } } as never,
    });
    const o = saveOutcome(resplit);
    expect(o).toEqual({ kind: 'resplit', committed: 1, total: 3, before: 2, now: 3 });
    expect(saveMessage(o)).toBe('save.resplit');
    expect(saveValues(o, String, String, 'en')).toEqual({
      committed: 1,
      total: 3,
      now: 3,
      before: 2,
    });
    expect(saveAction(o)).toBe('continue');
    expect(en['save.resplit']).toBe(
      'This save now needs {$now :integer} approvals (it was {$before :integer}). Continue?',
    );
    // Not started, with no prompts recorded: the general words, never invented numbers.
    const bare = saveOutcome(p({ reason: { code: 'RESPLIT', retry: 'after-review' } as never }));
    expect(bare).toEqual({ kind: 'resplit', committed: 0, total: 1 });
    expect(saveMessage(bare)).toBe('save.resplitMore');
  });

  it('"Not now" leaves a RESPLIT save waiting with Continue, asking no more in this tab', () => {
    const id = `0x${'0e'.repeat(32)}`;
    const reason = {
      code: 'RESPLIT',
      retry: 'after-review',
      prompts: { before: 1, now: 2 },
    } as never;
    const partial = p({
      sequenceId: id as never,
      state: 'PARTIAL',
      committed: 1,
      total: 3,
      reason,
    });
    // Not put off: the ask.
    expect(shownOutcome(partial, new Set())).toMatchObject({ kind: 'resplit' });
    expect(saveMessage(shownOutcome(partial, new Set()))).toBe('save.resplit');
    // Put off (the session records ids lowercase): "Partially saved (k of N)", Continue.
    const later = new Set([id.toLowerCase()]);
    const waiting = shownOutcome(partial, later);
    expect(waiting).toMatchObject({ kind: 'resplit', later: true });
    expect(saveMessage(waiting)).toBe('save.partial');
    expect(saveAction(waiting)).toBe('continue');
    // Not started and put off: "Not sent yet. Continue when you're ready."
    const notStarted = shownOutcome(p({ sequenceId: id as never, reason }), later);
    expect(saveMessage(notStarted)).toBe('save.resplitLater');
    // Only a RESPLIT is ever put off.
    expect(
      shownOutcome(p({ sequenceId: id as never, state: 'PARTIAL', committed: 1, total: 2 }), later),
    ).toMatchObject({ kind: 'partial' });
  });

  it('every reason code the SDK names is placed: an outcome of its own, or the generic one by retry', () => {
    // The tables are keyed by the SDK's own unions, so a new code or retry class fails to compile;
    // here, each generic code really is said generically, by its retry class.
    for (const code of Object.keys(GENERIC_STOP_CODES)) {
      expect(OWN_STOP_CODES as readonly string[]).not.toContain(code);
      const reason = { code, retry: 'transient' } as never;
      expect(saveOutcome(p({ state: 'PARTIAL', committed: 1, total: 2, reason }))).toEqual({
        kind: 'partial',
        committed: 1,
        total: 2,
        canContinue: true,
      });
      expect(saveOutcome(p({ reason }))).toEqual({ kind: 'not-sent', code, canRetry: true });
    }
    // "after-review" goes on only through its own ask, never an unexplained Continue.
    const review = { code: 'SOMETHING_NEW', retry: 'after-review' } as never;
    expect(saveOutcome(p({ state: 'PARTIAL', committed: 1, total: 2, reason: review }))).toEqual({
      kind: 'partial',
      committed: 1,
      total: 2,
      canContinue: false,
    });
  });

  it("a damaged record (RECORD_DAMAGED) is said as damaged and never offered again; INVARIANT isn't", () => {
    const id = `0x${'0f'.repeat(32)}` as const;
    // checkPlan's refusal, as runSequence rethrows it (sdk-v2 a61b2e8): nothing sent.
    const damaged = new EfsFault('RECORD_DAMAGED', 'this plan is not the publication it names', {
      details: { planId: `0x${'aa'.repeat(32)}` },
      sequence: { sequenceId: id, mayHaveSent: false, sequenceMayHaveSent: false },
    });
    expect(thrownOutcome(damaged)).toEqual({
      kind: 'again',
      outcome: { kind: 'damaged' },
      sequenceId: id,
    });
    expect(saveMessage({ kind: 'damaged' })).toBe('save.damaged');
    expect(saveAction({ kind: 'damaged' })).toBeUndefined();
    // A resume can be damaged after parts went out: this attempt sent nothing, never "nothing was sent".
    expect(en['save.damaged']).toBe("This save's record is damaged, so it wasn't sent this time.");
    // INVARIANT, details or not, is no longer read as damaged: "not sent" when proven so.
    const invariant = new EfsFault('INVARIANT', 'unexpected error: boom', {
      details: { sequenceId: id },
      sequence: { sequenceId: id, mayHaveSent: false, sequenceMayHaveSent: false },
    });
    expect(thrownOutcome(invariant)).toMatchObject({
      outcome: { kind: 'not-sent', code: 'INVARIANT' },
    });
  });

  it('every outcome has catalog copy', () => {
    for (const id of [
      ...Object.values(SAVE_MESSAGE),
      'save.changedPartly',
      'save.partialStuck',
      'save.refusedByLedger',
      'save.walletMismatchTo',
      'save.walletMismatchPart',
      'save.walletMismatchToPart',
      'save.nothingNew',
      'save.expiredPart',
      'save.heldSameBytes',
      'save.heldSameBytesLocal',
      'save.heldSettled',
      'save.resplitMore',
      'save.resplitLater',
      'save.notNow',
      'saves.resplitContinue',
    ])
      expect(en).toHaveProperty(id);
  });
});

// The double-send hold (sdk-v2 3d1b08f + 99463f3): the reasons exactly as the SDK's nonceReason
// writes them (send.ts), never invented ones.
describe('the double-send hold (NONCE_IN_FLIGHT)', () => {
  const holderPlan = `0x${'aa'.repeat(32)}` as const;
  const holderSave = `0x${'bb'.repeat(32)}` as const;
  const unanswered = {
    code: 'NONCE_IN_FLIGHT',
    retry: 'after-review',
    nonceHolder: {
      planId: holderPlan,
      stage: 'SUBMISSION_POSSIBLE',
      sequenceId: holderSave,
      nonce: 7n,
      why: 'unchecked',
      unanswered: true,
    },
  } as const;
  const pending = {
    code: 'NONCE_IN_FLIGHT',
    retry: 'transient',
    nonceHolder: {
      planId: holderPlan,
      stage: 'SUBMITTED',
      sequenceId: holderSave,
      nonce: 7n,
      why: 'pending',
    },
  } as const;
  const unchecked = {
    code: 'NONCE_IN_FLIGHT',
    retry: 'transient',
    nonceHolder: { planId: holderPlan, stage: 'SUBMITTED', nonce: 7n, why: 'unchecked' },
  } as const;
  const holder = p({ sequenceId: holderSave, state: 'IN_FLIGHT' });

  it('is a stop with words of its own, never said generically', () => {
    expect(OWN_STOP_CODES).toContain('NONCE_IN_FLIGHT');
    expect(Object.keys(GENERIC_STOP_CODES)).not.toContain('NONCE_IN_FLIGHT');
  });

  it('unanswered: maybe open, maybe already sent; check the wallet, and Send anyway names the holder', () => {
    const o = saveOutcome(p({ reason: unanswered as never }));
    expect(o).toEqual({
      kind: 'nonce-held',
      committed: 0,
      total: 1,
      holder: unanswered.nonceHolder,
    });
    expect(saveMessage(o)).toBe('save.nonceUnanswered');
    // No recorded hash is not a prompt still open: the wallet may already have sent it (SDK owner,
    // 2026-12-13). Check the wallet's activity, reject what's open; Send anyway can cost a second fee.
    // "This save wasn't sent", never "Nothing was sent": the earlier one may have been.
    for (const id of ['save.nonceUnanswered', 'save.nonceUnansweredPart'] as const) {
      expect(en[id]).toContain('or your wallet may already have sent it');
      expect(en[id]).toContain(
        "Check your wallet's activity and reject any request still open there.",
      );
      expect(en[id]).toContain('Send anyway');
      expect(en[id]).toContain('can cost a second fee');
      expect(en[id]).not.toMatch(/nothing was sent|still waiting in your wallet/i);
    }
    expect(en['save.nonceUnanswered']).toContain("This save wasn't sent.");
    expect(en['save.nonceUnansweredPart']).toContain("The rest of this one wasn't sent.");
    // Send anyway is offered only here, and passes the holder's planId (passHold).
    expect(saveAction(o)).toBe('send-anyway');
    expect(nonceShown(o, [])).toEqual({ passHold: holderPlan, listed: false });
    expect(nonceShown(o, [holder])).toEqual({ passHold: holderPlan, listed: true });
    // It never goes by itself: the person acts (here, in the wallet first).
    expect(saveLevel(o)).toBe('needs');
    // Partly saved: said as partial, with the same ask.
    const part = saveOutcome(
      p({ state: 'PARTIAL', committed: 1, total: 3, reason: unanswered as never }),
    );
    expect(saveMessage(part)).toBe('save.nonceUnansweredPart');
    expect(saveValues(part, (a) => a, String, 'en')).toEqual({ committed: 1, total: 3 });
    expect(saveAction(part)).toBe('send-anyway');
  });

  it('answered (still on its way): this one waits for the earlier save, which Show finds; no Send anyway', () => {
    const o = saveOutcome(p({ reason: pending as never }));
    expect(o.kind).toBe('nonce-held');
    expect(saveMessage(o)).toBe('save.nonceWaiting');
    expect(en['save.nonceWaiting']).toContain('this one waits for it');
    expect(en['save.nonceWaiting']).not.toMatch(/reject|anyway/i);
    // The earlier save was sent: only this one wasn't.
    for (const id of ['save.nonceWaiting', 'save.nonceUnchecked'] as const) {
      expect(en[id]).toContain("This one wasn't sent.");
      expect(en[id]).not.toMatch(/nothing was sent/i);
    }
    // Sent again by the person's press (the SDK holds it again while the earlier one is pending).
    expect(saveAction(o)).toBe('retry');
    expect(nonceShown(o, [holder])).toEqual({ listed: true });
    expect(nonceShown(o, [])).toEqual({ listed: false });
    // Show, in the banner: the holder's own row, when it's listed and isn't this one.
    expect(holderRow(o, `0x${'01'.repeat(32)}`, [holder])).toBe(holderSave);
    expect(holderRow(o, `0x${'01'.repeat(32)}`, [])).toBeUndefined();
    expect(holderRow(o, holderSave, [holder])).toBeUndefined();
    const part = saveOutcome(
      p({ state: 'PARTIAL', committed: 2, total: 3, reason: pending as never }),
    );
    expect(saveMessage(part)).toBe('save.nonceWaitingPart');
    expect(saveAction(part)).toBe('continue');
    // Its receipt couldn't be read: held anyway (fail closed), said as such; no save named.
    const u = saveOutcome(p({ reason: unchecked as never }));
    expect(saveMessage(u)).toBe('save.nonceUnchecked');
    expect(saveAction(u)).toBe('retry');
    expect(holderRow(u, '', [holder])).toBeUndefined();
    expect(nonceShown(u, [holder])).toEqual({ listed: false });
  });

  it('without nonceHolder (an older journal) it is said by its retry class', () => {
    expect(
      saveOutcome(p({ reason: { code: 'NONCE_IN_FLIGHT', retry: 'transient' } as never })),
    ).toEqual({ kind: 'not-sent', code: 'NONCE_IN_FLIGHT', canRetry: true });
  });

  it('every new word is in the catalog', () => {
    for (const id of [
      'save.nonceUnanswered',
      'save.nonceUnansweredPart',
      'save.nonceWaiting',
      'save.nonceWaitingPart',
      'save.nonceUnchecked',
      'save.nonceUncheckedPart',
      'save.nonceShow',
      'save.nonceListed',
      'saves.sendAnyway',
      'save.reverted',
      'save.revertedPart',
      'save.tx',
      'save.txShortened',
      'save.txCopy',
      'save.txCopied',
      'save.txCopyFailed',
    ])
      expect(en).toHaveProperty(id);
  });
});

// The answers new with sdk-v2 a2b21abe (issues 77, 81, 82; client-answers.md), each in its place.
describe('one owner per save: BUSY, UNRESOLVED, JOURNAL_NOT_EXCLUSIVE, DISCARDED, RECORD_DAMAGED', () => {
  it('each new code has words of its own, never the generic stop', () => {
    for (const code of ['UNRESOLVED', 'JOURNAL_NOT_EXCLUSIVE', 'DISCARDED', 'RECORD_DAMAGED']) {
      expect(OWN_STOP_CODES).toContain(code);
      expect(Object.keys(GENERIC_STOP_CODES)).not.toContain(code);
    }
  });

  it('BUSY on a press: busy elsewhere, the same control again; after this call sent: checking', () => {
    const busy = { code: 'BUSY', retry: 'transient' } as never;
    for (const state of ['NOT_STARTED', 'PARTIAL', 'IN_FLIGHT'] as const) {
      const answer = p({ state, committed: state === 'PARTIAL' ? 1 : 0, total: 2, reason: busy });
      // Nothing asked: keep the row, say it is busy elsewhere.
      expect(pressAnswer(answer, false)).toBe('busy');
      const pressed = pressOutcome(answer, true);
      expect(pressed).toEqual({ kind: 'busy', save: true });
      expect(saveMessage(pressed)).toBe('save.busyElsewhere');
      // Never a failure of the save, never "Save again" (reopen).
      expect(saveAction(pressed)).toBe('retry');
      // This call sent before the BUSY: shown as sent and being checked, never resent.
      expect(pressAnswer(answer, true)).toBe('sent-checking');
    }
    // A first send meeting the account's lock: the existing words.
    expect(saveMessage(pressOutcome(p({ reason: busy }), false))).toBe('save.busy');
    // Not BUSY: shown as usual.
    expect(pressAnswer(p({ state: 'COMPLETE', committed: 1 }), true)).toBe('progress');
    expect(en['save.busyElsewhere']).toBe(
      'This save is busy elsewhere, in another tab or an open wallet prompt. It updates here when that finishes.',
    );
  });

  it('UNRESOLVED: needs review (never checking, never Continue), in flight or stopped', () => {
    const unresolved = { code: 'UNRESOLVED', retry: 'after-review' } as never;
    for (const [state, committed] of [
      ['IN_FLIGHT', 0],
      ['NOT_STARTED', 0],
      ['PARTIAL', 1],
      ['IN_FLIGHT', 1],
    ] as const) {
      const o = saveOutcome(p({ state, committed, total: 2, reason: unresolved }));
      expect(o).toEqual({ kind: 'unresolved', committed, total: 2 });
      expect(saveMessage(o)).toBe(committed > 0 ? 'save.unresolvedPart' : 'save.unresolved');
      expect(saveAction(o)).toBeUndefined();
      expect(saveLevel(o)).toBe('needs');
      expect(saveValues(o, String, String, 'en')).toEqual({ committed, total: 2 });
    }
    // An older save still in flight answers the plain in-flight progress: checking.
    expect(saveOutcome(p({ state: 'IN_FLIGHT' })).kind).toBe('checking');
    expect(en['save.unresolved']).toBe(
      'Needs your review: part of this save may already be on the network.',
    );
    expect(en['save.secondFee']).toBe(
      'Saving this again costs a second fee if that part was already saved.',
    );
    expect(en['saves.stopSaveAgain']).toBe('Stop and save again');
    expect(en['saves.checkWallet']).toBe('Check wallet activity');
    expect(en['save.checkWalletHow']).toContain('sent around {$started}');
    expect(en['save.checkWalletHowNoTime']).not.toContain('{$started}');
  });

  it('JOURNAL_NOT_EXCLUSIVE: the save guard own outcome and words (one place decides)', () => {
    const refused = { code: 'JOURNAL_NOT_EXCLUSIVE', retry: 'never' } as never;
    for (const state of ['NOT_STARTED', 'PARTIAL'] as const) {
      const o = saveOutcome(
        p({ state, committed: state === 'PARTIAL' ? 1 : 0, total: 2, reason: refused }),
      );
      expect(o).toEqual({ kind: 'no-cross-context' });
      expect(saveMessage(o)).toBe('save.noCrossContext');
      expect(saveAction(o)).toBeUndefined();
    }
  });

  it('DISCARDED: abandon-only, in flight or stopped', () => {
    const discarded = { code: 'DISCARDED', retry: 'never' } as never;
    for (const [state, committed] of [
      ['IN_FLIGHT', 0],
      ['PARTIAL', 1],
    ] as const) {
      const o = saveOutcome(p({ state, committed, total: 2, reason: discarded }));
      expect(o).toEqual({ kind: 'discarded', committed, total: 2 });
      expect(saveMessage(o)).toBe(committed > 0 ? 'save.discardedPart' : 'save.discarded');
      expect(saveAction(o)).toBe('abandon');
      expect(saveLevel(o)).toBe('needs');
    }
  });

  it('RECORD_DAMAGED on a save is said as damaged, as the thrown fault is', () => {
    const o = saveOutcome(
      p({
        state: 'PARTIAL',
        committed: 1,
        total: 2,
        reason: { code: 'RECORD_DAMAGED', retry: 'never' } as never,
      }),
    );
    expect(o).toEqual({ kind: 'damaged' });
  });

  it('a damaged earlier record holding the nonce (issue 170): Discard, never Send anyway; once discarded, the same save again', () => {
    const planId = `0x${'aa'.repeat(32)}` as const;
    const lost = {
      code: 'NONCE_IN_FLIGHT',
      retry: 'after-review',
      nonceHolder: {
        planId,
        stage: 'SUBMITTED',
        why: 'unchecked',
        damaged: true,
        unanswered: true,
      },
    } as never;
    const o = saveOutcome(p({ reason: lost }));
    expect(o).toMatchObject({ kind: 'nonce-held', lost: true });
    expect(saveMessage(o)).toBe('save.nonceDamaged');
    expect(saveAction(o)).toBe('discard');
    expect(nonceShown(o, []).passHold, 'never Send anyway').toBeUndefined();
    const part = saveOutcome(p({ state: 'PARTIAL', committed: 1, total: 2, reason: lost }));
    expect(saveMessage(part)).toBe('save.nonceDamagedPart');
    expect(saveValues(part, String, String, 'en')).toEqual({ committed: 1, total: 2 });
    // Discarded here: the person's press sends it again (the SDK decides at that send).
    if (o.kind !== 'nonce-held' || part.kind !== 'nonce-held') throw new Error('nonce-held');
    expect(saveMessage({ ...o, cleared: true })).toBe('save.nonceDiscarded');
    expect(saveAction({ ...o, cleared: true })).toBe('send-again');
    expect(saveMessage({ ...part, cleared: true })).toBe('save.nonceDiscardedPart');
    expect(saveAction({ ...part, cleared: true })).toBe('continue');
    // A recovered record (after-reconcile) holds only its own nonce: no Discard, waits as usual.
    const recovered = saveOutcome(
      p({
        reason: {
          code: 'NONCE_IN_FLIGHT',
          retry: 'after-reconcile',
          nonceHolder: { planId, stage: 'SUBMITTED', nonce: 7n, why: 'unchecked', damaged: true },
        } as never,
      }),
    );
    expect(recovered).not.toHaveProperty('lost');
    expect(saveMessage(recovered)).toBe('save.nonceUnchecked');
    expect(saveAction(recovered)).toBe('retry');
    expect(en['save.nonceDamaged']).toBe(
      "An earlier save from this account has a damaged record here, so this save can't be sent. Discard that record to go on.",
    );
  });

  it("after a damaged holder's discard (client-answers.md): this save's own part leaves it abandon-only, another's lets it go, and the fee line sits above Stop and save again only", () => {
    const me = `0x${'5e'.repeat(32)}` as const;
    const planId = `0x${'bb'.repeat(32)}` as const;
    const lostBy = (sequenceId?: `0x${string}`, retry = 'after-review') =>
      ({
        code: 'NONCE_IN_FLIGHT',
        retry,
        nonceHolder: {
          planId,
          stage: 'SUBMITTED',
          why: 'unchecked',
          damaged: true,
          ...(sequenceId ? { sequenceId } : {}),
        },
      }) as never;
    // Own: a funds resend of a batch, held by the batch's other part (the save is IN_FLIGHT).
    // Waiting never ends it: Discard, never "checking".
    const own = saveOutcome(
      p({ sequenceId: me, state: 'IN_FLIGHT', total: 2, reason: lostBy(me) }),
    );
    if (own.kind !== 'nonce-held') throw new Error(own.kind);
    expect(own.lost).toBe(true);
    expect(saveAction(own)).toBe('discard');
    // The SDK's DISCARDED result names the save that held it (under the lock): this one, so the
    // save is abandon-only, whatever the refusal guessed.
    const sent = { sequenceId: me, progress: p({ sequenceId: me, total: 2 }) };
    expect(
      afterDiscard(own, sent, {
        status: 'discarded',
        sequenceId: me.toUpperCase().replace('0X', '0x') as never,
      }),
    ).toEqual({
      kind: 'discarded',
      committed: 0,
      total: 2,
    });
    // Refused (nothing changed): the ordinary hold, never the discarded words or Discard.
    const refused = afterDiscard(own, sent, { status: 'refused' });
    expect(refused).not.toHaveProperty('lost');
    expect(refused).not.toHaveProperty('cleared');
    expect(['save.nonceDamaged', 'save.nonceDiscarded', 'save.discarded']).not.toContain(
      saveMessage(refused),
    );
    expect(saveAction(refused)).not.toBe('discard');
    // A recovered holder of an in-flight resend settles by itself: still "checking".
    expect(saveOutcome(p({ state: 'IN_FLIGHT', reason: lostBy(me, 'after-reconcile') })).kind).toBe(
      'checking',
    );
    // Another save, or none named (no open owner found, which is not proof nothing was broadcast
    // earlier): an explicit retry of this save's part, with the warning; the SDK checks at the send.
    for (const by of [`0x${'07'.repeat(32)}` as const, undefined]) {
      const o = saveOutcome(p({ sequenceId: me, reason: lostBy(by) }));
      if (o.kind !== 'nonce-held') throw new Error(o.kind);
      // The result names another save, or none: this save's part goes.
      expect(
        afterDiscard(
          o,
          { sequenceId: me },
          { status: 'discarded', ...(by ? { sequenceId: by } : {}) },
        ),
      ).toEqual({
        ...o,
        cleared: true,
      });
    }
    // The fee line: every UNRESOLVED row; a discarded save's only with the edit kept here.
    const discarded = { kind: 'discarded', committed: 0, total: 2 } as const;
    expect(secondFeeShown(discarded, true)).toBe(true);
    expect(secondFeeShown(discarded, false)).toBe(false);
    expect(secondFeeShown({ ...own, cleared: true }, true)).toBe(false);
    expect(secondFeeShown({ kind: 'unresolved', committed: 0, total: 1 }, false)).toBe(true);
    // One line, in one place: above the row's actions, or inside the open "Stop and save again"
    // confirm.
    const unresolved = { kind: 'unresolved', committed: 0, total: 1 } as const;
    for (const o of [unresolved, discarded]) {
      expect(feeLine(o, true), `${o.kind}, confirm closed`).toEqual({
        id: 'save.secondFee',
        at: 'row',
      });
      expect(feeLine(o, true, 'confirm-stop-again'), `${o.kind}, confirm open`).toEqual({
        id: 'save.secondFee',
        at: 'confirm',
      });
      expect(feeLine(o, true, 'confirm-abandon')?.at, 'Stop costs no fee').toBe('row');
    }
    // No edit kept: no confirm to move into (UNRESOLVED keeps its row line; discarded has none).
    expect(feeLine(unresolved, false, 'confirm-stop-again')?.at).toBe('row');
    expect(feeLine(discarded, false, 'confirm-stop-again')).toBeUndefined();
    // Another's holder discarded (cleared): the race line, above Send again (no confirm of its own).
    for (const editKept of [false, true])
      expect(feeLine({ ...own, cleared: true }, editKept, 'confirm-abandon')).toEqual({
        id: 'save.discardRaceFee',
        at: 'row',
      });
    // The own part's shape is "discarded": never the race line.
    expect(feeLine(discarded, true)?.id).toBe('save.secondFee');
    expect(feeLine(own, true)).toBeUndefined();
    expect(en['save.discardRaceFee']).toBe(
      "Discarding didn't cancel the earlier transaction. If it goes through first, this transaction could fail and still cost you a fee.",
    );
    expect(en['save.nonceDiscarded']).toBe(
      'The damaged record was discarded. You can send this save now.',
    );
    expect(en['save.nonceDiscardedPart']).toBe(
      'Partially saved ({$committed :integer} of {$total :integer}). The damaged record was discarded. You can continue now.',
    );
  });

  it('every new word is in the catalog', () => {
    for (const id of [
      'save.busyElsewhere',
      'save.unresolved',
      'save.unresolvedPart',
      'save.unresolvedAbout',
      'save.unresolvedHelp',
      'save.secondFee',
      'save.checkWalletHow',
      'save.checkWalletHowNoTime',
      'save.noCrossContext',
      'save.noCrossContextAbout',
      'save.noCrossContextHelp',
      'save.nonceDamaged',
      'save.nonceDamagedPart',
      'save.nonceDiscarded',
      'save.nonceDiscardedPart',
      'save.discardWords',
      'save.discarded',
      'save.discardedPart',
      'saves.checkWallet',
      'saves.stopSaveAgain',
      'saves.stopSaveAgainConfirm',
    ])
      expect(en).toHaveProperty(id);
  });
});

// SequenceProgress.current's txHash and receipt (sdk-v2 3d1b08f): a report, never a stage.
describe('a sent part: its hash, and a receipt that says reverted', () => {
  const hash = `0x${'cd'.repeat(32)}` as const;
  const block = { blockNumber: 12n, blockHash: `0x${'ef'.repeat(32)}` } as const;
  const inFlight = (receipt?: unknown, over: Partial<SequenceProgress> = {}) =>
    p({
      state: 'IN_FLIGHT',
      current: {
        index: 0,
        stage: 'SUBMITTED',
        txHash: hash,
        ...(receipt ? { receipt } : {}),
      } as never,
      ...over,
    });

  it('says "failed" as soon as the receipt says reverted, before finality, with nothing to press', () => {
    const o = saveOutcome(inFlight({ status: 'reverted', at: block }));
    expect(o).toEqual({ kind: 'reverted', committed: 0, total: 1 });
    expect(saveMessage(o)).toBe('save.reverted');
    expect(en['save.reverted']).toMatch(/^Failed/);
    expect(saveAction(o)).toBeUndefined();
    // It settles by itself (EXPIRED, then Send again): warned, never "saving".
    expect(saveLevel(o)).toBe('checking');
    // A listing row says it failed, never "Checking".
    expect(rowSave([inFlight({ status: 'reverted', at: block })])).toMatchObject({
      level: 'checking',
      id: 'files.pending.failed',
    });
    // A later part: partly saved, which part failed.
    const part = saveOutcome(
      inFlight({ status: 'reverted', at: block }, { committed: 1, total: 2 }),
    );
    expect(saveMessage(part)).toBe('save.revertedPart');
    expect(saveValues(part, (a) => a, String, 'en')).toEqual({ committed: 1, total: 2, part: 2 });
  });

  it('a mined success, no receipt yet, or a reorg is as before', () => {
    expect(saveOutcome(inFlight({ status: 'success', at: block })).kind).toBe('checking');
    expect(saveOutcome(inFlight({ status: 'none', readAt: 1 })).kind).toBe('checking');
    expect(saveOutcome(inFlight()).kind).toBe('checking');
    expect(
      saveOutcome(
        inFlight(
          { status: 'reverted', at: block },
          { reason: { code: 'REORGED', retry: 'transient' } as never },
        ),
      ).kind,
    ).toBe('undone-checking');
  });

  it('the hash is shown while a part is current, never once the save is complete or stopped', () => {
    expect(sentTx(inFlight())).toBe(hash);
    expect(sentTx(inFlight(undefined, { state: 'PARTIAL' }))).toBe(hash);
    expect(sentTx(inFlight(undefined, { state: 'COMPLETE' }))).toBeUndefined();
    expect(sentTx(inFlight(undefined, { state: 'ABANDONED' }))).toBeUndefined();
    expect(sentTx(p({ state: 'IN_FLIGHT' }))).toBeUndefined();
  });
});
