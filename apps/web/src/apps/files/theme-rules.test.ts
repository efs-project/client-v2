import { describe, expect, it } from 'vitest';
import {
  cappedWidth,
  declarationVerdict,
  motionProperty,
  onlyDataImages,
  refusedFunction,
  reservedLayer,
  rewriteUrls,
  urlArguments,
} from './theme-rules.ts';
import {
  imageMoves,
  parseViewSettings,
  pathNames,
  readViewSettings,
  THEME_IMAGE_TYPES,
  themeUrlPath,
} from './view-model.ts';

const kind = (p: string, v: string) => declarationVerdict(p, v).kind;

describe('declarationVerdict: offline', () => {
  it('keeps plain declarations', () => {
    expect(kind('color', 'rgb(1, 2, 3)')).toBe('keep');
    expect(kind('display', 'grid')).toBe('keep');
    expect(kind('font-family', '"Iowan Old Style", serif')).toBe('keep');
    expect(kind('--accent', 'oklch(70% 0.1 200)')).toBe('keep');
  });
  it('rewrites url() only in image properties, and only url("…") as the CSSOM serializes it', () => {
    expect(declarationVerdict('background-image', 'url("night-grid.svg")')).toEqual({
      kind: 'rewrite',
      urls: ['night-grid.svg'],
    });
    expect(declarationVerdict('list-style-image', 'url("a.png")')).toEqual({
      kind: 'rewrite',
      urls: ['a.png'],
    });
    expect(kind('border-image-source', 'url(a.png)')).toBe('drop');
  });
  it('drops url() anywhere else: cursor, filter, custom properties, var()', () => {
    expect(kind('cursor', 'url("a.png"), auto')).toBe('drop');
    expect(kind('filter', 'url("f.svg#x")')).toBe('drop');
    expect(kind('backdrop-filter', 'url("f.svg#x")')).toBe('drop');
    expect(kind('--bg', 'url("https://evil.example/x.png")')).toBe('drop');
    expect(kind('background-image', 'var(--x, url("a.png"))')).toBe('drop');
  });
  it('drops every other way to load or paint from elsewhere', () => {
    for (const [p, v] of [
      ['background-image', 'image-set("a.png" 1x)'],
      ['background-image', '-webkit-image-set(url("a.png") 1x)'],
      ['background-image', 'cross-fade(url("a.png"), url("b.png"), 50%)'],
      ['background-image', 'element(#chrome)'],
      ['background-image', '-moz-element(#chrome)'],
      ['background-image', 'paint(worklet)'],
      ['background-image', 'image("a.png")'],
      ['background-image', 'src("a.png")'],
      ['width', 'attr(data-x px)'],
      ['width', 'expression(alert(1))'],
      ['behavior', 'url(x.htc)'],
      ['-moz-binding', 'url(x.xml#b)'],
      ['--x', 'image-set("a.png" 1x)'],
    ] as const) {
      expect(kind(p, v), `${p}: ${v}`).toBe('drop');
    }
  });
  it('drops escapes the browser kept, and longhands pending a var() substitution', () => {
    expect(kind('--x', 'u\\72l(https://evil.example/)')).toBe('drop');
    expect(kind('background-image', '')).toBe('drop');
  });
});

describe('declarationVerdict: no fake text, confined', () => {
  it('content is only "", none or normal', () => {
    expect(kind('content', '""')).toBe('keep');
    expect(kind('content', 'none')).toBe('keep');
    expect(kind('content', 'normal')).toBe('keep');
    expect(kind('content', '"README.md"')).toBe('drop');
    expect(kind('content', 'attr(title)')).toBe('drop');
    expect(kind('content', 'counter(x)')).toBe('drop');
    expect(kind('content', 'var(--label)')).toBe('drop');
    expect(kind('content', 'url("a.svg")')).toBe('drop');
  });
  it('no strings or var() in the other properties that paint text', () => {
    expect(kind('list-style-type', '"✓ Verified "')).toBe('drop');
    expect(kind('list-style-type', 'symbols(cyclic "*")')).toBe('drop');
    expect(kind('list-style-type', 'var(--marker)')).toBe('drop');
    expect(kind('list-style-type', 'square')).toBe('keep');
    expect(kind('list-style-type', 'disclosure-open')).toBe('keep');
    expect(kind('list-style-type', 'none')).toBe('keep');
  });
  it('drops counter styles and counters that can spell words or numbers', () => {
    // A counter at 9213 in upper-alpha draws "MPA." (security review, 2026-12-08).
    for (const style of [
      'upper-alpha',
      'lower-alpha',
      'decimal',
      'hiragana',
      'upper-roman',
      'cjk-decimal',
    ])
      expect(kind('list-style-type', style), style).toBe('drop');
    expect(kind('counter-set', 'list-item 9213')).toBe('drop');
    expect(kind('counter-reset', 'x 5')).toBe('drop');
    expect(kind('counter-increment', 'list-item 3')).toBe('drop');
    expect(kind('counter-reset', 'none')).toBe('keep');
    expect(kind('quotes', '"Test" ""')).toBe('drop');
    expect(kind('text-overflow', '"0.001 eHMND"')).toBe('drop');
    expect(kind('text-overflow', 'ellipsis')).toBe('keep');
    expect(kind('hyphenate-character', '"x"')).toBe('drop');
    expect(kind('text-emphasis-style', '"T"')).toBe('drop');
  });
  it('nothing that leaves the box: view transitions and anchors', () => {
    expect(kind('view-transition-name', 'cover')).toBe('drop');
    expect(kind('position-anchor', '--chrome')).toBe('drop');
    expect(kind('anchor-name', '--x')).toBe('drop');
  });
});

