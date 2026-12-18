import { link, suggestLens } from '@efs/sdk';
import { describe, expect, it } from 'vitest';
import {
  addressLinkLine,
  fileLensOf,
  followMove,
  linkState,
  parentLink,
  placeLink,
  readableLink,
  sameLink,
  shownLink,
  suggestionLimits,
  viewOf,
  waitsForName,
  withoutLens,
  withView,
} from './target.ts';

const SUBJECT = `0x${'ab'.repeat(32)}` as const;
const RECORD = `0x${'cd'.repeat(32)}` as const;
const realm = { head: 'sep', isDefault: true } as const;
const at = (l: string) => linkState({ kind: 'realm', realm, link: l });

// First in this file: the word fold's data isn't loaded yet in this worker.
describe('linkState and the word fold, loaded on demand', () => {
  it('an ASCII link, or one already folded, needs no fold; one the fold changes is "loading" until it loads, then opens', async () => {
    expect(at('cars/')).toMatchObject({ status: 'topic', words: ['cars'] });
    // sdk-v2 24b1c72: a link that is already a folded word (every link the SDK writes) parses without the fold.
    expect(at('%C3%A9cole/')).toMatchObject({ status: 'topic', words: ['école'] });
    expect(at('Stra%C3%9Fe/')).toEqual({ status: 'loading' });
    // "loading" names nothing yet: nothing is listed for it.
    expect(waitsForName({ status: 'loading' }, { status: 'none' } as never)).toBe(true);
    await expect.poll(() => at('Stra%C3%9Fe/').status).toBe('topic');
    expect(at('Stra%C3%9Fe/')).toMatchObject({ status: 'topic', words: ['strasse'] });
  });
});

describe('a link Lens for file reads (pack note item 6, issue 123)', () => {
  const A = `0x${'aa'.repeat(32)}`;
  const B = `0x${'bb'.repeat(32)}`;
  const suggested = (sender: string[], everyone?: true) =>
    ({ from: 'link', lens: { sender, ...(everyone ? { everyone } : {}) } }) as never;
  it('leaves the everyone token out and says so; the token alone leaves nothing, said as alone', () => {
    expect(fileLensOf(suggested([A]))).toEqual({ lens: { principals: [A] } });
    expect(fileLensOf(suggested([B, A], true))).toEqual({
      lens: { principals: [B, A] },
      everyone: 'left-out',
    });
    expect(fileLensOf(suggested([], true))).toEqual({ everyone: 'alone' });
  });
});

