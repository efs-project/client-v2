// The gas limit a review warns about (PM, 2026-12-05). On a chain whose transactions may carry a
// gas limit over the per-transaction cap (amsterdam's state-gas reservoir), a wallet that lowers
// the limit to the cap would make the save fail. The SDK says which parts could be over it from
// the planner's figures alone (`limitMayExceedCap`, no I/O: never on prague or osaka, so never on
// the test fixture); only those parts are planned and reviewed (`writer.review`, one
// eth_estimateGas each), and its `review.gas.limit` decides:
// - `ok` and over `txGasCapOf(deployment)`: "Part k needs a gas limit of about N…", N rounded up
//   to the next million;
// - not `ok` (the publication can't fit one transaction): for the first part, the review refuses,
//   with the SDK's `suggestedParts` (a later part's standalone estimate can only be high: nothing);
// - null (no estimate; or a later part estimated before the parts it follows have landed): nothing.
// Nothing here prices or splits anything: the figures and the rule are the SDK's.

import type { DeploymentInfo } from '@efs/sdk';
import type { EfsWriter, SequencePartInput } from '@efs/sdk/actions';
import { aboutGas } from '../../shell/save-outcome.ts';
import { html, nothing } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';

export type GasCheck =
  /** Nothing to say: no part could be over the cap, or none was once reviewed. */
  | { readonly kind: 'none' }
  /** These parts (1-based) need a gas limit over the cap; `total` parts in the save. */
  | {
      readonly kind: 'over';
      readonly total: number;
      readonly parts: readonly { readonly part: number; readonly gas: number }[];
    }
  /** A part can't fit one transaction: split into `parts` transactions; nothing may be sent. */
  | { readonly kind: 'too-large'; readonly parts: number };

/** The SDK's pieces this needs, loaded with the actions chunk (passed in, so tests can stand in). */
export interface GasRules {
  limitMayExceedCap(d: DeploymentInfo, part: SequencePartInput): boolean;
  txGasCapOf(d: DeploymentInfo): bigint;
}

export const loadGasRules = async (): Promise<GasRules> => {
  const actions = await import('@efs/sdk/actions');
  return { limitMayExceedCap: actions.limitMayExceedCap, txGasCapOf: actions.txGasCapOf };
};

/** Whether any part could need a limit over the cap: the only case that reads anything. */
export const anyFlagged = (
  rules: GasRules,
  deployment: DeploymentInfo,
  parts: readonly SequencePartInput[],
): boolean => parts.some((part) => rules.limitMayExceedCap(deployment, part));

/**
 * What the review says about the gas limit. Reads only for flagged parts: planSequence once (the
 * parts' plans, consecutive nonces; nothing is sent or journaled), then review each flagged part.
 * Anything that can't be read says nothing: the send estimates again and refuses for itself.
 */
export async function checkGas(
  rules: GasRules,
  deployment: DeploymentInfo,
  writer: Pick<EfsWriter, 'planSequence' | 'review'>,
  parts: readonly SequencePartInput[],
  signal?: AbortSignal,
): Promise<GasCheck> {
  const flagged = parts.flatMap((part, i) =>
    rules.limitMayExceedCap(deployment, part) ? [i] : [],
  );
  if (flagged.length === 0) return { kind: 'none' };
  const opts = signal ? { signal } : {};
  const planned = await writer.planSequence(parts, opts);
  if (planned.status !== 'PLANNED') return { kind: 'none' };
  const cap = rules.txGasCapOf(deployment);
  const over: { part: number; gas: number }[] = [];
  for (const i of flagged) {
    const plan = planned.plans[i];
    if (!plan) continue;
    const review = await writer.review(plan, opts);
    const limit = review.gas.limit;
    if (limit === null) continue;
    // Only the first part is estimated against the state it will be sent on. A later part's
    // standalone estimate can only come out higher (sdk-v2: a first-write surcharge counted again),
    // so its refusal could stop a save that fits: said nothing, and the send decides.
    if (!limit.ok) {
      if (i === 0) return { kind: 'too-large', parts: limit.suggestedParts };
      continue;
    }
    if (limit.gas > cap) over.push({ part: i + 1, gas: aboutGas(limit.gas) });
  }
  return over.length > 0 ? { kind: 'over', total: parts.length, parts: over } : { kind: 'none' };
}

/** Consecutive parts with the same (rounded) figure, as one run (PM, 2026-12-05: no 20 lines). */
export function gasRuns(
  parts: readonly { readonly part: number; readonly gas: number }[],
): readonly { readonly from: number; readonly to: number; readonly gas: number }[] {
  const runs: { from: number; to: number; gas: number }[] = [];
  for (const { part, gas } of parts) {
    const last = runs.at(-1);
    if (last && last.to + 1 === part && last.gas === gas) last.to = part;
    else runs.push({ from: part, to: part, gas });
  }
  return runs;
}

/**
 * The review's words for a check: a line per part over the cap ("This save needs…" for a save of
 * one part, else "Part k needs…"), or the refusal (the review's Send is disabled with it).
 */
export function gasLines(check: GasCheck | undefined, t: Translator['t']) {
  if (!check || check.kind === 'none') return nothing;
  if (check.kind === 'too-large') {
    return html`<wa-callout variant="warning" size="small" class="efs-review-gas-too-large"
      ><span slot="icon">${appIcon('triangle-exclamation')}</span>
      <p>${t('review.gasTooLarge', { parts: check.parts })}</p></wa-callout
    >`;
  }
  return gasRuns(check.parts).map(
    ({ from, to, gas }) =>
      html`<p class="efs-review-gas">${
        check.total === 1
          ? t('review.gasOverOne', { gas })
          : from === to
            ? t('review.gasOverPart', { part: from, gas })
            : t('review.gasOverParts', { from, to, gas })
      }</p>`,
  );
}
