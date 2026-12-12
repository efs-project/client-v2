// An account's generated picture until real avatars exist (James 2026-12-12: "their address
// generated icon"): the blockies pattern Ethereum wallets draw (MetaMask, Etherscan's older pages),
// so a person who knows their wallet's picture sees the same one here. An 8×8 grid, mirrored, in
// three colours, all from the lowercase address: the same address gives the same picture in every
// browser. Pure: no I/O, no randomness, no dependency; drawn as an inline SVG by person-element.ts.
//
// The algorithm is ethereum-blockies' (MIT): a 4-word xorshift seeded from the text's char codes;
// three HSL colours (fill, background, spots); then each row's left half, ceil(8/2) cells, each 0
// (background), 1 (fill) or 2 (spot), mirrored onto the right.

/** The picture: its three colours and 64 cells, row by row. */
export interface Identicon {
  readonly color: string;
  readonly background: string;
  readonly spot: string;
  /** 0 background, 1 colour, 2 spot; `SIZE` rows of `SIZE`. */
  readonly cells: readonly (0 | 1 | 2)[];
}

export const SIZE = 8;

/** The identicon for `seed` (an address; any case: it is lowercased). */
export function identicon(seed: string): Identicon {
  const state = [0, 0, 0, 0];
  const text = seed.toLowerCase();
  for (let i = 0; i < text.length; i++) {
    const k = i % 4;
    state[k] = ((state[k] as number) << 5) - (state[k] as number) + text.charCodeAt(i);
  }
  const rand = (): number => {
    const t = (state[0] as number) ^ ((state[0] as number) << 11);
    state[0] = state[1] as number;
    state[1] = state[2] as number;
    state[2] = state[3] as number;
    const s3 = state[3] as number;
    state[3] = s3 ^ (s3 >> 19) ^ t ^ (t >> 8);
    return (state[3] >>> 0) / ((1 << 31) >>> 0);
  };
  const hsl = (): string => {
    const h = Math.floor(rand() * 360);
    const s = rand() * 60 + 40;
    const l = (rand() + rand() + rand() + rand()) * 25;
    return `hsl(${h}, ${round(s)}%, ${round(l)}%)`;
  };
  const color = hsl();
  const background = hsl();
  const spot = hsl();
  const half = Math.ceil(SIZE / 2);
  const cells: (0 | 1 | 2)[] = [];
  for (let y = 0; y < SIZE; y++) {
    const row: (0 | 1 | 2)[] = [];
    for (let x = 0; x < half; x++) row.push(Math.floor(rand() * 2.3) as 0 | 1 | 2);
    cells.push(...row, ...row.slice(0, SIZE - half).reverse());
  }
  return { color, background, spot, cells };
}

/** Two decimals: the same text in every engine. */
function round(n: number): number {
  return Math.round(n * 100) / 100;
}
