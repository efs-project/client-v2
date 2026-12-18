// What tells apart a poll's choices that read the same (client-v2 issue 120): two page revisions
// both labelled "Community" read "Community → Community" in a change's review, and as two equal
// rows in the results. Free of Lit and of the SDK's code (its types only): from the poll's own
// choices, in their order, as the SDK opened them, each choice whose caption another shares gets
// a tell, the thing that differs, shortened (its revision or exact value; else its place in the
// list). A choice whose caption no other shares gets none: a poll whose captions are distinct
// shows no extra words. Display only: nothing here decides a vote, a tally or a send.

import type { PollChoice, PollChoice2, PollValue } from '@efs/sdk/integrations/biomapper';

/** A value as shown: a hex id or address (`id`), or a text value's own words (`text`). */
export interface ValueForm {
  readonly kind: 'id' | 'text';
  readonly text: string;
}

/**
 * What sets a choice apart from the others with its caption: its value, shortened (`short`), with
 * the whole of it (`full`) for the details; or, where values can't (one has none, or two are the
 * same, or read the same even whole), its place in the list (1 for the first), with its value
 * whole when it has one.
 */
export type Tell =
  | { readonly by: 'value'; readonly short: ValueForm; readonly full: ValueForm }
  | { readonly by: 'position'; readonly position: number; readonly full?: ValueForm };

/** A choice as the SDK opened it: /1 (a label and maybe a target) or /2 (a label and a value). */
export type TellChoice =
  | Pick<PollChoice, 'label' | 'target'>
  | Pick<PollChoice2, 'label' | 'value'>
  | { readonly label: string; readonly target?: string; readonly value?: PollValue };

/** Text values are cut here (code points) for the short form. */
const TEXT_SHORT = 24;

/**
 * An id as History and the rest of the File Browser shorten it (who.ts shortId, "0x1234…abcd"), so
 * a revision named here can be matched there by eye. Kept here so the tally stays light.
 */
const shortId = (id: string): string => (id.length > 12 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id);

/**
 * Captions that read the same to a person: compatibility forms, letter case, spacing, and code
 * points that draw nothing (zero widths, bidi marks) set aside. Wider than equality on purpose:
 * a tell shown where it wasn't strictly needed costs a few characters; one missing costs a
 * vote cast for the wrong choice.
 */
export function captionKey(label: string): string {
  return label
    .normalize('NFKC')
    .replace(/\p{Default_Ignorable_Code_Point}/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase();
}

/** A choice's value as shown whole: a /2 value, else a /1 target; undefined for neither. */
export function wholeValue(choice: TellChoice): ValueForm | undefined {
  const value = 'value' in choice ? choice.value : undefined;
  if (value !== undefined) {
    switch (value.kind) {
      case 'text':
        return { kind: 'text', text: value.text };
      case 'address':
        return { kind: 'id', text: value.address };
      default:
        return { kind: 'id', text: value.id };
    }
  }
  const target = 'target' in choice ? choice.target : undefined;
  return target === undefined ? undefined : { kind: 'id', text: target };
}

/** What makes two values the same value: their kind (a /2 value's own) and their words. */
function valueKey(choice: TellChoice): string | undefined {
  const value = 'value' in choice ? choice.value : undefined;
  if (value !== undefined)
    return value.kind === 'text'
      ? `text:${value.text}`
      : `${value.kind}:${(value.kind === 'address' ? value.address : value.id).toLowerCase()}`;
  const target = 'target' in choice ? choice.target : undefined;
  return target === undefined ? undefined : `target:${target.toLowerCase()}`;
}

function shortOf(v: ValueForm): ValueForm {
  if (v.kind === 'id') return { kind: 'id', text: shortId(v.text) };
  const cps = [...v.text];
  return cps.length > TEXT_SHORT
    ? { kind: 'text', text: `${cps.slice(0, TEXT_SHORT).join('')}…` }
    : v;
}

/** Whether every form reads differently from the others (ids alike in any letter case). */
function distinct(forms: readonly ValueForm[]): boolean {
  const seen = new Set(
    forms.map((f) => (f.kind === 'id' ? f.text.toLowerCase() : captionKey(f.text))),
  );
  return seen.size === forms.length;
}

/**
 * Each choice's tell, by index: undefined for a choice whose caption no other choice shares.
 * Within a group sharing a caption: every value present and different, the short forms when they
 * read differently, else the whole values when those do; otherwise each one's place in the list.
 */
export function choiceTells(choices: readonly TellChoice[]): readonly (Tell | undefined)[] {
  const tells: (Tell | undefined)[] = choices.map(() => undefined);
  const groups = new Map<string, number[]>();
  choices.forEach((c, i) => {
    const key = captionKey(c.label);
    const group = groups.get(key);
    if (group) group.push(i);
    else groups.set(key, [i]);
  });
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const members = group.map((i) => choices[i] as TellChoice);
    const values = members.map(wholeValue);
    const keys = members.map(valueKey);
    const allValued = values.every((v) => v !== undefined) && keys.every((k) => k !== undefined);
    const full = values as readonly ValueForm[];
    if (allValued && new Set(keys).size === keys.length) {
      const short = full.map(shortOf);
      const shown = distinct(short) ? short : distinct(full) ? full : undefined;
      if (shown) {
        group.forEach((i, n) => {
          tells[i] = { by: 'value', short: shown[n] as ValueForm, full: full[n] as ValueForm };
        });
        continue;
      }
    }
    group.forEach((i, n) => {
      const v = values[n];
      tells[i] = { by: 'position', position: i + 1, ...(v ? { full: v } : {}) };
    });
  }
  return tells;
}
