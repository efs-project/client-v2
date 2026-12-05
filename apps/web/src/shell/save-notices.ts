// What a save's sends met without stopping (sdk-v2 bf5ea34: `SequenceProgress.notices`, read from
// the save's record, in part order, each code and figures once). Shown as a quiet line in that
// save's banner row, built from the reason's fields alone: never the SDK's English `detail`
// (PM, 2026-12-05).

import type { Reason } from '@efs/sdk';
import type { MessageId } from '../ui/i18n.ts';

export interface NoticeCopy {
  readonly id: MessageId;
  readonly values: Readonly<Record<string, number>>;
}

const WEI_PER_GWEI = 1_000_000_000n;

/**
 * Wei as gwei, for display only: whole gwei exactly, and up to nine decimals below that (a tip of
 * 1.5 gwei stays 1.5). Very large figures lose precision past 2^53 gwei, which only an endpoint's
 * answers could reach.
 */
export function gweiOf(wei: bigint): number {
  const whole = wei / WEI_PER_GWEI;
  const rest = wei % WEI_PER_GWEI;
  return Number(whole) + Number(rest) / 1e9;
}

/** The line for one notice, or undefined for one this version doesn't say (or lacks figures for). */
export function noticeCopy(reason: Reason): NoticeCopy | undefined {
  switch (reason.code) {
    case 'TIP_OVER_CEILING':
      return reason.tip
        ? {
            id: 'save.noticeTip',
            values: {
              suggested: gweiOf(reason.tip.suggested),
              ceiling: gweiOf(reason.tip.ceiling),
            },
          }
        : undefined;
    case 'FIXED_FEE_CHANGED':
      return { id: 'save.noticeFee', values: {} };
    default:
      return undefined;
  }
}

/** Every line a save's notices give, in the SDK's order, each line once. */
export function noticeLines(notices: readonly Reason[] | undefined): readonly NoticeCopy[] {
  const lines: NoticeCopy[] = [];
  const seen = new Set<string>();
  for (const reason of notices ?? []) {
    const line = noticeCopy(reason);
    if (!line) continue;
    const key = `${line.id}|${JSON.stringify(line.values)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(line);
  }
  return lines;
}
