import { afterEach, describe, expect, it, vi } from 'vitest';
import { onPageReturn } from './page-return.ts';

describe('onPageReturn', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function page() {
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', doc);
    return { win, doc };
  }

  it('a focus with no leave before it is no return (a page load, a dialog closed)', () => {
    const { win, doc } = page();
    const back = vi.fn();
    onPageReturn(new AbortController().signal, back);
    win.dispatchEvent(new Event('focus'));
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(back).not.toHaveBeenCalled();
  });

  it('left, then back: one call, though focus and visibilitychange both fire', () => {
    const { win, doc } = page();
    const back = vi.fn();
    onPageReturn(new AbortController().signal, back);
    win.dispatchEvent(new Event('blur'));
    win.dispatchEvent(new Event('focus'));
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(back).toHaveBeenCalledTimes(1);
    // The tab hidden, then shown: another return.
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(back).toHaveBeenCalledTimes(1);
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(back).toHaveBeenCalledTimes(2);
  });

  it('stops when its signal aborts', () => {
    const { win } = page();
    const back = vi.fn();
    const stop = new AbortController();
    onPageReturn(stop.signal, back);
    stop.abort();
    win.dispatchEvent(new Event('blur'));
    win.dispatchEvent(new Event('focus'));
    expect(back).not.toHaveBeenCalled();
  });
});
