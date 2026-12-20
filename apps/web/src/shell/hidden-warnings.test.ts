// Settings → Data → "Hidden warnings" (client issue 188): what it is before any read, what one
// read is for, the read itself (the connected account only, never a guess), when the section is
// drawn (quiet: only with something to show), and the list read after "Turn back on".
import type { Hex } from '@efs/sdk';
import type { DiscardAdvisory } from '@efs/sdk/actions';
import { describe, expect, it } from 'vitest';
import {
  afterRestore,
  type HiddenView,
  hiddenBefore,
  hiddenDrawn,
  hiddenKey,
  readHidden,
  restoreEnd,
} from './hidden-warnings.ts';

const ME = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const advisory = (risk: DiscardAdvisory['risk']): DiscardAdvisory => ({
  kind: 'efs.discardAdvisory',
  lock: 'efs:31337:0x01:0x02:0x03',
  risk,
  active: [],
  id: `0x${'0'.repeat(64)}`,
  attempts: [],
});

describe('hidden warnings in Settings', () => {
  it('nothing to read for a guest, the wrong network or a shared gateway; unreadable when connected with no session', () => {
    expect(hiddenBefore({ status: 'NO_WALLET' }, false)).toEqual({ kind: 'none' });
    expect(hiddenBefore({ status: 'WRONG_CHAIN', wanted: 1, actual: 2 }, true)).toEqual({
      kind: 'none',
    });
    expect(hiddenBefore({ status: 'SHARED_GATEWAY' }, false)).toEqual({ kind: 'none' });
    expect(hiddenBefore({ status: 'NO_SESSION' }, false)).toEqual({ kind: 'none' });
    expect(hiddenBefore({ status: 'NO_SESSION' }, true)).toEqual({ kind: 'unavailable' });
    expect(hiddenBefore({ status: 'READY', account: ME }, true)).toBeUndefined();
  });

  it('one read per connected account and network: the same account in another case is no change', () => {
    const ready = { status: 'READY', account: ME } as const;
    expect(hiddenKey(ready, 'local')).toBe(
      hiddenKey({ ...ready, account: ME.toLowerCase() }, 'local'),
    );
    expect(hiddenKey(ready, 'local')).not.toBe(hiddenKey(ready, 'sepolia'));
    expect(hiddenKey({ status: 'NO_WALLET' }, 'local')).toBeUndefined();
  });

  it("reads the writer's advisory for its account; no writer or an unreadable journal is unavailable", async () => {
    const a = advisory('NONE');
    expect(await readHidden({ discardAdvisory: async () => a }, ME)).toEqual({
      kind: 'ready',
      account: ME,
      advisory: a,
    });
    expect(await readHidden(undefined, ME)).toEqual({ kind: 'unavailable' });
    expect(await readHidden({ discardAdvisory: async () => advisory('UNREAD') }, ME)).toEqual({
      kind: 'unavailable',
    });
    expect(
      await readHidden(
        {
          discardAdvisory: async () => {
            throw new Error('x');
          },
        },
        ME,
      ),
    ).toEqual({ kind: 'unavailable' });
  });
});

const PLAN = `0x${'ab'.repeat(32)}` as Hex;
const withHidden = (): DiscardAdvisory => ({
  ...advisory('UNKNOWN'),
  attempts: [
    {
      planId: PLAN,
      discardedAt: 1,
      stage: 'SUBMITTED',
      proves: null,
      collision: { state: 'UNKNOWN' },
      outcome: 'UNKNOWN',
      hidden: { at: 2 },
    },
  ],
});
const ready = (a: DiscardAdvisory): HiddenView => ({ kind: 'ready', account: ME, advisory: a });

