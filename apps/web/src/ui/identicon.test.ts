import { describe, expect, it } from 'vitest';
import { identicon, SIZE } from './identicon.ts';

// Fixed vectors: a change to the algorithm changes every person's picture, so it must be deliberate.
const HAL = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const SATOSHI = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';

describe('identicon', () => {
  it('draws the fixed vectors', () => {
    expect({ ...identicon(HAL), cells: identicon(HAL).cells.join('') }).toEqual({
      color: 'hsl(34, 84.3%, 63.91%)',
      background: 'hsl(37, 94.33%, 44.13%)',
      spot: 'hsl(174, 89.56%, 35.56%)',
      cells: '2001100210111101201001020121121020200202011001100112211010100101',
    });
    expect({ ...identicon(SATOSHI), cells: identicon(SATOSHI).cells.join('') }).toEqual({
      color: 'hsl(51, 81.86%, 38.92%)',
      background: 'hsl(145, 94.72%, 57.66%)',
      spot: 'hsl(24, 90.93%, 69.55%)',
      cells: '0110011011111111011221101110011112111121011111101010010110111101',
    });
  });

  it('is the same for any case of the address, and differs between addresses', () => {
    expect(identicon(HAL.toUpperCase().replace('0X', '0x'))).toEqual(identicon(HAL.toLowerCase()));
    expect(identicon(HAL)).not.toEqual(identicon(SATOSHI));
  });

  it('is 8×8 and mirrored', () => {
    const { cells } = identicon(HAL);
    expect(cells).toHaveLength(SIZE * SIZE);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++)
        expect(cells[y * SIZE + x]).toBe(cells[y * SIZE + SIZE - 1 - x]);
    }
  });
});
