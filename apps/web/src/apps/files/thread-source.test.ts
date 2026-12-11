import { describe, expect, it } from 'vitest';
import en from '../../ui/messages/en.json' with { type: 'json' };
import { commentThread, loadThreadNaming } from './thread-source.ts';
import { noThread } from './thread-view.ts';

const t = ((id: string) => id) as never;

describe('which polls have a thread', () => {
  it("a poll at a shared place: the place's words, then talk, then the stem folded by the SDK", async () => {
    const naming = await loadThreadNaming();
    const place = { kind: 'path' as const, words: ['humanode'] };
    expect(commentThread(naming, place, 'view.poll.json')).toEqual({
      status: 'ok',
      words: ['humanode', 'talk', 'view'],
      shown: 'humanode/talk/view',
    });
    // The SDK folds (the interim ASCII rule lowercases): the client never does.
    expect(commentThread(naming, place, 'Lunch.poll.json')).toMatchObject({
      words: ['humanode', 'talk', 'lunch'],
      shown: 'humanode/talk/lunch',
    });
  });

  it('a poll in a home or a created folder: no thread, and one plain line says so', async () => {
    const naming = await loadThreadNaming();
    const home = { kind: 'home' as const, address: `0x${'2'.repeat(40)}` as never };
    const folder = { kind: 'folder' as const, directory: `0x${'1'.repeat(64)}` as never };
    for (const place of [home, folder]) {
      const r = commentThread(naming, place, 'view.poll.json');
      expect(r).toEqual({ status: 'personal' });
      if (r.status !== 'personal') throw new Error('not personal');
      expect(noThread(r, t).values).toEqual(['files.thread.personal']);
    }
    expect(en['files.thread.personal']).toBe(
      "Discussion isn't available for polls in a personal folder yet.",
    );
  });

  it("a stem that doesn't fold to a valid word: checkWord's rule, as the SDK words it", async () => {
    const naming = await loadThreadNaming();
    // A word may not start with '-' (checkWord).
    const r = commentThread(naming, { kind: 'path', words: ['humanode'] }, '-lead.poll.json');
    expect(r.status).toBe('refused');
    if (r.status !== 'refused') throw new Error('not refused');
    const folded = naming.foldWord('-lead');
    const sdk = folded.ok ? naming.checkWord(folded.word) : folded;
    expect(sdk.ok).toBe(false);
    expect(r.rule).toBe(sdk.ok ? '' : sdk.rule);
    // Shown as data (translate="no"), after the plain line.
    const view = noThread(r, t);
    expect(view.values).toEqual(['files.thread.nameRefused', r.rule]);
    expect(view.strings.join('')).toContain('translate="no"');
  });
});
