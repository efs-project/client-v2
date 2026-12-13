// What a save's automatic folder marks add to its review (sdk-v2 eb9f626, PlacementReview and
// FolderReview; PM and Codex, 2026-12-13). A save into a shared path also writes marks, so each
// level shows in its parent for the writer's readers: those writes are marks, never tags. A level
// the writer hid ("not this") stays hidden, and a mark or hide the plan relied on without the
// read-set guard is said too. Said even at a registered place, wherever the plan reports one.
// The review's cost and approvals lines already count the mark writes: they are the plan's parts.

import { html, nothing } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';
import { tRich } from '../../ui/rich.ts';
import type { VisiblePart, VisibleParts } from '../../ui/visible-text.ts';
import { pathParts } from './topic-model.ts';

/** A level as the SDK's reviews name it: its words (the root's are []). */
interface Level {
  readonly words: readonly string[];
}

/** The fields a plan's review may carry (PlacementReview, FolderReview); absent on other kinds. */
export interface PlacementFields {
  readonly marks?: readonly { readonly child: Level }[];
  readonly hiddenAbove?: readonly Level[];
  readonly unguarded?: readonly Level[];
}

export type PlacementNoteId = 'review.marks' | 'review.hiddenAbove' | 'review.unguarded';

export interface PlacementNote {
  readonly id: PlacementNoteId;
  readonly count: number;
  /** The levels, each as its path ("/a/b"), comma-separated. */
  readonly paths: VisibleParts;
}

function listed(levels: readonly Level[]): VisibleParts {
  const parts: VisiblePart[] = [];
  levels.forEach((l, i) => {
    if (i > 0) parts.push(', ');
    parts.push(...pathParts(l.words));
  });
  return parts;
}

/** The notes a review needs, in order: marks written, levels left hidden, levels relied on unguarded. */
export function placementNotes(review: unknown): readonly PlacementNote[] {
  const r = (review ?? {}) as PlacementFields;
  const notes: PlacementNote[] = [];
  const marks = Array.isArray(r.marks) ? r.marks : [];
  if (marks.length > 0)
    notes.push({
      id: 'review.marks',
      count: marks.length,
      paths: listed(marks.map((m) => m.child)),
    });
  const hidden = Array.isArray(r.hiddenAbove) ? r.hiddenAbove : [];
  if (hidden.length > 0)
    notes.push({ id: 'review.hiddenAbove', count: hidden.length, paths: listed(hidden) });
  const unguarded = Array.isArray(r.unguarded) ? r.unguarded : [];
  if (unguarded.length > 0)
    notes.push({ id: 'review.unguarded', count: unguarded.length, paths: listed(unguarded) });
  return notes;
}

/** The notes as review lines (plain MF2 lines; a path's hidden code points as pills). */
export function placementLines(t: Translator['t'], review: unknown) {
  const notes = placementNotes(review);
  if (notes.length === 0) return nothing;
  return notes.map(
    (n) =>
      html`<p class="efs-review-placement" data-note=${n.id}>
        ${tRich(t, n.id, { count: n.count, paths: n.paths })}
      </p>`,
  );
}
