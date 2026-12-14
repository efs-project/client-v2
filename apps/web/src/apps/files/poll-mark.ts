// How a poll's gate mark is drawn (James, 2026-12-14: the long "Verified unique humans (Humanode
// Biomapper)" on every button was too much). Drawing only: which mark a poll gets is gateCopy's
// (poll-model.ts), untouched here. Only the mark gateCopy gives a VERIFIED_HUMANS gate,
// files.poll.mark.verified, is drawn short with a check, "Verified"; its full words stay in the
// accessible name (hidden text) wherever the short one stands, and one press away beside the
// poll's title and in the review. Test is never drawn with a check or anything reading as
// approval; a custom gate's mark is drawn as it was, its sentence kept visible.

import { html } from '../../ui/element.ts';
import type { MessageId, Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import type { GateCopy } from './poll-model.ts';

const VERIFIED: MessageId = 'files.poll.mark.verified';
const TEST: MessageId = 'files.poll.mark.test';

export interface MarkFace {
  /** The words on the page. */
  readonly visible: MessageId;
  /** The mark's whole meaning, for the accessible name (the same as `visible` unless short). */
  readonly full: MessageId;
  /** The check: only for the verified-humans mark. */
  readonly check: boolean;
  /** Whether its meaning goes behind one press (Test and Verified); a custom gate's stays visible. */
  readonly explained: boolean;
}

/**
 * The face of a gate's mark: short where it stands on a button or a row, `alone` where it stands
 * on its own line (the vote review: "Test poll", "Verified poll"). None for a gate with no mark.
 */
export function markFace(
  copy: Pick<GateCopy, 'mark' | 'alone'>,
  alone = false,
): MarkFace | undefined {
  if (!copy.mark) return undefined;
  if (copy.mark === VERIFIED)
    return {
      visible: alone ? 'files.poll.mark.verifiedAlone' : 'files.poll.mark.verifiedShort',
      full: VERIFIED,
      check: true,
      explained: true,
    };
  return {
    visible: (alone ? copy.alone : undefined) ?? copy.mark,
    full: copy.mark,
    check: false,
    explained: copy.mark === TEST,
  };
}

/**
 * A mark's content: its words, and for the verified mark the check and the short word on the page
 * with the whole meaning as hidden text (the visible word first in it: "Verified unique humans").
 */
export function markContent(face: MarkFace, t: Translator['t']): unknown {
  if (!face.check) return t(face.visible);
  return html`${appIcon('circle-check')}<span aria-hidden="true">${t(face.visible)}</span
    ><span class="wa-visually-hidden">${t(face.full)}</span>`;
}
