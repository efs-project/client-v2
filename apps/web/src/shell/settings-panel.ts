// System settings: appearance, network endpoints, and the settings data itself. Part of the
// shell (conserved System Chrome), not of any app. Every change goes through OsState's
// compare-and-set save; the result is announced politely, never by a native dialog.

import { forgetLastSeen } from '../platform/last-seen-forget.ts';
import { CARRIERS, type Carrier, GATEWAY_LIST } from '../platform/settings/carriers.ts';
import {
  COLOR_MODES,
  type ColorMode,
  DEFAULT_SETTINGS,
  defaultNetwork,
  EMPTY_CONFIG,
  type Endpoint,
  type NetworkDefinition,
  type NetworkOverrides,
  pathText,
  readSettings,
  type SettingsIssue,
  type SwarmUploadSetting,
  THEMES,
  type ThemeId,
  type UserSettings,
} from '../platform/settings/model.ts';
import type { SaveResult } from '../platform/settings/store.ts';
import { state } from '../state/signals.ts';
import { EfsElement, html, nothing } from '../ui/element.ts';
import { help } from '../ui/help.ts';
import type { MessageId, MessageValues, Translator } from '../ui/i18n.ts';
import { appIcon } from '../ui/icons.ts';
import { tRich } from '../ui/rich.ts';
import { labelParts, labelText } from '../ui/visible-text.ts';
import { RULE_MESSAGES } from './endpoint-list.ts';
import type { OsState } from './os-state.ts';
import { readFloorReset } from './read-floor.ts';
import type { ReaderSession } from './reader-state.ts';
import { issuePlace } from './settings-issues.ts';

/** Each carrier's gateway list heading in Settings (carriers.ts). */
const GATEWAYS_HEADING = {
  ipfs: 'settings.network.ipfs',
  arweave: 'settings.network.arweave',
  swarm: 'settings.network.swarm',
} as const satisfies Record<Carrier, MessageId>;

type Section = 'appearance' | 'network' | 'data' | 'about';

type ReleaseState =
  | { readonly kind: 'idle' | 'loading' | 'unavailable' }
  | { readonly kind: 'ready'; readonly digest: string; readonly commit: string };

/** Hashes release.json exactly as served. Self-reported: it can't prove the page is genuine. */
async function readRelease(signal: AbortSignal): Promise<ReleaseState> {
  const response = await fetch(new URL('release.json', document.baseURI), { signal });
  if (!response.ok) return { kind: 'unavailable' };
  const bytes = await response.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const digest = Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('');
  const manifest: unknown = JSON.parse(new TextDecoder().decode(bytes));
  const source =
    typeof manifest === 'object' && manifest !== null && 'source' in manifest
      ? manifest.source
      : undefined;
  const commit =
    typeof source === 'object' &&
    source !== null &&
    'commit' in source &&
    typeof source.commit === 'string'
      ? source.commit
      : '';
  return { kind: 'ready', digest, commit };
}
type Pending =
  | { kind: 'import'; settings: UserSettings; issues: readonly SettingsIssue[] }
  | { kind: 'reset' };

/** Why part of an imported file isn't kept, in the person's language (SettingsIssue). */
function issueMessage(issue: SettingsIssue): { id: MessageId; values?: MessageValues } {
  switch (issue.kind) {
    case 'refused':
      return { id: RULE_MESSAGES[issue.rule] ?? 'settings.endpoint.error.url' };
    case 'tooMany':
      return { id: 'settings.issue.tooMany', values: { limit: issue.limit } };
    case 'malformed':
      return { id: 'settings.issue.malformed' };
    case 'invalidValue':
      return { id: 'settings.issue.invalidValue' };
    case 'localOnly':
      return { id: 'settings.issue.localOnly' };
    case 'trial':
      return { id: 'settings.issue.trial' };
    case 'unreadable':
      return { id: 'settings.issue.unreadable' };
    case 'needsShortName':
      return { id: 'settings.issue.needsShortName', values: { head: issue.head } };
    case 'headTaken':
      return { id: 'settings.issue.headTaken', values: { head: issue.head } };
  }
}

