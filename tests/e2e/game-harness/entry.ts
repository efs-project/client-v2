// The game player's test page script (game-overlay.spec.ts): the client's own player view
// (game-view.ts), Web Awesome's own <wa-page> with its navigation drawer, a <wa-dialog>, and the
// shell's own check (ui/modal.ts modalShowing), unchanged. Only the player page is a stand-in
// (the spec serves it): it says it is ready when the test says so, and reports each hand-off it
// gets. So this proves when the view makes a frame and hands it a file, not that a game ran.
// Built for the test only; never shipped.

// Web Awesome's own elements, as the app registers them (ui/wa/define.ts); its icons stay unset.
import '../../../apps/web/node_modules/@awesome.me/webawesome/dist/components/button/button.js';
import '../../../apps/web/node_modules/@awesome.me/webawesome/dist/components/dialog/dialog.js';
import '../../../apps/web/node_modules/@awesome.me/webawesome/dist/components/drawer/drawer.js';
import '../../../apps/web/node_modules/@awesome.me/webawesome/dist/components/icon/icon.js';
import '../../../apps/web/node_modules/@awesome.me/webawesome/dist/components/page/page.js';
import '../../../apps/web/node_modules/@awesome.me/webawesome/dist/components/popover/popover.js';
import { GamePlayerView, type GameSubject } from '../../../apps/web/src/apps/files/game-view.ts';
import { createScope, type OwnerScope } from '../../../apps/web/src/platform/scope.ts';
import { EfsElement, html, render } from '../../../apps/web/src/ui/element.ts';
import { loadTranslator, type Translator } from '../../../apps/web/src/ui/i18n.ts';
import { modalShowing } from '../../../apps/web/src/ui/modal.ts';

type Page = HTMLElement & {
  view: 'mobile' | 'desktop';
  navOpen: boolean;
  updateComplete: Promise<unknown>;
};
type Overlay = HTMLElement & { open: boolean };

const GAME = '<!doctype html><title>Game</title><p>game</p>';
const SUBJECT: GameSubject = { key: 'game|0x01', game: { status: 'game', html: GAME } };

let t: Translator['t'];
let player: GamePlayerView | undefined;
let scope: OwnerScope | undefined;
let made = 0;
let handed = 0;

/** The player at this page's own address (the spec serves the stand-in there). */
const place = () =>
  ({
    status: 'ready',
    origin: location.origin,
    url: new URL('player.html', location.href).href,
  }) as const;

/** Draws the player as the Preview does: its bar (Play or Stop) and its body (the frame). */
const both = (view: GamePlayerView) =>
  html`<div class="efs-harness-bar">${view.view(SUBJECT, place(), t, 'bar')}</div>
    ${view.view(SUBJECT, place(), t, 'body')}`;

/** The Preview's way: a signal-watching element that draws again whenever what it read changes. */
class Host extends EfsElement {
  static override properties = { view: { attribute: false } };
  declare view: GamePlayerView | undefined;
  protected override createRenderRoot() {
    return this;
  }
  override render() {
    return this.view ? both(this.view) : html``;
  }
}
customElements.define('efs-game-harness-host', Host);

/**
 * A box with a shadow root of its own (as efs-files-folder-view has), holding a dialog: one that
 * neither the document's light DOM nor <wa-page>'s shadow root holds.
 */
class ShadowBox extends HTMLElement {
  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    const dialog = document.createElement('wa-dialog');
    dialog.setAttribute('label', 'In a shadow root');
    dialog.textContent = 'In a shadow root';
    root.append(dialog);
  }
}
customElements.define('efs-game-harness-box', ShadowBox);

const host = () => document.getElementById('player') as HTMLElement;
const page = () => document.querySelector('wa-page') as Page;
const frames = () => [...document.querySelectorAll<HTMLIFrameElement>('iframe.efs-game-frame')];

/**
 * The player started (its `start`, as the Preview's own start runs it) and drawn. `auto`: drawn
 * again whenever what it read changes, as in the app; `manual`: only when `draw` is called, to
 * hold the frame on the page while something happens before the view draws again.
 */
async function mount(redraw: 'auto' | 'manual'): Promise<void> {
  scope = createScope();
  player = new GamePlayerView();
  player.start(scope);
  if (redraw === 'auto') {
    const el = document.createElement('efs-game-harness-host') as Host;
    el.view = player;
    host().replaceChildren(el);
    await el.updateComplete;
  } else draw();
}

function draw(): void {
  if (player) render(both(player), host());
}

/** Player windows whose stand-in page has loaded (it says so first). */
const loaded = new WeakSet<object>();
const onLoaded = new Set<() => void>();

