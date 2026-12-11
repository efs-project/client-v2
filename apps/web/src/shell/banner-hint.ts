// Room for the saves banner from the first paint (web.dev CLS: nothing inserted above content
// unless the person asked for it). The banner sits above the header and is filled from the save
// journal, which is read only once the reader's session is verified, a moment after boot. Before
// this, a reload with saves still open drew the page, then pushed the header and everything under
// it down when the banner arrived: a click in progress lost its mouse-up to the banner (the
// wallet button, CI run 48751058397).
//
// So the settings record keeps a hint, `saving.bannerRows`: how many rows the banner listed that
// a reload lists again (open saves, and one line per other drive with open saves). Boot reads it
// with the settings record, which the shell needs before its first render anyway, and the banner
// holds that many rows, empty, until the journal has been read. Rows fill the held room in place;
// any held row left over then goes.
//
// The hint can be wrong, and then the held row collapses when the journal is read: that collapse
// is the one shift left. It happens when:
//   - a save turned final while no tab had the page open (it was "Saved · confirming" when the page
//     was closed or reloaded, and the network finished it meanwhile);
//   - another tab finished, stopped or dismissed a save, and this tab's count, written last, is
//     the one kept;
//   - the browser cleared the journal (site data, private browsing) but kept the settings record,
//     or the other way round;
//   - the journal can't be read here now, or the reader's network never verifies (offline, an RPC
//     that won't answer): nothing is listed, and the held rows go when the reader gives up.
// Rows the hint didn't count (a save started in another tab since) still arrive below the held
// ones and push the page down, as before.
//
// Wallet-free and journal-free: this module reads signals and the settings record only, so it is
// startup code (rule 1). The journal module still loads only after a verified session starts.

import type { OwnerScope } from '../platform/scope.ts';
import type { UserSettings } from '../platform/settings/model.ts';
import { effect } from '../state/effect.ts';
import type { ReadonlySignal } from '../state/signals.ts';
import type { ReaderState } from './reader-state.ts';
import { needsAttention, type SavesSession } from './saves-state.ts';

/** The hint as stored: a count of rows, 0 when absent. */
export function bannerRowsOf(settings: UserSettings): number {
  const rows = settings.saving.bannerRows;
  return typeof rows === 'number' && Number.isSafeInteger(rows) && rows > 0 ? rows : 0;
}

/**
 * Whether the reader has settled without a verified session: no save will be listed, so held
 * rows can go. While it opens or pins, or once verified (the saves check decides), it hasn't.
 */
export function readerGaveUp(reader: ReaderState): boolean {
  if (reader.status === 'OPENING' || reader.status === 'PINNING') return false;
  return !(reader.status === 'PINNED' && reader.pin.status === 'VERIFIED');
}

/**
 * The rows the banner lists that a reload would list again: open saves (a "Saved" row kept for
 * this tab only is not) and other drives' lines. Undefined until the journal has been read, and
 * while its read failed: then nothing is known, and nothing is written.
 */
export function lastingRows(saves: SavesSession, elsewhereLines: () => number): number | undefined {
  if (!saves.checked.get()) return undefined;
  const s = saves.state.get();
  if (s.status === 'LOAD_FAILED' || s.status === 'CHECKING') return undefined;
  const open = s.status === 'READY' ? s.saves.filter(needsAttention).length : 0;
  return open + elsewhereLines();
}

/**
 * Keeps the hint in step with this tab's own count: written when the count this tab sees changes
 * (the first count after boot included), and only when it differs from the stored hint. A change
 * of the stored hint alone (another tab wrote it) writes nothing back, so two tabs never take
 * turns. A visitor who never saved counts 0 against an absent hint, and nothing is written.
 */
export function followBannerHint(
  scope: OwnerScope,
  rows: ReadonlySignal<number | undefined>,
  stored: ReadonlySignal<number>,
  write: (rows: number) => unknown,
): void {
  let last: number | undefined;
  effect(scope, () => {
    const now = rows.get();
    if (now === undefined || now === last) return;
    last = now;
    if (stored.get() !== now) queueMicrotask(() => void write(now));
  });
}
