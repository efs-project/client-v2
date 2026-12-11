import { link } from '@efs/sdk';
import { describe, expect, it } from 'vitest';
import {
  addressLinkLine,
  copyLink,
  crumbLink,
  followMove,
  linkState,
  placeLink,
  readableLink,
  sameLink,
  shownLink,
  waitsForName,
  withoutLens,
} from './target.ts';

const SUBJECT = `0x${'ab'.repeat(32)}` as const;
const RECORD = `0x${'cd'.repeat(32)}` as const;
const realm = { head: 'sep', isDefault: true } as const;
const at = (l: string) => linkState({ kind: 'realm', realm, link: l });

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
    for (const rest of ['%20Notes/a.txt', '%20Notes/', 'Notes%20/a.txt']) {
      const l = at(`${address}/${rest}`);
      expect(l.status, rest).toBe('invalid');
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

  it('Copy link at a name not found: the place link only once the listing proved the place registered; the crumb is always the place (PM 2026-12-11)', () => {
    const here = 'humanode/getting-started';
    const named = at(here);
    const words = ['humanode', 'getting-started'];
    const shown = shownLink(named, {
      status: 'path',
      path: { kind: 'path', words },
      notNamed: { name: 'getting-started', parent: ['humanode'] },
    });
    const page = (o: { words?: readonly string[]; unregistered?: true } = {}) =>
      ({
        phase: 'page',
        folder: { kind: 'path', words: o.words ?? words },
        rows: [],
        hidden: 0,
        filtered: 0,
        coverage: { state: 'COMPLETE' },
        more: { status: 'idle' },
        ...(o.unregistered ? { unregistered: true } : {}),
      }) as never;
    const reason = { code: 'RPC', retry: 'transient' } as never;
    // Proved registered by the listing's own read of the sub-path: the place, with its slash.
    expect(copyLink(here, named, shown, page())).toBe('humanode/getting-started/');
    // Proved absent (nobody registered it), not answered yet, or can't answer: the name link.
    expect(copyLink(here, named, shown, page({ unregistered: true }))).toBe(here);
    expect(copyLink(here, named, shown, undefined)).toBe(here);
    expect(copyLink(here, named, shown, { phase: 'loading' })).toBe(here);
    expect(copyLink(here, named, shown, { phase: 'unknown', reason })).toBe(here);
    expect(copyLink(here, named, shown, { phase: 'load-failed' })).toBe(here);
    // A listing of another place (the one left behind, still on screen) proves nothing here.
    expect(copyLink(here, named, shown, page({ words: ['humanode'] }))).toBe(here);
    // The last crumb is the place on screen in every case.
    expect(crumbLink(here, named, shown)).toBe('humanode/getting-started/');
    // A name link with a suggested view: the name link without it, unless the place is proved.
    const sender = `0x${'12'.repeat(20)}`;
    const suggestedHere = `@${sender}/humanode/getting-started`;
    const withLens = at(suggestedHere);
    const fell = shownLink(withLens, {
      status: 'path',
      path: { kind: 'path', words },
      notNamed: { name: 'getting-started', parent: ['humanode'] },
    });
    expect(copyLink(suggestedHere, withLens, fell, undefined)).toBe(here);
    // Not a fall-through: a name still pending, or a place link, is as before.
    expect(copyLink(here, named, named, undefined)).toBe(here);
    expect(copyLink('humanode/', at('humanode/'), at('humanode/'), undefined)).toBe('humanode/');
  });

  it('shows a name nothing has in the view as the sub-path below it, the name link kept as the address (PM 2026-12-11)', () => {
    const named = at('humanode/x.md');
    const words = ['humanode', 'x.md'];
    const shown = shownLink(named, {
      status: 'path',
      path: { kind: 'path', words },
      notNamed: { name: 'x.md', parent: ['humanode'] },
    });
    expect(shown).toEqual({
      status: 'topic',
      segments: words,
      words,
      canonical: 'humanode/x.md/',
      fellFrom: 'humanode/x.md',
    });
    // A plain shared path answer (no name looked up) is no fall-through.
    expect(shownLink(named, { status: 'path', path: { kind: 'path', words } })).toBe(named);
    // A suggested view: the sub-path's tag lists read in it, and its place link carries it; the
    // address is the name link as given, `@` included.
    const sender = `0x${'12'.repeat(20)}`;
    const withLens = at(`@${sender}/humanode/x.md`);
    if (withLens.status !== 'named') throw new Error('expected a name link');
    const fell = shownLink(withLens, {
      status: 'path',
      path: { kind: 'path', words },
      notNamed: { name: 'x.md', parent: ['humanode'] },
    });
    if (fell.status !== 'topic') throw new Error('expected the sub-path');
    expect(fell.fellFrom).toBe(withLens.canonical);
    expect(fell.canonical).toBe(placeLink(words, withLens.suggested));
    expect(fell.canonical.endsWith('/humanode/x.md/')).toBe(true);
    expect(fell.lens?.principals.length).toBe(1);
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
