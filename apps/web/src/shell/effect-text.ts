// A plan's effect codes (the SDK's EffectView: `code` and string `args`) in the person's words.
// The mapping table for effects the client says by name, shared by the save review and the saves
// banner: one row per code. An effect code not in the table says nothing here (undefined), so an
// unknown or newer code never renders raw; the SDK's own `text` is English for logs, never shown.
//
// Rows:
// - `tags.typed` (TYPED_EFFECT, sdk-v2 2b1535d): a save keeps the writer's typed spelling of a word
//   as their "und" label on its page. Its args name the word, not the spelling, so the spelling
//   comes from the review that planned it (`typedOf`); without one (a save resumed after a
//   reload), the word: "Keep the spelling typed for music".

import type { Translator } from '../ui/i18n.ts';
import { tRich } from '../ui/rich.ts';
import { labelParts, wordParts } from '../ui/visible-text.ts';

/** An effect as the SDK gives it (EffectView), as far as the table reads it. */
export interface EffectLike {
  readonly code: string;
  readonly args: Readonly<Record<string, string>>;
}

/** A typed spelling by its word, from the review that planned the save, when it is at hand. */
export type TypedOf = (word: string) => string | undefined;

type Row = (t: Translator['t'], args: EffectLike['args'], typedOf?: TypedOf) => unknown;

const EFFECT_TEXT: Readonly<Record<string, Row>> = {
  'tags.typed': (t, args, typedOf) => {
    const word = args.word ?? '';
    const typed = word ? typedOf?.(word) : undefined;
    return typed !== undefined
      ? tRich(t, 'effect.tagsTyped', { typed: labelParts(typed) })
      : tRich(t, 'effect.tagsTypedWord', { word: wordParts(word) });
  },
};

/** The effect in words (page content), or undefined for a code the table doesn't name. */
export function effectText(
  t: Translator['t'],
  effect: EffectLike,
  typedOf?: TypedOf,
): unknown | undefined {
  const row = Object.hasOwn(EFFECT_TEXT, effect.code) ? EFFECT_TEXT[effect.code] : undefined;
  return row?.(t, effect.args, typedOf);
}

/** Whether the table names this code (the rest say nothing). */
export const namedEffect = (code: string): boolean => Object.hasOwn(EFFECT_TEXT, code);
