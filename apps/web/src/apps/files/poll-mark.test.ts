import { describe, expect, it } from 'vitest';
import en from '../../ui/messages/en.json' with { type: 'json' };
import { markContent, markFace } from './poll-mark.ts';
import { gateCopy } from './poll-model.ts';

const words = (id: string) => (en as Record<string, string>)[id] ?? '';
const t = ((id: string) => words(id)) as never;

describe("the gate's mark as drawn (picking is gateCopy's, untouched)", () => {
  it('a TEST gate never gets the check or the word Verified, short or alone', () => {
    const copy = gateCopy({ label: 'TEST', kind: 'eligibility', name: 'x' });
    for (const alone of [false, true]) {
      const face = markFace(copy, alone);
      expect(face?.check).toBe(false);
      expect(words(face?.visible ?? '')).not.toMatch(/verified/i);
      expect(words(face?.full ?? '')).not.toMatch(/verified/i);
      // Its content is its words alone: no icon, no hidden text.
      const content = markContent(face as never, t);
      expect(typeof content).toBe('string');
      expect(content).not.toMatch(/verified|check/i);
    }
    expect(words(markFace(copy)?.visible ?? '')).toBe('Test');
    expect(words(markFace(copy, true)?.visible ?? '')).toBe('Test poll');
    expect(markFace(copy)?.explained).toBe(true);
  });

  it('VERIFIED_HUMANS alone gets the check: "Verified" on the page, the whole meaning kept', () => {
    for (const currentGeneration of [true, false]) {
      const copy = gateCopy({ label: 'VERIFIED_HUMANS', currentGeneration } as never);
      const face = markFace(copy);
      expect(face).toEqual({
        visible: 'files.poll.mark.verifiedShort',
        full: 'files.poll.mark.verified',
        check: true,
        explained: true,
      });
      expect(words(face?.visible ?? '')).toBe('Verified');
      // The visible word first in the accessible name (WCAG 2.5.3).
      expect(words(face?.full ?? '')).toBe('Verified unique humans (Humanode Biomapper)');
      expect(words(markFace(copy, true)?.visible ?? '')).toBe('Verified poll');
    }
  });

  it('a custom gate keeps its mark as it was, its sentence not behind a press; unknown has none', () => {
    const custom = markFace(gateCopy({ label: 'CUSTOM' } as never));
    expect(custom).toMatchObject({ check: false, explained: false });
    expect(words(custom?.visible ?? '')).toBe('Custom gate');
    expect(
      markFace(gateCopy({ label: 'UNKNOWN', reason: { code: 'X' } } as never)),
    ).toBeUndefined();
  });
});
