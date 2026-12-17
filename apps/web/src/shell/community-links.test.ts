import type { TemplateResult } from 'lit';
import { describe, expect, it } from 'vitest';
import type { MessageId, Translator } from '../ui/i18n.ts';
import en from '../ui/messages/en.json' with { type: 'json' };
import { COMMUNITY_LINKS, communityLinks } from './community-links.ts';

const translator: Translator = {
  locale: 'en',
  dir: 'ltr',
  t: (id: MessageId) => en[id],
};

/** A template's markup, its values in place (nested templates and lists flattened). */
function markup(value: unknown): string {
  if (Array.isArray(value)) return value.map(markup).join('');
  const t = value as TemplateResult | undefined;
  if (t && typeof t === 'object' && 'strings' in t && 'values' in t)
    return t.strings.reduce(
      (out, s, i) => out + s + (i < t.values.length ? markup(t.values[i]) : ''),
      '',
    );
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

const LINKS = [
  ['discord', 'https://discord.gg/yREVdeC5U5', 'EFS on Discord'],
  ['x', 'https://x.com/efs_project', 'EFS on X'],
  ['github', 'https://github.com/efs-project', 'EFS on GitHub'],
] as const;

describe('the community links', () => {
  it('are Discord, X and GitHub, in that order, at their exact addresses', () => {
    expect(COMMUNITY_LINKS.map((l) => [l.id, l.href, en[l.name]])).toEqual(LINKS);
  });

  it('draws one icon link each: a new tab, no referrer, named by its icon, with a tooltip', () => {
    const html = markup(communityLinks(translator));
    const links = [
      ...html.matchAll(/<wa-button\b[^>]*class="efs-community-link"[\s\S]*?<\/wa-button\s*>/g),
    ].map((m) => m[0]);
    expect(links).toHaveLength(3);
    for (const [i, [id, href, name]] of LINKS.entries()) {
      const link = links[i] ?? '';
      expect(link).toContain(`id=efs-community-${id}`);
      expect(link).toContain(`href=${href}`);
      expect(link).toContain('target=_blank');
      expect(link).toContain('rel=noopener noreferrer');
      // wa-button drops aria-label: the name is the icon's label (and its fallback text).
      expect(link).toMatch(new RegExp(`<wa-icon name=[a-z-]+ label=${name}>`));
      expect(html).toContain(
        `<wa-tooltip for=efs-community-${id} placement=bottom>${name}</wa-tooltip>`,
      );
    }
  });

  it('and one Community menu listing the same three, each with its icon and name', () => {
    const html = markup(communityLinks(translator));
    const menu = /<wa-dropdown\b[\s\S]*<\/wa-dropdown\s*>/.exec(html)?.[0] ?? '';
    expect(menu).toMatch(/<wa-icon name=users label=Community>/);
    const items = [...menu.matchAll(/<wa-dropdown-item\b[\s\S]*?<\/wa-dropdown-item\s*>/g)].map(
      (m) => m[0],
    );
    expect(items).toHaveLength(3);
    for (const [i, [, href, name]] of LINKS.entries()) {
      const item = items[i] ?? '';
      expect(item).toContain(`href=${href}`);
      expect(item).toContain('target=_blank');
      expect(item).toContain('rel=noopener noreferrer');
      expect(item).toMatch(/<span slot="icon"><wa-icon name=[a-z-]+><\/wa-icon><\/span>/);
      expect(item).toContain(name);
    }
    expect(html).toContain(
      '<wa-tooltip for=efs-community-menu-button placement=bottom>Community</wa-tooltip>',
    );
  });
});
