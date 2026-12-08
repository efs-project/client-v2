import { describe, expect, it } from 'vitest';
import { humanodePersonas } from './humanode.ts';
import { PERSONAS } from './personas.ts';

describe("the Humanode demo's dev accounts", () => {
  it('lists the two editors, the Visitor and the Deployer, by those names, and nobody else', () => {
    // dev.ts marks anvil #0 as the deployer before choosing the mode's accounts.
    const ready = PERSONAS.map((p, i) => (i === 0 ? { ...p, deployer: true as const } : p));
    const listed = humanodePersonas(ready);
    expect(listed.map((p) => p.name)).toEqual(['Editor A', 'Editor B', 'Visitor', 'Deployer']);
    expect(listed.map((p) => p.address)).toEqual([1, 3, 2, 0].map((i) => PERSONAS[i]?.address));
    // "Deployer", with the mark that says it wrote the sample files; never "owns the root".
    expect(listed.filter((p) => p.deployer).map((p) => p.name)).toEqual(['Deployer']);
    for (const p of listed) expect(p.name).not.toMatch(/root|owner/i);
  });
});
