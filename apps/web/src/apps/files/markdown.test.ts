import { describe, expect, it } from 'vitest';
import { type Block, type Inline, MAX_NESTING, parseInline, parseMarkdown } from './markdown.ts';
import { renderMarkdown } from './markdown-view.ts';

// The wall bound of the timed cases. A linear parse of these 200,000-character shapes takes
// 0.02 to 0.2 s; the quadratic forms they guard against took 27 s and more. 5 s separates the two
// with room for a loaded CI runner, where a 1 s bound went red with no defect behind it.
const TIMED_MS = 5000;

const text = (v: string): Inline => ({ t: 'text', v });
const p = (...c: Inline[]): Block => ({ t: 'p', c });

describe('the EFS Markdown subset: blocks', () => {
  const cases: [string, string, Block[]][] = [
    [
      'a paragraph, soft breaks joined',
      'one\ntwo',
      [p(text('one'), { t: 'br', hard: false }, text('two'))],
    ],
    ['blank lines split paragraphs', 'a\n\n\nb', [p(text('a')), p(text('b'))]],
    [
      'ATX headings, closing hashes dropped',
      '# Title\n### Sub ###',
      [
        { t: 'h', level: 1, c: [text('Title')] },
        { t: 'h', level: 3, c: [text('Sub')] },
      ],
    ],
    ['seven hashes is a paragraph', '####### no', [p(text('####### no'))]],
    ['a hash without a space is text', '#tag', [p(text('#tag'))]],
    ['thematic breaks', '***\n- - -\n___', [{ t: 'hr' }, { t: 'hr' }, { t: 'hr' }]],
    [
      'fenced code keeps its text exactly',
      '```js\nconst a = 1;\n  <b>x</b>\n```',
      [{ t: 'code', lang: 'js', v: 'const a = 1;\n  <b>x</b>' }],
    ],
    ['an unclosed fence runs to the end', '~~~\nopen', [{ t: 'code', lang: '', v: 'open' }]],
    [
      'a blockquote holds blocks',
      '> # Q\n> said',
      [{ t: 'quote', c: [{ t: 'h', level: 1, c: [text('Q')] }, p(text('said'))] }],
    ],
    [
      'unordered lists, any bullet',
      '- a\n* b\n+ c',
      [{ t: 'ul', items: [[p(text('a'))], [p(text('b'))], [p(text('c'))]] }],
    ],
    [
      'ordered lists keep their start',
      '3. three\n4. four',
      [{ t: 'ol', start: 3, items: [[p(text('three'))], [p(text('four'))]] }],
    ],
    [
      'nested lists by indentation',
      '- a\n  - b\n- c',
      [
        {
          t: 'ul',
          items: [[p(text('a')), { t: 'ul', items: [[p(text('b'))]] }], [p(text('c'))]],
        },
      ],
    ],
    ['raw HTML is text', '<script>alert(1)</script>', [p(text('<script>alert(1)</script>'))]],
  ];
  for (const [name, input, blocks] of cases) {
    it(name, () => expect(parseMarkdown(input)).toEqual(blocks));
  }
});

