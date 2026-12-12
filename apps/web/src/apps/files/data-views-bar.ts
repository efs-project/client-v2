// The Data pane's View buttons (data-views.ts): one Web Awesome radio group of button radios, so
// one View is chosen, the arrow keys move between them and a screen reader hears a group of
// choices. Choosing one puts it in the address (view-slot.ts).

import type { AppHost } from '../../shell/apps.ts';
import type { ReadonlySignal } from '../../state/signals.ts';
import { EfsElement, html, live } from '../../ui/element.ts';
import { appIcon } from '../../ui/icons.ts';
import type { DataViewSpec } from './data-views.ts';

export class EfsFilesDataViews extends EfsElement {
  static override properties = {
    host: { attribute: false },
    offered: { attribute: false },
    current: { attribute: false },
    choose: { attribute: false },
  };
  declare host: AppHost;
  /** The Views offered here, in button order. */
  declare offered: ReadonlySignal<readonly DataViewSpec[]>;
  declare current: ReadonlySignal<DataViewSpec>;
  declare choose: (view: DataViewSpec) => void;

  protected override createRenderRoot() {
    return this;
  }

  override render() {
    const t = this.host.translator.t.bind(this.host.translator);
    const current = this.current.get();
    const views = this.offered.get();
    return html`<wa-radio-group
      class="efs-data-views"
      size="s"
      orientation="horizontal"
      .value=${live(current.id)}
      @change=${(event: Event) => {
        const value = (event.target as HTMLElement & { value: string }).value;
        const next = this.offered.get().find((v) => v.id === value);
        if (next && next.id !== this.current.get().id) this.choose(next);
      }}
    >
      <span slot="label" class="wa-visually-hidden">${t('files.views.label')}</span>
      ${views.map(
        (v) =>
          html`<wa-radio
            appearance="button"
            value=${v.id}
            class="efs-data-view"
            data-view=${v.id}
            .checked=${live(v.id === current.id)}
            ><span class="efs-data-view-label wa-cluster wa-flex-nowrap wa-gap-xs"
              >${appIcon(v.icon)}<span>${t(v.label)}</span></span
            ></wa-radio
          >`,
      )}
    </wa-radio-group>`;
  }
}