describe("suggestionLimits: where a link's suggested view is not read as suggested (issue 123)", () => {
  // Principal ids (32 bytes), as a Lens holds them.
  const A = `0x${'aa'.repeat(32)}`;
  const B = `0x${'bb'.repeat(32)}`;
  const ADDRESS = `0x${'ef'.repeat(20)}` as const;
  const lensOf = (sender: string[], everyone: boolean) =>
    suggestLens({ principals: [...sender, ...(everyone ? ['everyone'] : [])] } as never);
  const shapes = [
    ['explicit only', [B, A], false],
    ['A + Everyone', [B, A], true],
    ['Everyone only', [], true],
  ] as const;
  const fileAt = (sender: readonly string[], everyone: boolean) =>
    at(link({ kind: 'object', subject: SUBJECT, suggested: lensOf([...sender], everyone) }));
  const homeAt = (sender: readonly string[], everyone: boolean, names: string[] = []) =>
    at(link({ kind: 'home', address: ADDRESS, names, suggested: lensOf([...sender], everyone) }));

  it('reads in the order and with the accounts the link lists, the token left out', () => {
    for (const [, sender, everyone] of shapes) {
      for (const l of [fileAt(sender, everyone), homeAt(sender, everyone)]) {
        if (l.status !== 'target' && l.status !== 'home') throw new Error(`got ${l.status}`);
        if (sender.length === 0) expect(l.lens).toBeUndefined();
        else expect(l.lens?.principals).toEqual([B, A]);
      }
    }
  });

  it('a file link: nothing new as written; the token left out, said; the token alone, your view', () => {
    const said = shapes.map(([, sender, everyone]) =>
      suggestionLimits(fileAt(sender, everyone), 'file'),
    );
    expect(said).toEqual([[], ['everyone-left-out'], ['everyone-alone']]);
    // A file that couldn't be read is still read in that Lens (Try again): the same.
    expect(suggestionLimits(fileAt([B, A], true), 'unknown')).toEqual(['everyone-left-out']);
    // Not known yet to be a file or a folder: nothing said until the read answers, except the
    // token alone, which is never applied whatever the link names.
    expect(suggestionLimits(fileAt([B, A], true), 'pending')).toEqual([]);
    expect(suggestionLimits(fileAt([], true), 'pending')).toEqual(['everyone-alone']);
  });

  it('a folder link: its entries are listed in your view, whatever the suggestion', () => {
    const said = shapes.map(([, sender, everyone]) =>
      suggestionLimits(fileAt(sender, everyone), 'folder'),
    );
    expect(said).toEqual([['entries-yours'], ['entries-yours'], ['everyone-alone']]);
  });

  it("a home link: the address's entries are listed in your view, whatever the suggestion", () => {
    const said = shapes.map(([, sender, everyone]) =>
      suggestionLimits(homeAt(sender, everyone), 'home'),
    );
    expect(said).toEqual([['entries-yours'], ['entries-yours'], ['everyone-alone']]);
    // Names below the address are looked up in the suggestion (openPath), then open by their own
    // link: nothing is listed under it, so only the token alone is said.
    const below = shapes.map(([, sender, everyone]) =>
      suggestionLimits(homeAt(sender, everyone, ['pet.txt']), 'pending'),
    );
    expect(below).toEqual([[], [], ['everyone-alone']]);
  });

  it("a tag link: its lists take the link's accounts; the token alone, your view", () => {
    const tag = (sender: readonly string[], everyone: boolean) =>
      at(
        link({
          kind: 'place',
          place: { kind: 'path', words: ['cars'] },
          suggested: lensOf([...sender], everyone),
        }),
      );
    expect(shapes.map(([, s, e]) => suggestionLimits(tag(s, e), 'path'))).toEqual([
      [],
      [],
      ['everyone-alone'],
    ]);
  });

  it('says nothing for a link with no suggestion', () => {
    expect(suggestionLimits(at(link({ kind: 'object', subject: SUBJECT })), 'file')).toEqual([]);
    expect(suggestionLimits(at(link({ kind: 'object', subject: SUBJECT })), 'folder')).toEqual([]);
    expect(suggestionLimits(at(ADDRESS), 'home')).toEqual([]);
    expect(suggestionLimits(at('cars/'), 'path')).toEqual([]);
  });
});

