// The EFS Markdown subset, parsed to plain data (docs/design/readme-markdown-options.md, (a)).
//
// - Blocks: ATX headings, paragraphs (soft and hard line breaks), fenced code, ordered and
//   unordered lists (nested by indentation), blockquotes, thematic breaks.
// - Inline: emphasis, strong, code spans, links and autolinks, backslash escapes.
// - Left out on purpose: raw HTML (it stays text), images (their alt text stays), tables, setext
//   headings and lazy continuation lines. Where this differs from CommonMark, this file is the
//   EFS Markdown subset.
// - It never produces HTML: markdown-view.ts renders this tree with Lit, which escapes every
//   text value, and decides which links may be links.
// - Any author a reader can see can write the text (up to the Preview's 200,000 characters), so
//   every scan here costs about the length of the text (times the nesting depth, which is
//   bounded), never its square: markdown.test.ts times each marker run.

export type Inline =
  | { readonly t: 'text'; readonly v: string }
  | { readonly t: 'em' | 'strong'; readonly c: readonly Inline[] }
  | { readonly t: 'code'; readonly v: string }
  | { readonly t: 'link'; readonly href: string; readonly c: readonly Inline[] }
  | { readonly t: 'br'; readonly hard: boolean };

export type Block =
  | { readonly t: 'p'; readonly c: readonly Inline[] }
  | { readonly t: 'h'; readonly level: number; readonly c: readonly Inline[] }
  | { readonly t: 'code'; readonly lang: string; readonly v: string }
  | { readonly t: 'quote'; readonly c: readonly Block[] }
  | { readonly t: 'ul'; readonly items: readonly (readonly Block[])[] }
  | { readonly t: 'ol'; readonly start: number; readonly items: readonly (readonly Block[])[] }
  | { readonly t: 'hr' };

const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const QUOTE = /^ {0,3}> ?/;
const LIST = /^( {0,3})([-*+]|(\d{1,9})[.)])( +|$)(.*)$/;
const ESCAPABLE = '\\`*_{}[]()#+-.!<>|~';
// "." stops at U+2028 and U+2029, so FENCE and LIST never match a line holding one. Testing for
// them first gives the same answer and spares the regex a backtrack through a long run before it.
const SEPARATOR = /[\u2028\u2029]/;

/**
 * How deep blocks (quotes and list items) and inlines (emphasis, links and images) may nest; a
 * marker deeper than this stays text. The reason is the JavaScript stack, and the cost: each level
 * is parsed (and rendered, markdown-view.ts) by a call of its own that reads its text again, so a
 * 200,000-character line of "> " or "[a](b)" nested in itself would overflow the stack, and the
 * work grows as the depth times the length. Real documents nest a few levels; this is far above.
 */
export const MAX_NESTING = 256;

const blank = (line: string) => line.trim() === '';
const indentOf = (line: string) => line.length - line.trimStart().length;
const spaceOrTab = (ch: string | undefined) => ch === ' ' || ch === '\t';

export function parseMarkdown(src: string): Block[] {
  return blocks(src.replace(/\r\n?/g, '\n').split('\n'), 0);
}

/**
 * An ATX heading's level and text, or undefined. By index: the regex this replaces backtracked
 * through a long run of spaces (its square). The same answers: up to three spaces, one to six "#",
 * then the end or a space or tab; a closing run of "#" after a space or tab is dropped; a line
 * holding U+2028 or U+2029 is no heading.
 */
function atx(line: string): { level: number; text: string } | undefined {
  let s = 0;
  while (s < 3 && line[s] === ' ') s++;
  let h = s;
  while (line[h] === '#') h++;
  const level = h - s;
  if (level < 1 || level > 6 || (h < line.length && !spaceOrTab(line[h]))) return undefined;
  if (SEPARATOR.test(line)) return undefined;
  let b = h;
  while (spaceOrTab(line[b])) b++;
  let e = line.length;
  while (e > b && spaceOrTab(line[e - 1])) e--;
  let k = e;
  while (k > b && line[k - 1] === '#') k--;
  const end = k < e && k > b && spaceOrTab(line[k - 1]) ? k : e;
  return { level, text: line.slice(b, end).trim() };
}

