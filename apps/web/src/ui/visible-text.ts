// Text a person must see as written, never as it would act (PM, 2026-11-26). A tag word or a
// tag's label may hold characters that act instead of showing: a bidi override that reorders the
// sentence around it, an invisible joiner, a control. They come back as parts: runs of text, and
// each hidden code point on its own. Rendered (visible), a hidden code point is its own element,
// a small pill ("U+202E", read as "hidden character U+202E"), so no text, a literal "[U+202E]"
// included, can pass for one. In plain-text contexts (an attribute, the title, the clipboard) it is
// the bracket form, "[U+202E]", where a look-alike is cosmetic, never a spoof of the page.
//
// Three rule sets (one per kind, wherever it is drawn):
// - a word (wordParts): controls, invisible format characters, surrogates, private-use and
//   unassigned code points, line and paragraph separators, every space but the plain one, and
//   combining marks past the second in a row; capped at 64 characters;
// - a label, a tag's display name (labelParts): lighter, since a label's spaces, joiners and marks
//   are its own. C0 and C1 controls, every format character except ZWNJ and ZWJ (a well-formed
//   emoji tag sequence, a subdivision flag, stays as written), line and paragraph separators,
//   surrogates, private-use code points, noncharacters, and combining marks past the fourth in a
//   row; capped at the chain's 255 bytes. Every name (file, folder, entry, network, tag) is a label;
// - free text (freeParts: a comment, a poll's question, a choice's words): the label's rule, but
//   bidi marks and paired isolates and embeddings stay applied, so the text stays balanced (below).
// Labels arrive through the person's RPC, which can lie, so the chain's own text grammar is not
// the only line of defence.

import { html } from './element.ts';
import type { Translator } from './i18n.ts';

/** A run of text, or one code point shown instead of applied. */
export type VisiblePart = string | { readonly hidden: number };
export type VisibleParts = readonly VisiblePart[];

const WORD_HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Zs}]/u;
const LABEL_HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}]/u;
const MARK = /\p{M}/u;
const ZWNJ = 0x200c;
const ZWJ = 0x200d;
const BLACK_FLAG = 0x1f3f4;
const TAG_FIRST = 0xe0020;
const TAG_LAST = 0xe007e;
const CANCEL_TAG = 0xe007f;

/** The chain's limit on a label's text, in UTF-8 bytes. */
export const LABEL_MAX_BYTES = 255;
/** A word shown is cut after this many characters. */
const WORD_MAX = 64;

const isNoncharacter = (cp: number): boolean =>
  (cp >= 0xfdd0 && cp <= 0xfdef) || (cp & 0xfffe) === 0xfffe;
const utf8Length = (cp: number): number => (cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4);

/** Appends to `parts`, joining runs of text. */
function push(parts: VisiblePart[], part: VisiblePart): void {
  const last = parts.at(-1);
  if (typeof part === 'string' && typeof last === 'string') parts[parts.length - 1] = last + part;
  else parts.push(part);
}

/** A tag word as shown: see the header. */
export function wordParts(text: string, max = WORD_MAX): VisibleParts {
  const parts: VisiblePart[] = [];
  let n = 0;
  let marks = 0;
  for (const ch of text) {
    if (n === max) {
      push(parts, '…');
      break;
    }
    const cp = ch.codePointAt(0) ?? 0;
    marks = MARK.test(ch) ? marks + 1 : 0;
    const hidden = (WORD_HIDDEN.test(ch) && cp !== 0x20) || marks > 2;
    push(parts, hidden ? { hidden: cp } : ch);
    n++;
  }
  return parts;
}

/** Where a well-formed emoji tag sequence (🏴 + tag characters + CANCEL TAG) starting at `i` ends. */
function tagSequenceEnd(cps: readonly number[], i: number): number | undefined {
  if (cps[i] !== BLACK_FLAG) return undefined;
  let j = i + 1;
  while (j < cps.length && (cps[j] ?? 0) >= TAG_FIRST && (cps[j] ?? 0) <= TAG_LAST) j++;
  return j > i + 1 && cps[j] === CANCEL_TAG ? j : undefined;
}

/**
 * The label rule's walk (labelParts, freeParts): emoji tag sequences whole, combining marks past
 * the fourth in a row shown, `hidden(cp, i)` for the rest; cut at `maxBytes` when given.
 */
function lightParts(
  cps: readonly number[],
  hidden: (cp: number, at: number) => boolean,
  maxBytes?: number,
): VisibleParts {
  const parts: VisiblePart[] = [];
  let bytes = 0;
  let marks = 0;
  for (let i = 0; i < cps.length; i++) {
    // A flag such as 🏴 England is one emoji tag sequence: kept whole, as written.
    const end = tagSequenceEnd(cps, i);
    const run = end === undefined ? [cps[i] ?? 0] : cps.slice(i, end + 1);
    const size = run.reduce((sum, cp) => sum + utf8Length(cp), 0);
    if (maxBytes !== undefined && bytes + size > maxBytes) {
      push(parts, '…');
      break;
    }
    bytes += size;
    if (end !== undefined) {
      push(parts, String.fromCodePoint(...run));
      marks = 0;
      i = end;
      continue;
    }
    const cp = run[0] ?? 0;
    const ch = String.fromCodePoint(cp);
    marks = MARK.test(ch) ? marks + 1 : 0;
    push(parts, hidden(cp, i) || marks > 4 ? { hidden: cp } : ch);
  }
  return parts;
}

const codePoints = (text: string): number[] => [...text].map((ch) => ch.codePointAt(0) ?? 0);