describe('linkState', () => {
  it('has no target outside a realm link or at a realm root', () => {
    expect(linkState({ kind: 'app', rest: 'x' })).toEqual({ status: 'none' });
    expect(at('')).toEqual({ status: 'none' });
  });

  it('opens object links as files and revision links exactly, via the SDK grammar', () => {
    expect(at(link({ kind: 'object', subject: SUBJECT }))).toMatchObject({
      status: 'target',
      target: { kind: 'file', subject: SUBJECT },
    });
    expect(at(link({ kind: 'revision', recordId: RECORD }))).toMatchObject({
      status: 'target',
      target: { kind: 'revision', recordId: RECORD },
    });
  });

  it("carries the sharer's Lens and reports the canonical form", () => {
    const account = `0x${'12'.repeat(20)}`;
    // Uppercase hex is accepted, and the canonical form is lowercase.
    const state = at(
      `${link({ kind: 'object', subject: SUBJECT }).toUpperCase().replace('~EFS/O/0X', '~efs/o/0x')}?lens=${account}`,
    );
    expect(state).toMatchObject({ status: 'target' });
    if (state.status !== 'target') throw new Error('expected a target');
    expect(state.lens?.principals).toHaveLength(1);
    expect(state.canonical).toContain(SUBJECT);
  });

  it('reports invalid links, and address, place and name links, instead of guessing', () => {
    expect(at('~efs/o/0x1234')).toMatchObject({ status: 'invalid' });
    expect(at('~efs/o/0x1?lens=alice.eth')).toMatchObject({ status: 'invalid' });
    // The shared-path grammar (PM 2026-12-09): with its trailing `/`, a place (a tag that is also
    // a shared path, its words folded); without, a name at its parent first, case kept, with the
    // sub-path reading beside it. A first segment of 0x + 40 hex is an address (home), its names
    // case kept.
    expect(at('Cars/Tesla/')).toEqual({
      status: 'topic',
      segments: ['cars', 'tesla'],
      words: ['cars', 'tesla'],
      canonical: 'cars/tesla/',
    });
    expect(at('humanode/README.md')).toEqual({
      status: 'named',
      parent: { kind: 'path', words: ['humanode'] },
      name: 'README.md',
      sub: ['humanode', 'readme.md'],
      canonical: 'humanode/README.md',
    });
    // At the root: a name with no parent; a name that is no word has no sub-path.
    expect(at('cars')).toEqual({
      status: 'named',
      parent: undefined,
      name: 'cars',
      sub: ['cars'],
      canonical: 'cars',
    });
    expect(at('humanode/-x')).not.toHaveProperty('sub');
    expect(at(`0x${'ab'.repeat(20)}/Photos/cat.jpg`)).toEqual({
      status: 'home',
      address: `0x${'ab'.repeat(20)}`,
      names: ['Photos', 'cat.jpg'],
      canonical: `0x${'ab'.repeat(20)}/Photos/cat.jpg`,
    });
    // A bare address is a home with no names; the sharer's Lens travels with it.
    const home = at(`0x${'AB'.repeat(20)}?lens=0x${'12'.repeat(20)}`);
    if (home.status !== 'home') throw new Error('expected a home');
    expect(home.address).toBe(`0x${'ab'.repeat(20)}`);
    expect(home.names).toEqual([]);
    expect(home.lens?.principals).toHaveLength(1);
    // Any other ~<id> names an app (sdk-v2 4891ae0). The client opens every link in the File
    // Browser for now, so the place is still x; ~efs itself is a link's own prefix.
    expect(at('~other/x/')).toMatchObject({ status: 'topic', segments: ['x'] });
    expect(at('~other/x')).toMatchObject({ status: 'named', name: 'x' });
    // ~root and ~home are reserved names, never a link of their own.
    expect(at('~root')).toEqual({ status: 'invalid', rule: 'reserved-name' });
    expect(at('~root/docs')).toEqual({ status: 'invalid', rule: 'reserved-name' });
    expect(at('~home')).toEqual({ status: 'invalid', rule: 'reserved-name' });
    expect(at(`~home/0x${'ab'.repeat(20)}`)).toEqual({ status: 'invalid', rule: 'reserved-name' });
  });

  it('opens a path from a folder by its id as a path, never as the folder itself', () => {
    const state = at(`${link({ kind: 'object', subject: RECORD })}/docs/read%20me.md`);
    expect(state).toEqual({
      status: 'path',
      link: { kind: 'path', folder: RECORD, names: ['docs', 'read me.md'] },
      canonical: `~efs/o/${RECORD}/docs/read%20me.md`,
    });
    // One trailing "/" is ignored; its names keep their case; a name breaking files-name/3 refuses.
    expect(at(`~efs/o/${RECORD}/Docs/`)).toMatchObject({
      status: 'path',
      link: { names: ['Docs'] },
    });
    expect(at(`~efs/o/${RECORD}/~efs`)).toMatchObject({ status: 'invalid', rule: 'bad-name' });
    // The sharer's Lens travels with the path.
    const shared = at(`~efs/o/${RECORD}/a.txt?lens=0x${'12'.repeat(20)}`);
    if (shared.status !== 'path') throw new Error('expected a path');
    expect(shared.link.suggested?.lens.sender).toHaveLength(1);
  });
});