/**
 * A thematic break: up to three spaces, then three or more of one of "-", "*", "_" with only
 * spaces and tabs between and after. By index, as the regex it replaces backtracked.
 */
function hr(line: string): boolean {
  let s = 0;
  while (s < 3 && line[s] === ' ') s++;
  const c = line[s];
  if (c !== '-' && c !== '*' && c !== '_') return false;
  let n = 0;
  for (let k = s; k < line.length; k++) {
    if (line[k] === c) n++;
    else if (!spaceOrTab(line[k])) return false;
  }
  return n >= 3;
}

const fenceOf = (line: string) => (SEPARATOR.test(line) ? null : FENCE.exec(line));
const listOf = (line: string) => (SEPARATOR.test(line) ? null : LIST.exec(line));

/** Whether a line can end a paragraph by starting another block (`nest`: quotes and lists may). */
function interrupts(line: string, nest: boolean): boolean {
  if (atx(line) || fenceOf(line) || hr(line) || (nest && QUOTE.test(line))) return true;
  const m = nest ? listOf(line) : null;
  // An ordered list interrupts a paragraph only from 1 ("2026. was a year" stays text).
  return m !== null && m[5] !== '' && (m[3] === undefined || m[3] === '1');
}

function blocks(lines: readonly string[], depth: number): Block[] {
  // MAX_NESTING containers deep, a quote or list marker starts no container: its line is text.
  const nest = depth < MAX_NESTING;
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] as string;
    if (blank(line)) {
      i++;
      continue;
    }
    const fence = fenceOf(line);
    if (fence && !(fence[2]?.startsWith('`') && fence[3]?.includes('`'))) {
      const indent = fence[1]?.length ?? 0;
      const marker = fence[2] as string;
      const close = new RegExp(
        `^ {0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}[ \\t]*$`,
      );
      const body: string[] = [];
      i++;
      while (i < lines.length && !close.test(lines[i] as string)) {
        const l = lines[i] as string;
        body.push(l.slice(Math.min(indent, indentOf(l))));
        i++;
      }
      i++;
      out.push({
        t: 'code',
        lang: (fence[3] ?? '').trim().split(/\s+/)[0] ?? '',
        v: body.join('\n'),
      });
      continue;
    }
    const heading = atx(line);
    if (heading) {
      out.push({ t: 'h', level: heading.level, c: parseInline(heading.text) });
      i++;
      continue;
    }
    if (hr(line)) {
      out.push({ t: 'hr' });
      i++;
      continue;
    }
    if (nest && QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i] as string)) {
        inner.push((lines[i] as string).replace(QUOTE, ''));
        i++;
      }
      out.push({ t: 'quote', c: blocks(inner, depth + 1) });
      continue;
    }
    const item = nest ? listOf(line) : null;
    if (item && item[5] !== undefined) {
      const ordered = item[3] !== undefined;
      const items: Block[][] = [];
      while (i < lines.length) {
        const m = listOf(lines[i] as string);
        if (!m || (m[3] !== undefined) !== ordered) break;
        const spaces = (m[4] ?? '').length;
        const offset =
          (m[1] ?? '').length + (m[2] ?? '').length + (spaces > 4 || spaces === 0 ? 1 : spaces);
        const own = [m[5] ?? ''];
        i++;
        while (i < lines.length) {
          const l = lines[i] as string;
          if (blank(l)) {
            let j = i;
            while (j < lines.length && blank(lines[j] as string)) j++;
            if (j < lines.length && indentOf(lines[j] as string) >= offset) {
              for (; i < j; i++) own.push('');
              continue;
            }
            break;
          }
          if (indentOf(l) < offset) break;
          own.push(l.slice(offset));
          i++;
        }
        items.push(blocks(own, depth + 1));
        // Blank lines between two items of the same list don't end it.
        let j = i;
        while (j < lines.length && blank(lines[j] as string)) j++;
        const next = j < lines.length ? listOf(lines[j] as string) : null;
        if (next && (next[3] !== undefined) === ordered) i = j;
        else break;
      }
      out.push(ordered ? { t: 'ol', start: Number(item[3]), items } : { t: 'ul', items });
      continue;
    }
    const para = [line.trimStart()];
    i++;
    while (
      i < lines.length &&
      !blank(lines[i] as string) &&
      !interrupts(lines[i] as string, nest)
    ) {
      para.push((lines[i] as string).trimStart());
      i++;
    }
    out.push({ t: 'p', c: parseInline(para.join('\n').trimEnd()) });
  }
  return out;
}

