// The theme test page's script (themes.spec.ts): the client's own theme code, unchanged, with the
// SDK's file reads replaced by an in-memory folder (sdk-files-stub.ts). Built for the test only;
// never shipped.

import { EfsFilesFolderView } from '../../../apps/web/src/apps/files/folder-view.ts';
import { buildTheme } from '../../../apps/web/src/apps/files/theme.ts';
import { loadView } from '../../../apps/web/src/apps/files/view-load.ts';
import { html } from '../../../apps/web/src/ui/element.ts';
import { setFiles } from './sdk-files-stub.ts';

customElements.define('efs-files-folder-view', EfsFilesFolderView);

/** The folder area as the Overview fills it (overview.ts), with `theme` adopted (or none). */
async function mount(theme: CSSStyleSheet | undefined): Promise<void> {
  const view = document.querySelector('efs-files-folder-view') as EfsFilesFolderView;
  view.content = html`<article class="efs-readme">
      <div class="efs-readme-body"><p>Read me first.</p></div>
    </article>
    <section class="efs-view-list-section">
      <h3 class="efs-view-list-title">In this folder</h3>
      <ul class="efs-view-list">
        <li class="efs-view-item" data-kind="file">
          <a class="efs-view-name" href="#"><span class="efs-view-name-text">notes.txt</span></a>
          <span class="efs-view-kind">Text</span><span class="efs-view-size">1 KB</span>
        </li>
        <li class="efs-view-item" data-kind="folder">
          <button class="efs-view-name" type="button"><span class="efs-view-name-text">more</span></button>
          <span class="efs-view-kind">Folder</span>
        </li>
      </ul>
    </section>`;
  view.theme = theme;
  await view.updateComplete;
}

declare global {
  interface Window {
    efsTheme: {
      buildTheme: typeof buildTheme;
      loadView: typeof loadView;
      setFiles: typeof setFiles;
      mount: typeof mount;
    };
  }
}

window.efsTheme = { buildTheme, loadView, setFiles, mount };
document.documentElement.dataset.harness = 'ready';