type Said = { harnessLoaded?: true; harnessHanded?: true; harnessPong?: true; type?: string };

/**
 * Every frame on the page now, once its stand-in has loaded, says it is ready; resolves when the
 * view has answered. After the ready message, a ping goes to the same window on a later task and
 * the stand-in answers it: messages between two windows keep their order, so a hand-off the view
 * made in answer to the ready has reached the stand-in, and been counted here, before the pong.
 * A frame the view took off the page meanwhile has nothing more to say.
 */
function ready(): Promise<void> {
  const one = (frame: HTMLIFrameElement) =>
    new Promise<void>((done, fail) => {
      const timer = setTimeout(() => finish(new Error('the stand-in never answered')), 5000);
      const finish = (error?: Error) => {
        clearTimeout(timer);
        onLoaded.delete(go);
        removeEventListener('message', listen);
        if (error) fail(error);
        else done();
      };
      const listen = (event: MessageEvent) => {
        const win = frame.contentWindow;
        if (!win || event.source !== win) return;
        const said = event.data as Said | null;
        if (said?.type === 'efs-player-ready')
          setTimeout(() => {
            if (!frame.isConnected) finish();
            else win.postMessage({ harnessPing: true }, '*');
          });
        if (said?.harnessPong) finish();
      };
      const go = () => {
        const win = frame.contentWindow;
        if (!frame.isConnected || !win) return finish();
        if (!loaded.has(win)) return;
        onLoaded.delete(go);
        win.postMessage({ harnessGo: true }, '*');
      };
      addEventListener('message', listen);
      onLoaded.add(go);
      go();
    });
  return Promise.all(frames().map(one)).then(() => undefined);
}

/** Waits for `el`'s `event`, after `act`. */
function after(el: Element, event: string, act: () => void): Promise<void> {
  return new Promise((done) => {
    el.addEventListener(event, () => done(), { once: true });
    act();
  });
}

/** The navigation drawer opened (or closed) through the page's own property, settled. */
function nav(open: boolean): Promise<void> {
  const p = page();
  const drawer = p.shadowRoot?.querySelector('wa-drawer') as Overlay | null;
  if (!drawer) throw new Error('no navigation drawer');
  if (drawer.open === open) return Promise.resolve();
  return after(drawer, open ? 'wa-after-show' : 'wa-after-hide', () => {
    p.navOpen = open;
  });
}

function overlay(which: 'dialog' | 'shadow'): Overlay {
  const el =
    which === 'dialog'
      ? document.getElementById('dialog')
      : document.getElementById('box')?.shadowRoot?.querySelector('wa-dialog');
  if (!el) throw new Error(`no ${which}`);
  return el as Overlay;
}

/** A dialog shown (or hidden), settled. */
function dialog(which: 'dialog' | 'shadow', open: boolean): Promise<void> {
  const el = overlay(which);
  if (el.open === open) return Promise.resolve();
  return after(el, open ? 'wa-after-show' : 'wa-after-hide', () => {
    el.open = open;
  });
}

/** The Preview read the same file again (a connect, an account change). */
function reread(): void {
  player?.reset();
}

function state() {
  return {
    view: page().view,
    modal: modalShowing(),
    frames: frames().length,
    made,
    handed,
    toggle: document.querySelector('wa-button.efs-game-toggle')?.textContent?.trim() ?? '',
    line: document.querySelector('.efs-game-line')?.textContent?.trim() ?? '',
  };
}

declare global {
  interface Window {
    efsGameHarness: {
      mount: typeof mount;
      draw: typeof draw;
      ready: typeof ready;
      nav: typeof nav;
      dialog: typeof dialog;
      reread: typeof reread;
      state: typeof state;
    };
  }
}

async function boot(): Promise<void> {
  t = (await loadTranslator('en')).t;
  // Every game frame made, whatever happens to it after.
  new MutationObserver((records) => {
    for (const record of records)
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches('iframe.efs-game-frame')) made++;
        made += node.querySelectorAll('iframe.efs-game-frame').length;
      }
  }).observe(document.body, { subtree: true, childList: true });
  addEventListener('message', (event) => {
    const said = event.data as Said | null;
    if (said?.harnessHanded) handed++;
    if (said?.harnessLoaded && event.source) {
      loaded.add(event.source);
      for (const go of [...onLoaded]) go();
    }
  });
  await customElements.whenDefined('wa-page');
  await customElements.whenDefined('wa-drawer');
  await customElements.whenDefined('wa-dialog');
  await page().updateComplete;
  window.efsGameHarness = { mount, draw, ready, nav, dialog, reread, state };
  document.documentElement.dataset.harness = 'ready';
}

void boot();