/** Appends `node`, joining it to a text node before it. */
function push(out: Inline[], node: Inline): void {
  const last = out.at(-1);
  if (node.t === 'text' && last?.t === 'text')
    out[out.length - 1] = { t: 'text', v: last.v + node.v };
  else out.push(node);
}

/** The text of inlines, for an image's alt text. */
function plain(nodes: readonly Inline[]): string {
  return nodes
    .map((n) =>
      n.t === 'text' || n.t === 'code' ? n.v : n.t === 'br' ? ' ' : 'c' in n ? plain(n.c) : '',
    )
    .join('');
}

/**
 * Indexes over the text of one parseInline call, built once on first use and shared by the calls
 * nested in it (emphasis, link and alt text), each of which reads a slice of the same text at its
 * offset. A nested slice starts after "[", "*" or "_" and ends before "]", "*" or "_", so no escape
 * pair and no backtick run crosses its edges, and the answers below hold in the slice as well.
 */
interface Source {
  readonly src: string;
  /** For each "[", its closing "]" as linkAt's scan finds it: -1 none, -2 the "[" is escaped. */
  close?: Int32Array;
  /** The starts of the backtick runs, ascending, by run length. */
  ticks?: Map<number, number[]>;
  /** Per position, where the run of its character ends (0: not yet known); see runFrom. */
  ends?: Int32Array;
  /** The inline lists unlinked() already made link-free; see unlinked. */
  linkFree?: WeakSet<readonly Inline[]>;
}

/** One parseInline call: its slice of the shared text, its depth, and its own closer memo. */
interface Span {
  readonly source: Source;
  readonly off: number;
  readonly depth: number;
  /** Per position, one bit per emphasis kind (kindBit) whose scan from there finds no closer. */
  failed?: Uint8Array;
}

function closeTable(source: Source): Int32Array {
  if (source.close) return source.close;
  const { src } = source;
  const close = new Int32Array(src.length).fill(-1);
  const open: number[] = [];
  for (let j = 0; j < src.length; j++) {
    const ch = src[j];
    if (ch === '\\') {
      if (src[j + 1] === '[') close[j + 1] = -2;
      j++;
      continue;
    }
    if (ch === '[') open.push(j);
    else if (ch === ']' && open.length > 0) close[open.pop() as number] = j;
  }
  source.close = close;
  return close;
}

/** The length of the run of `ch` starting at `at`. */
function runOf(src: string, at: number, ch: string): number {
  let n = 0;
  while (src[at + n] === ch) n++;
  return n;
}

/**
 * The length of the run of `src[at]` from `at` in `src` (the span's slice), as runOf counts it.
 * Where each run ends is remembered in the text's `ends`: closer() asks from every delimiter of a
 * long run of "*" or "_" (every one of them is an opener), and counting to the run's end each
 * time was the square of the run. A run's end in the whole text, cut at the slice's end, is its
 * end in the slice (a slice starts after a character that ends any run before it).
 */
