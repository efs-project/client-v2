import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FOLDER_VIEW,
  type FolderViewChange,
  type FolderViewOptions,
} from '../../platform/settings/model.ts';
import { showOf } from './out-of-the-way.ts';
import { changeFor, toggleFor } from './out-of-the-way-view.ts';

// The host's setFolderView merges a change into the stored folder view (shell.ts); so does this.
const apply = (view: FolderViewOptions, change: FolderViewChange): FolderViewOptions => ({
  ...view,
  ...change,
});

describe("the count line's Show and the Show menu are one state", () => {
  it('Show on a mixed line turns both switches on, and the menu reads them checked', () => {
    const view = apply(DEFAULT_FOLDER_VIEW, changeFor(['hidden', 'system']));
    expect(showOf(view)).toEqual({ hidden: true, system: true });
  });

  it('Show on a one-kind line turns on that switch only', () => {
    expect(showOf(apply(DEFAULT_FOLDER_VIEW, changeFor(['system'])))).toEqual({
      hidden: false,
      system: true,
    });
  });

  it("the menu flips the switch the line's Show set, and nothing else", () => {
    let view = apply(DEFAULT_FOLDER_VIEW, changeFor(['hidden', 'system']));
    view = apply(view, toggleFor(showOf(view), 'hidden'));
    expect(showOf(view)).toEqual({ hidden: false, system: true });
    view = apply(view, toggleFor(showOf(view), 'hidden'));
    expect(showOf(view)).toEqual({ hidden: true, system: true });
    view = apply(view, toggleFor(showOf(view), 'system'));
    expect(showOf(view)).toEqual({ hidden: true, system: false });
  });

  it('both are off by default', () => {
    expect(showOf(DEFAULT_FOLDER_VIEW)).toEqual({ hidden: false, system: false });
  });
});
