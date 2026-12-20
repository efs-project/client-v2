import { describe, expect, it } from 'vitest';
import { createScope } from '../../platform/scope.ts';
import type { AppHost, AppLocation } from '../../shell/apps.ts';
import { state } from '../../state/signals.ts';
import { DATA_VIEWS } from './data-views.ts';
import { viewSlot } from './view-slot.ts';

const REALM = { head: `0x${'11'.repeat(32)}`, isDefault: true } as never;
function view(id: string) {
  const found = DATA_VIEWS.find((v) => v.id === id);
  if (found === undefined) throw new Error(`no View ${id}`);
  return found;
}

function slotAt(location: AppLocation) {
  const opened: string[] = [];
  const host = {
    location: state<AppLocation>(location),
    openLink: (link: string) => opened.push(link),
  } as unknown as AppHost;
  const slot = viewSlot(host, createScope());
  return { slot, opened };
}

describe('setView says whether the address will follow (the View bar puts itself back when not, Issue 194)', () => {
  it('a place: another View goes in the address, and it says so', () => {
    const { slot, opened } = slotAt({ kind: 'realm', realm: REALM, link: '/humanode/' });
    expect(slot.setView(view('governance'))).toBe(true);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatch(/;governance$/);
  });

  it('the View the address has already: nothing opened, and false', () => {
    const { slot, opened } = slotAt({ kind: 'realm', realm: REALM, link: '/humanode/' });
    expect(slot.setView(view('files'))).toBe(false);
    expect(opened).toEqual([]);
  });

  it("not a place (the app's own route): nothing opened, and false", () => {
    const { slot, opened } = slotAt({ kind: 'app', rest: '' });
    expect(slot.setView(view('governance'))).toBe(false);
    expect(opened).toEqual([]);
  });

  it('the realm root, which keeps its View here: the View moves at once, and true', () => {
    const { slot, opened } = slotAt({ kind: 'realm', realm: REALM, link: '' });
    expect(slot.setView(view('governance'))).toBe(true);
    expect(slot.view.get().id).toBe('governance');
    expect(opened).toEqual([]);
  });
});