function runFrom(src: string, span: Span, at: number): number {
  const source = span.source;
  const all = source.src;
  source.ends ??= new Int32Array(all.length);
  const ends = source.ends;
  const start = span.off + at;
  const ch = all[start];
  let e = start;
  while (e < all.length && all[e] === ch) {
    const known = ends[e] as number;
    if (known !== 0) {
      e = known;
      break;
    }
    e++;
  }
  // Every run end is after its position, so 0 means "not yet known"; the known part of a run
  // is always its tail, so filling stops at the first known position.
  for (let p = start; p < e && ends[p] === 0; p++) ends[p] = e;
  return Math.min(e, span.off + src.length) - start;
}

/**
 * Where the first backtick run of exactly `len` starts at or after `from` in `src` (the span's
 * slice), or -1: one table of runs per text and a binary search, not a scan of the rest per run.
 */
function tickRun(src: string, span: Span, len: number, from: number): number {
  const source = span.source;
  if (!source.ticks) {
    const ticks = new Map<number, number[]>();
    const all = source.src;
    for (let j = 0; j < all.length; ) {
      if (all[j] !== '`') {
        j++;
        continue;
      }
      const r = runOf(all, j, '`');
      const list = ticks.get(r);
      if (list) list.push(j);
      else ticks.set(r, [j]);
      j += r;
    }
    source.ticks = ticks;
  }
  const list = source.ticks.get(len);
  if (!list) return -1;
  const at = span.off + from;
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((list[mid] as number) < at) lo = mid + 1;
    else hi = mid;
  }
  const k = lo < list.length ? (list[lo] as number) - span.off : -1;
  return k >= 0 && k < src.length ? k : -1;
}

const DESTINATION =
  /[ \t]*(?:<([^<>\n]*)>|([^\s()<>]*(?:\([^\s()<>]*\)[^\s()<>]*)*))(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?[ \t]*\)/y;

/**
 * `[text](href "title")` at `at`: where its text is, its href and where it ends; undefined when it
 * isn't one.
 */
function linkAt(
  src: string,
  span: Span,
  at: number,
): { from: number; to: number; href: string; end: number } | undefined {
  // The closing bracket is the first "]" at which the brackets from `at` balance, escapes
  // skipped: looked up in the text's table (a scan to the end per "[" cost a run's square).
  const found = closeTable(span.source)[span.off + at] as number;
  let close = found >= 0 && found - span.off < src.length ? found - span.off : -1;
  if (found === -2) {
    // An escaped "[", which parseInline never asks about (it reads "\[" as an escape): scan.
    let depth = 0;
    for (let j = at; j < src.length; j++) {
      const ch = src[j];
      if (ch === '\\') {
        j++;
        continue;
      }
      if (ch === '[') depth++;
      else if (ch === ']' && --depth === 0) {
        close = j;
        break;
      }
    }
  }
  if (close < 0 || src[close + 1] !== '(') return undefined;
  DESTINATION.lastIndex = close + 2;
  const m = DESTINATION.exec(src);
  if (!m) return undefined;
  return { from: at + 1, to: close, href: m[1] ?? m[2] ?? '', end: close + 2 + m[0].length };
}

const word = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

/** One bit per emphasis kind: "*" or "_", one or two long. */
const kindBit = (ch: string, len: number) => 1 << ((ch === '*' ? 0 : 2) + len - 1);

/**
 * Where an emphasis run of `len` (1: em, 2: strong) opened before `from` closes: a run of exactly
 * `len`, not after whitespace (and for "_" not inside a word). Code spans and escapes are skipped,
 * and so is a whole nested span of the other length, so "*a **b** c*" closes at the last "*".
 *
 * The scan from a position always ends the same way, so each position a scan found no closer
 * from is remembered in `span.failed`, and a later scan that reaches it stops there: across all
 * the openers of one span, each position is scanned about once per kind (a scan per opener to the
 * end of the text was the square of "**a " repeated). A nested span is a frame on a heap stack,
 * not a call, as "*a **b *c **d …" nests as deep as the text is long.
 */
