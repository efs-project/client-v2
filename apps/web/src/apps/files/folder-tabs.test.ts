import { describe, expect, it } from 'vitest';
import { frontTab } from '../../shell/pane-tabs.ts';
import { folderTabs, lookChanged } from './link-view.ts';

/** At 1440 px the Overview and the Wiki share a pane; narrower, every pane is a tab. */
const SHARED = ['overview', 'wiki'];
const ALL = ['overview', 'wiki', 'governance', 'files'];
const none = new Set<string>();

describe('the tab a shared pane shows first at a folder', () => {
  it('with a README: the Wiki, where it shares a pane with the Overview', () => {
    const { prefer } = folderTabs('folder-a', true);
    expect(frontTab({ slot: SHARED, chosen: [], prefer, chosenHere: none })).toBe('wiki');
    expect(frontTab({ slot: ALL, chosen: [], prefer, chosenHere: none })).toBe('wiki');
    // An Overview chosen at another folder is no choice here.
    expect(frontTab({ slot: SHARED, chosen: ['overview'], prefer, chosenHere: none })).toBe('wiki');
  });

  it('without one: the Overview, the first, as before', () => {
    const { prefer } = folderTabs('folder-b', false);
    expect(prefer).toBeUndefined();
    expect(frontTab({ slot: SHARED, chosen: [], prefer, chosenHere: none })).toBe('overview');
    expect(frontTab({ slot: ['overview', 'files'], chosen: [], chosenHere: none })).toBe(
      'overview',
    );
  });

  it("the person's choice there stands; a view a link brought to the front stays in front", () => {
    const { prefer } = folderTabs('folder-a', true);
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

describe('lookChanged', () => {
  it('another winner at the same folder; never the first read, nor another folder', () => {
    const a = { place: 'f', target: 'bold' };
    expect(lookChanged(undefined, a)).toBe(false);
    expect(lookChanged(a, a)).toBe(false);
    expect(lookChanged(a, { place: 'f', target: 'quiet' })).toBe(true);
    expect(lookChanged(a, { place: 'g', target: 'quiet' })).toBe(false);
  });
});
