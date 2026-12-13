import { describe, expect, it } from 'vitest';
import {
  clampTreeWidth,
  TREE_DEFAULT_REM,
  TREE_MAX_REM,
  TREE_MIN_REM,
  treeWidth,
} from './tree-width.ts';

describe('the tree column width', () => {
  it('is the default with nothing saved, in rem at the root size', () => {
    expect(treeWidth(undefined, 16)).toBe(TREE_DEFAULT_REM * 16);
    expect(treeWidth(undefined, 20)).toBe(TREE_DEFAULT_REM * 20);
  });

  it('is a saved width within the limits, clamped outside them', () => {
    expect(treeWidth(300, 16)).toBe(300);
    expect(treeWidth(10, 16)).toBe(TREE_MIN_REM * 16);
    expect(treeWidth(99_999, 16)).toBe(TREE_MAX_REM * 16);
    // A width saved at a larger text size lays out within this one's limits.
    expect(clampTreeWidth(600, 16)).toBe(480);
    expect(clampTreeWidth(600, 24)).toBe(600);
  });
});