describe('url helpers', () => {
  it('reads url("…") arguments, and refuses any other form', () => {
    expect(urlArguments('url("a.svg"), url("b.png")')).toEqual(['a.svg', 'b.png']);
    expect(urlArguments('url(a.svg)')).toBeUndefined();
    expect(urlArguments('url("a.svg" x)')).toBeUndefined();
  });
  it('rewrites each url("…") in order', () => {
    expect(rewriteUrls('url("a"), url("b")', ['data:1', 'data:2'])).toBe(
      'url("data:1"), url("data:2")',
    );
  });
  it('motion properties are animations, transitions and smooth scrolling', () => {
    expect(motionProperty('animation-name')).toBe(true);
    expect(motionProperty('transition-duration')).toBe(true);
    expect(motionProperty('scroll-behavior')).toBe(true);
    expect(motionProperty('color')).toBe(false);
  });
  it('after a rewrite, every url() must be a data: image', () => {
    expect(onlyDataImages('url("data:image/svg+xml;base64,PHN2Zy8+")')).toBe(true);
    expect(
      onlyDataImages('url("data:image/png;base64,AA==") , url("data:image/webp;base64,AA==")'),
    ).toBe(true);
    expect(onlyDataImages('url("data:image/png;base64,AA=="), url("x/data:y.svg")')).toBe(false);
    expect(onlyDataImages('url("grid.svg")')).toBe(false);
    expect(onlyDataImages('url("data:text/html;base64,AA==")')).toBe(false);
    expect(onlyDataImages('none')).toBe(false);
  });
});

describe('functions: an allowlist', () => {
  it('keeps colours, gradients, maths, transforms, filters and grid tracks', () => {
    for (const v of [
      'linear-gradient(rgb(0 0 0), oklch(70% 0.1 200))',
      'calc(1px + clamp(1rem, 2vw, 3rem))',
      'translateX(2px) rotate(1deg)',
      'blur(1px) drop-shadow(0 0 2px rgb(0 0 0))',
      'repeat(3, minmax(0, 1fr))',
      'color-mix(in oklab, red, blue)',
    ])
      expect(refusedFunction(v), v).toBeUndefined();
  });
  it('refuses vendor painters and anything it does not name', () => {
    expect(refusedFunction('-webkit-named-image(apple-pay-logo-black)')).toBe(
      '-webkit-named-image',
    );
    expect(refusedFunction('-webkit-linear-gradient(red, blue)')).toBe('-webkit-linear-gradient');
    expect(refusedFunction('env(safe-area-inset-top)')).toBe('env');
    expect(refusedFunction('counter(list-item)')).toBe('counter');
    expect(kind('background-image', '-webkit-named-image(apple-pay-logo-black)')).toBe('drop');
    expect(kind('background-image', 'future-image(x)')).toBe('drop');
  });
});

describe('imageMoves: animated images under reduced motion', () => {
  const bytes = (s: string) => new TextEncoder().encode(s);
  it('finds SVG animation, APNG and animated WebP', () => {
    expect(imageMoves('image/svg+xml', bytes('<svg><animateTransform/></svg>'))).toBe(true);
    expect(imageMoves('image/svg+xml', bytes('<svg><set to="1"/></svg>'))).toBe(true);
    expect(imageMoves('image/svg+xml', bytes('<svg><style>@keyframes a{}</style></svg>'))).toBe(
      true,
    );
    expect(imageMoves('image/svg+xml', bytes('<svg><rect width="1" height="1"/></svg>'))).toBe(
      false,
    );
    expect(imageMoves('image/png', bytes('\x89PNG....acTL....'))).toBe(true);
    expect(imageMoves('image/png', bytes('\x89PNG....IHDR....'))).toBe(false);
    expect(imageMoves('image/webp', bytes('RIFF....WEBPVP8 ....ANIM'))).toBe(true);
    expect(imageMoves('image/webp', bytes('RIFF....WEBPVP8 ......'))).toBe(false);
    const vp8x = bytes('RIFF....WEBPVP8X........');
    vp8x[20] = 0x02;
    expect(imageMoves('image/webp', vp8x)).toBe(true);
  });
});