describe('the section is drawn only with something to show', () => {
  it('nothing for a guest, the wrong network, a shared gateway, or while reading', () => {
    for (const status of ['NO_WALLET', 'SHARED_GATEWAY'] as const) {
      const view = hiddenBefore({ status }, false);
      expect(view && hiddenDrawn(view, false)).toBe(false);
    }
    const wrong = hiddenBefore({ status: 'WRONG_CHAIN', wanted: 1, actual: 2 }, true);
    expect(wrong && hiddenDrawn(wrong, false)).toBe(false);
    expect(hiddenDrawn({ kind: 'loading' }, false)).toBe(false);
  });

  it('nothing at a known zero; drawn with one hidden', () => {
    expect(hiddenDrawn(ready(advisory('NONE')), false)).toBe(false);
    expect(hiddenDrawn(ready(withHidden()), false)).toBe(true);
  });

  it('at zero after one was turned back on in this opening, it stays drawn', () => {
    expect(hiddenDrawn(ready(advisory('NONE')), true)).toBe(true);
  });

  it('unreadable for a connected account is drawn (never implied none)', () => {
    expect(hiddenDrawn({ kind: 'unavailable' }, false)).toBe(true);
  });
});

describe('the list after "Turn back on"', () => {
  it('done: the advisory read after it is the list', () => {
    const a = advisory('NONE');
    expect(afterRestore({ advisory: a }, PLAN, ME)).toEqual({ view: ready(a) });
  });

  it('done, but the read after it is UNREAD: unavailable, said as a failed refresh (never an empty list)', () => {
    expect(afterRestore({ advisory: advisory('UNREAD') }, PLAN, ME)).toEqual({
      view: { kind: 'unavailable' },
      said: { id: 'settings.data.hidden.relistFailed' },
    });
  });

  it('done, but the read after it threw (no advisory): unavailable, never the old list', () => {
    expect(afterRestore({}, PLAN, ME)).toEqual({
      view: { kind: 'unavailable' },
      said: { id: 'settings.data.hidden.relistFailed' },
    });
  });

  it('refused or busy: said about that warning, and the list stays', () => {
    expect(afterRestore({ said: 'settings.data.hidden.refused' }, PLAN, ME)).toEqual({
      said: { planId: PLAN, id: 'settings.data.hidden.refused' },
    });
    expect(afterRestore({ said: 'settings.data.hidden.busy' }, PLAN, ME)).toEqual({
      said: { planId: PLAN, id: 'settings.data.hidden.busy' },
    });
  });

  it('a failed refresh and a refused restore are worded differently', async () => {
    const en = (await import('../ui/messages/en.json', { with: { type: 'json' } })).default;
    expect(en['settings.data.hidden.relistFailed']).not.toBe(en['settings.data.hidden.refused']);
  });
});

describe('the end of "Turn back on" when the account or network changed meanwhile (restoreEnd)', () => {
  const PLAN2 = `0x${'c3'.repeat(32)}` as Hex;
  const relist = {
    view: { kind: 'unavailable' } as const,
    said: { id: 'settings.data.hidden.relistFailed' as const },
  };

  it('the same list: its view, its words and the focus; the saves listed again when it was done', () => {
    const a = advisory('NONE');
    expect(restoreEnd({ view: ready(a) }, true)).toEqual({
      view: ready(a),
      focus: true,
      refresh: true,
    });
    expect(restoreEnd(relist, true)).toEqual({ ...relist, focus: true, refresh: true });
    const busy = { said: { planId: PLAN, id: 'settings.data.hidden.busy' as const } };
    expect(restoreEnd(busy, true)).toEqual({ ...busy, focus: false, refresh: false });
  });

  it('another account or network now: no stale view, no stale words (the unscoped "can\'t be read again" above all), no focus; a done restore still lists the saves again', () => {
    expect(restoreEnd({ view: ready(advisory('NONE')) }, false)).toEqual({
      focus: false,
      refresh: true,
    });
    expect(restoreEnd(relist, false)).toEqual({ focus: false, refresh: true });
    for (const id of [
      'settings.data.hidden.busy',
      'settings.data.hidden.refused',
      'settings.data.hidden.failed',
    ] as const)
      expect(restoreEnd({ said: { planId: PLAN2, id } }, false)).toEqual({
        focus: false,
        refresh: false,
      });
  });
});
