// Which tab a pane of tabs shows in front. Pure, so the rule is tested on its own.
//
// The latest view chosen among its own (by the person, or brought to the front by a link), else
// its first. One exception, the app's `prefer` (apps.ts TabDefault): where its `over` would be in
// front and its `view` is a tab of the same pane, `view` is, unless the person chose `over` at the
// place they are now. So at a folder with a README the Wiki is in front of the Overview where they
// share a pane (PM 2026-12-10: at 1440 px the themed README sat behind the Overview's tab), a
// choice of the Overview there stands while the person stays, and the next folder starts again.

export interface TabFront {
  /** The pane's views, in order (two or more: its tabs). */
  readonly slot: readonly string[];
  /** The views chosen, the latest first (across every pane). */
  readonly chosen: readonly string[];
  readonly prefer?: { readonly view: string; readonly over: string } | undefined;
  /** The views the person chose themselves at the place they are now. */
  readonly chosenHere: ReadonlySet<string>;
}

/**
 * Whether bringing `view` into sight (the app's `reveal`) fronts it in its pane of tabs (`slot`,
 * whose tab in front is `front`): not where the change came from (`from`) the tab in front of
 * that same pane. The person is looking at it (the poll they voted in), so it stays; `view` is a
 * tab away.
 */
export function revealFronts(o: {
  readonly slot: readonly string[];
  readonly front: string;
  readonly view: string;
  readonly from?: string | undefined;
}): boolean {
  if (o.from === undefined || o.from === o.view || !o.slot.includes(o.view)) return true;
  return o.front !== o.from;
}

export function frontTab(o: TabFront): string {
  const base = o.chosen.find((view) => o.slot.includes(view)) ?? (o.slot[0] as string);
  const p = o.prefer;
  if (!p || base !== p.over || !o.slot.includes(p.view) || o.chosenHere.has(p.over)) return base;
  return p.view;
}
