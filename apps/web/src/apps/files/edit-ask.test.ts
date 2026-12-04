import { describe, expect, it } from 'vitest';
import { type EditAskInput, editAskStep } from './edit-ask.ts';

const README = `0x${'ab'.repeat(32)}`;
const OTHER = `0x${'cd'.repeat(32)}`;
const FOLDER_LINK = '~efs/o/folder';
const README_LINK = '~efs/o/readme';
const at = (over: Partial<EditAskInput>): EditAskInput => ({
  ask: { subject: README, from: FOLDER_LINK },
  route: README_LINK,
  file: README,
  phase: 'read',
  editable: true,
  ...over,
});

describe('editAskStep: Edit README opens the editor once, on that file, settled', () => {
  it('waits while the route is still where the ask was made', () => {
    expect(editAskStep(at({ route: FOLDER_LINK, file: undefined, phase: undefined }))).toBe('wait');
  });

  it('waits from a cold Preview: nothing shown yet, then opening, then reading', () => {
    expect(editAskStep(at({ phase: undefined }))).toBe('wait');
    expect(editAskStep(at({ phase: 'opening' }))).toBe('wait');
    expect(editAskStep(at({ phase: 'reading' }))).toBe('wait');
    expect(editAskStep(at({ phase: 'read' }))).toBe('edit');
  });

  it('opens at once when the file is already shown, read, where the ask was made', () => {
    expect(editAskStep(at({ ask: { subject: README, from: README_LINK } }))).toBe('edit');
  });

  it('ends, without editing, when the file settles as something this view cannot edit', () => {
    for (const phase of ['not-present', 'gated', 'too-large', 'failed', 'load-failed']) {
      expect(editAskStep(at({ phase }))).toBe('end');
    }
    expect(editAskStep(at({ phase: 'read', editable: false }))).toBe('end');
  });

  it('ends when the person goes anywhere else, so it never opens an editor later', () => {
    expect(editAskStep(at({ route: '~efs/o/other', file: OTHER, phase: 'read' }))).toBe('end');
    expect(editAskStep(at({ route: '~efs/o/folder2', file: undefined, phase: undefined }))).toBe(
      'end',
    );
    expect(editAskStep(at({ route: undefined, file: undefined, phase: undefined }))).toBe('end');
  });
});
