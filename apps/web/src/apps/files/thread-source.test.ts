import { describe, expect, it } from 'vitest';
import { commentThread, loadThreadNaming } from './thread-source.ts';

describe('a poll thread name', () => {
  it("is the place's words, then talk, then the poll's name folded by the SDK", async () => {
    const naming = await loadThreadNaming();
    const place = { kind: 'path' as const, words: ['humanode'] };
    expect(commentThread(naming, place, 'view.poll.json')).toEqual({
      status: 'ok',
      words: ['humanode', 'talk', 'view'],
      shown: 'talk/view',
    });
    // The SDK folds (the interim ASCII rule lowercases): the client never does.
    expect(commentThread(naming, place, 'Lunch.poll.json')).toMatchObject({
      words: ['humanode', 'talk', 'lunch'],
      shown: 'talk/lunch',
    });
  });

  it("a name the chain's word grammar refuses has no thread, and says the rule", async () => {
    const naming = await loadThreadNaming();
    // A word may not start with '-' (checkWord, code 9).
    const r = commentThread(naming, { kind: 'path', words: ['humanode'] }, '-lead.poll.json');
    expect(r.status).toBe('refused');
    expect(r.status === 'refused' && r.rule.length > 0).toBe(true);
  });

  it('only a shared path has a thread (a folder or an address has no words)', async () => {
    const naming = await loadThreadNaming();
    const folder = { kind: 'folder' as const, directory: `0x${'1'.repeat(64)}` as never };
    expect(commentThread(naming, folder, 'view.poll.json')).toEqual({ status: 'none' });
  });
});
