import { describe, expect, it } from 'vitest';
import { outcomeGoes } from './poll-model.ts';

const EDITOR = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
const DEPLOYER = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';

describe('outcomeGoes: a vote outcome is said to the account that voted', () => {
  it('goes when another account (or none) is connected', () => {
    expect(outcomeGoes('said', EDITOR, DEPLOYER)).toBe(true);
    expect(outcomeGoes('said', EDITOR, undefined)).toBe(true);
    expect(outcomeGoes('said', '', EDITOR)).toBe(true);
  });

  it('stays for the same account (a re-read, the wallet moved to the count chain)', () => {
    expect(outcomeGoes('said', EDITOR, EDITOR)).toBe(false);
  });

  it('retires an old review before asking the new account to switch or send', () => {
    for (const phase of ['planning', 'review', 'switching']) {
      expect(outcomeGoes(phase, EDITOR, DEPLOYER)).toBe(true);
      expect(outcomeGoes(phase, EDITOR, undefined)).toBe(true);
      expect(outcomeGoes(phase, EDITOR, EDITOR)).toBe(false);
    }
  });

  it('does not abandon a vote already with the wallet', () => {
    for (const phase of ['sending', 'idle'])
      expect(outcomeGoes(phase, EDITOR, DEPLOYER)).toBe(false);
  });
});
