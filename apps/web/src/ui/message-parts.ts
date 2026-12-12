// A message with an element in place of one of its arguments ("{$author}'s" with a person in it):
// the message is formatted with a placeholder for that argument, then split around it, so the
// words and their order stay the catalog's and the element sits where the argument would. MF2
// wraps each argument in bidi isolates (FSI … PDI); the element isolates itself (dir="auto" where
// it holds data), so those two marks around the placeholder are dropped. Pure.

import type { MessageId, MessageValues, Translator } from './i18n.ts';

const OPEN = '\uE000';
const CLOSE = '\uE001';
const PLACE = /\u2068?\uE000([^\uE001]*)\uE001\u2069?/g;

/**
 * `id` formatted with `values`, each argument named in `parts` replaced by its part (anything Lit
 * renders). An argument the message doesn't use is simply absent.
 */
export function messageParts<T>(
  t: Translator['t'],
  id: MessageId,
  values: MessageValues,
  parts: Readonly<Record<string, T>>,
): (string | T)[] {
  const all: Record<string, string | number> = { ...values };
  for (const key of Object.keys(parts)) all[key] = `${OPEN}${key}${CLOSE}`;
  const text = t(id, all);
  const out: (string | T)[] = [];
  let at = 0;
  for (const m of text.matchAll(PLACE)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    const part = parts[m[1] as string];
    if (part !== undefined) out.push(part);
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}
