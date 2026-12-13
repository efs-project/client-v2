import { describe, expect, it } from 'vitest';
import {
  ADDRESS_INPUT,
  addTo,
  chipNames,
  insertAt,
  lensCap,
  moveTo,
  namesThatFit,
  ownList,
  removeFrom,
  sameList,
  shownIndexes,
  shownNumber,
  viewSource,
} from './lens-state.ts';

const p = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;

describe('viewSource: link > yours > site > deployment', () => {
  it('a link that carries a Lens wins over everything, for that link', () => {
    expect(viewSource({ link: [p(1)], mine: [p(2)], site: [p(3)] })).toBe('link');
  });
  it("the person's own list wins over the site's; an empty one (everyone, unreadable yet) is no choice", () => {
    expect(viewSource({ mine: [p(2)], site: [p(3)] })).toBe('yours');
    expect(viewSource({ mine: [], site: [p(3)] })).toBe('site');
    expect(ownList([])).toBeUndefined();
    expect(ownList([p(1)])).toEqual([p(1)]);
  });
  it("the site's list, else the deployment's own", () => {
    expect(viewSource({ site: [p(3)] })).toBe('site');
    expect(viewSource({ site: [] })).toBe('deployment');
    expect(viewSource({})).toBe('deployment');
  });
});

describe('the cap', () => {
  it('is what a view reads less the two every place adds (you, its owner)', () => {
    expect(lensCap(64)).toBe(62);
    expect(lensCap(1)).toBe(0);
  });
  it('refuses an account past it, and a duplicate before that', () => {
    const full = [p(1), p(2)];
    expect(addTo(full, p(3), 2)).toEqual({ status: 'FULL', cap: 2 });
    expect(addTo(full, p(1).toUpperCase().replace('0X', '0x'), 2)).toEqual({
      status: 'DUPLICATE',
    });
    expect(addTo([p(1)], p(2).toUpperCase().replace('0X', '0x'), 2)).toEqual({
      status: 'OK',
      list: [p(1), p(2)],
    });
  });
});

describe('editing the order', () => {
  const list = [p(1), p(2), p(3)];
  it('moves one entry, keeping the others in order, clamped to the ends', () => {
    expect(moveTo(list, 2, 0)).toEqual([p(3), p(1), p(2)]);
    expect(moveTo(list, 0, 1)).toEqual([p(2), p(1), p(3)]);
    expect(moveTo(list, 0, 9)).toEqual([p(2), p(3), p(1)]);
    expect(moveTo(list, 5, 0)).toEqual(list);
    expect(list).toEqual([p(1), p(2), p(3)]);
  });
  it('removes by principal, case aside', () => {
    expect(removeFrom(list, p(2).toUpperCase().replace('0X', '0x'))).toEqual([p(1), p(3)]);
  });
  it('compares lists by order, case aside', () => {
    expect(
      sameList(
        list,
        list.map((x) => x.toUpperCase().replace('0X', '0x')),
      ),
    ).toBe(true);
    expect(sameList(list, [p(2), p(1), p(3)])).toBe(false);
  });
});

describe('the chip names', () => {
  it('connected, "you" first, then the list without you; else the list, in order', () => {
    expect(chipNames([p(1), p(2), p(3)], undefined)).toEqual({
      you: false,
      names: [p(1), p(2), p(3)],
    });
    expect(chipNames([p(1), p(2), p(3)], p(2))).toEqual({ you: true, names: [p(1), p(3)] });
    expect(chipNames([p(1)], p(9))).toEqual({ you: true, names: [p(1)] });
    expect(chipNames([], undefined)).toEqual({ you: false, names: [] });
  });
  it('names first, as many as fit, then "+N"; always the first, none for no names', () => {
    const fit = (count: number, room: number) =>
      namesThatFit({ count, room, name: () => 100, gap: 10, more: () => 30 });
    // 100 + 30 = 130: one name and "+2" fit 150; two names and "+1" need 100 + 10 + 100 + 30 = 240.
    expect(fit(3, 150)).toBe(1);
    expect(fit(3, 250)).toBe(2);
    expect(fit(3, 240)).toBe(2);
    expect(fit(3, 239)).toBe(1);
    // All three need no count: 320.
    expect(fit(3, 320)).toBe(3);
    expect(fit(3, 319)).toBe(2);
    // Too narrow even for one: the first, cut.
    expect(fit(3, 20)).toBe(1);
    expect(fit(0, 500)).toBe(0);
  });
});

describe('the add field', () => {
  it('takes an address: 0x and 40 hex', () => {
    expect(ADDRESS_INPUT.test(`0x${'aB'.repeat(20)}`)).toBe(true);
    expect(ADDRESS_INPUT.test(`0x${'a'.repeat(39)}`)).toBe(false);
    expect(ADDRESS_INPUT.test('vitalik.eth')).toBe(false);
  });
});

describe('insertAt: Undo puts a removed account back where it was', () => {
  it('at its old place, clamped, refusing a duplicate or a full list as addTo does', () => {
    expect(insertAt(['0xa', '0xc'], '0xB', 1, 64)).toEqual({
      status: 'OK',
      list: ['0xa', '0xb', '0xc'],
    });
    expect(insertAt(['0xa'], '0xb', 0, 64)).toEqual({ status: 'OK', list: ['0xb', '0xa'] });
    expect(insertAt(['0xa'], '0xb', 9, 64)).toEqual({ status: 'OK', list: ['0xa', '0xb'] });
    expect(insertAt(['0xa', '0xb'], '0xB', 0, 64)).toEqual({ status: 'DUPLICATE' });
    expect(insertAt(['0xa'], '0xb', 0, 1)).toEqual({ status: 'FULL', cap: 1 });
  });
  it('remove then insertAt at the removed index gives the same list back', () => {
    const list = ['0x1', '0x2', '0x3', '0x4'];
    for (const [at, p] of list.entries())
      expect(insertAt(removeFrom(list, p), p, at, 64)).toEqual({ status: 'OK', list });
  });
});

describe('shownIndexes and shownNumber: the editor shows the saved list after its fixed rows', () => {
  it('leaves out the connected account (its You row stands for it) and keeps every other index', () => {
    expect(shownIndexes(['0xa', '0xyou', '0xb'], '0xyou')).toEqual([0, 2]);
    expect(shownIndexes(['0xa', '0xb'], '0xyou')).toEqual([0, 1]);
    expect(shownIndexes(['0xa', '0xyou'], undefined)).toEqual([0, 1]);
  });
  it('numbers them after You (1) and the owner (2) while connected, after the owner (1) signed out', () => {
    expect(shownNumber(0, true)).toBe(3);
    expect(shownNumber(0, false)).toBe(2);
    expect(shownNumber(4, true)).toBe(7);
  });
});
