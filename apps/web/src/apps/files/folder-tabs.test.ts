import { describe, expect, it } from 'vitest';
import { frontTab, revealFronts } from '../../shell/pane-tabs.ts';
import { folderTabs, lookChanged } from './link-view.ts';

/** Narrow (a phone), every pane is a tab: the Wiki, the Data pane and the Selected item. */
const ALL = ['wiki', 'files', 'preview'];
const none = new Set<string>();

describe('the tab in front at a folder where the panes are tabs', () => {
  it('with a front page: the Wiki, the first', () => {
    const { prefer } = folderTabs('folder-a', true);
    expect(prefer).toBeUndefined();
    expect(frontTab({ slot: ALL, chosen: [], prefer, chosenHere: none })).toBe('wiki');
  });

  it('without one: Data, the Wiki being one quiet line (James, 2026-12-12)', () => {
    const { prefer } = folderTabs('folder-b', false);
    expect(frontTab({ slot: ALL, chosen: [], prefer, chosenHere: none })).toBe('files');
    expect(frontTab({ slot: ['wiki', 'files'], chosen: [], prefer, chosenHere: none })).toBe(
      'files',
    );
    // A Wiki chosen at another folder is no choice here; chosen here, it stands.
    expect(frontTab({ slot: ALL, chosen: ['wiki'], prefer, chosenHere: none })).toBe('files');
    expect(frontTab({ slot: ALL, chosen: ['wiki'], prefer, chosenHere: new Set(['wiki']) })).toBe(
      'wiki',
    );
  });

  it("the person's choice there stands; a view a link brought to the front stays in front", () => {
    const { prefer } = folderTabs('folder-a', true);
    expect(
      frontTab({ slot: ALL, chosen: ['preview'], prefer, chosenHere: new Set(['preview']) }),
    ).toBe('preview');
    // A folder link opens on its Data pane (chosen): it stays in front.
    expect(frontTab({ slot: ALL, chosen: ['files'], prefer, chosenHere: none })).toBe('files');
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
  // The vote is cast on the poll in the Selected item pane.
  const reveal = { view: 'wiki', from: 'preview' };
  it('narrow, every pane a tab: the voter stays on the poll, the new look a tab away', () => {
    expect(revealFronts({ slot: ALL, front: 'preview', ...reveal })).toBe(false);
    // Not looking at the poll (another tab in front): the Wiki comes to the front.
    expect(revealFronts({ slot: ALL, front: 'files', ...reveal })).toBe(true);
  });

  it('side by side, the Wiki in a pane of its own: it comes into sight', () => {
    expect(revealFronts({ slot: ['wiki'], front: 'wiki', ...reveal })).toBe(true);
  });

  it('a reveal from nowhere in particular fronts its view, as before', () => {
    expect(revealFronts({ slot: ALL, front: 'preview', view: 'wiki' })).toBe(true);
  });
});