/** The label rule's hidden code points (marks aside): see the header. */
const labelHidden = (cp: number): boolean =>
  (LABEL_HIDDEN.test(String.fromCodePoint(cp)) && cp !== ZWNJ && cp !== ZWJ) || isNoncharacter(cp);

/**
 * A tag's label, a file, folder or entry name, a network's or a tag's name, as shown: see the
 * header. The one rule for names, wherever they are drawn.
 */
export function labelParts(text: string): VisibleParts {
  return lightParts(codePoints(text), labelHidden, LABEL_MAX_BYTES);
}

// Free text (a comment, a poll's question, a choice's words): text in Arabic or Hebrew needs its
// bidi marks and isolates, so they stay applied where they can do no harm outside the text:
// - LRM, RLM and ALM, always (they only mark a direction);
// - an isolate (LRI, RLI, FSI … PDI) or an embedding (LRE, RLE … PDF) whose opener and closer pair
//   up in the text, in one paragraph, nested properly; the pairing is the Unicode Bidirectional
//   Algorithm's (UAX #9 BD9): a PDI closes the nearest open isolate and every embedding opened
//   inside it, a PDF only an embedding opened after the last open isolate.
// Shown instead (pills): overrides (LRO, RLO), which reorder letters themselves, and every opener
// or closer left unpaired: a lone PDI would close the isolate the page puts around the text, and
// what follows it (the review's own lines) would then take the text's direction (2026-12-11: a lone
// PDI then an RLO escapes an isolate in every engine). What is left is balanced, so the element's
// own isolation holds. Everything else as for a label (no length cap: the text's own rules cap it).
// Display only: the stored text is never changed.

const LRM = 0x200e;
const RLM = 0x200f;
const ALM = 0x061c;
const LRE = 0x202a;
const RLE = 0x202b;
const PDF = 0x202c;
const LRI = 0x2066;
const RLI = 0x2067;
const FSI = 0x2068;
const PDI = 0x2069;
/** Paragraph separators (bidi class B): every isolate and embedding ends at one. */
const PARAGRAPH = new Set([0x0a, 0x0d, 0x1c, 0x1d, 0x1e, 0x85, 0x2029]);
/** Text's own line breaks and tabs: whitespace, never a pill. */
const TEXT_SPACE = new Set([0x09, 0x0a, 0x0d]);
/** Deeper than this, an opener is shown (engines stop nesting at 125; we stop well before). */
const MAX_NESTING = 64;

/**
 * The positions (code point indexes) of the isolate and embedding openers and closers in `cps` that
 * pair up, as the bidi algorithm pairs them, within one paragraph. Overrides never pair here.
 */
export function pairedControls(cps: readonly number[]): ReadonlySet<number> {
  const paired = new Set<number>();
  const open: { readonly at: number; readonly isolate: boolean }[] = [];
  for (let i = 0; i < cps.length; i++) {
    const cp = cps[i] ?? 0;
    if (PARAGRAPH.has(cp)) open.length = 0;
    else if (cp === LRI || cp === RLI || cp === FSI || cp === LRE || cp === RLE) {
      if (open.length < MAX_NESTING) open.push({ at: i, isolate: cp >= LRI });
    } else if (cp === PDI) {
      const j = open.findLastIndex((o) => o.isolate);
      const opener = open[j];
      if (opener) {
        paired.add(opener.at).add(i);
        open.length = j;
      }
    } else if (cp === PDF) {
      const top = open.at(-1);
      if (top && !top.isolate) {
        paired.add(top.at).add(i);
        open.pop();
      }
    }
  }
  return paired;
}

const BIDI_PAIRING = new Set([LRE, RLE, PDF, LRI, RLI, FSI, PDI]);

/**
 * Free text (a comment, a poll's question, a choice's words) as shown: see above. The one rule for
 * free text, wherever it is drawn.
 */
export function freeParts(text: string): VisibleParts {
  const cps = codePoints(text);
  const paired = pairedControls(cps);
  return lightParts(cps, (cp, at) => {
    if (BIDI_PAIRING.has(cp)) return !paired.has(at);
    if (cp === LRM || cp === RLM || cp === ALM || TEXT_SPACE.has(cp)) return false;
    return labelHidden(cp);
  });
}

/** A hidden code point's name: "U+202E". */
export const codeName = (cp: number): string =>
  `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;

/** The bracket form, for plain-text contexts (attributes, the title, the clipboard). */
export function plainVisible(parts: VisibleParts): string {
  return parts.map((p) => (typeof p === 'string' ? p : `[${codeName(p.hidden)}]`)).join('');
}

/**
 * Parts as page content: text as text, each hidden code point as its own pill element, so no text
 * can pass for one. Lit text bindings only, never markup. The pill shows "U+202E"; its brackets are
 * there but drawn at no size (`.efs-copy-bracket`), so a selection copies the bracket form,
 * "[U+202E]", as every plain-text place does (PM 2026-12-13; measured in Chromium, Firefox and
 * WebKit alike).
 */
export function visible(parts: VisibleParts, t: Translator['t']) {
  return parts.map((p) =>
    typeof p === 'string'
      ? p
      : html`<span
          class="efs-hidden-char"
          role="img"
          aria-label=${t('ui.hiddenChar', { code: codeName(p.hidden) })}
          ><span class="efs-copy-bracket">[</span>${codeName(p.hidden)}<span
            class="efs-copy-bracket"
            >]</span
          ></span
        >`,
  );
}

/** Plain-text forms (kept for attributes and anything that can't hold an element). */
export const visibleText = (text: string, max = WORD_MAX): string =>
  plainVisible(wordParts(text, max));
export const labelText = (text: string): string => plainVisible(labelParts(text));
export const freeText = (text: string): string => plainVisible(freeParts(text));
