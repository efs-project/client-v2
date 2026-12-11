import { describe, expect, it, vi } from 'vitest';
import en from '../../ui/messages/en.json' with { type: 'json' };

// word-fold.ts keeps the on-demand load's state in its module: each test takes a fresh copy.
const fresh = async () => {
  vi.resetModules();
  return import('./word-fold.ts');
};

/** The SDK's fault for a fold not loaded yet: MISUSE, its code in details (never the message). */
const notLoaded = () =>
  Object.assign(new Error('some words'), {
    name: 'EfsFault',
    code: 'MISUSE',
    details: { code: 'FOLD_NOT_LOADED' },
  });

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('the fold, loaded on demand (one helper for every synchronous fold)', () => {
  it('knows "not loaded" by its code, thrown (parseLink, foldWord) or returned (namedKeyForm)', async () => {
    const { isFoldNotLoaded } = await fresh();
    expect(isFoldNotLoaded(notLoaded())).toBe(true);
    expect(isFoldNotLoaded({ ok: false, code: 'FOLD_NOT_LOADED' })).toBe(true);
    // The message alone, another code, or a plain answer: not it.
    expect(isFoldNotLoaded(new Error('FOLD_NOT_LOADED'))).toBe(false);
    expect(
      isFoldNotLoaded(Object.assign(new Error('x'), { name: 'EfsFault', details: { code: 'X' } })),
    ).toBe(false);
    expect(isFoldNotLoaded({ ok: false, code: 'OTHER' })).toBe(false);
    expect(isFoldNotLoaded({ ok: true })).toBe(false);
    expect(isFoldNotLoaded(undefined)).toBe(false);
  });

  it('foldNow: an answer at once needs no load; "not loaded" starts it once and says loading', async () => {
    const { foldNow } = await fresh();
    const load = vi.fn(async () => {});
    expect(foldNow(() => 'ascii', load)).toEqual({ status: 'ok', value: 'ascii' });
    await tick();
    expect(load).not.toHaveBeenCalled();
    let loaded = false;
    const parse = () => {
      if (!loaded) throw notLoaded();
      return 'école';
    };
    expect(foldNow(parse, load)).toEqual({ status: 'loading' });
    expect(foldNow(parse, load)).toEqual({ status: 'loading' });
    await tick();
    expect(load).toHaveBeenCalledTimes(1);
    loaded = true;
    expect(foldNow(parse, load)).toEqual({ status: 'ok', value: 'école' });
    // namedKeyForm's returned form, the same way.
    expect(foldNow(() => ({ ok: false, code: 'FOLD_NOT_LOADED' }), load).status).toBe('failed');
  });

  it('foldNow: a failed load stays failed (never a loop); any other throw is the caller’s', async () => {
    const { foldNow } = await fresh();
    const load = vi.fn(async () => {
      throw new Error('chunk failed');
    });
    const parse = () => {
      throw notLoaded();
    };
    expect(foldNow(parse, load)).toEqual({ status: 'loading' });
    await tick();
    await tick();
    expect(foldNow(parse, load)).toEqual({ status: 'failed' });
    expect(load).toHaveBeenCalledTimes(1);
    expect(() =>
      foldNow(() => {
        throw new TypeError('a bug');
      }, load),
    ).toThrow('a bug');
  });

  it('withFold: loads, then calls again; a failed load is FOLD_UNAVAILABLE', async () => {
    const { withFold, FOLD_UNAVAILABLE } = await fresh();
    let loaded = false;
    const load = vi.fn(async () => {
      loaded = true;
    });
    const fold = () => {
      if (!loaded) throw notLoaded();
      return 'strasse';
    };
    expect(await withFold(fold, load)).toEqual({ ok: true, value: 'strasse' });
    expect(load).toHaveBeenCalledTimes(1);
    // Already loaded: no second load.
    expect(await withFold(fold, load)).toEqual({ ok: true, value: 'strasse' });
    expect(load).toHaveBeenCalledTimes(1);
    const broken = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(await withFold(() => ({ ok: false, code: 'FOLD_NOT_LOADED' }), broken)).toEqual({
      ok: false,
      reason: FOLD_UNAVAILABLE,
    });
    expect(FOLD_UNAVAILABLE.code).toBe('FOLD_UNAVAILABLE');
  });
});

describe('"saved as" (one place, pack note item 7)', () => {
  it('says what the path becomes only when the fold changed what was typed', async () => {
    const { savedAs, foldTyped } = await fresh();
    expect(savedAs(['École', 'Notes'], ['école', 'notes'])).toEqual(['école', 'notes']);
    expect(savedAs(['école', 'notes'], ['école', 'notes'])).toBeUndefined();
    // foldTyped is the SDK's foldWord per word; a word it refuses stays as typed (for the grammar).
    const fold = (w: string) =>
      w === 'bad'
        ? { ok: false as const, rule: 'x' }
        : { ok: true as const, word: w.toLowerCase() };
    expect(foldTyped(['Straße', 'bad'], fold as never)).toEqual(['straße', 'bad']);
  });

  it('is one line, in the tag picker words', async () => {
    const { savedAsLine, foldUnavailableLine } = await fresh();
    const t = ((id: string) => id) as never;
    const line = savedAsLine(t, ['école']);
    expect(line.strings.join('')).toContain('efs-tag-folded');
    expect(en['files.tag.savedAs']).toBe('Saved as {$path}');
    expect(foldUnavailableLine(t).values).toEqual(['files.fold.unavailableTyped']);
  });
});

describe('the SDK fold itself, through the helper', () => {
  it('an ASCII word needs no load; a non-ASCII one folds once loaded ("École" is "école")', async () => {
    const { withFold } = await fresh();
    const { foldWord } = await import('@efs/sdk/links');
    expect(foldWord('Notes')).toEqual({ ok: true, word: 'notes' });
    expect(await withFold(() => foldWord('École'))).toEqual({
      ok: true,
      value: { ok: true, word: 'école' },
    });
    expect(await withFold(() => foldWord('Straße'))).toEqual({
      ok: true,
      value: { ok: true, word: 'strasse' },
    });
  });
});
