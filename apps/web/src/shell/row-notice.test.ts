// A banner row draws only the notice that still fits it (row-notice.ts; client issue 188, Codex's
// hold on pull 191). The rendered row is tested live in tests/e2e/advisory.spec.ts.
import type { Hex } from '@efs/sdk';
import { describe, expect, it } from 'vitest';
import { type RowFacts, type RowNotice, rowNotice } from './row-notice.ts';
import type { SaveOutcome } from './save-outcome.ts';

const HOLDER = `0x${'aa'.repeat(32)}` as Hex;
const OTHER = `0x${'bb'.repeat(32)}` as Hex;

const held = (planId: Hex): SaveOutcome =>
  ({
    kind: 'nonce-held',
    committed: 0,
    total: 1,
    holder: { planId, stage: 'SUBMITTED', why: 'unchecked', damaged: true },
    lost: true,
  }) as SaveOutcome;
const notThrough = { kind: 'not-through' } as SaveOutcome;

const row = (over: Partial<RowFacts>): RowFacts => ({
  outcome: notThrough,
  action: 'send-again',
  canStop: true,
  againDraft: false,
  ...over,
});

describe("a row's notice is drawn only while the row still offers its press", () => {
  const discard: RowNotice = { kind: 'confirm-discard', planId: HOLDER };

  it("Discard's confirm stands while the same holder holds the row, whatever the id's case", () => {
    const facts = row({ outcome: held(HOLDER), action: 'discard' });
    expect(rowNotice(discard, facts)).toBe(discard);
    expect(
      rowNotice({ kind: 'confirm-discard', planId: HOLDER.toUpperCase() as Hex }, facts),
    ).toBeDefined();
  });

  it("Discard's confirm goes when a listing reads the row as not-through (Codex's case)", () => {
    expect(rowNotice(discard, row({ outcome: notThrough, action: 'send-again' }))).toBeUndefined();
  });

  it("Discard's confirm goes when another holder holds the row now", () => {
    expect(rowNotice(discard, row({ outcome: held(OTHER), action: 'discard' }))).toBeUndefined();
  });

  it("Discard's confirm goes when the row no longer offers Discard", () => {
    expect(rowNotice(discard, row({ outcome: held(HOLDER), action: undefined }))).toBeUndefined();
  });

  it("Stop's confirm goes once Stop isn't offered (a part in flight, or finished)", () => {
    const abandon: RowNotice = { kind: 'confirm-abandon' };
    expect(rowNotice(abandon, row({ canStop: true }))).toBe(abandon);
    expect(rowNotice(abandon, row({ canStop: false }))).toBeUndefined();
  });

  it('"Stop and save again"\'s confirm goes once that press isn\'t offered (the part landed)', () => {
    const again: RowNotice = { kind: 'confirm-stop-again' };
    expect(rowNotice(again, row({ againDraft: true }))).toBe(again);
    expect(rowNotice(again, row({ againDraft: false }))).toBeUndefined();
  });

  it("Replace's confirm stands only while the row's press brings the edit back", () => {
    const replace: RowNotice = { kind: 'confirm-replace' };
    expect(rowNotice(replace, row({ action: 'reopen' }))).toBe(replace);
    expect(rowNotice(replace, row({ action: 'send-again', againDraft: true }))).toBe(replace);
    expect(rowNotice(replace, row({ action: 'send-again', againDraft: false }))).toBeUndefined();
  });

  it('a message and the other-account note confirm no press: they stand', () => {
    const message: RowNotice = { kind: 'message', id: 'save.busyElsewhere' };
    const other: RowNotice = { kind: 'other-account' };
    expect(rowNotice(message, row({ action: undefined, canStop: false }))).toBe(message);
    expect(rowNotice(other, row({ action: undefined, canStop: false }))).toBe(other);
    expect(rowNotice(undefined, row({}))).toBeUndefined();
  });
});