describe('withoutLens', () => {
  const account = `0x${'12'.repeat(20)}`;
  const object = link({ kind: 'object', subject: SUBJECT });

  it("drops the sender's Lens from any link that carries one, by either parameter", () => {
    expect(withoutLens(`${object}?lenses=${account}`)).toBe(object);
    expect(withoutLens(`${object}?lens=${account}`)).toBe(object);
    const topic = link({ kind: 'topic', segments: ['cars', 'tesla'], words: ['cars', 'tesla'] });
    expect(withoutLens(`${topic}?lenses=${account}`)).toBe(topic);
    const home = link({ kind: 'home', address: account as `0x${string}`, names: ['notes'] });
    expect(withoutLens(`${home}?lenses=${account}`)).toBe(home);
  });

  it('says nothing for a link without one, or for no link at all', () => {
    expect(withoutLens(object)).toBeUndefined();
    expect(withoutLens(link({ kind: 'revision', recordId: RECORD }))).toBeUndefined();
    expect(withoutLens('~efs/o/0x1234?lenses=0x1')).toBeUndefined();
    expect(withoutLens(`${object}?lens=${account}&lenses=${account}`)).toBeUndefined();
  });
});

describe('the `;view` slot: which Data View a link opens on (2026-12-12)', () => {
  const account = `0x${'12'.repeat(20)}`;

  it('reads the View a link names; none, the root or no link says nothing', () => {
    expect(viewOf('humanode/;governance')).toBe('governance');
    expect(viewOf('humanode/;media')).toBe('media');
    expect(viewOf('humanode/;tagged')).toBe('tagged');
    expect(viewOf('humanode/')).toBeUndefined();
    expect(viewOf('')).toBeUndefined();
    expect(viewOf('~efs/o/0x1234')).toBeUndefined();
  });

  it('writes a View into a link and takes it out, the rest of the link as it was', () => {
    expect(withView('humanode/', 'governance')).toBe('humanode/;governance');
    expect(withView('humanode/;governance', 'media')).toBe('humanode/;media');
    expect(withView('humanode/;governance', undefined)).toBe('humanode/');
    expect(withView('humanode/README.md', 'tagged')).toBe('humanode/README.md;tagged');
    // Unchanged: the same string back, so the address doesn't move.
    expect(withView('humanode/', undefined)).toBe('humanode/');
    // The sender's Lens stays with the link.
    const lensed = withView(`humanode/?lenses=${account}`, 'governance');
    expect(viewOf(lensed)).toBe('governance');
    expect(withoutLens(lensed)).toBe('humanode/;governance');
    expect(lensed).toBe(`@${account}/humanode/;governance`);
    expect(withView(lensed, undefined)).toBe(`@${account}/humanode/`);
  });

  it("the realm's root has no slot, and a link that won't parse is left alone", () => {
    expect(withView('', 'governance')).toBe('');
    expect(withView('~efs/o/0x1234', 'governance')).toBe('~efs/o/0x1234');
  });
});

