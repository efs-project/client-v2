import { link } from '@efs/sdk/links';
import { describe, expect, it } from 'vitest';
import { plainVisible } from '../../ui/visible-text.ts';
import { homeLine } from './home-line.ts';

const ROOT = `0x${'ab'.repeat(32)}`;
const FOLDER = `0x${'cd'.repeat(32)}`;
const objectLink = (subject: string) => link({ kind: 'object', subject: subject as never });
const shown = (home: string, start: string) => {
  const line = homeLine(home, start, ROOT);
  return line && { href: line.href, text: plainVisible(line.shown) };
};

describe("the site's home at the realm root (interim, config only)", () => {
  it('shows a shared path as the app says one, linking to the configured home as is', () => {
    expect(shown('#/humanode/', 'humanode/')).toEqual({ href: '#/humanode/', text: '/humanode/' });
    expect(shown('#/humanode/talk/', 'humanode/talk/')).toEqual({
      href: '#/humanode/talk/',
      text: '/humanode/talk/',
    });
    // A start link on a named network: the href keeps its head, the path is the same.
    expect(shown('#sep/humanode/', 'humanode/')).toEqual({
      href: '#sep/humanode/',
      text: '/humanode/',
    });
  });

  it('shows a name link by its name as written, and an object link by its short id', () => {
    expect(shown('#/Guide', 'Guide')?.text).toBe('/Guide');
    const folder = objectLink(FOLDER);
    expect(shown(`#/${folder}`, folder)).toEqual({ href: `#/${folder}`, text: '0xcdcd…cdcd' });
  });

  it('is absent with no home, or a home that is not a realm link', () => {
    expect(homeLine(undefined, undefined, ROOT)).toBeUndefined();
    expect(homeLine('', '', ROOT)).toBeUndefined();
    expect(homeLine('#/~efs/app/files/', undefined, ROOT)).toBeUndefined();
  });

  it('is absent when the home is the root itself, by `#/` or by the root folder’s own link', () => {
    expect(homeLine('#/', '', ROOT)).toBeUndefined();
    expect(homeLine('#sep/', '', ROOT)).toBeUndefined();
    const root = objectLink(ROOT);
    expect(homeLine(`#/${root}`, root, ROOT)).toBeUndefined();
    expect(homeLine(`#/${root}`, root, ROOT.toUpperCase().replace('0X', '0x'))).toBeUndefined();
    // The root's id not known yet (no session): its link still names something to go to.
    expect(homeLine(`#/${root}`, root, undefined)?.href).toBe(`#/${root}`);
  });

  it('is absent for a link the SDK refuses', () => {
    expect(homeLine('#/~efs/o/nope', '~efs/o/nope', ROOT)).toBeUndefined();
  });
});
