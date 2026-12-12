import type { TemplateResult } from 'lit';
import { describe, expect, it } from 'vitest';
import { computed, state } from '../state/signals.ts';
import type { MessageId, Translator } from '../ui/i18n.ts';
import type { PaneAction, ViewDescriptor } from './apps.ts';
import { paneCard, paneTitle } from './pane-card.ts';

const translator: Translator = {
  locale: 'en',
  dir: 'ltr',
  t: (id: MessageId) => ({ 'shell.pane.more': 'More' })[id as string] ?? `«${id}»`,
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

const element = {} as HTMLElement;
const actions = (n: number): PaneAction[] =>
  Array.from({ length: n }, (_, i) => ({
    kind: 'button',
    id: `act-${i}`,
    label: `Action ${i}`,
    icon: 'pencil',
    onActivate: () => {},
  }));

/** A fourth pane, declared the way every app declares one: no CSS, no pane-host change. */
function registry(extra: Partial<ViewDescriptor> = {}): Map<string, ViewDescriptor> {
  return new Map<string, ViewDescriptor>([
    [
      'dummy',
      {
        id: 'dummy',
        title: 'files.dummy.title' as MessageId,
        icon: 'tag',
        minRem: 12,
        create: () => element,
        ...extra,
      },
    ],
  ]);
}

const card = (views: Map<string, ViewDescriptor>, o: { tabbed?: boolean; folded?: number } = {}) =>
  markup(
    paneCard({
      view: 'dummy',
      role: 'reading',
      descriptor: views.get('dummy') as ViewDescriptor,
      element,
      translator,
      tabbed: o.tabbed ?? false,
      folded: o.folded ?? 0,
    }),
  );

describe('paneCard', () => {
  it('draws a registered pane as a Web Awesome card with the standard header', () => {
    const html = card(registry());
    expect(html).toContain('<wa-card');
    expect(html).toMatch(/class="efs-pane"/);
    expect(html).toMatch(/data-view="?\s*dummy/);
    expect(html).toContain('slot="header" class="efs-pane-head"');
    expect(html).toContain('<h2');
    expect(html).toContain('«files.dummy.title»');
    expect(html).toMatch(/name="?tag\b/);
    expect(html).toContain('class="efs-pane-body"');
    // No actions: no group, no menu.
    expect(html).not.toContain('efs-pane-actions');
    expect(html).not.toContain('wa-dropdown');
  });

  it('puts header actions at the end, each a Web Awesome control, the folded ones in More', () => {
    const views = registry({ headerActions: () => actions(3) });
    const open = card(views);
    expect(open.match(/<wa-button/g)).toHaveLength(3);
    expect(open).not.toContain('wa-dropdown');
    const folded = card(views, { folded: 2 });
    expect(folded.match(/<wa-button\n?\s*id=/g)).toHaveLength(1);
    expect(folded).toContain('<wa-dropdown');
    expect(folded.match(/<wa-dropdown-item/g)).toHaveLength(2);
    expect(folded).toContain('Action 2');
    expect(folded).toMatch(/label="?More\b/);
  });

  it('a switch is a wa-switch beside the title and a checkbox item in More', () => {
    const toggle: PaneAction = {
      kind: 'switch',
      id: 'view-plain',
      label: 'Plain view',
      checked: true,
      onChange: () => true,
    };
    const views = registry({ headerActions: () => [toggle] });
    expect(card(views)).toContain('<wa-switch');
    expect(card(views)).toMatch(/class="?efs-view-plain\b/);
    expect(card(views, { folded: 1 })).toContain('type="checkbox"');
  });

  it('as a tab: no header slot, the title for screen readers, every action shown', () => {
    const html = card(registry({ headerActions: () => actions(2) }), { tabbed: true, folded: 2 });
    expect(html).not.toContain('slot="header"');
    expect(html).toContain('efs-pane-title wa-visually-hidden');
    expect(html).not.toContain('wa-dropdown');
    expect(html).toContain('appearance="plain"');
  });
});

describe('paneTitle', () => {
  it('is the icon and title, named the same', () => {
    expect(paneTitle(registry().get('dummy') as ViewDescriptor, translator)).toEqual({
      icon: 'tag',
      text: '«files.dummy.title»',
      name: '«files.dummy.title»',
    });
  });

  it('shows the heading (a kind) and keeps the label as its name', () => {
    const kind = state<{ icon: 'file'; text: string } | undefined>({ icon: 'file', text: 'File' });
    const views = registry({
      heading: computed(() => kind.get()),
      label: computed(() => 'Selected item: notes.md'),
    });
    expect(paneTitle(views.get('dummy') as ViewDescriptor, translator)).toEqual({
      icon: 'file',
      text: 'File',
      name: 'Selected item: notes.md',
    });
    const html = card(views);
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('Selected item: notes.md');
    kind.set(undefined);
    expect(paneTitle(views.get('dummy') as ViewDescriptor, translator).text).toBe(
      '«files.dummy.title»',
    );
  });
});
