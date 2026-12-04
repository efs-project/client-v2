// The Overview's "Edit README" (FolderNav.editOnOpen), as the Preview follows it: the editor opens
// once the link's own file is shown, settled, as text this view can edit. The ask waits while the
// route is still where it was made (the link hasn't moved yet) and while the file is opening or
// reading; it ends on anything else, so an ask can never open an editor later, unprompted. Pure,
// so each shape is tested.

/** One "Edit README" press: the file it's for (lowercase) and the route's link it was made at. */
export interface EditAsk {
  readonly subject: string;
  readonly from: string | undefined;
}

export type EditAskStep = 'wait' | 'end' | 'edit';

export interface EditAskInput {
  readonly ask: EditAsk;
  /** The route's link now (undefined outside a realm). */
  readonly route: string | undefined;
  /** The file the link names (lowercase), when it names one. */
  readonly file: string | undefined;
  /**
   * The Preview's phase for that link's own file; undefined while it still shows the last link's
   * view, or nothing yet.
   */
  readonly phase: string | undefined;
  /** Shown as verified text this view can edit (phase `read` only). */
  readonly editable: boolean;
}

export function editAskStep(input: EditAskInput): EditAskStep {
  const { ask, route, file, phase, editable } = input;
  if (file !== ask.subject) return route === ask.from ? 'wait' : 'end';
  if (phase === undefined || phase === 'opening' || phase === 'reading') return 'wait';
  return phase === 'read' && editable ? 'edit' : 'end';
}
