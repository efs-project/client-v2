import type { Efs } from '@efs/sdk';
import type { FolderRow, ParentRef } from '@efs/sdk/files';
import { describe, expect, it } from 'vitest';
import en from '../../ui/messages/en.json' with { type: 'json' };
import { settingLens } from './folder-model.ts';
import {
  type FrontPageInput,
  frontPage,
  holdLastPage,
  type PageRead,
  pageToRead,
  placeWinner,
} from './front-page.ts';
import { nextOutcome, type PollWinner } from './poll-model.ts';
import { WIKI_POLL } from './polls.ts';
import { VIEW_POLL } from './view-model.ts';

const HERE = 'path:humanode';
const WIN: PollWinner = {
  target: '0xaa',
  label: 'Welcome',
  question: 'Which page greets visitors?',
};
const blocks = [{ kind: 'paragraph', text: 'Hello' }] as never;
const shownPage: PageRead = { target: '0xaa', phase: 'shown', blocks, truncated: false };

const input = (over: Partial<FrontPageInput> = {}): FrontPageInput => ({
  place: HERE,
  poll: true,
  outcome: { place: HERE, outcome: { phase: 'won', winner: WIN } },
  plain: false,
  page: shownPage,
  ...over,
});

describe('frontPage: the winner replaces the README', () => {
  it('the poll’s winner, read as text, is shown in the README’s place', () => {
    expect(frontPage(input())).toEqual({
      show: 'page',
      winner: WIN,
      blocks,
      truncated: false,
    });
    expect(pageToRead(input())).toEqual(WIN);
  });

  it('waits for the poll, and for the winner’s own page (never an earlier winner’s read)', () => {
    expect(frontPage(input({ outcome: undefined }))).toEqual({ show: 'waiting' });
    expect(frontPage(input({ page: undefined }))).toEqual({ show: 'waiting' });
    expect(frontPage(input({ page: { target: '0xaa', phase: 'reading' } }))).toEqual({
      show: 'waiting',
    });
    expect(frontPage(input({ page: { ...shownPage, target: '0xbb' } }))).toEqual({
      show: 'waiting',
    });
  });

  it('no front-page poll at the place: the README, with no line', () => {
    expect(frontPage(input({ poll: false }))).toEqual({ show: 'readme' });
    expect(pageToRead(input({ poll: false }))).toBeUndefined();
  });
});

describe('frontPage: every failure shows the README, says so, and never a fallback winner', () => {
  it('a winner that stands for no page (a text-only choice): the README, no line, as with no poll', () => {
    const none = input({
      outcome: {
        place: HERE,
        outcome: { phase: 'no-change', label: 'Keep the README', question: 'Which page?' },
      },
    });
    expect(frontPage(none)).toEqual({ show: 'readme' });
    expect(pageToRead(none)).toBeUndefined();
    expect(placeWinner(none.outcome, HERE)).toBeUndefined();
  });

  it('a poll that is invalid, unreadable or counted elsewhere: the README and the line', () => {
    const failed = input({ outcome: { place: HERE, outcome: { phase: 'failed' } } });
    expect(frontPage(failed)).toEqual({ show: 'readme', why: 'poll-unreadable' });
    expect(pageToRead(failed)).toBeUndefined();
    expect(en['files.wiki.front.pollUnreadable']).toBe(
      "This folder's front-page poll couldn't be read, so its README is shown.",
    );
  });

  it('another place’s outcome (a parent’s, the last folder’s) is never this place’s winner', () => {
    const parent = input({ outcome: { place: 'path:', outcome: { phase: 'won', winner: WIN } } });
    expect(frontPage(parent)).toEqual({ show: 'waiting' });
    expect(pageToRead(parent)).toBeUndefined();
  });

  it('an outcome with no poll entry at the place (its row gone) is not used', () => {
    expect(frontPage(input({ poll: false }))).toEqual({ show: 'readme' });
  });

  it('a winning page that can’t be shown: the README, naming the choice', () => {
    expect(frontPage(input({ page: { target: '0xaa', phase: 'not-shown' } }))).toEqual({
      show: 'readme',
      why: 'page-unreadable',
      winner: WIN,
    });
  });
});

describe('frontPage: Plain view', () => {
  it('shows the README and says why, and reads no page', () => {
    expect(frontPage(input({ plain: true }))).toEqual({ show: 'readme', why: 'plain' });
    expect(pageToRead(input({ plain: true }))).toBeUndefined();
  });
});