describe('place links (PM 2026-12-09)', () => {
  it('writes a place with its trailing slash, and a file at a path by its name', () => {
    expect(placeLink(['humanode', 'themes'])).toBe('humanode/themes/');
    expect(readableLink({ kind: 'path', words: ['humanode'] }, 'README.md')).toBe(
      'humanode/README.md',
    );
    // A name the SDK can't write as a link: none, so the caller uses the object link.
    expect(readableLink({ kind: 'path', words: ['humanode'] }, '~efs')).toBeUndefined();
  });

  it('takes a name link and its place as one start link, and nothing else', () => {
    expect(sameLink('humanode', 'humanode/')).toBe(true);
    expect(sameLink('Humanode/', 'humanode/')).toBe(true);
    expect(sameLink('humanode/themes/', 'humanode/')).toBe(false);
    expect(sameLink('humanode/README.md', 'humanode/')).toBe(false);
    // A name counts as its place only when it is the place's last word as written (PM review 3).
    expect(sameLink('docs/Guide', 'docs/guide/')).toBe(false);
    expect(sameLink('humanode/README.md', 'humanode/readme.md/')).toBe(false);
    expect(sameLink('docs/guide', 'docs/guide/')).toBe(true);
    // A suggested view counts: the same place under another view is another link (PM review 1).
    const at0 = `@0x${'ab'.repeat(20)}`;
    expect(sameLink(`${at0}/guide/`, 'guide/')).toBe(false);
    expect(sameLink(`${at0}/guide`, 'guide/')).toBe(false);
    expect(sameLink(`${at0}/guide`, `${at0}/guide/`)).toBe(true);
    expect(sameLink(`guide/?lenses=0x${'ab'.repeat(20)}`, `${at0}/guide/`)).toBe(true);
    expect(sameLink(`${at0}/guide/`, `@0x${'cd'.repeat(20)}/guide/`)).toBe(false);
  });

  it('keeps the home grammar for an address link, names that are not words included (PM review 2)', () => {
    const address = `0x${'ab'.repeat(20)}`;
    for (const name of ['Notes%20(old)', 'Q%26A', 'Docs']) {
      const l = at(`${address}/${name}/a.txt`);
      expect(l.status, name).toBe('home');
      if (l.status !== 'home') continue;
      expect(l.names, name).toEqual([decodeURIComponent(name), 'a.txt']);
    }
  });

  it('never reads an address the home grammar refused as words, nor as a name at the top level (PM review 1)', () => {
    const address = `0x${'ab'.repeat(20)}`;
    // files-name/3 as the chain has it (sdk-v2 fcf5779): "." and ".." are the names refused.
    for (const rest of ['./a.txt', '../a.txt', 'Notes/..']) {
      const l = at(`${address}/${rest}`);
      expect(l.status, rest).toBe('invalid');
    }
    // A space at either end is now part of a name: still the home grammar, names case kept.
    for (const rest of ['%20Notes/a.txt', 'Notes%20/a.txt']) {
      const l = at(`${address}/${rest}`);
      expect(l.status, rest).toBe('home');
    }
  });

  it('applies no suggested view at a shared path: a name link keeps the @ only for its address (PM 2026-12-09)', () => {
    const suggested = `@0x${'cd'.repeat(20)}`;
    const named = at(`${suggested}/guide/Mine.txt`);
    expect(named.status).toBe('named');
    if (named.status !== 'named') return;
    expect('lens' in named).toBe(false);
    expect(named.suggested).toBeDefined();
  });

  it('the panes wait for a name link while it is looked up, and only then (PM review 6)', () => {
    const named = at('guide/Nope.txt');
    expect(waitsForName(named, { status: 'pending' })).toBe(true);
    expect(waitsForName(named, { status: 'noPath', why: 'absent', name: 'Nope.txt' })).toBe(false);
    expect(waitsForName(at('guide/'), { status: 'pending' })).toBe(false);
    expect(waitsForName(at(`~efs/o/0x${'11'.repeat(32)}`), { status: 'pending' })).toBe(false);
  });

  it('reads a place link with its slash and a name link without it', () => {
    expect(at('humanode/').status).toBe('topic');
    const named = at('humanode/getting-started');
    expect(named.status).toBe('named');
    if (named.status !== 'named') return;
    expect(named.parent).toEqual({ kind: 'path', words: ['humanode'] });
    expect(named.name).toBe('getting-started');
    expect(named.sub).toEqual(['humanode', 'getting-started']);
    // A name that is no word: looked up, with no sub-path to fall to.
    const odd = at('humanode/-x');
    expect(odd.status === 'named' && odd.sub).toBeFalsy();
  });

  it('shows a name that found a file as that file: its object link inside, the readable one kept', () => {
    const named = at('humanode/README.md');
    const subject = SUBJECT as never;
    const shown = shownLink(named, {
      status: 'file',
      open: {} as never,
      lens: undefined,
      named: { subject, at: { kind: 'path', words: ['humanode'] } },
    });
    expect(shown).toEqual({
      status: 'target',
      target: { kind: 'file', subject },
      canonical: link({ kind: 'object', subject }),
      readable: 'humanode/README.md',
    });
    // Anything else is shown as parsed.
    expect(shownLink(named, { status: 'pending' })).toBe(named);
  });
});

