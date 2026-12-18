import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { createEfs } from '@efs/sdk';
import { describe, expect, it } from 'vitest';
import { type AccountNames, accountNames } from '../platform/account-names.ts';
import { authorLabel, authorWho, shortId } from './principal-display.ts';

// How the view control (shell/lens-control.ts) and Files name an account: a named one, an unnamed
// one, the reader's own (the editor's "you" row passes the reader's address), and a principal that
// is no address. The words are pinned exactly: moving these helpers out of Files (issue 124)
// changed nothing on screen.
const deployment = JSON.parse(
  readFileSync(
    `${dirname(createRequire(import.meta.url).resolve('@efs/sdk/package.json'))}/fixtures/rpc/deployment.json`,
    'utf8',
  ),
);
const efs = createEfs({ rpcs: ['https://rpc.example.net/'], deployment });
const SATOSHI = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';
const HAL = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
const NAMES = accountNames({ onLocalChain: false });
/** A lookup that knows no names: every account at the address tier. */
const NO_NAMES: AccountNames = { of: () => ({ tier: 'address' }) };
/** A 32-byte principal that pads no address (a contract principal nobody named, say). */
const OPAQUE = `0x${'ab'.repeat(32)}`;

describe('authorLabel and authorWho (shared by the view control and Files)', () => {
  it('a named account: its name beside the short address, and as a person', () => {
    const p = efs.lens.principalOf(SATOSHI as never);
    expect(authorLabel(efs, p, undefined, NAMES)).toBe('Satoshi Nakamoto · 0xf39F…2266');
    expect(authorWho(efs, p, undefined, NAMES)).toEqual({
      address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
      name: 'Satoshi Nakamoto',
    });
  });

  it('an unnamed account: its short address alone, and a person with no name', () => {
    const p = efs.lens.principalOf(SATOSHI as never);
    expect(authorLabel(efs, p, undefined, NO_NAMES)).toBe('0xf39F…2266');
    expect(authorWho(efs, p, undefined, NO_NAMES)).toEqual({
      address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
    });
  });

  it('the reader\'s own account reads as anyone\'s would (the editor adds "you" beside it)', () => {
    const you = efs.lens.principalOf(HAL as never);
    expect(authorLabel(efs, you, undefined, NAMES)).toBe('Hal Finney · 0x7099…79C8');
    expect(authorWho(efs, you, undefined, NAMES)).toEqual({
      address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
      name: 'Hal Finney',
    });
  });

  it('a principal that is no address: its short id, never a name lookup', () => {
    const asked: string[] = [];
    const spy: AccountNames = {
      of: (a) => {
        asked.push(a);
        return { tier: 'address' };
      },
    };
    expect(authorLabel(efs, OPAQUE, undefined, spy)).toBe('0xabab…abab');
    expect(authorWho(efs, OPAQUE, undefined, spy)).toEqual({ address: OPAQUE });
    expect(asked).toEqual([]);
  });

  it('before the SDK is ready: the short id, and the principal as given', () => {
    expect(authorLabel(undefined, OPAQUE)).toBe('0xabab…abab');
    expect(authorWho(undefined, OPAQUE)).toEqual({ address: OPAQUE });
    expect(shortId('0x1234')).toBe('0x1234');
  });
});
