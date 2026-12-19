import { describe, expect, it } from 'vitest';
import { callCounts, explanation, losses, type TranscriptShape } from './superset.ts';

const call = (to: string, data: string, block = '0xaa') => ({
  request: { method: 'eth_call', params: [{ to, data }, { blockHash: block }] },
});
const A = '0x00000000000000000000000000000000000000Aa';
const t = (
  calls: TranscriptShape['calls'],
  wallet: string[] = ['eth_requestAccounts', 'eth_sendTransaction'],
  marks: string[] = ['actAs #0'],
): TranscriptShape => ({
  calls,
  wallet: wallet.map((method) => ({ method })),
  marks: marks.map((label) => ({ label })),
});

describe('transcripts superset (Issue 190)', () => {
  it('counts eth_calls per contract and selector, whatever their arguments or block, batches included', () => {
    const counts = callCounts(
      t([
        call(A, '0x7959f257'),
        call(A, '0x4d9b1142' + '1'.repeat(64), '0xbb'),
        {
          request: [call(A, '0x4d9b1142' + '2'.repeat(64)).request, { method: 'eth_blockNumber' }],
        },
      ]),
    );
    expect([...counts]).toEqual([
      [`${A.toLowerCase()} 0x7959f257`, 1],
      [`${A.toLowerCase()} 0x4d9b1142`, 2],
    ]);
  });

  it('a re-record with fresh values and more reads loses nothing', () => {
    const before = t([call(A, '0x4d9b1142' + '1'.repeat(64))]);
    const after = t([call(A, '0x4d9b1142' + '9'.repeat(64), '0xcc'), call(A, '0x7959f257')]);
    expect(losses(before, after)).toEqual([]);
  });

  it('a dropped call is a loss (the wiki-filter case: 2 reads of a no-argument view, then none)', () => {
    const before = t([call(A, '0x7959f257'), call(A, '0x7959f257')]);
    expect(losses(before, t([]))).toEqual([
      { kind: 'call', to: A.toLowerCase(), selector: '0x7959f257', before: 2, after: 0 },
    ]);
  });

  it('one call fewer of a selector still made is a loss (the tags-same case: 10 reads, then 9)', () => {
    const ten = Array.from({ length: 10 }, (_, i) => call(A, `0x4d9b1142${i}`));
    expect(losses(t(ten), t(ten.slice(1)))).toEqual([
      { kind: 'call', to: A.toLowerCase(), selector: '0x4d9b1142', before: 10, after: 9 },
    ]);
  });

  it('a changed wallet sequence (one send more or fewer) or changed marks is a loss', () => {
    const before = t([]);
    expect(losses(before, t([], ['eth_requestAccounts']))).toEqual([
      {
        kind: 'wallet',
        before: ['eth_requestAccounts', 'eth_sendTransaction'],
        after: ['eth_requestAccounts'],
      },
    ]);
    expect(losses(before, t([], undefined, ['actAs #0', 'mine 1']))).toEqual([
      { kind: 'marks', before: ['actAs #0'], after: ['actAs #0', 'mine 1'] },
    ]);
  });

  it('a loss is explained only by an entry naming it, in its case, with a reason', () => {
    const [loss] = losses(t([call(A, '0x7959f257')]), t([]));
    if (!loss) throw new Error('expected a loss');
    const entry = {
      case: 'c',
      kind: 'call' as const,
      to: A,
      selector: '0x7959F257',
      reason: 'the view no longer reads it',
    };
    expect(explanation('c', loss, [entry])).toBe(entry);
    expect(explanation('other', loss, [entry])).toBeUndefined();
    expect(explanation('c', loss, [{ ...entry, reason: '  ' }])).toBeUndefined();
    expect(explanation('c', loss, [{ ...entry, selector: '0x88ee4687' }])).toBeUndefined();
    expect(explanation('c', loss, [{ case: 'c', kind: 'wallet', reason: 'x' }])).toBeUndefined();
  });
});
