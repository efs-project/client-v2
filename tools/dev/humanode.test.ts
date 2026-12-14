import { resolve } from 'node:path';
import { TEXT_MAX_BYTES, textBytes } from '@efs/sdk/tags';
import { describe, expect, it } from 'vitest';
import { commentThread, loadThreadNaming } from '../../apps/web/src/apps/files/thread-source.ts';
import { loadSeed } from '../seed/content.ts';
import {
  EDITOR_A,
  EDITOR_B,
  HUMANODE_CAST,
  HUMANODE_COMMENTS,
  HUMANODE_CONTENT,
  HUMANODE_GALLERY,
  HUMANODE_NAMES,
  HUMANODE_POLLS,
  type HumanodePoll,
  humanodeNetwork,
  humanodePersonas,
  simulatedFlagPlan,
} from './humanode.ts';
import { PERSONAS } from './personas.ts';

// dev.ts marks anvil #0 as the deployer before choosing the mode's accounts.
const ready = PERSONAS.map((p, i) => (i === 0 ? { ...p, deployer: true as const } : p));
const listed = humanodePersonas(ready);

describe("the Humanode demo's dev accounts", () => {
  it("lists nine of v1's personas by name, in v1's order, and nobody else", () => {
    expect(listed.map((p) => p.name)).toEqual([
      'Satoshi Nakamoto',
      'Hal Finney',
      'Joseph Lubin',
      'Wei Dai',
      'David Chaum',
      'Phil Zimmermann',
      'Adam Back',
      'Tim May',
      'James Carnley',
    ]);
    expect(listed.map((p) => p.address)).toEqual(
      [0, 1, 2, 3, 4, 5, 6, 7, 19].map((i) => PERSONAS[i]?.address),
    );
    for (const p of listed) expect(p.name).not.toMatch(/Editor|Visitor|Deployer/);
  });

  it('gives each its role: Satoshi deployed the chain, the editors are the lens list, the rest are outside it', () => {
    const role = (name: string) => {
      const p = listed.find((x) => x.name === name);
      return p?.deployer ? 'deployer' : p?.role;
    };
    expect(role('Satoshi Nakamoto')).toBe('deployer');
    expect(listed.find((p) => p.name === 'Satoshi Nakamoto')?.role).toBeUndefined();
    expect(role('Hal Finney')).toBe('editor');
    expect(role('Wei Dai')).toBe('editor');
    for (const name of [
      'Joseph Lubin',
      'David Chaum',
      'Phil Zimmermann',
      'Adam Back',
      'Tim May',
      'James Carnley',
    ])
      expect(role(name)).toBe('outside');
    // The editors are exactly the site's lens list (what "in this site's default view" claims).
    const unlocked = PERSONAS.slice(0, 10).map((p) => p.address);
    expect(humanodeNetwork(unlocked).lensList).toEqual(
      listed.filter((p) => p.role === 'editor').map((p) => p.address.toLowerCase()),
    );
    // "Deployed", never "owns the root".
    for (const p of listed) expect(p.name).not.toMatch(/root|owner/i);
  });

  it("names the pack's curators after the editors: the text says whose view it is", () => {
    expect(HUMANODE_NAMES).toEqual({ a: 'Hal Finney', b: 'Wei Dai' });
    const seed = loadSeed(HUMANODE_CONTENT, HUMANODE_NAMES);
    const readme = seed.steps.find((s) => s.id === 'projects-readme');
    expect(readme && 'text' in readme ? readme.text : '').toContain('as Hal Finney sees them');
    expect(JSON.stringify(seed.steps)).not.toMatch(/Editor [AB]/);
  });
});

/** The winner's index by the SDK's rule (poll-model.ts): most votes, a tie to the earliest. */
const shown = (counts: readonly number[]) => counts.indexOf(Math.max(...counts));