describe('a successful read, then a failing re-read: the winner stays, said (PM 2026-12-10)', () => {
  const poll = { poll: { question: WIN.question } } as never;
  const read = {
    phase: 'shown',
    poll,
    result: { status: 'PRESENT', winner: { index: 0, target: WIN.target, label: WIN.label } },
  } as never;
  const failing = { phase: 'unavailable', status: 'UNKNOWN' } as const;
  const retry = () => {};
  /** The outcome a setting poll hands on after its first read, then after a failing re-read. */
  const afterFailingReread = () => {
    const first = nextOutcome(undefined, read, retry);
    const again = nextOutcome(first.outcome, failing, retry);
    expect(first.kept).toBe(false);
    expect(again.kept).toBe(true);
    return again.outcome;
  };

  it('the front page: the chosen page is still shown, and the line says it couldn’t refresh', () => {
    const outcome = afterFailingReread();
    const front = frontPage(input({ outcome: outcome && { place: HERE, outcome } }));
    expect(front).toEqual({
      show: 'page',
      winner: WIN,
      blocks,
      truncated: false,
      stale: { retry },
    });
    // Its page is not read again: the same winner, the same read.
    expect(pageToRead(input({ outcome: outcome && { place: HERE, outcome } }))).toEqual(WIN);
    expect(en['files.wiki.front.stale']).toMatch(/couldn't be refreshed.*chain last told us/);
  });

  it('the look: its winner still applies (the theme stays), and the line says it couldn’t refresh', () => {
    const outcome = afterFailingReread();
    const look = outcome && { place: HERE, outcome };
    expect(placeWinner(look, HERE)).toEqual(WIN);
    expect(look?.outcome.phase === 'won' && look.outcome.stale?.retry).toBe(retry);
    expect(en['files.view.stale']).toMatch(/couldn't be refreshed.*chain last told us/);
  });

  it('with no successful read first, each shows its default and says the poll couldn’t be read', () => {
    const outcome = nextOutcome(undefined, failing, retry).outcome;
    const at = outcome && { place: HERE, outcome };
    expect(frontPage(input({ outcome: at }))).toEqual({ show: 'readme', why: 'poll-unreadable' });
    expect(placeWinner(at, HERE)).toBeUndefined();
  });

  it('a new winner: the page shown stays while its page is read, then it replaces it', () => {
    const shown = frontPage(input());
    const next = { ...WIN, target: '0xbb', label: 'Guide' };
    const reading = frontPage(
      input({
        outcome: { place: HERE, outcome: { phase: 'won', winner: next } },
        page: { target: '0xbb', phase: 'reading' },
      }),
    );
    expect(reading).toEqual({ show: 'waiting' });
    expect(holdLastPage(reading, shown)).toBe(shown);
    const read = frontPage(
      input({
        outcome: { place: HERE, outcome: { phase: 'won', winner: next } },
        page: { ...shownPage, target: '0xbb' },
      }),
    );
    expect(holdLastPage(read, shown)).toBe(read);
    // A failure or Plain view is said at once; nothing held at a first read.
    expect(holdLastPage({ show: 'readme', why: 'plain' }, shown)).toEqual({
      show: 'readme',
      why: 'plain',
    });
    expect(holdLastPage(reading, undefined)).toEqual({ show: 'waiting' });
  });
});

describe('the Lens rule: the look’s, for the front page too (settingLens)', () => {
  const efs = {
    lens: {
      default: 'site-default-list',
      from: (principals: readonly string[]) => ({ from: principals }),
      place: (o: unknown) => ({ place: o }),
    },
  } as unknown as Efs;
  const row = (name: string, author: string) =>
    ({ name, kind: 'file', author, target: { kind: 'file', subject: `0x${name}` } }) as never;
  const rows: FolderRow[] = [row(VIEW_POLL, '0xlook'), row(WIKI_POLL, '0xfront')];

  it('at a shared path: only the author whose front-page entry the place shows', () => {
    const path: ParentRef = { kind: 'path', words: ['humanode'] };
    expect(settingLens(efs, path, rows, '0xreader', 'front-page')).toEqual({ from: ['0xfront'] });
    expect(settingLens(efs, path, rows, '0xreader', 'look')).toEqual({ from: ['0xlook'] });
  });

  it('in a folder: the place Lens (the reader, the owner, then the site’s default list)', () => {
    const folder = { kind: 'folder', directory: '0xd', owner: '0xowner' } as never;
    expect(settingLens(efs, folder, rows, '0xreader', 'front-page')).toEqual({
      place: { reader: '0xreader', owner: '0xowner', base: 'site-default-list' },
    });
  });

  it('no entry for the setting: the place Lens, never another setting’s author', () => {
    const path: ParentRef = { kind: 'path', words: ['humanode'] };
    expect(settingLens(efs, path, [row(VIEW_POLL, '0xlook')], undefined, 'front-page')).toEqual({
      place: { base: 'site-default-list' },
    });
  });
});
