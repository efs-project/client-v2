// The local demo's public front pages (--public-front-pages, PM 2026-12-14): a copy of the
// rehearsal pack that differs only in its front pages and the front-page poll. The rehearsal pack
// itself is what the recorded e2e transcripts read, so it is never changed for this.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSeed } from './content.ts';

const dir = (name: string) => resolve(import.meta.dirname, 'content', name);
const PAGES = [
  ['explore-humanode.md', 938],
  ['a-more-human-internet.md', 1019],
  ['build-this-with-us.md', 1086],
] as const;

describe('the public front pages pack (local demo only)', () => {
  const rehearsal = loadSeed(dir('humanode-library-rehearsal'));
  const front = loadSeed(dir('humanode-library-public-front'));
  const swapped = (id: string) => id.startsWith('front-') && id !== 'front-pages';
  const changed = new Set(['wiki-poll', 'vote-wiki-b']);

  it('is the rehearsal pack step for step, but for the front pages and their poll', () => {
    const same = (steps: typeof front.steps) =>
      steps.filter((s) => !swapped(s.id) && !changed.has(s.id));
    expect(same(front.steps)).toEqual(same(rehearsal.steps));
    expect(front.names).toEqual(rehearsal.names);
  });

  it("offers the PM's three pages, byte for byte, and Editor B votes for build-this-with-us.md", () => {
    const poll = front.steps.find((s) => s.id === 'wiki-poll');
    if (poll?.do !== 'poll') throw new Error('no wiki-poll');
    const files = poll.choices.map((c) => front.steps.find((s) => s.id === c.target));
    expect(files.map((f) => (f?.do === 'file' ? f.name : ''))).toEqual(PAGES.map((p) => p[0]));
    for (const [name, bytes] of PAGES) {
      const onDisk = readFileSync(resolve(dir('humanode-library-public-front'), name));
      expect(onDisk.length, name).toBe(bytes);
      const step = files.find((f) => f?.do === 'file' && f.name === name);
      expect(step?.do === 'file' ? step.text : '', name).toBe(onDisk.toString('utf8'));
    }
    // The page standing on the public chain (client lead 2026-12-14), by name, so a reorder of the
    // choices cannot move the vote unnoticed.
    const vote = front.steps.find((s) => s.id === 'vote-wiki-b');
    if (vote?.do !== 'vote') throw new Error('no vote-wiki-b');
    const voted = files[vote.choice];
    expect(voted?.do === 'file' ? voted.name : '').toBe('build-this-with-us.md');
    // The public poll as the PM read it (2026-12-14): in /humanode/ beside the cards, this question,
    // these labels (an em dash, U+2014, with one space each side), and that one vote only.
    const library = front.steps.find((s) => s.id === poll.in);
    expect(library).toMatchObject({ do: 'path', words: ['humanode'] });
    expect(poll.name).toBe('wiki.poll.json');
    for (const f of files) expect(f?.do === 'file' ? f.in : '').toBe(poll.in);
    expect(poll.question).toBe('What should people see when visiting our community?');
    expect(poll.choices.map((c) => c.label)).toEqual([
      'Explore Humanode \u2014 Discover the ecosystem, its projects and its people.',
      'A More Human Internet \u2014 Share the vision of an internet governed by people.',
      'Build This With Us \u2014 Invite visitors to become contributors.',
    ]);
    expect(
      front.steps.filter((s) => s.do === 'vote' && s.poll === 'wiki-poll').map((s) => s.id),
    ).toEqual(['vote-wiki-b']);
  });

  it('leaves the rehearsal pack as its gas reference records it', () => {
    const ref = JSON.parse(
      readFileSync(resolve(dir('humanode-library-rehearsal'), 'gas-reference.json'), 'utf8'),
    ) as { content: string };
    expect(rehearsal.digest).toBe(ref.content);
  });
});
