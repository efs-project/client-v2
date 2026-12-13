import type { FolderRow } from '@efs/sdk/files';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createScope } from '../../platform/scope.ts';
import { POLL_TYPE } from './data-types.ts';
import { createPlaceServicesHub, servicesKey } from './place-services.ts';
import { PollCounts, type RowAsk } from './poll-counts.ts';

const row = {
  kind: 'file',
  name: 'wiki.poll.json',
  author: '0xa',
  target: { kind: 'file', subject: '0xpoll' },
} as unknown as FolderRow;
const entry = { row, type: POLL_TYPE };

// PollCounts listens for the page coming back (no DOM in these tests).
const events = { addEventListener: () => {}, visibilityState: 'visible' };
vi.stubGlobal('window', events);
vi.stubGlobal('document', events);
afterEach(() => vi.clearAllMocks());

describe('place services, shared by the rows and the Selected item', () => {
  it('one object per place and service; the two most recent places kept', () => {
    const scope = createScope();
    const hub = createPlaceServicesHub(scope);
    const a = servicesKey('a', '0xr', true);
    const b = servicesKey('b', '0xr', true);
    const made: string[] = [];
    const make = (name: string) => () => {
      made.push(name);
      return {};
    };
    const first = hub.at(a).service('x', make('a'));
    expect(hub.at(a).service('x', make('again'))).toBe(first);
    hub.at(b).service('x', make('b'));
    // a is still kept beside b; a third place drops the oldest (b, since a was asked last).
    hub.at(a);
    hub.at(servicesKey('c', '0xr', true));
    expect(hub.at(a).service('x', make('lost'))).toBe(first);
    expect(made).toEqual(['a', 'b']);
    scope.dispose();
  });

  it("a poll's title is its question from the place's shared read; held, never its name first", () => {
    const scope = createScope();
    const services = createPlaceServicesHub(scope).at(servicesKey('p', undefined, true));
    // Nothing lists it: its name.
    expect(POLL_TYPE.title(entry, {})).toEqual({
      status: 'ready',
      text: 'wiki.poll.json',
      kind: 'name',
    });
    // Listed, not yet opened: held.
    expect(POLL_TYPE.title(entry, { services })).toEqual({ status: 'pending' });
    const counts = services.service<PollCounts>('poll-counts', () => {
      throw new Error('made by the title already');
    });
    counts.note('0xpoll', 'Which page should greet visitors?');
    expect(POLL_TYPE.title(entry, { services })).toEqual({
      status: 'ready',
      text: 'Which page should greet visitors?',
      kind: 'text',
    });
    // Can't be opened: its name.
    counts.note('0xpoll', null);
    expect(POLL_TYPE.title(entry, { services })).toEqual({
      status: 'ready',
      text: 'wiki.poll.json',
      kind: 'name',
    });
    scope.dispose();
  });

  it("what the panel read of a poll is its row's too: one read, shared", () => {
    const scope = createScope();
    const counts = new PollCounts(scope);
    const ask = {
      efs: {},
      file: { kind: 'file', subject: '0xpoll' },
      lens: undefined,
      voter: undefined,
      networks: [],
    } as unknown as RowAsk;
    const read = counts.read(ask);
    // No read of its own goes out (the scope is gone before the batch would start).
    scope.dispose();
    expect(read.get()).toEqual({ phase: 'reading' });
    const poll = { poll: { question: 'Which?' } } as never;
    const result = { status: 'PRESENT' } as never;
    counts.offer('0xpoll', poll, result);
    expect(read.get()).toEqual({ phase: 'counted', poll, result });
    expect(counts.questionOf('0xpoll')).toBe('Which?');
  });
});