const MODE_LABEL: Readonly<Record<ColorMode, MessageId>> = {
  system: 'settings.appearance.mode.system',
  light: 'settings.appearance.mode.light',
  dark: 'settings.appearance.mode.dark',
};
const THEME_LABEL: Readonly<Record<ThemeId, MessageId>> = {
  cypher: 'settings.appearance.theme.cypher',
  paper: 'settings.appearance.theme.paper',
};
const SAVE_MESSAGE: Readonly<Record<Exclude<SaveResult['status'], 'SAVED'>, MessageId>> = {
  CONFLICT: 'settings.save.conflict',
  READ_ONLY: 'settings.save.readOnly',
  FAILED: 'settings.save.failed',
};

type ListKey = Exclude<keyof NetworkOverrides, 'swarmUpload' | 'plainViews' | 'lens'>;

export class EfsSettingsPanel extends EfsElement {
  static override properties = {
    os: { attribute: false },
    reader: { attribute: false },
    translator: { attribute: false },
  };
  declare os: OsState;
  declare reader: ReaderSession;
  declare translator: Translator;

  #notice = state<MessageId | undefined>(undefined);
  #pending = state<Pending | undefined>(undefined);
  /** "Forget what this browser remembers": what the last press did. */
  #forgot = state<'forgotten' | 'failed' | undefined>(undefined);
  #release = state<ReleaseState>({ kind: 'idle' });
  #releaseAbort: AbortController | undefined;

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#releaseAbort?.abort();
  }

  /** The manifest is fetched only when someone opens settings, never at boot. */
  #loadRelease(): void {
    if (this.#release.get().kind !== 'idle') return;
    this.#release.set({ kind: 'loading' });
    this.#releaseAbort = new AbortController();
    readRelease(this.#releaseAbort.signal).then(
      (result) => this.#release.set(result),
      () => {
        if (!this.#releaseAbort?.signal.aborted) this.#release.set({ kind: 'unavailable' });
      },
    );
  }

  protected override createRenderRoot() {
    return this;
  }

  /** Opens the drawer and moves focus to the requested section. */
  open(section: Section = 'appearance'): void {
    const drawer = this.querySelector<HTMLElement & { open: boolean }>('wa-drawer');
    if (!drawer) return;
    drawer.open = true;
    this.#loadRelease();
    drawer.addEventListener(
      'wa-after-show',
      () => this.querySelector<HTMLElement>(`[data-section="${section}"] h3`)?.focus(),
      { once: true },
    );
  }

  /** One of the listing-picture limits: any positive number; anything else puts the saved one back. */
  #pictureLimit(
    settings: UserSettings,
    readOnly: boolean,
    key:
      | 'listingPictureMaxMB'
      | 'listingSvgMaxKB'
      | 'listingPictureMaxMegapixels'
      | 'listingPictureReadsAtOnce',
    cls: string,
    label: string,
  ) {
    return html`<wa-input
      class=${cls}
      type="number"
      inputmode="decimal"
      min="0"
      step="any"
      label=${label}
      .value=${String(settings.content[key])}
      ?disabled=${readOnly || !settings.content.listingPictures}
      @change=${(event: Event) => {
        const input = event.target as HTMLInputElement;
        const value = Number(input.value);
        const whole = key === 'listingPictureReadsAtOnce';
        if (!Number.isFinite(value) || value <= 0 || (whole && !Number.isInteger(value))) {
          input.value = String(settings.content[key]);
          return;
        }
        void this.#save((s) => ({ ...s, content: { ...s.content, [key]: value } }));
      }}
    ></wa-input>`;
  }
  async #save(change: (s: UserSettings) => UserSettings): Promise<void> {
    const result = await this.os.updateSettings(change);
    this.#notice.set(
      result.status === 'SAVED' ? 'settings.save.saved' : SAVE_MESSAGE[result.status],
    );
  }

  #selectedNetwork(): NetworkDefinition | undefined {
    const network = this.os.network.get();
    return 'network' in network ? network.network.definition : undefined;
  }

  #editList(
    definition: Pick<NetworkDefinition, 'id'>,
    key: ListKey,
    next: readonly Endpoint[] | undefined,
  ) {
    void this.#save((s) => {
      const current: NetworkOverrides = s.network.overrides[definition.id] ?? {};
      const { [key]: _removed, ...others } = current;
      const updated: NetworkOverrides = next === undefined ? others : { ...others, [key]: next };
      return {
        ...s,
        network: { ...s.network, overrides: { ...s.network.overrides, [definition.id]: updated } },
      };
    });
  }

  /** Settings → Swarm uploads: the person's upload node for this network, or none. */
  #editSwarmUpload(definition: NetworkDefinition, next: SwarmUploadSetting | undefined) {
    void this.#save((s) => {
      const { swarmUpload: _removed, ...others } = s.network.overrides[definition.id] ?? {};
      const updated: NetworkOverrides = next ? { ...others, swarmUpload: next } : others;
      return {
        ...s,
        network: { ...s.network, overrides: { ...s.network.overrides, [definition.id]: updated } },
      };
    });
  }

  #export(): void {
    const settings = this.os.settings.get();
    const blob = new Blob([`${JSON.stringify(settings, null, 2)}\n`], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'efs-settings.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  async #importFile(file: File | undefined): Promise<void> {
    if (!file) return;
    if (file.size > 256 * 1024) return this.#notice.set('settings.data.import.invalid');
    let raw: unknown;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      return this.#notice.set('settings.data.import.invalid');
    }
    const read = readSettings(raw);
    if (read.status !== 'OK') return this.#notice.set('settings.data.import.invalid');
    this.#pending.set({ kind: 'import', settings: read.settings, issues: read.issues });
  }

  /** Where an import issue is, in Settings' own names; a path it has no name for, as written. */
  #issuePlace(issue: SettingsIssue, t: Translator['t']) {
    const place = issuePlace(issue.at);
    if (!place.part) return html`<code translate="no" dir="ltr">${pathText(issue.at)}</code>`;
    const part =
      place.entry === undefined
        ? t(place.part)
        : t('settings.issue.place.entry', { part: t(place.part), n: place.entry });
    if (place.network === undefined) return part;
    const network = place.network;
    const config = this.os.config.get();
    const label =
      (config.status === 'OK'
        ? config.config.networks.find((n) => n.id === network)?.label
        : undefined) ?? network;
    return tRich(t, 'settings.issue.place.network', { network: labelParts(label), part });
  }

  #confirm(): void {
    const pending = this.#pending.get();
    this.#pending.set(undefined);
    if (!pending) return;
    const replacement = pending.kind === 'import' ? pending.settings : DEFAULT_SETTINGS;
    // Keep the compare-and-set revision of what we're replacing.
    void this.#save((current) => ({ ...replacement, revision: current.revision }));
    // Reset also forgets what this browser remembers of places (never on a shared gateway, where
    // nothing was kept).
    if (pending.kind === 'reset' && !this.os.settingsInfo.get().sharedGateway)
      void forgetLastSeen(globalThis.indexedDB);
  }

  #appearance() {
    const t = this.translator.t.bind(this.translator);
    const { mode, theme, animatedBackground } = this.os.appearance.get();
    const readOnly = this.os.settingsInfo.get().readOnly;
    return html`<section class="wa-stack wa-gap-m" data-section="appearance">
      <div class="efs-with-help efs-settings-heading">
        <h3 tabindex="-1">${t('settings.appearance.heading')}</h3>
        ${help(
          t,
          'efs-help-settings-appearance',
          t('settings.appearance.heading'),
          html`<p>${t('settings.appearance.animatedBackgroundHint')}</p>`,
        )}
      </div>
      <wa-radio-group
        label=${t('settings.appearance.mode')}
        orientation="horizontal"
        .value=${mode}
        ?disabled=${readOnly}
        @change=${(event: Event) => {
          const value = (event.target as HTMLElement & { value: string }).value;
          const next = COLOR_MODES.find((m) => m === value);
          if (next) void this.#save((s) => ({ ...s, appearance: { ...s.appearance, mode: next } }));
        }}
      >
        ${COLOR_MODES.map(
          (m) => html`<wa-radio appearance="button" value=${m}>${t(MODE_LABEL[m])}</wa-radio>`,
        )}
      </wa-radio-group>
      <wa-select
        label=${t('settings.appearance.theme')}
        .value=${theme}
        ?disabled=${readOnly}
        @change=${(event: Event) => {
          const value = (event.target as HTMLElement & { value: string }).value;
          const next = THEMES.find((x) => x === value);
          if (next)
            void this.#save((s) => ({ ...s, appearance: { ...s.appearance, theme: next } }));
        }}
      >
        ${THEMES.map((x) => html`<wa-option value=${x}>${t(THEME_LABEL[x])}</wa-option>`)}
      </wa-select>
      <div>
        <wa-switch
          class="efs-animated-background"
          ?checked=${animatedBackground}
          ?disabled=${readOnly}
          @change=${(event: Event) => {
            const on = (event.target as HTMLInputElement).checked;
            void this.#save((s) => ({
              ...s,
              appearance: { ...s.appearance, animatedBackground: on },
            }));
          }}
          >${t('settings.appearance.animatedBackground')}</wa-switch
        >
      </div>
    </section>`;
  }

  #network() {
    const t = this.translator.t.bind(this.translator);
    const config = this.os.config.get();
    const networks = config.status === 'OK' ? config.config.networks : [];
    // The endpoint lists edit the network in view (a link's realm, or the default); the select
    // chooses the default network, which only applies when a link doesn't name one.
    const definition = this.#selectedNetwork();
    const settings = this.os.settings.get();
    const fallback = defaultNetwork(
      config.status === 'OK' ? config.config : EMPTY_CONFIG,
      settings,
    );
    const readOnly = this.os.settingsInfo.get().readOnly;
    const overrides = definition ? (settings.network.overrides[definition.id] ?? {}) : {};
    const list = (key: ListKey, heading: MessageId, kind: 'rpc' | 'gateway') =>
      definition
        ? html`<efs-endpoint-list
            .endpoints=${overrides[key] ?? definition[key]}
            .kind=${kind}
            .heading=${t(heading)}
            .customized=${overrides[key] !== undefined}
            .disabled=${readOnly}
            .translator=${this.translator}
            @efs-endpoints-change=${(event: CustomEvent<{ endpoints?: readonly Endpoint[] }>) =>
              this.#editList(definition, key, event.detail.endpoints)}
          ></efs-endpoint-list>`
        : nothing;
    return html`<section class="wa-stack wa-gap-m" data-section="network">
      <div class="efs-with-help efs-settings-heading">
        <h3 tabindex="-1">${t('settings.network.heading')}</h3>
        ${help(
          t,
          'efs-help-settings-network',
          t('settings.network.heading'),
          html`<p>${t('settings.network.selectHint')}</p>
            <p>${t('settings.network.privacy')}</p>
            ${definition ? html`<p class="efs-gateway-privacy">${t('settings.network.gatewayPrivacy')}</p>` : nothing}
            <p>${t('settings.saving.bundleHint')}</p>
            <p>${t('settings.content.listingPicturesHint')}</p>
            <p>${t('settings.content.listingPictureMaxMBHint')}</p>
            <p>${t('settings.content.listingSvgMaxKBHint')}</p>
            <p>${t('settings.content.listingPictureMaxMegapixelsHint')}</p>
            <p>${t('settings.content.listingPictureReadsAtOnceHint')}</p>`,
        )}
      </div>
      ${
        config.status === 'INVALID'
          ? html`<wa-callout variant="danger"
              ><span slot="icon">${appIcon('circle-exclamation')}</span>${t('settings.network.configInvalid')}</wa-callout
            >`
          : nothing
      }
      ${
        networks.length === 0
          ? html`<p>${t('settings.network.none')}</p>`
          : html`<wa-select
              label=${t('settings.network.select')}
              .value=${fallback?.id ?? ''}
              ?disabled=${readOnly || networks.length < 2}
              @change=${(event: Event) => {
                const id = (event.target as HTMLElement & { value: string }).value;
                void this.#save((s) => ({ ...s, network: { ...s.network, selected: id } }));
              }}
            >
              ${networks.map(
                (n) => html`<wa-option value=${n.id}
                  >${n.label} <span class="efs-quiet" translate="no">(${n.chainId})</span></wa-option
                >`,
              )}
            </wa-select>`
      }
      ${
        definition
          ? html`<h4 class="efs-network-heading">
              ${tRich(t, 'settings.network.inView', { network: labelParts(definition.label) })}
            </h4>`
          : nothing
      }
      ${this.#networkStatus()}
      <div class="wa-stack wa-gap-2xs">
        <wa-switch
          class="efs-publisher-locations"
          ?checked=${settings.content.publisherLocations}
          ?disabled=${readOnly}
          @change=${(event: Event) => {
            const on = (event.target as HTMLInputElement).checked;
            void this.#save((s) => ({ ...s, content: { ...s.content, publisherLocations: on } }));
          }}
          >${t('settings.content.publisherLocations')}</wa-switch
        >
        <p class="efs-quiet">${t('settings.content.publisherLocationsShort')}</p>
      </div>
      <div>
        <wa-switch
          class="efs-listing-pictures"
          ?checked=${settings.content.listingPictures}
          ?disabled=${readOnly}
          @change=${(event: Event) => {
            const on = (event.target as HTMLInputElement).checked;
            void this.#save((s) => ({ ...s, content: { ...s.content, listingPictures: on } }));
          }}
          >${t('settings.content.listingPictures')}</wa-switch
        >
        <p class="efs-quiet">${t('settings.content.listingPicturesShort')}</p>
        ${this.#pictureLimit(settings, readOnly, 'listingPictureMaxMB', 'efs-listing-picture-max', t('settings.content.listingPictureMaxMB'))}
        ${this.#pictureLimit(settings, readOnly, 'listingSvgMaxKB', 'efs-listing-svg-max', t('settings.content.listingSvgMaxKB'))}
        ${this.#pictureLimit(settings, readOnly, 'listingPictureMaxMegapixels', 'efs-listing-picture-pixels', t('settings.content.listingPictureMaxMegapixels'))}
        ${this.#pictureLimit(settings, readOnly, 'listingPictureReadsAtOnce', 'efs-listing-picture-reads', t('settings.content.listingPictureReadsAtOnce'))}
      </div>
      <div class="wa-stack wa-gap-2xs">
        <wa-switch
          class="efs-bundle-steps"
          ?checked=${settings.saving.bundle}
          ?disabled=${readOnly}
          @change=${(event: Event) => {
            const on = (event.target as HTMLInputElement).checked;
            void this.#save((s) => ({ ...s, saving: { ...s.saving, bundle: on } }));
          }}
          >${t('settings.saving.bundle')}</wa-switch
        >
      </div>
      ${list('rpcs', 'settings.network.rpcs', 'rpc')} ${this.#countNetworks(readOnly)}
      ${CARRIERS.map((c) => list(GATEWAY_LIST[c], GATEWAYS_HEADING[c], 'gateway'))}
      ${
        definition
          ? html`<efs-swarm-upload-setting
              .value=${overrides.swarmUpload}
              .disabled=${readOnly}
              .translator=${this.translator}
              @efs-swarm-upload-change=${(event: CustomEvent<{ value?: SwarmUploadSetting }>) =>
                this.#editSwarmUpload(definition, event.detail.value)}
            ></efs-swarm-upload-setting>`
          : nothing
      }
    </section>`;
  }

  /**
   * The networks a folder's poll may be counted on (efs.config.json `countNetworks`): each one's
   * RPC list, the person's to replace as for the network in view. A poll's tally is read there
   * with no wallet, through these endpoints only.
   */
  #countNetworks(readOnly: boolean) {
    const config = this.os.config.get();
    const counts = config.status === 'OK' ? (config.config.countNetworks ?? []) : [];
    if (counts.length === 0) return nothing;
    const t = this.translator.t.bind(this.translator);
    const overrides = this.os.settings.get().network.overrides;
    return html`<div class="wa-stack wa-gap-s efs-count-networks">
      <div class="efs-with-help efs-settings-heading">
        <h4>${t('settings.network.countHeading')}</h4>
        ${help(
          t,
          'efs-help-settings-count',
          t('settings.network.countHeading'),
          html`<p>${t('settings.network.countHint')}</p>`,
        )}
      </div>
      ${counts.map(
        (n) => html`<efs-endpoint-list
          class="efs-count-network"
          data-chain=${n.chainId}
          .endpoints=${overrides[n.id]?.rpcs ?? n.rpcs}
          .kind=${'rpc'}
          .heading=${t('settings.network.countRpcs', { network: labelText(n.label), chain: String(n.chainId) })}
          .customized=${overrides[n.id]?.rpcs !== undefined}
          .disabled=${readOnly}
          .translator=${this.translator}
          @efs-endpoints-change=${(event: CustomEvent<{ endpoints?: readonly Endpoint[] }>) =>
            this.#editList(n, 'rpcs', event.detail.endpoints)}
        ></efs-endpoint-list>`,
      )}
    </div>`;
  }

  /** What the reader session found: the pin's outcome, and the evidence behind it. */
  #networkStatus() {
    const t = this.translator.t.bind(this.translator);
    const reader = this.reader.state.get();
    const retry = (event: Event) => {
      event.stopPropagation();
      this.reader.retry();
    };
    const problem = (message: MessageId, values?: Record<string, string | number>) =>
      html`<wa-callout variant="danger" class="efs-network-status">
        <span slot="icon">${appIcon('circle-exclamation')}</span>
        <div class="wa-stack wa-gap-xs">
          <p>${t(message, values)}</p>
          <div>
            <wa-button size="s" @click=${retry}
              ><span slot="start">${appIcon('rotate-right')}</span>${t('outcome.retry')}</wa-button
            >
          </div>
        </div>
      </wa-callout>`;
    switch (reader.status) {
      case 'OFF':
        return nothing;
      case 'OPENING':
      case 'PINNING':
        return html`<p class="efs-network-status wa-cluster wa-gap-xs" role="status">
          <wa-spinner></wa-spinner>${t('settings.network.status.checking')}
        </p>`;
      case 'DEPLOYMENT_UNAVAILABLE':
        return problem('settings.network.status.deploymentUnavailable');
      case 'DEPLOYMENT_INVALID':
        return problem('settings.network.status.deploymentInvalid');
      case 'LENS_LIST_TOO_LONG':
        return problem('settings.network.status.lensListTooLong', { count: reader.listed });
      case 'DEPLOYMENT_MISMATCH':
        // Identifiers, passed as strings so they are never digit-grouped.
        return problem(
          reader.field === 'chainId'
            ? 'settings.network.status.chainMismatch'
            : 'settings.network.status.coreMismatch',
          { expected: reader.expected, actual: reader.actual },
        );
      case 'LOAD_FAILED':
        return problem('settings.network.status.loadFailed');
      case 'PINNED': {
        const { pin } = reader;
        const outcome = html`<efs-outcome
          .kind=${'pin'}
          .code=${pin.status}
          .reason=${'reason' in pin ? pin.reason?.code : undefined}
          .reset=${readFloorReset(this.os.network.get(), this.reader.state.get())}
          .translator=${this.translator}
          retryable
          @efs-retry=${retry}
        ></efs-outcome>`;
        if (pin.status === 'UNKNOWN') {
          return html`<div class="wa-stack wa-gap-xs efs-network-status">
            ${outcome}
            <p class="efs-quiet">
              ${t('settings.network.status.reason')}
              <code translate="no" dir="ltr">${pin.reason.code}</code>
            </p>
          </div>`;
        }
        if (pin.status === 'MISMATCH') {
          return html`<div class="wa-stack wa-gap-xs efs-network-status">
            ${outcome}
            <dl class="efs-facts">
              ${pin.mismatches.map(
                (m) => html`<dt translate="no" dir="ltr">${m.what}</dt>
                  <dd>
                    ${t('settings.network.status.expected')}
                    <code translate="no" dir="ltr">${m.expected}</code>
                    ${t('settings.network.status.found')}
                    <code translate="no" dir="ltr">${m.actual}</code>
                  </dd>`,
              )}
            </dl>
          </div>`;
        }
        return html`<div class="wa-stack wa-gap-xs efs-network-status">
          ${outcome}
          <dl class="efs-facts">
            <dt>${t('settings.network.status.chain')}</dt>
            <dd translate="no">${pin.basis.chainId}</dd>
            <dt>${t('settings.network.status.block')}</dt>
            <dd translate="no">${pin.basis.blockNumber.toString()}</dd>
            <dt>${t('settings.network.status.endpoint')}</dt>
            <dd translate="no" dir="ltr">${pin.basis.endpoint}</dd>
          </dl>
        </div>`;
      }
      default:
        return nothing;
    }
  }

  #data() {
    const t = this.translator.t.bind(this.translator);
    const info = this.os.settingsInfo.get();
    const pending = this.#pending.get();
    return html`<section class="wa-stack wa-gap-m" data-section="data">
      <div class="efs-with-help efs-settings-heading">
        <h3 tabindex="-1">${t('settings.data.heading')}</h3>
        ${help(
          t,
          'efs-help-settings-data',
          t('settings.data.heading'),
          html`<p>${t('settings.data.perSite')}</p>
            ${info.sharedGateway ? nothing : html`<p class="efs-settings-wallet-kept">${t('settings.data.wallet')}</p>`}
            ${info.sharedGateway ? nothing : html`<p>${t('settings.data.cache')}</p>`}`,
        )}
      </div>
      <p>
        ${t(
          info.sharedGateway
            ? 'settings.data.sharedGateway'
            : info.readOnly
              ? 'settings.data.readOnly'
              : info.persistent
                ? 'settings.data.persistent'
                : 'settings.data.notPersistent',
        )}
      </p>
      ${info.sharedGateway ? nothing : this.#cache(t)}
      <div class="wa-cluster wa-gap-xs">
        <wa-button size="s" @click=${() => this.#export()}
          ><span slot="start">${appIcon('download')}</span>${t('settings.data.export')}</wa-button
        >
        <wa-button
          size="s"
          ?disabled=${info.readOnly}
          @click=${() => this.querySelector<HTMLInputElement>('input[type=file]')?.click()}
          ><span slot="start">${appIcon('upload')}</span>${t('settings.data.import')}</wa-button
        >
        <wa-button size="s" appearance="outlined" variant="danger" ?disabled=${info.readOnly}
          @click=${() => this.#pending.set({ kind: 'reset' })}>${t('settings.data.reset')}</wa-button
        >
        <input
          type="file"
          accept="application/json,.json"
          hidden
          @change=${(event: Event) => {
            const input = event.target as HTMLInputElement;
            void this.#importFile(input.files?.[0]);
            input.value = '';
          }}
        />
      </div>
      <p class="efs-quiet">${t('settings.data.exportWarning')}</p>
      ${
        pending
          ? html`<wa-callout variant="warning">
              <span slot="icon">${appIcon('triangle-exclamation')}</span>
              <div class="wa-stack wa-gap-s">
                <p>${t(pending.kind === 'import' ? 'settings.data.import.confirm' : 'settings.data.reset.confirm')}</p>
                ${
                  // Nothing in the file is dropped silently: every part not kept, where and why.
                  pending.kind === 'import' && pending.issues.length > 0
                    ? html`<p>${t('settings.data.import.notKept')}</p>
                        <dl class="efs-facts efs-import-issues">
                          ${pending.issues.map((issue) => {
                            const m = issueMessage(issue);
                            return html`<dt>${this.#issuePlace(issue, t)}</dt>
                              <dd>${t(m.id, m.values)}</dd>`;
                          })}
                        </dl>`
                    : nothing
                }
                <div class="wa-cluster wa-gap-xs">
                  <wa-button size="s" variant="danger" @click=${() => this.#confirm()}
                    >${t(pending.kind === 'import' ? 'settings.data.import.replace' : 'settings.data.reset.confirmButton')}</wa-button
                  >
                  <wa-button size="s" appearance="outlined" @click=${() => this.#pending.set(undefined)}
                    >${t('settings.data.cancel')}</wa-button
                  >
                </div>
              </div>
            </wa-callout>`
          : nothing
      }
    </section>`;
  }

  /**
   * What the File Browser remembers of places ("last seen", apps/files/last-seen.ts), and the one
   * control that forgets it all. A cache: not part of the settings, so not exported or imported.
   */
  #cache(t: Translator['t']) {
    const forgot = this.#forgot.get();
    return html`<div class="wa-stack wa-gap-xs efs-settings-cache">
      <div>
        <wa-button
          size="s"
          appearance="outlined"
          @click=${async () => {
            this.#forgot.set(undefined);
            this.#forgot.set((await forgetLastSeen(globalThis.indexedDB)) ? 'forgotten' : 'failed');
          }}
          >${t('settings.data.cache.forget')}</wa-button
        >
      </div>
      <p class="efs-quiet efs-settings-cache-said" role="status">
        ${forgot ? t(forgot === 'forgotten' ? 'settings.data.cache.forgotten' : 'settings.data.cache.failed') : nothing}
      </p>
    </div>`;
  }

  #about() {
    const t = this.translator.t.bind(this.translator);
    const release = this.#release.get();
    const probeCount = Number(document.documentElement.dataset.efsProbeCount ?? 0);
    return html`<section class="wa-stack wa-gap-s" data-section="about">
      <h3 tabindex="-1">${t('settings.about.heading')}</h3>
      <dl class="wa-stack wa-gap-xs efs-about">
        <dt>${t('diag.profile')}</dt>
        <dd>${t('diag.profile.value', { count: probeCount })}</dd>
        <dt>${t('diag.language')}</dt>
        <dd><code translate="no">${this.translator.locale} (${this.translator.dir})</code></dd>
        <dt>${t('diag.release')}</dt>
        <dd>
          ${
            release.kind === 'ready'
              ? html`<p>${t('diag.release.digestLabel')}</p>
                  <p><code translate="no" dir="ltr" class="efs-digest">${release.digest}</code></p>
                  <p class="efs-quiet">${t('diag.release.caveat')}</p>
                  <p>${t('diag.commit')}</p>
                  <p><code translate="no" dir="ltr">${release.commit}</code></p>`
              : release.kind === 'unavailable'
                ? html`<p>${t('diag.release.unavailable')}</p>`
                : html`<p>${t('diag.release.loading')}</p>`
          }
        </dd>
      </dl>
    </section>`;
  }

  override render() {
    const t = this.translator.t.bind(this.translator);
    const notice = this.#notice.get();
    return html`<wa-drawer label=${t('settings.title')} placement="end" light-dismiss class="efs-settings">
      <div class="wa-stack wa-gap-xl">
        <p class="wa-visually-hidden" role="status" aria-live="polite">${notice ? t(notice) : ''}</p>
        ${
          notice && notice !== 'settings.save.saved'
            ? html`<wa-callout variant="warning"><span slot="icon">${appIcon('circle-info')}</span>${t(notice)}</wa-callout>`
            : nothing
        }
        ${this.#appearance()} <wa-divider></wa-divider> ${this.#network()} <wa-divider></wa-divider>
        ${this.#data()} <wa-divider></wa-divider> ${this.#about()}
      </div>
    </wa-drawer>`;
  }
}