/** Each poll's seeded votes: seed.json's (the editors') and the cast's, by persona index. */
function seededVotes(): Record<HumanodePoll, Map<number, number>> {
  const out = Object.fromEntries(
    HUMANODE_POLLS.map((p) => [p, new Map<number, number>()]),
  ) as Record<HumanodePoll, Map<number, number>>;
  const seed = loadSeed(HUMANODE_CONTENT, HUMANODE_NAMES);
  for (const s of seed.steps)
    if (s.do === 'vote')
      out[s.poll as HumanodePoll].set(s.by === 'a' ? EDITOR_A : EDITOR_B, s.choice);
  for (const m of HUMANODE_CAST)
    for (const poll of HUMANODE_POLLS) {
      const choice = m.votes?.[poll];
      if (choice === undefined) continue;
      expect(out[poll].has(m.index), `#${m.index} votes twice in ${poll}`).toBe(false);
      out[poll].set(m.index, choice);
    }
  return out;
}

const tally = (votes: Map<number, number>, choices: number) => {
  const counts = new Array<number>(choices).fill(0);
  for (const c of votes.values()) counts[c] = (counts[c] ?? 0) + 1;
  return counts;
};

describe("the Humanode demo's seeded votes", () => {
  const votes = seededVotes();

  it('view poll: (Cypherpunk, Humanode, Solarpunk) = (1, 2, 2), so Humanode shows', () => {
    const counts = tally(votes['view-poll'], 3);
    expect(counts).toEqual([1, 2, 2]);
    expect(shown(counts)).toBe(1);
  });

  it('one more vote for either theme not shown changes the look', () => {
    // One more Solarpunk: Solarpunk leads alone.
    expect(shown([1, 2, 3])).toBe(2);
    // One more Cypherpunk: a three-way tie, which Cypherpunk (the first choice) wins.
    expect(shown([2, 2, 2])).toBe(0);
    // Both from the seeded tally, not from a copy of it.
    const counts = tally(votes['view-poll'], 3);
    expect(shown(counts.map((n, i) => (i === 2 ? n + 1 : n)))).toBe(2);
    expect(shown(counts.map((n, i) => (i === 0 ? n + 1 : n)))).toBe(0);
  });

  it('view poll: the editors, Chaum, Zimmermann and Back voted; Satoshi, Lubin, May and Carnley did not', () => {
    const name = (i: number) => PERSONAS[i]?.name;
    expect([...votes['view-poll'].keys()].map(name).sort()).toEqual(
      ['Adam Back', 'David Chaum', 'Hal Finney', 'Phil Zimmermann', 'Wei Dai'].sort(),
    );
  });

  it('the plain poll: four or five votes over at least three choices', () => {
    const featured = votes['featured-poll'];
    expect(featured.size).toBeGreaterThanOrEqual(4);
    expect(featured.size).toBeLessThanOrEqual(5);
    expect(new Set(featured.values()).size).toBeGreaterThanOrEqual(3);
  });
});

