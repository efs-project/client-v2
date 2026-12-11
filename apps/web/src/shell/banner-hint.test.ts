import type { SequenceProgress } from '@efs/sdk/actions';
import { describe, expect, it, vi } from 'vitest';
import { createScope } from '../platform/scope.ts';
import { DEFAULT_SETTINGS } from '../platform/settings/model.ts';
import { computed, state } from '../state/signals.ts';
import { bannerRowsOf, followBannerHint, lastingRows, readerGaveUp } from './banner-hint.ts';
import type { ReaderState } from './reader-state.ts';
import type { SavesSession, SavesState } from './saves-state.ts';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const save = (over: Partial<SequenceProgress>) =>
  ({ sequenceId: `0x${'01'.repeat(32)}`, state: 'COMPLETE', final: false, ...over }) as never;

function saves(now: SavesState, checked = true) {
  return {
    state: state(now),
    checked: state(checked),
  } as unknown as SavesSession & {
    state: ReturnType<typeof state<SavesState>>;
    checked: ReturnType<typeof state<boolean>>;
  };
}

describe('banner hint', () => {
  it('reads a count above 0 from the settings record, else 0', () => {
    expect(bannerRowsOf(DEFAULT_SETTINGS)).toBe(0);
    const at = (bannerRows: unknown) =>
      bannerRowsOf({ ...DEFAULT_SETTINGS, saving: { bundle: true, bannerRows } as never });
    expect(at(2)).toBe(2);
    expect(at(-1)).toBe(0);
    expect(at('2')).toBe(0);
  });

  it('the reader gave up only once it settled without a verified session', () => {
    const verified = { status: 'PINNED', pin: { status: 'VERIFIED' } } as ReaderState;
    expect(readerGaveUp({ status: 'OPENING' })).toBe(false);
    expect(readerGaveUp({ status: 'PINNING' } as ReaderState)).toBe(false);
    expect(readerGaveUp(verified)).toBe(false);
    expect(readerGaveUp({ status: 'OFF' })).toBe(true);
    expect(readerGaveUp({ status: 'LOAD_FAILED' })).toBe(true);
    expect(readerGaveUp({ status: 'PINNED', pin: { status: 'UNKNOWN' } } as ReaderState)).toBe(
      true,
    );
  });

  it('counts the rows a reload lists again: open saves and other drives, never a "Saved" one', () => {
    const open = save({ state: 'PARTIAL' });
    const confirming = save({ sequenceId: `0x${'02'.repeat(32)}` as never });
    const saved = save({ sequenceId: `0x${'03'.repeat(32)}` as never, final: true });
    const s = saves({ status: 'READY', saves: [open, confirming, saved] });
    expect(lastingRows(s, () => 1)).toBe(3);
    // Not read yet, still reading, or its read failed: unknown.
    s.checked.set(false);
    expect(lastingRows(s, () => 0)).toBeUndefined();
    s.checked.set(true);
    s.state.set({ status: 'LOAD_FAILED' });
    expect(lastingRows(s, () => 0)).toBeUndefined();
    s.state.set({ status: 'IDLE' });
    expect(lastingRows(s, () => 0)).toBe(0);
  });

  it("writes this tab's own count when it changes, never a change of the stored hint back", async () => {
    const scope = createScope();
    const rows = state<number | undefined>(undefined);
    const stored = state(0);
    const write = vi.fn((n: number) => stored.set(n));
    followBannerHint(
      scope,
      computed(() => rows.get()),
      computed(() => stored.get()),
      write,
    );
    await tick();
    // Not read yet: nothing. Then 0 against an absent hint (never saved): nothing.
    rows.set(0);
    await tick();
    expect(write).not.toHaveBeenCalled();
    rows.set(2);
    await tick();
    expect(write).toHaveBeenLastCalledWith(2);
    // Another tab writes 1: this tab's count is still 2, and it writes nothing back.
    stored.set(1);
    await tick();
    expect(write).toHaveBeenCalledTimes(1);
    rows.set(0);
    await tick();
    expect(write).toHaveBeenLastCalledWith(0);
    expect(write).toHaveBeenCalledTimes(2);
    scope.dispose();
  });
});