describe('the EFS Markdown subset: inline', () => {
  const cases: [string, string, Inline[]][] = [
    [
      'emphasis and strong',
      '*a* _b_ **c** __d__',
      [
        { t: 'em', c: [text('a')] },
        text(' '),
        { t: 'em', c: [text('b')] },
        text(' '),
        { t: 'strong', c: [text('c')] },
        text(' '),
        { t: 'strong', c: [text('d')] },
      ],
    ],
    ['underscores inside words are text', 'snake_case_name', [text('snake_case_name')]],
    ['code spans are literal', 'a `*b*` c', [text('a '), { t: 'code', v: '*b*' }, text(' c')]],
    ['double backticks hold a backtick', '`` a`b ``', [{ t: 'code', v: 'a`b' }]],
    [
      'links keep their text and href',
      '[docs](https://x.example/a "t")',
      [{ t: 'link', href: 'https://x.example/a', c: [text('docs')] }],
    ],
    [
      'autolinks',
      '<https://x.example>',
      [{ t: 'link', href: 'https://x.example', c: [text('https://x.example')] }],
    ],
    [
      'a bare https address is a link, without its trailing punctuation',
      'Play: https://botkiller.club. Then (see https://x.example/a_(b)) or https://x.example/c?d=1!',
      [
        text('Play: '),
        { t: 'link', href: 'https://botkiller.club', c: [text('https://botkiller.club')] },
        text('. Then (see '),
        { t: 'link', href: 'https://x.example/a_(b)', c: [text('https://x.example/a_(b)')] },
        text(') or '),
        { t: 'link', href: 'https://x.example/c?d=1', c: [text('https://x.example/c?d=1')] },
        text('!'),
      ],
    ],
    [
      'a bare address needs a word boundary, https and something after the scheme',
      'xhttps://a.example http://a.example https:// ok',
      [text('xhttps://a.example http://a.example https:// ok')],
    ],
    [
      "a link's own text holds no second link",
      '[https://a.example](https://b.example)',
      [{ t: 'link', href: 'https://b.example', c: [text('https://a.example')] }],
    ],
    [
      'a bare address in a code span stays code',
      '`https://a.example`',
      [{ t: 'code', v: 'https://a.example' }],
    ],
    ['images show their alt text only', '![a cat](https://x.example/c.png)', [text('a cat')]],
    ['backslash escapes', '\\*not em\\*', [text('*not em*')]],
    ['an unmatched delimiter is text', 'a * b', [text('a * b')]],
    [
      'a hard break: two spaces, or a backslash',
      'a  \nb\\\nc',
      [text('a'), { t: 'br', hard: true }, text('b'), { t: 'br', hard: true }, text('c')],
    ],
  ];
  for (const [name, input, inlines] of cases) {
    it(name, () => expect(parseInline(input)).toEqual(inlines));
  }
});

describe('the EFS Markdown subset: edges', () => {
  it('link text may hold brackets; a destination may hold balanced parentheses', () => {
    expect(parseInline('[a [b] c](https://x.example/a_(b))')).toEqual([
      { t: 'link', href: 'https://x.example/a_(b)', c: [text('a [b] c')] },
    ]);
  });
  it('emphasis holds code and strong', () => {
    expect(parseInline('*a `b` **c** d*')).toEqual([
      {
        t: 'em',
        c: [
          text('a '),
          { t: 'code', v: 'b' },
          text(' '),
          { t: 'strong', c: [text('c')] },
          text(' d'),
        ],
      },
    ]);
  });
  it('unmatched openers stay text', () => {
    expect(parseInline('[not a link')).toEqual([text('[not a link')]);
    expect(parseInline('**half*')).toEqual([text('**half*')]);
    expect(parseInline('`open')).toEqual([text('`open')]);
  });
  it('a list item can hold two paragraphs; an unindented line ends the list', () => {
    expect(parseMarkdown('- one\n\n  more\n- two\nafter')).toEqual([
      { t: 'ul', items: [[p(text('one')), p(text('more'))], [p(text('two'))]] },
      p(text('after')),
    ]);
  });
  it('an ordered list interrupts a paragraph only from 1', () => {
    expect(parseMarkdown('In\n2026. it was')).toEqual([
      p(text('In'), { t: 'br', hard: false }, text('2026. it was')),
    ]);
    expect(parseMarkdown('Steps\n1. go')).toEqual([
      p(text('Steps')),
      { t: 'ol', start: 1, items: [[p(text('go'))]] },
    ]);
  });
  it('a backtick fence whose info has a backtick is text', () => {
    expect(parseMarkdown('``` a`b')).toEqual([p(text('``` a`b'))]);
  });
  it('a code span takes precedence over emphasis', () => {
    expect(parseInline('*a `b*` c*')).toEqual([
      { t: 'em', c: [text('a '), { t: 'code', v: 'b*' }, text(' c')] },
    ]);
  });
  it('a blockquote can hold a list', () => {
    expect(parseMarkdown('> - a\n> - b')).toEqual([
      { t: 'quote', c: [{ t: 'ul', items: [[p(text('a'))], [p(text('b'))]] }] },
    ]);
  });
  it('a bare "#" is an empty heading; CRLF lines read as LF', () => {
    expect(parseMarkdown('#\r\ntext')).toEqual([{ t: 'h', level: 1, c: [] }, p(text('text'))]);
  });
});

