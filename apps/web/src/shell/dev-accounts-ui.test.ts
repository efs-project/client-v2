import { describe, expect, it } from 'vitest';
import type { DevAccount } from '../platform/settings/model.ts';
import en from '../ui/messages/en.json' with { type: 'json' };
import { devAccountNotes } from './dev-accounts-ui.ts';

const SATOSHI = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';
const HAL = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
const LUBIN = '0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc';

/** The tags beside an account, as the list shows them in English. */
const lines = (a: DevAccount, curators: readonly string[]) =>
  devAccountNotes(a, new Set(curators)).map((n) => en[n.id as keyof typeof en]);

describe("the dev account list's tags (the local demo's roles)", () => {
  it('tags an editor and a default curator; an outsider and the deployer get none', () => {
    // The site's lens list is the editors; the deployment's default Lens adds Satoshi after them.
    const curators = [HAL, SATOSHI];
    expect(lines({ name: 'Satoshi Nakamoto', address: SATOSHI, deployer: true }, curators)).toEqual(
      ['default curator'],
    );
    expect(lines({ name: 'Hal Finney', address: HAL, role: 'editor' }, curators)).toEqual([
      'editor',
    ]);
    expect(lines({ name: 'Joseph Lubin', address: LUBIN, role: 'outside' }, curators)).toEqual([]);
  });

  it('without roles, says only what it derives (pnpm dev and the arcade rehearsal, as before)', () => {
    expect(
      lines({ name: 'Satoshi Nakamoto', address: SATOSHI, deployer: true }, [SATOSHI]),
    ).toEqual(['default curator']);
    expect(lines({ name: 'Hal Finney', address: HAL }, [SATOSHI])).toEqual([]);
  });

  it('a role replaces the derived curator tag, so an outsider is never also called a curator', () => {
    expect(lines({ name: 'Hal Finney', address: HAL, role: 'outside' }, [HAL])).toEqual([]);
  });
});
