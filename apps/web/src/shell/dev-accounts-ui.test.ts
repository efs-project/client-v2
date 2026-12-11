import { describe, expect, it } from 'vitest';
import type { DevAccount } from '../platform/settings/model.ts';
import en from '../ui/messages/en.json' with { type: 'json' };
import { devAccountNotes } from './dev-accounts-ui.ts';

const SATOSHI = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';
const HAL = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
const LUBIN = '0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc';

/** The lines under an account, as the list shows them in English. */
const lines = (a: DevAccount, curators: readonly string[]) =>
  devAccountNotes(a, new Set(curators)).map((n) => en[n.id as keyof typeof en]);

describe("the dev account list's lines (the local demo's roles)", () => {
  it('says what each role is, as the Humanode demo lists its cast', () => {
    // The site's lens list is the editors; the deployment's default Lens adds Satoshi after them.
    const curators = [HAL, SATOSHI];
    expect(lines({ name: 'Satoshi Nakamoto', address: SATOSHI, deployer: true }, curators)).toEqual(
      [
        'Deployed this test chain and wrote its sample files.',
        "This chain's default curator: everyone sees what they name, join or hide.",
      ],
    );
    expect(lines({ name: 'Hal Finney', address: HAL, role: 'editor' }, curators)).toEqual([
      "Editor: in this site's default view.",
    ]);
    expect(lines({ name: 'Joseph Lubin', address: LUBIN, role: 'outside' }, curators)).toEqual([
      'Not in the default view.',
    ]);
  });

  it('without roles, says only what it derives (pnpm dev and the arcade rehearsal, as before)', () => {
    expect(
      lines({ name: 'Satoshi Nakamoto', address: SATOSHI, deployer: true }, [SATOSHI]),
    ).toEqual([
      'Deployed this test chain and wrote its sample files.',
      "This chain's default curator: everyone sees what they name, join or hide.",
    ]);
    expect(lines({ name: 'Hal Finney', address: HAL }, [SATOSHI])).toEqual([]);
  });

  it('a role replaces the derived curator line, so an outsider is never also called a curator', () => {
    expect(lines({ name: 'Hal Finney', address: HAL, role: 'outside' }, [HAL])).toEqual([
      'Not in the default view.',
    ]);
  });
});
