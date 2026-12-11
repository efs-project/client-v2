import { describe, expect, it } from 'vitest';
import { frontTab, revealFronts } from '../../shell/pane-tabs.ts';
import { folderTabs, lookChanged } from './link-view.ts';

/** At 1440 px the Overview and the Wiki share a pane; narrower, every pane is a tab. */
const SHARED = ['overview', 'wiki'];
const ALL = ['overview', 'wiki', 'governance', 'files'];
const none = new Set<string>();

describe('the tab a shared pane shows first at a folder', () => {
  it('with a README: the Wiki, where it shares a pane with the Overview', () => {
    const { prefer } = folderTabs('folder-a', true, false);
    expect(frontTab({ slot: SHARED, chosen: [], prefer, chosenHere: none })).toBe('wiki');
    expect(frontTab({ slot: ALL, chosen: [], prefer, chosenHere: none })).toBe('wiki');
    // An Overview chosen at another folder is no choice here.
    expect(frontTab({ slot: SHARED, chosen: ['overview'], prefer, chosenHere: none })).toBe('wiki');
  });

  it('without one: the Overview, the first, as before', () => {
    const { prefer } = folderTabs('folder-b', false, false);
    expect(prefer).toBeUndefined();
    expect(frontTab({ slot: SHARED, chosen: [], prefer, chosenHere: none })).toBe('overview');
    expect(frontTab({ slot: ['overview', 'files'], chosen: [], chosenHere: none })).toBe(
      'overview',
    );
  });

  it("the person's choice there stands; a view a link brought to the front stays in front", () => {
    const { prefer } = folderTabs('folder-a', true, false);
    const here = new Set(['overview']);
    expect(frontTab({ slot: SHARED, chosen: ['overview'], prefer, chosenHere: here })).toBe(
      'overview',
    );
    // Narrow: a folder link opens on its Files; the README doesn't take that over.
    expect(frontTab({ slot: ALL, chosen: ['files'], prefer, chosenHere: none })).toBe('files');
    // Only where the Overview and the Wiki are tabs of one pane.
    expect(frontTab({ slot: ['governance', 'files'], chosen: [], prefer, chosenHere: none })).toBe(
      'governance',
    );
  });
});

describe('the tab in front at a folder with a poll (PM 2026-12-11)', () => {
  it('with a README too: the Wiki, the poll one tab away', () => {
    const { prefer } = folderTabs('folder-c', true, true);
    expect(
      frontTab({ slot: ['overview', 'wiki', 'governance'], chosen: [], prefer, chosenHere: none }),
    ).toBe('wiki');
  });

  it('without a README: Governance, before the Overview', () => {
    const { prefer } = folderTabs('folder-d', false, true);
    expect(
      frontTab({ slot: ['overview', 'governance'], chosen: [], prefer, chosenHere: none }),
    ).toBe('governance');
    // The Overview chosen at another folder is no choice here; chosen here, it stands.
    expect(
      frontTab({
        slot: ['overview', 'governance'],
        chosen: ['overview'],
        prefer,
        chosenHere: none,
      }),
    ).toBe('governance');
    expect(
      frontTab({
        slot: ['overview', 'governance'],
        chosen: ['overview'],
        prefer,
        chosenHere: new Set(['overview']),
      }),
    ).toBe('overview');
  });

  it("the operator's start folder opens on its poll, a README or not", () => {
    // openingView brings Governance to the front (chosen), which no prefer overrides.
    const { prefer } = folderTabs('start', true, true);
    expect(
      frontTab({
        slot: ['overview', 'wiki', 'governance'],
        chosen: ['governance'],
        prefer,
        chosenHere: none,
      }),
    ).toBe('governance');
  });
});

describe('lookChanged', () => {
  it('another winner at the same folder; never the first read, nor another folder', () => {
    const a = { place: 'f', target: 'bold' };
    expect(lookChanged(undefined, a)).toBe(false);
    expect(lookChanged(a, a)).toBe(false);
    expect(lookChanged(a, { place: 'f', target: 'quiet' })).toBe(true);
    expect(lookChanged(a, { place: 'g', target: 'quiet' })).toBe(false);
  });
});

describe("a look changed by the person's own vote: the Wiki comes into sight (revealFronts)", () => {
  const reveal = { view: 'wiki', from: 'governance' };
  it('at 1280 px, the Wiki and Governance tabs of one pane: the voter stays on Governance', () => {
    const slot = ['overview', 'wiki', 'governance'];
    expect(revealFronts({ slot, front: 'governance', ...reveal })).toBe(false);
    // Not looking at the poll (another tab in front): the Wiki comes to the front.
    expect(revealFronts({ slot, front: 'overview', ...reveal })).toBe(true);
  });

  it('at 1440 px, Governance in a pane of its own: the Wiki comes to the front of its tabs', () => {
    expect(revealFronts({ slot: ['overview', 'wiki'], front: 'overview', ...reveal })).toBe(true);
    expect(revealFronts({ slot: ['wiki'], front: 'wiki', ...reveal })).toBe(true);
  });

  it('a reveal from nowhere in particular fronts its view, as before', () => {
    const slot = ['overview', 'wiki', 'governance'];
    expect(revealFronts({ slot, front: 'governance', view: 'wiki' })).toBe(true);
  });
});
