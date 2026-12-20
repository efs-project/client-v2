// The Data pane's View buttons (data-views.ts): one Web Awesome radio group of button radios, so
// one View is chosen, the arrow keys move between them and a screen reader hears a group of
// choices. Choosing one puts it in the address (view-slot.ts).
//
// The group shows the address's View and nothing else (Issue 194). Web Awesome's group takes a
// press at once but says it changed only after its own update, so the group's value is bound
// plainly: Lit writes it only when the address's View changes, never on a redraw in between (a
// read arriving), which would write the old View back and lose the press. When the address will
// not follow a choice (choose answers false), the group is put back to the address's View at once.

import type { AppHost } from '../../shell/apps.ts';
import type { ReadonlySignal } from '../../state/signals.ts';
import { EfsElement, html } from '../../ui/element.ts';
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
  /** Puts the View in the address; false when the address won't follow (view-slot.ts setView). */
  declare choose: (view: DataViewSpec) => boolean;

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
      .value=${current.id}
      @change=${(event: Event) => {
        const group = event.target as HTMLElement & { value: string };
        const now = this.current.get().id;
        const next = this.offered.get().find((v) => v.id === group.value);
        if (next && next.id !== now && this.choose(next)) return;
        // Nothing moves the address: the group shows its View again.
        if (group.value !== now) group.value = now;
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
            ><span class="efs-data-view-label wa-cluster wa-flex-nowrap wa-gap-xs"
              >${appIcon(v.icon)}<span>${t(v.label)}</span></span
            ></wa-radio
          >`,
      )}
    </wa-radio-group>`;
  }
}
