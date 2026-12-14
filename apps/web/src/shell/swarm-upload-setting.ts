// Settings → Swarm uploads: the Bee node files go to when the person chooses "Upload to Swarm"
// (docs/design/swarm.md). Every request the upload makes goes to an endpoint named here (AGENTS.md:
// remote requests only to endpoints the person can see in Settings). The Swarm Foundation's free
// trial service is named here too, and used only when chosen in the upload dialog, never as the
// node saved here (PM, 2026-12-01).

import { FOUNDATION_UPLOAD_HOST } from '../platform/settings/carriers.ts';
import {
  batchOf,
  endpointLabel,
  isTrialUpload,
  type SwarmUploadSetting,
  swarmNodeOf,
} from '../platform/settings/model.ts';
import { state } from '../state/signals.ts';
import { EfsElement, html, nothing } from '../ui/element.ts';
import { help } from '../ui/help.ts';
import type { MessageId, Translator } from '../ui/i18n.ts';

type Valued = HTMLElement & { value: string };

export class EfsSwarmUploadSetting extends EfsElement {
  static override properties = {
    value: { attribute: false },
    disabled: { attribute: false },
    translator: { attribute: false },
  };
  declare value: SwarmUploadSetting | undefined;
  declare disabled: boolean;
  declare translator: Translator;

  #error = state<MessageId | undefined>(undefined);

  protected override createRenderRoot() {
    return this;
  }

  #emit(next: SwarmUploadSetting | undefined): void {
    this.dispatchEvent(new CustomEvent('efs-swarm-upload-change', { detail: { value: next } }));
  }

  #save(): void {
    const endpoint = this.querySelector<Valued>('wa-input.efs-swarm-node-url')?.value.trim() ?? '';
    const batchText =
      this.querySelector<Valued>('wa-input.efs-swarm-node-batch')?.value.trim() ?? '';
    const node = swarmNodeOf(endpoint);
    if (!node) {
      this.#error.set('settings.swarmUpload.errorUrl');
      return;
    }
    if (isTrialUpload(node)) {
      this.#error.set('settings.swarmUpload.errorTrial');
      return;
    }
    const batch = batchText === '' ? undefined : batchOf(batchText);
    if (batchText !== '' && !batch) {
      this.#error.set('settings.swarmUpload.errorBatch');
      return;
    }
    this.#error.set(undefined);
    this.#emit({ endpoint: node, ...(batch ? { batch } : {}) });
  }

  override render() {
    const t = this.translator.t.bind(this.translator);
    const value = this.value;
    const error = this.#error.get();
    return html`<section class="wa-stack wa-gap-s efs-swarm-upload-setting">
      <div class="efs-with-help efs-settings-heading">
        <h4>${t('settings.swarmUpload.heading')}</h4>
        ${help(
          t,
          'efs-help-settings-swarm',
          t('settings.swarmUpload.heading'),
          html`<p>${t('settings.swarmUpload.about')}</p>
            <p class="efs-swarm-trial-setting">
              ${t('settings.swarmUpload.trial', { host: FOUNDATION_UPLOAD_HOST })}
            </p>`,
        )}
      </div>
      ${
        value
          ? html`<p>
              ${t('settings.swarmUpload.current')}
              <code translate="no" dir="ltr">${endpointLabel({ url: value.endpoint, enabled: true })}</code>
            </p>`
          : html`<p class="efs-quiet">${t('settings.swarmUpload.none')}</p>`
      }
      <wa-input
        class="efs-swarm-node-url"
        label=${t('settings.swarmUpload.url')}
        hint=${t('settings.swarmUpload.urlHint')}
        autocomplete="off"
        spellcheck="false"
        inputmode="url"
        .value=${value?.endpoint ?? ''}
        ?disabled=${this.disabled}
      ></wa-input>
      <wa-input
        class="efs-swarm-node-batch"
        label=${t('settings.swarmUpload.batch')}
        hint=${t('settings.swarmUpload.batchHint')}
        autocomplete="off"
        spellcheck="false"
        .value=${value?.batch ?? ''}
        ?disabled=${this.disabled}
      ></wa-input>
      ${error ? html`<p class="efs-field-error" role="alert">${t(error)}</p>` : nothing}
      <div class="wa-cluster wa-gap-xs">
        <wa-button size="s" class="efs-swarm-node-save" ?disabled=${this.disabled} @click=${() => this.#save()}
          >${t('settings.swarmUpload.save')}</wa-button
        >
        ${
          value
            ? html`<wa-button
                size="s"
                appearance="outlined"
                class="efs-swarm-node-forget"
                ?disabled=${this.disabled}
                @click=${() => this.#emit(undefined)}
                >${t('settings.swarmUpload.forget')}</wa-button
              >`
            : nothing
        }
      </div>
    </section>`;
  }
}
