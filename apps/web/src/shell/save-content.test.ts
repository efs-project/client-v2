import { type ActionData, actionsHash } from '@efs/sdk/actions';
import { describe, expect, it } from 'vitest';
import { saveContent } from './save-content.ts';

const word = (b: string) => `0x${b.repeat(32)}` as const;
const action = (body: string): ActionData => ({
  kind: 1,
  typeId: word('11'),
  bodyHashOrRecordId: word(body),
  purpose: word('00'),
  subject: word('00'),
  role: word('00'),
  target: word('00'),
  expectedRevision: 0n,
  saltOrStrength: word('01'),
});
const part = (...bodies: string[]) => ({
  actions: bodies.map((b) => action(b)),
  bodies: bodies.map((b) => `0x${b.repeat(40)}`),
});

describe('saveContent (what a save sends, to tell the same save from one sharing a part)', () => {
  it('the same parts, in order, are the same content', async () => {
    const a = await saveContent([part('a1', 'a2'), part('f1')], actionsHash);
    const b = await saveContent([part('a1', 'a2'), part('f1')], actionsHash);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it('a save sharing its first part (the first 16 KiB) but not its last is different', async () => {
    const first = await saveContent([part('a1', 'a2'), part('f1')], actionsHash);
    expect(await saveContent([part('a1', 'a2'), part('f2')], actionsHash)).not.toBe(first);
    // Fewer parts, or the same parts in another order, are different too.
    expect(await saveContent([part('a1', 'a2')], actionsHash)).not.toBe(first);
    expect(await saveContent([part('f1'), part('a1', 'a2')], actionsHash)).not.toBe(first);
  });

  it('bodies count, case-insensitively (hex), as the SDK compares them', async () => {
    const p = part('a1');
    const a = await saveContent([p], actionsHash);
    const upper = { ...p, bodies: p.bodies.map((b) => b.toUpperCase().replace('0X', '0x')) };
    expect(await saveContent([upper], actionsHash)).toBe(a);
    const other = { ...p, bodies: [`0x${'b2'.repeat(40)}`] };
    expect(await saveContent([other], actionsHash)).not.toBe(a);
  });
});
