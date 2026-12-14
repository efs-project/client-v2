import type { TemplateResult } from 'lit';
import { describe, expect, it } from 'vitest';
import { help, helpNamed } from './help.ts';
import type { MessageId } from './i18n.ts';

const t = (id: MessageId, values?: Record<string, unknown>) =>
  id === 'help.about' ? `About ${String(values?.thing)}` : `«${id}»`;

function markup(value: unknown): string {
  if (Array.isArray(value)) return value.map(markup).join('');
  const r = value as TemplateResult | undefined;
  if (r && typeof r === 'object' && 'strings' in r && 'values' in r)
    return r.strings.reduce(
      (out, s, i) => out + s + (i < r.values.length ? markup(r.values[i]) : ''),
      '',
    );
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

describe('help()', () => {
  const out = markup(help(t as never, 'efs-help-x', 'saving', 'Why it is so.'));

  it('names its button with hidden text, since wa-button drops aria-label', () => {
    expect(out).toMatch(/<span class="wa-visually-hidden"\s*>About saving<\/span/);
    expect(out).not.toMatch(/aria-label/);
  });

  it('anchors its popover to the button by the same id', () => {
    expect(out).toMatch(/<wa-button id=efs-help-x/);
    expect(out).toMatch(/<wa-popover for=efs-help-x/);
    expect(out).toContain('Why it is so.');
  });
});

describe('helpNamed()', () => {
  it('uses the name as given, for a caller whose catalog already holds it', () => {
    const out = markup(helpNamed('efs-help-y', 'About running files', 'Keys go to the file.'));
    expect(out).toMatch(/<span class="wa-visually-hidden">About running files<\/span/);
    expect(out).toMatch(/<wa-popover for=efs-help-y/);
  });
});
