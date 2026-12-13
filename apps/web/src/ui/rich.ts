// A message whose arguments may be shown parts (ui/visible-text.ts): a tag word or a label with
// its hidden code points as pills, inside a translated sentence. The message is formatted with a
// private-use placeholder for each such argument, then each placeholder is replaced by its parts,
// rendered. No data can forge a placeholder: wordParts and labelParts show every private-use code
// point, a plain argument has them replaced here, and the catalogue check refuses them in
// translations (tools/build/check-messages.ts). The message's own bidi isolate stays around each
// argument.

import type { MessageId, Translator } from './i18n.ts';
import { type VisibleParts, visible } from './visible-text.ts';

const FIRST = 0xe000;
const PLACEHOLDER = /[\uE000-\uE0FF]/gu;

export type RichValues = Readonly<Record<string, string | number | VisibleParts>>;

/**
 * Message values whose strings are all one kind of data (names, or free text), as shown parts by
 * that kind's rule (ui/visible-text.ts labelParts or freeParts), for tRich. Numbers stay numbers.
 */
export function shownValues(
  values: Readonly<Record<string, string | number>> | undefined,
  parts: (text: string) => VisibleParts,
): RichValues {
  return Object.fromEntries(
    Object.entries(values ?? {}).map(([k, v]) => [k, typeof v === 'string' ? parts(v) : v]),
  );
}

/**
 * `t(id, values)` as page content, with each parts argument rendered (pills for hidden code points).
 * `wrap` puts a parts argument, rendered, inside an element of the caller's (a link), by its key.
 */
export function tRich(
  t: Translator['t'],
  id: MessageId,
  values: RichValues,
  wrap?: Readonly<Record<string, (shown: unknown) => unknown>>,
) {
  const plain: Record<string, string | number> = {};
  const rich: VisibleParts[] = [];
  const keys: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === 'string') plain[key] = value.replace(PLACEHOLDER, '�');
    else if (typeof value === 'number') plain[key] = value;
    else {
      plain[key] = String.fromCodePoint(FIRST + rich.length);
      rich.push(value);
      keys.push(key);
    }
  }
  const text = t(id, plain);
  const out: unknown[] = [];
  let last = 0;
  for (const m of text.matchAll(PLACEHOLDER)) {
    const at = m.index ?? 0;
    out.push(text.slice(last, at));
    const index = (m[0].codePointAt(0) ?? FIRST) - FIRST;
    const parts = rich[index];
    const around = wrap?.[keys[index] ?? ''];
    const shown = parts ? visible(parts, t) : '�';
    out.push(parts && around ? around(shown) : shown);
    last = at + m[0].length;
  }
  out.push(text.slice(last));
  return out;
}