it('a bare address with a 200,000-character tail parses in one pass (no timeout raised)', () => {
  for (const tail of [')', '.', '(', ').']) {
    const run = tail.repeat(200_000 / tail.length);
    const started = performance.now();
    const [first, second] = parseInline(`https://a.example/${run}`);
    expect(first).toEqual({
      t: 'link',
      href: tail === '(' ? `https://a.example/${run}` : 'https://a.example/',
      c: [{ t: 'text', v: tail === '(' ? `https://a.example/${run}` : 'https://a.example/' }],
    });
    if (tail !== '(') expect(second).toEqual({ t: 'text', v: run });
    expect(performance.now() - started).toBeLessThan(TIMED_MS);
  }
});

// Any author in view can write a 200,000-character file (the Preview's cap) of one marker. Each
// shape took from 10 s to over a minute (a scan to the end per marker), or overflowed the stack
// (nesting by recursion), before the parser was made linear; each now takes tens of milliseconds.
describe('the EFS Markdown subset: 200,000 characters of any marker parse in one pass', () => {
  const N = 200_000;
  const fill = (unit: string) => unit.repeat(Math.ceil(N / unit.length)).slice(0, N);
  const markers = [
    '[',
    '![',
    '**a ',
    '> ',
    '\\',
    'a*',
    '[a](',
    '` ',
    '- ',
    '#',
    '<https://a ',
    'https://a ',
    '`a``',
    '`',
    '*',
    '_',
    '](',
    '<',
    '**',
    '__',
    '_a ',
    '*a ',
    '**a',
    '*a',
    ']',
    '(',
    '[a]',
    '[]',
    '![a](',
    '***',
    'a_',
    '_a',
    '__a ',
    '*_',
    '_*',
    '* ** ',
    '** * ',
    '*a **b ',
    '**a *b ',
    '_a __b ',
    '[*',
    '*[',
    '[`',
    '`[',
    '[a](b',
    '[a](<',
    '[a](b "',
    '- * ',
    '1. ',
    '+ ',
    '1) ',
    '> - ',
    '- > ',
    '> 1. ',
    '\\\n',
    '  \n',
    '~~~',
    '```',
    'https://a)',
    'https://a.',
    '<a',
    '![a]',
    '!',
    '[![',
    '*`',
    '`*',
    '**`',
    '[\\',
    'a ',
    '\t',
    '    ',
    '- a',
    '> a',
  ];
  const shapes: [string, string][] = [];
  for (const m of markers) {
    shapes.push([`one line of ${JSON.stringify(m)}`, fill(m)]);
    if (!m.includes('\n')) shapes.push([`${JSON.stringify(m)} on every line`, fill(`${m}\n`)]);
  }
  const spaces = ' '.repeat(N - 4);
  const k = N / 8;
  let byIndent = '';
  for (let d = 0; byIndent.length < N; d++) byIndent += `${' '.repeat(2 * d)}- a\n`;
  let rising = '';
  for (let d = 1; rising.length < N; d++) rising += `${'> '.repeat(d)}a\n`;
  shapes.push(
    ['a list nested by indentation', byIndent.slice(0, N)],
    ['quotes one deeper per line', rising.slice(0, N)],
    ['a heading of spaces', `# a${spaces.slice(1)}b`],
    ['a heading of " #"', `# a${fill(' #').slice(4)}b`],
    ['a line of spaces before a soft break', `a${spaces}b\nc`],
    ['a list item of spaces before U+2028', `-${spaces}a\u2028`],
    ['a fence of backticks before U+2028', `${'`'.repeat(N - 2)}\u2028`],
    ['a heading of spaces before U+2028', `#${spaces}a\u2028`],
    ['a thematic break of spaced dashes that is not one', `${fill('-   ').slice(0, N - 1)}x`],
    ['links nested in links', `${'['.repeat(k)}a${'](b)'.repeat(k)}`],
    ['images nested in images', `${'!['.repeat(k)}a${'](b)'.repeat(k)}`],
    ['emphasis nested in strong', `${'*a **b '.repeat(k / 7)}x${' c** d*'.repeat(k / 7)}`],
    [
      'nesting past the bound around a long body',
      `${'_*['.repeat(300)}${fill('**a *b* `c` [d](e) ').slice(0, N - 4000)}${'](x)*_'.repeat(300)}`,
    ],
    // A delimiter run with no text between its delimiters: every delimiter is an opener, and
    // each closer scan counted the rest of the run (PM, 2026-12-14: 27 s at 200,000).
    ['a run of "**" each side of one letter', `${'**'.repeat(N / 4)}a${'**'.repeat(N / 4)}`],
    ['a run of "**" before one letter', `${'**'.repeat(N / 2 - 1)}a`],
    ['one letter before a run of "**"', `a${'**'.repeat(N / 2 - 1)}`],
    ['a run of "__" before one letter', `${'__'.repeat(N / 2 - 1)}a`],
    ['a run of "*" before one letter', `${'*'.repeat(N - 1)}a`],
    [
      'a run of "***" each side of one letter',
      `${'***'.repeat(N / 6 - 1)}a${'***'.repeat(N / 6 - 1)}`,
    ],
    [
      'a run of "**" each side of one letter, quoted',
      `> ${'**'.repeat(N / 4 - 1)}a${'**'.repeat(N / 4 - 1)}`,
    ],
  );
  for (const [name, input] of shapes) {
    it(name, () => {
      const started = performance.now();
      parseMarkdown(input);
      expect(performance.now() - started).toBeLessThan(TIMED_MS);
    });
  }
});

describe('the EFS Markdown subset: nesting is bounded at MAX_NESTING, deeper markers stay text', () => {
  const descend = (blocks: readonly Block[], t: 'quote' | 'ol'): [number, readonly Block[]] => {
    let depth = 0;
    let at = blocks;
    for (;;) {
      const only = at.length === 1 ? at[0] : undefined;
      if (only?.t === 'quote' && t === 'quote') at = only.c;
      else if (only?.t === 'ol' && t === 'ol') at = only.items[0] as readonly Block[];
      else return [depth, at];
      depth++;
    }
  };
  it('quotes', () => {
    const [depth, inner] = descend(parseMarkdown(`${'> '.repeat(MAX_NESTING + 44)}a`), 'quote');
    expect(depth).toBe(MAX_NESTING);
    expect(inner).toEqual([p(text(`${'> '.repeat(44)}a`))]);
  });
  it('lists', () => {
    const [depth, inner] = descend(parseMarkdown(`${'1. '.repeat(MAX_NESTING + 44)}a`), 'ol');
    expect(depth).toBe(MAX_NESTING);
    expect(inner).toEqual([p(text(`${'1. '.repeat(44)}a`))]);
  });
  it('emphasis', () => {
    let at = parseInline(`${'*a **b '.repeat(150)}x${' c** d*'.repeat(150)}`);
    let depth = 0;
    for (;;) {
      const span = at.find((n) => n.t === 'em' || n.t === 'strong');
      if (span?.t !== 'em' && span?.t !== 'strong') break;
      at = [...span.c];
      depth++;
    }
    expect(depth).toBe(MAX_NESTING);
    const left = 150 - MAX_NESTING / 2;
    expect(at).toEqual([text(`b ${'*a **b '.repeat(left)}x${' c** d*'.repeat(left)} c`)]);
  });
  it('links (a link in a link is its text)', () => {
    expect(
      parseInline(`${'['.repeat(MAX_NESTING + 44)}a${'](b)'.repeat(MAX_NESTING + 44)}`),
    ).toEqual([{ t: 'link', href: 'b', c: [text(`${'['.repeat(44)}a${'](b)'.repeat(44)}`)] }]);
  });
  it('the view renders the deepest tree without overflowing the stack', () => {
    const deepest = parseMarkdown(
      `${'> '.repeat(MAX_NESTING / 2)}${'1. '.repeat(MAX_NESTING / 2)}${'*a **b '.repeat(150)}x`,
    );
    expect(() => renderMarkdown(deepest, () => undefined)).not.toThrow();
  });
});