describe('themeUrlPath: EFS paths from the stylesheet folder only', () => {
  const base = ['themes'];
  it('resolves relative names, "." and ".." within the poll folder', () => {
    expect(themeUrlPath(base, 'night-grid.svg')).toEqual(['themes', 'night-grid.svg']);
    expect(themeUrlPath(base, './a/b.png')).toEqual(['themes', 'a', 'b.png']);
    expect(themeUrlPath(base, '../logo.svg')).toEqual(['logo.svg']);
  });
  it('refuses schemes, hosts, absolute paths, queries, fragments and climbing out', () => {
    for (const u of [
      'https://evil.example/a.png',
      'http://127.0.0.1/a.png',
      '//evil.example/a.png',
      'data:image/svg+xml,<svg/>',
      'blob:https://x/1',
      'javascript:alert(1)',
      '/abs.png',
      'a.png?x=1',
      'a.svg#frag',
      '../../up.png',
      'a\\b.png',
      '',
      'a//b.png',
      'x/data:y.svg',
      'a:b.png',
    ]) {
      expect(themeUrlPath(base, u), u).toBeUndefined();
    }
  });
  it('allows svg, png and webp only', () => {
    expect([...THEME_IMAGE_TYPES].sort()).toEqual(['image/png', 'image/svg+xml', 'image/webp']);
  });
});

describe('view settings (efs-view/1)', () => {
  const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
  it('reads the theme path', () => {
    expect(parseViewSettings(bytes({ schema: 'efs-view/1', theme: 'themes/night.css' }))).toEqual({
      status: 'OK',
      theme: ['themes', 'night.css'],
    });
    expect(readViewSettings({ schema: 'efs-view/1' })).toEqual({ status: 'OK' });
  });
  it('an unknown schema or a bad file is never a crash', () => {
    expect(readViewSettings({ schema: 'efs-view/2', theme: 'x.css' })).toEqual({
      status: 'UNKNOWN_SCHEMA',
    });
    expect(readViewSettings([])).toEqual({ status: 'INVALID' });
    expect(readViewSettings({ schema: 'efs-view/1', theme: 3 })).toEqual({ status: 'INVALID' });
    expect(readViewSettings({ schema: 'efs-view/1', theme: '../x.css' })).toEqual({
      status: 'INVALID',
    });
    expect(parseViewSettings(new Uint8Array([0xff, 0xfe]))).toEqual({ status: 'INVALID' });
    expect(parseViewSettings(new TextEncoder().encode('{not json'))).toEqual({
      status: 'INVALID',
    });
  });
  it('a theme path is relative and plain', () => {
    expect(pathNames('themes/night.css')).toEqual(['themes', 'night.css']);
    expect(pathNames('/themes/night.css')).toBeUndefined();
    expect(pathNames('themes//night.css')).toBeUndefined();
    expect(pathNames('themes/./night.css')).toBeUndefined();
  });
});

describe('cappedWidth: a theme never makes the area wider than its pane', () => {
  it('caps a width at its container', () => {
    expect(cappedWidth('width', '900px')).toBe('min(900px, 100%)');
    expect(cappedWidth('min-width', '40rem')).toBe('min(40rem, 100%)');
    expect(cappedWidth('inline-size', 'calc(100% + 2rem)')).toBe('min(calc(100% + 2rem), 100%)');
    expect(cappedWidth('min-inline-size', '70ch')).toBe('min(70ch, 100%)');
    expect(cappedWidth('flex-basis', '600px')).toBe('min(600px, 100%)');
  });

  it('leaves what needs no cap, and other properties', () => {
    for (const v of ['auto', 'none', '0', 'inherit'])
      expect(cappedWidth('width', v)).toBeUndefined();
    expect(cappedWidth('max-width', '900px')).toBeUndefined();
    expect(cappedWidth('height', '900px')).toBeUndefined();
  });

  it('refuses a size by content, which can be wider than the pane', () => {
    for (const v of ['max-content', 'min-content', 'fit-content', 'fit-content(30rem)', 'stretch'])
      expect(cappedWidth('min-width', v)).toBeNull();
    expect(cappedWidth('flex-basis', 'content')).toBeNull();
  });
});

describe('reservedLayer: a theme can never join the wrap floor’s layer', () => {
  it('a layer named as ours, or a sublayer of it, goes; the theme’s own layers stay', () => {
    expect(reservedLayer('efs-folder-floor')).toBe(true);
    expect(reservedLayer('efs-folder-floor.mine')).toBe(true);
    expect(reservedLayer('theme.efs-folder-floor')).toBe(true);
    expect(reservedLayer('EFS-anything')).toBe(true);
    expect(reservedLayer('base')).toBe(false);
    expect(reservedLayer('my-efs-layer')).toBe(false);
  });
});
