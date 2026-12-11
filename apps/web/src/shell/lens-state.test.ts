import { describe, expect, it } from 'vitest';
import {
  ADDRESS_INPUT,
  addTo,
  controlNames,
  lensCap,
  moveTo,
  removeFrom,
  sameList,
  viewSource,
} from './lens-state.ts';

const p = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;

describe('viewSource: link > yours > site > deployment', () => {
  it('a link that carries a Lens wins over everything, for that link', () => {
    expect(viewSource({ link: [p(1)], mine: [p(2)], site: [p(3)] })).toBe('link');
  });
  it("the person's own list wins over the site's, an empty one too", () => {
    expect(viewSource({ mine: [p(2)], site: [p(3)] })).toBe('yours');
    expect(viewSource({ mine: [], site: [p(3)] })).toBe('yours');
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

describe('the control names', () => {
  it('you first while connected, then the list without you, the rest as a count', () => {
    expect(controlNames([p(1), p(2), p(3)], undefined)).toEqual({
      you: false,
      named: [p(1), p(2)],
      more: 1,
    });
    expect(controlNames([p(1), p(2), p(3)], p(2))).toEqual({ you: true, named: [p(1)], more: 1 });
    expect(controlNames([], undefined)).toEqual({ you: false, named: [], more: 0 });
  });
});

describe('the add field', () => {
  it('takes an address: 0x and 40 hex', () => {
    expect(ADDRESS_INPUT.test(`0x${'aB'.repeat(20)}`)).toBe(true);
    expect(ADDRESS_INPUT.test(`0x${'a'.repeat(39)}`)).toBe(false);
    expect(ADDRESS_INPUT.test('vitalik.eth')).toBe(false);
  });
});