describe('addressLinkLine: what Entries says under an address with names below it (PM 2026-12-09)', () => {
  const home = at(`0x${'ab'.repeat(20)}/Docs/a.txt`);
  it('is the loading line while the names are looked up, never "leads nowhere" before the answer', () => {
    expect(home.status).toBe('home');
    expect(addressLinkLine(home, { status: 'pending' })).toBe('looking');
    expect(addressLinkLine(home, { status: 'none' })).toBe('looking');
  });
  it('says the link leads nowhere only once the lookup answered so, and unread when it could not answer', () => {
    expect(addressLinkLine(home, { status: 'noPath', why: 'absent', name: 'Docs' })).toBe(
      'nowhere',
    );
    expect(addressLinkLine(home, { status: 'absent' })).toBe('nowhere');
    expect(addressLinkLine(home, { status: 'invalid', reason: {} as never })).toBe('nowhere');
    expect(addressLinkLine(home, { status: 'unknown', reason: {} as never })).toBe('unread');
  });
  it('is nothing for an address with no names, or any other link', () => {
    const list = at(`0x${'ab'.repeat(20)}/`);
    expect(addressLinkLine(list, { status: 'pending' })).toBeUndefined();
    const place = at('guide/');
    expect(addressLinkLine(place, { status: 'pending' })).toBeUndefined();
  });

  it("follows the person's own rename or move of the file open by its name: a new name link, else the object link", () => {
    const DIR = `0x${'d1'.repeat(32)}`;
    const ELSEWHERE = `0x${'d2'.repeat(32)}`;
    const object = link({ kind: 'object', subject: SUBJECT });
    const renamed = { name: 'pm-pass.md', toFolder: DIR, toName: 'renamed.md' };
    // Renamed where it is: the same parent, the new name (case kept); a root name stays a root name.
    expect(followMove(at('humanode/pm-pass.md'), SUBJECT, renamed, true)).toBe(
      'humanode/renamed.md',
    );
    expect(followMove(at('pm-pass.md'), SUBJECT, renamed, true)).toBe('renamed.md');
    const suggested = `@0x${'cd'.repeat(20)}`;
    expect(followMove(at(`${suggested}/humanode/pm-pass.md`), SUBJECT, renamed, true)).toBe(
      `${suggested}/humanode/renamed.md`,
    );
    // Moved into a folder: files there link by their object links.
    const moved = { name: 'pm-pass.md', toFolder: ELSEWHERE, toName: 'pm-pass.md' };
    expect(followMove(at('humanode/pm-pass.md'), SUBJECT, moved, false)).toBe(object);
    // A new name the SDK can't write as a name link: the object link.
    const odd = { name: 'pm-pass.md', toFolder: DIR, toName: 'a/b' };
    expect(followMove(at('humanode/pm-pass.md'), SUBJECT, odd, true)).toBe(object);
    // The address no longer names it by its old name, or names it by its object link: unchanged.
    expect(followMove(at('humanode/renamed.md'), SUBJECT, renamed, true)).toBeUndefined();
    expect(followMove(at(object), SUBJECT, renamed, true)).toBeUndefined();
    expect(followMove(at('humanode/'), SUBJECT, renamed, true)).toBeUndefined();
  });
});

describe('parentLink: every parent has a link (the shared root is `#/`)', () => {
  it('the shared root (RootRef) is the root route: `#/` opens the shared root', () => {
    expect(parentLink({ kind: 'root' } as never)).toBe('#/');
  });
  it('a folder keeps its object link, an address its home link', () => {
    expect(parentLink({ kind: 'folder', directory: SUBJECT } as never)).toBe(
      link({ kind: 'object', subject: SUBJECT }),
    );
    const address = `0x${'12'.repeat(20)}` as const;
    expect(parentLink({ kind: 'home', address } as never)).toBe(
      link({ kind: 'home', address, names: [] }),
    );
  });
});
