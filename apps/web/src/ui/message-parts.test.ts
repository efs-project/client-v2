import { describe, expect, it } from 'vitest';
import type { MessageValues } from './i18n.ts';
import { messageParts } from './message-parts.ts';

// A stand-in for MF2's formatting: each argument in bidi isolates, as the catalog's formatter does.
const fake =
  (pattern: string) =>
  (_id: string, values?: MessageValues): string =>
    pattern.replace(/\{\$(\w+)\}/g, (_, k: string) => `\u2068${values?.[k] ?? ''}\u2069`);

describe('messageParts', () => {
  it('puts the part where its argument was, dropping the isolates around it', () => {
    const t = fake("{$author}'s") as never;
    expect(messageParts(t, 'files.whose.author', {}, { author: 'P' })).toEqual(['P', "'s"]);
  });

  it('keeps the other arguments and the words around the part', () => {
    const t = fake('Asked by {$who} on {$day}') as never;
    expect(messageParts(t, 'files.whose.author', { day: 'Monday' }, { who: 'P' })).toEqual([
      'Asked by ',
      'P',
      ' on \u2068Monday\u2069',
    ]);
  });

  it('is the whole text when the message has no such argument', () => {
    const t = fake('yours') as never;
    expect(messageParts(t, 'files.whose.author', {}, { author: 'P' })).toEqual(['yours']);
  });
});
