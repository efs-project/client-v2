import { describe, expect, it } from 'vitest';
import { movedTo, tooltipAsked } from './wa/tooltip.ts';

const anchor = (focused: boolean) => ({
  matches: (selector: string) => selector === ':focus-within' && focused,
});

describe('tooltipAsked', () => {
  it('refuses a tooltip with no focus on its anchor and no pointer move onto it (a layout shift)', () => {
    expect(tooltipAsked(anchor(false), [])).toBe(false);
  });

  it('refuses one whose anchor moved under a pointer that last moved over something else', () => {
    const other = anchor(false);
    expect(tooltipAsked(anchor(false), [other, 'body', 'html'])).toBe(false);
  });

  it('shows on focus within the anchor', () => {
    expect(tooltipAsked(anchor(true), [])).toBe(true);
  });

  it('shows when the last real pointer move was over the anchor (anywhere in its composed path)', () => {
    const a = anchor(false);
    expect(tooltipAsked(a, ['icon', 'shadow button', a, 'li', 'body'])).toBe(true);
  });

  it('leaves a tooltip with no anchor to WA (it has nothing to show beside)', () => {
    expect(tooltipAsked(null, [])).toBe(true);
  });
});

describe('movedTo', () => {
  it('counts the first move and a move somewhere new', () => {
    expect(movedTo(undefined, { x: 3, y: 4 })).toBe(true);
    expect(movedTo({ x: 3, y: 4 }, { x: 3, y: 5 })).toBe(true);
  });

  it("doesn't count a move at the same place (a browser's own, after a layout shift)", () => {
    expect(movedTo({ x: 3, y: 4 }, { x: 3, y: 4 })).toBe(false);
  });
});