describe("the Humanode demo's seeded comments", () => {
  const cast = new Set(HUMANODE_CAST.map((m) => m.index));

  it('are one line each of plain ASCII, within the text limit, by the cast', () => {
    expect(HUMANODE_COMMENTS.length).toBeGreaterThanOrEqual(6);
    expect(HUMANODE_COMMENTS.length).toBeLessThanOrEqual(10);
    expect(TEXT_MAX_BYTES).toBeGreaterThanOrEqual(255);
    for (const c of HUMANODE_COMMENTS) {
      expect(textBytes(c.text), c.text).toBeLessThanOrEqual(255);
      expect(c.text, c.text).toMatch(/^[\x20-\x7e]+$/);
      expect(c.text.trim(), c.text).toBe(c.text);
      expect(cast.has(c.by), c.text).toBe(true);
    }
    expect(new Set(HUMANODE_COMMENTS.map((c) => c.text)).size).toBe(HUMANODE_COMMENTS.length);
  });

  it('fill two threads, the view poll and the featured poll, by at least four people', () => {
    expect(new Set(HUMANODE_COMMENTS.map((c) => c.poll))).toEqual(
      new Set<HumanodePoll>(['view-poll', 'featured-poll']),
    );
    expect(new Set(HUMANODE_COMMENTS.map((c) => c.by)).size).toBeGreaterThanOrEqual(4);
    for (const poll of ['view-poll', 'featured-poll'] as const)
      expect(HUMANODE_COMMENTS.filter((c) => c.poll === poll).length, poll).toBeGreaterThan(1);
  });

  it('has someone posting twice in one thread: Hal Finney, under the view poll', () => {
    const twice = HUMANODE_COMMENTS.filter((c) => c.poll === 'view-poll' && c.by === EDITOR_A);
    expect(twice).toHaveLength(2);
  });

  it("names each thread by the Governance thread's own rule: <place>/talk/<poll word>", async () => {
    const naming = await loadThreadNaming();
    const seed = loadSeed(HUMANODE_CONTENT, HUMANODE_NAMES);
    const shown = (poll: HumanodePoll) => {
      const p = seed.steps.find((s) => s.id === poll);
      if (p?.do !== 'poll') throw new Error(poll);
      const at = seed.steps.find((s) => s.id === p.in);
      if (at?.do !== 'path') throw new Error(p.in);
      const t = commentThread(naming, { kind: 'path', words: at.words }, p.name);
      return t.status === 'ok' ? t.shown : t.status;
    };
    expect(shown('view-poll')).toBe('humanode/talk/view');
    expect(shown('featured-poll')).toBe('humanode/talk/featured');
  });
});

describe('the simulated hidden and system flags (local demo only)', () => {
  const gallery = loadSeed(resolve(HUMANODE_CONTENT, '..', HUMANODE_GALLERY), HUMANODE_NAMES).steps;
  const library = { themes: '/humanode/themes/', 'front-pages': '/humanode/front-pages/' };
  const tileSteps = gallery.filter(
    (s) =>
      (s.do === 'file' || s.do === 'external') &&
      s.in === 'projects' &&
      s.mediaType.startsWith('image/'),
  );
  const produced = Object.fromEntries(tileSteps.map((s, i) => [s.id, `0x${String(i).repeat(64)}`]));

  it('marks the two utility places and every project tile picture the seed produced', () => {
    // Seven tiles beside the seven project cards, whatever their step ids say (tile-, tp-tile-).
    expect(tileSteps).toHaveLength(7);
    const plan = simulatedFlagPlan(gallery, library, produced);
    expect(plan.places).toEqual(['themes', 'front-pages']);
    expect(plan.tiles.map((t) => t.step).sort()).toEqual(tileSteps.map((s) => s.id).sort());
    expect(plan.absent).toEqual([]);
  });

  it('fails loudly on a flag naming what the seed did not produce', () => {
    const [first] = tileSteps;
    if (!first) throw new Error('no tile');
    const fileTile = { ...first, do: 'file' } as never;
    expect(() => simulatedFlagPlan([fileTile], library, {})).toThrow(/did not produce/);
    expect(() => simulatedFlagPlan(gallery, { themes: 'x' }, produced)).toThrow(/front-pages/);
    expect(() => simulatedFlagPlan([], library, {})).toThrow(/no project tile pictures/);
  });

  it('tolerates an external tile picture no gateway served, and counts it', () => {
    const [first] = tileSteps;
    if (!first) throw new Error('no tile');
    const external = {
      id: first.id,
      by: first.by,
      do: 'external',
      in: 'projects',
      name: 'x.png',
      mediaType: 'image/png',
      file: 'x.png',
      locator: 'ipfs://x',
      sha256: '0x',
      length: 1,
    } as never;
    expect(simulatedFlagPlan([external], library, {})).toMatchObject({
      tiles: [],
      absent: [first.id],
    });
  });
});