function closer(src: string, span: Span, from: number, len: number, ch: string): number {
  span.failed ??= new Uint8Array(src.length);
  const failed = span.failed;
  // Each frame: its run length, where it is, where its seen positions start in `seen`, and the
  // length of the run whose nested span it waits on (0: none).
  const frames: { len: number; j: number; base: number; wait: number }[] = [
    { len, j: from, base: 0, wait: 0 },
  ];
  const seen: number[] = [];
  let returned: number | undefined;
  for (;;) {
    const f = frames[frames.length - 1] as (typeof frames)[number];
    if (returned !== undefined) {
      // The nested span of the other length closed at `returned`: go past it, or past its opener.
      f.j = returned >= 0 ? returned + (3 - f.len) : f.j + f.wait;
      f.wait = 0;
      returned = undefined;
    }
    const bit = kindBit(ch, f.len);
    let result: number | undefined;
    while (result === undefined) {
      const j = f.j;
      if (j >= src.length || ((failed[j] as number) & bit) !== 0) {
        result = -1;
        break;
      }
      seen.push(j);
      const c = src[j];
      if (c === '\\') {
        f.j = j + 2;
        continue;
      }
      if (c === '`') {
        const r = runFrom(src, span, j);
        const k = tickRun(src, span, r, j + r);
        f.j = k >= 0 ? k + r : j + r;
        continue;
      }
      if (c !== ch) {
        f.j = j + 1;
        continue;
      }
      const n = runFrom(src, span, j);
      if (n === f.len) {
        const before = src[j - 1];
        if (before !== undefined && !/\s/.test(before) && (ch === '*' || !word(src[j + n]))) {
          result = j;
          break;
        }
        f.j = j + n;
        continue;
      }
      // A nested span of the other length: skip all of it, when it closes.
      if ((n === 1 || n === 2) && n !== f.len) {
        f.wait = n;
        frames.push({ len: n, j: j + n, base: seen.length, wait: 0 });
        break;
      }
      f.j = j + n;
    }
    if (result === undefined) continue;
    if (result < 0) {
      for (let s = f.base; s < seen.length; s++) {
        const at = seen[s] as number;
        failed[at] = (failed[at] as number) | bit;
      }
    }
    seen.length = f.base;
    frames.pop();
    if (frames.length === 0) return result;
    returned = result;
  }
}

const BARE = /https:\/\/[^\s<>]*/y;

/**
 * The bare https: address at `at` in `src`, or undefined when nothing follows the scheme. One pass
 * (PM, 2026-12-14): the brackets are counted once and the tail is trimmed by index, so a long run
 * of closing brackets or dots after an address costs its length, not its square (any author in
 * view can write a 200,000-character line).
 */
function bareAddress(src: string, at: number): string | undefined {
  BARE.lastIndex = at;
  const v = (BARE.exec(src) as RegExpExecArray)[0];
  let opens = 0;
  let closes = 0;
  for (let k = 0; k < v.length; k++) {
    if (v[k] === '(') opens++;
    else if (v[k] === ')') closes++;
  }
  let end = v.length;
  while (end > 0) {
    const last = v[end - 1] as string;
    if (last === ')') {
      if (closes <= opens) break;
      closes--;
    } else if (last === '(') {
      // An opening bracket ends the trim: it is part of the address.
      break;
    } else if (!/[.,;:!?'"*_~]/.test(last)) break;
    end--;
  }
  return end > 'https://'.length ? v.slice(0, end) : undefined;
}

/**
 * A link's own text never holds a link (a bare address inside `[…](…)` stays its words).
 * `linkFree` holds the lists already unlinked (each link's own text is one), which are returned
 * as they are: re-walking them at every link around them cost the depth times the length.
 */
function unlinked(nodes: readonly Inline[], linkFree: WeakSet<readonly Inline[]>): Inline[] {
  if (linkFree.has(nodes)) return nodes as Inline[];
  const out = nodes.flatMap((n): Inline[] =>
    n.t === 'link'
      ? unlinked(n.c, linkFree)
      : n.t === 'em' || n.t === 'strong'
        ? [linkFree.has(n.c) ? n : { t: n.t, c: unlinked(n.c, linkFree) }]
        : [n],
  );
  linkFree.add(out);
  return out;
}

export function parseInline(src: string): Inline[] {
  return inline(src, { source: { src }, off: 0, depth: 0 });
}

function inline(src: string, span: Span): Inline[] {
  // MAX_NESTING spans deep, emphasis and link markers open nothing: they stay text.
  const nest = span.depth < MAX_NESTING;
  const nested = (from: number, to: number) =>
    inline(src.slice(from, to), {
      source: span.source,
      off: span.off + from,
      depth: span.depth + 1,
    });
  const out: Inline[] = [];
  let buf = '';
  const flush = () => {
    if (buf) push(out, { t: 'text', v: buf });
    buf = '';
  };
  let i = 0;
  while (i < src.length) {
    const ch = src[i] as string;
    const next = src[i + 1];
    if (ch === '\\' && next === '\n') {
      flush();
      out.push({ t: 'br', hard: true });
      i += 2;
      continue;
    }
    if (ch === '\\' && next !== undefined && ESCAPABLE.includes(next)) {
      buf += next;
      i += 2;
      continue;
    }
    if (ch === '\n') {
      // Trailing spaces by index (a regex for them is the square of a long run of spaces).
      let kept = buf.length;
      while (kept > 0 && buf[kept - 1] === ' ') kept--;
      const hard = buf.length - kept >= 2;
      buf = buf.slice(0, kept);
      flush();
      out.push({ t: 'br', hard });
      i++;
      while (src[i] === ' ') i++;
      continue;
    }
    if (ch === '`') {
      const run = runOf(src, i, '`');
      const end = tickRun(src, span, run, i + run);
      if (end >= 0) {
        let v = src.slice(i + run, end).replace(/\n/g, ' ');
        if (v.length > 1 && v.startsWith(' ') && v.endsWith(' ') && v.trim() !== '')
          v = v.slice(1, -1);
        flush();
        out.push({ t: 'code', v });
        i = end + run;
        continue;
      }
      buf += '`'.repeat(run);
      i += run;
      continue;
    }
    if (nest && ch === '!' && next === '[') {
      const l = linkAt(src, span, i + 1);
      if (l) {
        buf += plain(nested(l.from, l.to));
        i = l.end;
        continue;
      }
    }
    if (nest && ch === '[') {
      const l = linkAt(src, span, i);
      if (l) {
        flush();
        span.source.linkFree ??= new WeakSet();
        out.push({
          t: 'link',
          href: l.href,
          c: unlinked(nested(l.from, l.to), span.source.linkFree),
        });
        i = l.end;
        continue;
      }
    }
    // A bare https: address is a link too (James, 2026-12-14: an address in a card should open),
    // as in GFM: it starts at a word boundary and ends before trailing punctuation or an
    // unmatched closing bracket. https only: the one outside scheme the view links.
    if (ch === 'h' && !word(src[i - 1]) && src.startsWith('https://', i)) {
      const href = bareAddress(src, i);
      if (href !== undefined) {
        flush();
        out.push({ t: 'link', href, c: [{ t: 'text', v: href }] });
        i += href.length;
        continue;
      }
    }
    if (ch === '<') {
      const m = /^<(https?:\/\/[^\s<>]+)>/.exec(src.slice(i));
      if (m) {
        flush();
        out.push({ t: 'link', href: m[1] as string, c: [{ t: 'text', v: m[1] as string }] });
        i += m[0].length;
        continue;
      }
    }
    if (nest && (ch === '*' || ch === '_')) {
      const run = ch === next ? 2 : 1;
      const after = src[i + run];
      const opens = after !== undefined && !/\s/.test(after) && (ch === '*' || !word(src[i - 1]));
      const k = opens ? closer(src, span, i + run, run, ch) : -1;
      if (k > i + run) {
        flush();
        out.push({ t: run === 2 ? 'strong' : 'em', c: nested(i + run, k) });
        i = k + run;
        continue;
      }
      buf += ch.repeat(run);
      i += run;
      continue;
    }
    buf += ch;
    i++;
  }
  flush();
  return out;
}
