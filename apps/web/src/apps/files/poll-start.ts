// "Start a poll" (docs/design/start-a-poll.md): the form, in a dialog of its own. It asks the
// question, two or more choices (each its words; a file of the folder can be linked to one), what
// the poll decides when this folder can still put something to a vote (nothing, or its front page:
// then its name is the setting's own and each choice is a page), the poll's name (filled from the
// question until the person types one) and who can vote (the gate), and says how a poll decides
// (the leading choice applies now; votes can change), then hands the poll file to the folder
// dialog (folder-save.ts, ask `poll`),
// which plans it, reviews it with its place and cost, and sends it through the save banner, as
// New text file and Upload do. The new poll then shows in Governance (polls.ts).
//
// - The gates on offer, the format's limits and the file's bytes are the SDK's (poll-start-model.ts):
//   nothing about the protocol is decided here.
// - The draft stays while the dialog is closed and opened again for the same folder (a review the
//   person cancelled, to change a word), and is cleared once its save is handed on.
// - The SDK and its Biomapper integration load when the dialog first opens, never at startup.

import type { NameCheck } from '@efs/sdk';
import type { ParentRef } from '@efs/sdk/files';
import { countDevTestPollOf, devTestPollOf, onLocalChain } from '../../platform/settings/model.ts';
import type { AppHost } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { state } from '../../state/signals.ts';
import { EfsElement, html, nothing, repeat } from '../../ui/element.ts';
import type { MessageId } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import type { FolderAsk } from './folder-save.ts';
import { type BiomapperModule, loadBiomapper } from './poll-model.ts';
import {
  type CheckPoll,
  type ChoiceFile,
  checkDraft,
  choiceCeiling,
  draftCount,
  draftFileName,
  draftPoll,
  filesFor,
  frontPageOffer,
  type GateChoices,
  gateChoices,
  moveChoice,
  nameFromQuestion,
  type PollDraft,
  type PollShown,
  pollChecker,
  pollFileName,
  type StartDecides,
  type StartGate,
} from './poll-start-model.ts';
import { WIKI_POLL } from './polls.ts';
import { walletAsk } from './wallet-ask.ts';

/** The poll is ready to review: the folder dialog takes it from here (listing.ts). */
export const POLL_START_EVENT = 'efs-poll-start';

/** Where the poll goes, and the files its choices can stand for. */
export interface PollStartAsk {
  readonly folder: ParentRef;
  /** The place's chain key (lowercase): a draft is kept per place. */
  readonly key: string;
  readonly folderName: string;
  /** A shared path nobody has named anything at yet: the poll registers it. */
  readonly newPath?: boolean;
  readonly files: readonly ChoiceFile[];
  /** The folder already shows a front-page poll (`wiki.poll.json`): a second isn't offered. */
  readonly frontPagePoll?: boolean;
}

interface Loaded {
  readonly bio: BiomapperModule;
  readonly checkName: (name: string) => NameCheck;
  readonly checkPoll: CheckPoll;
}

/** Reading Biomapper's generation for a gate's scope, or why it couldn't be read. */
type Scoping =
  | { readonly phase: 'idle' }
  | { readonly phase: 'reading'; readonly network: string }
  | { readonly phase: 'failed'; readonly network: string };

const emptyDraft = (): PollDraft => ({
  decides: 'nothing',
  name: '',
  nameEdited: false,
  question: '',
  choices: [
    { id: 1, label: '', linked: false, target: undefined },
    { id: 2, label: '', linked: false, target: undefined },
  ],
  gate: undefined,
});

export class EfsFilesPollStart extends EfsElement {
  static override properties = {
    host: { attribute: false },
  };
  declare host: AppHost;

  #ask = state<PollStartAsk | undefined>(undefined);
  #open = state(false);
  #draft = state<PollDraft>(emptyDraft());
  /** The person pressed Review: every field's problem shows from then on. */
  #tried = state(false);
  #loaded = state<Loaded | undefined>(undefined);
  /** The SDK's poll code couldn't be loaded (offline, say): said, with Close. */
  #loadFailed = state(false);
  #scoping = state<Scoping>({ phase: 'idle' });
  /** Said politely after a move or a removal (role=status). */
  #said = state('');
  #nextId = 3;
  /** The poll handed on when the dialog has closed (after its own focus return). */
  #handing: FolderAsk | undefined;
  #reading: AbortController | undefined;
  /** Where the pointer last really moved in the choices (pointermove: never a layout shift). */
  #pointed: EventTarget | null = null;

  protected override createRenderRoot() {
    return this;
  }

  /** Opens the form for `ask` (from a click). A draft for the same place is kept. */
  open(ask: PollStartAsk): void {
    const was = this.#ask.get();
    if (!was || was.key !== ask.key) this.#reset();
    this.#ask.set(ask);
    this.#scoping.set({ phase: 'idle' });
    this.#said.set('');
    this.#open.set(true);
    if (!this.#loaded.get()) {
      this.#loadFailed.set(false);
      Promise.all([loadBiomapper(), import('@efs/sdk')])
        .then(async ([bio, sdk]) => {
          this.#loaded.set({
            bio,
            checkName: sdk.checkName,
            checkPoll: pollChecker(bio.encodePoll),
          });
          // The form came after the dialog opened (its autofocus had nothing to focus then).
          await this.updateComplete;
          if (this.#open.get()) {
            this.querySelector<HTMLElement>('wa-input.efs-poll-start-question')?.focus();
          }
        })
        .catch((error: unknown) => {
          console.error(error);
          this.#loadFailed.set(true);
        });
    }
  }

  /** The realm changed: what was drafted was for another network. */
  dismiss(): void {
    this.#reading?.abort();
    this.#open.set(false);
    this.#reset();
    this.#ask.set(undefined);
  }

  #reset(): void {
    this.#draft.set(emptyDraft());
    this.#nextId = 3;
    this.#tried.set(false);
  }

  #edit(next: Partial<PollDraft>): void {
    this.#draft.set({ ...this.#draft.get(), ...next });
  }

  /**
   * The question as typed; while the person hasn't typed a name, the name follows it
   * (nameFromQuestion: only one the form would take, else empty).
   */
  #setQuestion(question: string, loaded: Loaded): void {
    const d = this.#draft.get();
    this.#edit(
      d.nameEdited
        ? { question }
        : { question, name: nameFromQuestion(question, loaded.checkName) },
    );
  }

  /** "Link a file": the choice's file picker shows, and takes focus. */
  async #link(index: number, id: number): Promise<void> {
    this.#editChoice(index, { linked: true });
    await this.updateComplete;
    // The picker is new: focus it once it has drawn itself (before that it has nothing to focus).
    const picker = this.querySelector<HTMLElement & { updateComplete?: Promise<unknown> }>(
      `[data-choice="${id}"] wa-select.efs-choice-file`,
    );
    await picker?.updateComplete;
    picker?.focus();
  }

  /** "Remove the file": the choice is its words again; focus goes back to Link a file. */
  async #unlink(index: number, id: number): Promise<void> {
    this.#editChoice(index, { linked: false, target: undefined });
    await this.updateComplete;
    this.querySelector<HTMLElement>(`[data-choice="${id}"] wa-button.efs-choice-link`)?.focus();
  }

  #editChoice(
    index: number,
    next: { label?: string; target?: string | undefined; linked?: boolean },
  ): void {
    const d = this.#draft.get();
    this.#edit({
      choices: d.choices.map((c, i) => (i === index ? { ...c, ...next } : c)),
    });
  }

  /**
   * What the poll decides. A front-page poll's choices are pages: a choice standing for another
   * file is cleared (its words kept), so nothing the person can't see is handed on. Back to
   * Nothing, a choice keeps its page as a linked file; one with none is its words again.
   */
  #setDecides(decides: StartDecides, files: readonly ChoiceFile[]): void {
    const d = this.#draft.get();
    if (d.decides === decides) return;
    const allowed = new Set(filesFor(files, decides).map((f) => f.revision));
    this.#edit({
      decides,
      choices: d.choices.map((c) => {
        const target = c.target !== undefined && allowed.has(c.target) ? c.target : undefined;
        return { ...c, target, linked: target !== undefined };
      }),
    });
  }

  /** The gates this network offers (the SDK's lists, or a local chain's config). */
  #gates(bio: BiomapperModule): GateChoices {
    const n = this.host.network.get();
    if (!('network' in n)) return { kind: 'none', why: 'noCounter' };
    return gateChoices({
      chainId: n.network.definition.chainId,
      local: onLocalChain(n.network),
      devTestPoll: devTestPollOf(n.network),
      countNetworks: (this.host.countNetworks?.get() ?? [])
        .filter((c) => c.rpcs.length > 0)
        .map((c) => ({
          id: c.definition.id,
          chainId: c.definition.chainId,
          devTestPoll: countDevTestPollOf(c),
        })),
      counters: bio.KNOWN_COUNTERS,
      gates: bio.KNOWN_GATES,
    });
  }

  /** A chain's name for the person: the count network's label, the SDK's, or this network's. */
  #networkName(bio: BiomapperModule, gate: StartGate): string {
    if (gate.countNetwork) {
      const c = (this.host.countNetworks?.get() ?? []).find(
        (x) => x.definition.id === gate.countNetwork,
      );
      if (c) return c.definition.label;
    }
    const n = this.host.network.get();
    return (
      bio.biomapperChain(gate.chainId)?.name ??
      ('network' in n ? n.network.definition.label : String(gate.chainId))
    );
  }

  /** Who can vote through `gate`, in words (the SDK's label, and its name for the gate). */
  #who(bio: BiomapperModule, gate: StartGate): PollShown['who'] {
    if (gate.label === 'VERIFIED_HUMANS')
      return {
        id: 'files.pollStart.gate.verified',
        values: { network: this.#networkName(bio, gate) },
      };
    return gate.name
      ? { id: 'files.pollStart.gate.testNamed', values: { name: gate.name } }
      : { id: 'files.pollStart.gate.test', values: {} };
  }

  /** The gate's scope: the config's, or Biomapper's current generation from the gate's own log. */
  async #scope(bio: BiomapperModule, gate: StartGate): Promise<string | undefined> {
    if (gate.scope.kind === 'fixed') return gate.scope.scope;
    const efs = verifiedEfs(this.host.reader.get());
    const network = this.#networkName(bio, gate);
    if (!efs) {
      this.#scoping.set({ phase: 'failed', network });
      return undefined;
    }
    this.#reading?.abort();
    const reading = new AbortController();
    this.#reading = reading;
    this.#scoping.set({ phase: 'reading', network });
    try {
      const counts = gate.countNetwork
        ? (this.host.countNetworks?.get() ?? []).find((c) => c.definition.id === gate.countNetwork)
        : undefined;
      const count = counts
        ? bio.createCountReader({
            chainId: counts.definition.chainId,
            rpcs: counts.rpcs.map((e) => e.url),
          })
        : undefined;
      const g = await bio.currentGeneration(efs, {
        log: gate.scope.log as `0x${string}`,
        ...(count ? { count } : {}),
      });
      if (reading.signal.aborted) return undefined;
      // The generation must come from the gate's own log, on the chain the poll is counted on.
      if (
        g.status !== 'PRESENT' ||
        g.chainId !== gate.chainId ||
        g.log.toLowerCase() !== gate.scope.log
      ) {
        this.#scoping.set({ phase: 'failed', network });
        return undefined;
      }
      this.#scoping.set({ phase: 'idle' });
      return bio.scopeOfGeneration(g.generation);
    } catch (error) {
      console.error(error);
      if (!reading.signal.aborted) this.#scoping.set({ phase: 'failed', network });
      return undefined;
    }
  }

  /** Review: every field checked; then the poll's file, handed to the folder dialog. */
  async #review(loaded: Loaded, gates: readonly StartGate[]): Promise<void> {
    this.#tried.set(true);
    const ask = this.#ask.get();
    if (!ask) return;
    const picked = gates.find((g) => g.key === this.#draft.get().gate);
    const check = checkDraft(this.#draft.get(), {
      ...loaded,
      pages: pagesOf(ask.files),
      ...(picked ? { count: draftCount(picked) } : {}),
    });
    if (!check.ok) {
      this.#said.set(this.host.translator.t('files.pollStart.fix'));
      await this.updateComplete;
      this.querySelector<HTMLElement>('[data-invalid]')?.focus();
      return;
    }
    const draft = this.#draft.get();
    const gate = gates.find((g) => g.key === draft.gate);
    if (!gate) return;
    const scope = await this.#scope(loaded.bio, gate);
    if (scope === undefined || this.#draft.get() !== draft || !this.#open.get()) return;
    const poll = draftPoll(draft, gate, scope);
    const bytes = loaded.bio.encodePoll(poll);
    const fileOf = (target: string | undefined) =>
      ask.files.find((f) => f.revision === target)?.name ?? '';
    this.#handing = {
      kind: 'poll',
      folder: ask.folder,
      folderName: ask.folderName,
      ...(ask.newPath ? { newPath: true } : {}),
      name: draftFileName(draft),
      bytes,
      shown: {
        ...(draft.decides === 'front-page' ? { decides: 'front-page' as const } : {}),
        question: poll.question,
        choices: draft.choices.map((c, i) => ({
          label: poll.choices[i]?.label ?? '',
          ...(c.target !== undefined ? { file: fileOf(c.target) } : {}),
        })),
        who: this.#who(loaded.bio, gate),
        ...(gate.countNetwork ? { countedOn: this.#networkName(loaded.bio, gate) } : {}),
      },
    };
    this.#open.set(false);
  }

  /** Moves a choice up or down; focus stays on the same button of the moved row. */
  async #move(index: number, by: -1 | 1): Promise<void> {
    const before = this.#draft.get();
    const after = moveChoice(before, index, by);
    if (after === before) return;
    this.#draft.set(after);
    const moved = after.choices[index + by];
    if (!moved) return;
    const t = this.host.translator.t.bind(this.host.translator);
    this.#said.set(
      t('files.pollStart.choice.moved', {
        label: moved.label.trim() || t('files.pollStart.choice.which', { n: index + by + 1 }),
        n: index + by + 1,
      }),
    );
    await this.updateComplete;
    const row = this.querySelector(`[data-choice="${moved.id}"]`);
    // At an end its own button is off: the other one takes focus.
    const want = row?.querySelector<HTMLElement & { disabled?: boolean }>(
      by < 0 ? 'wa-button.efs-choice-up' : 'wa-button.efs-choice-down',
    );
    const other = row?.querySelector<HTMLElement>(
      by < 0 ? 'wa-button.efs-choice-down' : 'wa-button.efs-choice-up',
    );
    (want && !want.disabled ? want : other)?.focus();
  }

  async #remove(index: number): Promise<void> {
    const d = this.#draft.get();
    if (d.choices.length <= 2) return;
    this.#edit({ choices: d.choices.filter((_, i) => i !== index) });
    this.#said.set(this.host.translator.t('files.pollStart.choice.removed'));
    await this.updateComplete;
    // The row that took its place, else the one before it.
    const rows = this.querySelectorAll<HTMLElement>('[data-choice] wa-input');
    (rows[index] ?? rows[index - 1])?.focus();
  }

  async #add(): Promise<void> {
    const d = this.#draft.get();
    const id = this.#nextId++;
    this.#edit({ choices: [...d.choices, { id, label: '', linked: false, target: undefined }] });
    await this.updateComplete;
    this.querySelector<HTMLElement>(`[data-choice="${id}"] wa-input`)?.focus();
  }

  /**
   * One choice, one row (PM 2026-12-12): its words taking the width, and at their end Move up,
   * Move down and Remove as icon buttons (each named by hidden text inside the wa-button, which
   * doesn't pass aria-label on, "Move up choice 2", and with a tooltip). Under the words only, a
   * small "Link a file"; once linked, that line is the file's picker (showing the file's name) and
   * "Remove the file", which makes the choice its words again. A front-page poll's choices always
   * show their page picker. The tab order is the words, the file line, then the moves.
   */
  #choice(
    c: PollDraft['choices'][number],
    i: number,
    count: number,
    check: ReturnType<typeof checkDraft>,
    shown: (m: MessageId | undefined) => MessageId | undefined,
    files: readonly ChoiceFile[],
    front: boolean,
  ) {
    const t = this.host.translator.t.bind(this.host.translator);
    const n = i + 1;
    const labelSaid = shown(check.labels[i]);
    const fileSaid = shown(check.targets[i]);
    const which = t('files.pollStart.choice.which', { n });
    // As every choice action's: the words, then which choice (a browser puts a space between them).
    const hidden = html`<span class="wa-visually-hidden"> ${which}</span>`;
    const picker = front || c.linked;
    const move = (
      kind: 'up' | 'down' | 'remove',
      icon: 'arrow-up' | 'arrow-down' | 'xmark',
      words: string,
      disabled: boolean,
      act: () => void,
    ) => {
      const id = `efs-choice-${c.id}-${kind}`;
      return html`<wa-button
          id=${id}
          size="small"
          appearance="plain"
          class="efs-choice-move efs-choice-${kind}"
          ?disabled=${disabled}
          @click=${act}
          >${appIcon(icon)}<span class="wa-visually-hidden">${words} ${which}</span></wa-button
        ><wa-tooltip for=${id}>${words}</wa-tooltip>`;
    };
    return html`<li class="efs-poll-start-choice" data-choice=${c.id}>
      <wa-input
        class="efs-choice-label"
        label=${t('files.pollStart.choice.label', { n })}
        .value=${c.label}
        ?data-invalid=${labelSaid !== undefined}
        @input=${(e: Event) => this.#editChoice(i, { label: (e.target as HTMLInputElement).value })}
        >${this.#hint(labelSaid)}</wa-input
      >
      <div class="efs-poll-start-choice-file">
        ${
          picker
            ? html`<wa-select
                class="efs-choice-file"
                size="small"
                label=${t(front ? 'files.pollStart.choice.page' : 'files.pollStart.choice.file', { n })}
                placeholder=${t(front ? 'files.pollStart.choice.pickPage' : 'files.pollStart.choice.pick')}
                .value=${c.target ?? ''}
                ?data-invalid=${fileSaid !== undefined}
                @change=${(e: Event) => {
                  const target = (e.target as HTMLSelectElement).value || undefined;
                  const file = files.find((f) => f.revision === target);
                  // A choice with no words yet takes its file's name, to change or keep.
                  const label = c.label === '' && file ? file.name : c.label;
                  this.#editChoice(i, { target, label });
                }}
              >
                ${files.map(
                  (f) =>
                    html`<wa-option value=${f.revision}
                      ><span translate="no" dir="auto">${f.name}</span></wa-option
                    >`,
                )}
                ${this.#hint(fileSaid)}
              </wa-select>`
            : nothing
        }
        ${
          front || files.length === 0
            ? nothing
            : c.linked
              ? html`<wa-button
                  size="small"
                  appearance="plain"
                  class="efs-choice-unlink"
                  @click=${() => void this.#unlink(i, c.id)}
                  ><span slot="start">${appIcon('link-slash')}</span>${t('files.pollStart.choice.unlink')}${hidden}</wa-button
                >`
              : html`<wa-button
                  size="small"
                  appearance="plain"
                  class="efs-choice-link"
                  @click=${() => void this.#link(i, c.id)}
                  ><span slot="start">${appIcon('link')}</span>${t('files.pollStart.choice.link')}${hidden}</wa-button
                >`
        }
      </div>
      <div class="efs-poll-start-choice-actions">
        ${move('up', 'arrow-up', t('files.pollStart.choice.up'), i === 0, () => void this.#move(i, -1))}
        ${move('down', 'arrow-down', t('files.pollStart.choice.down'), i === count - 1, () => void this.#move(i, 1))}
        ${move('remove', 'xmark', t('files.pollStart.choice.remove'), count <= 2, () => void this.#remove(i))}
      </div>
    </li>`;
  }

  /**
   * A move's tooltip shows only when the person asked: its button has focus, or the pointer moved
   * onto it. A WA tooltip shows on mouseover, which a browser also sends when the layout moves a
   * button under a still pointer (the dialog opening at 320 px, a scroll), and an open tooltip
   * takes the next Escape for itself (WA closes the innermost dismissible): the person's Escape
   * would be spent on a tooltip they never saw coming, and the dialog stay open.
   */
  #tipIntent = (e: Event): void => {
    const tip = e.target as (HTMLElement & { anchor?: Element | null }) | null;
    if (tip?.localName !== 'wa-tooltip') return;
    const anchor = tip.anchor;
    if (!anchor) return;
    if (anchor.matches(':focus-within')) return;
    if (this.#pointed instanceof Node && anchor.contains(this.#pointed)) return;
    e.preventDefault();
  };

  #hint(said: MessageId | undefined) {
    const t = this.host.translator.t.bind(this.host.translator);
    return said
      ? html`<span slot="hint" class="efs-field-error"
          >${appIcon('circle-exclamation')} ${t(said)}</span
        >`
      : nothing;
  }

  #form(loaded: Loaded, ask: PollStartAsk, gates: readonly StartGate[]) {
    const t = this.host.translator.t.bind(this.host.translator);
    const d = this.#draft.get();
    const gateValue = d.gate ?? (gates.length === 1 ? gates[0]?.key : undefined);
    // Checked with the count the poll will be written with (the gate picked): the form's word on
    // the poll's size is exact, so Review never refuses a draft the form let through.
    const picked = gates.find((g) => g.key === gateValue);
    const check = checkDraft(d, {
      ...loaded,
      pages: pagesOf(ask.files),
      ...(picked ? { count: draftCount(picked) } : {}),
    });
    // The files a choice can be linked to: the folder's, or its pages for a front-page poll.
    const files = filesFor(ask.files, d.decides);
    const front = d.decides === 'front-page';
    // "What it decides" only where this folder can still put something to a vote (PM 2026-12-12):
    // a front-page poll already there, or fewer than two pages, and the group isn't shown at all.
    const offer = frontPageOffer(ask.files, ask.frontPagePoll === true);
    const decidesShown = offer === 'ok' || front;
    // The format's ceiling; a front-page poll's, a page of its own for each choice too.
    const ceiling = choiceCeiling(loaded.bio.MAX_CHOICES, d.decides, files.length);
    const atCeiling = d.choices.length >= ceiling;
    const ready = this.host.saving.availability.get().status === 'READY';
    const scoping = this.#scoping.get();
    // A field's problem shows as typed; that one is needed waits for Review.
    const tried = this.#tried.get();
    const shown = (m: MessageId | undefined) =>
      tried || !(m?.endsWith('.required') || m?.endsWith('Required')) ? m : undefined;
    const nameSaid = shown(check.name);
    const questionSaid = shown(check.question);
    if (gateValue !== d.gate) queueMicrotask(() => this.#edit({ gate: gateValue }));
    return html`<div class="wa-stack wa-gap-m efs-poll-start-form">
        <p class="efs-poll-start-intro">${t('files.pollStart.intro', { folder: ask.folderName })}</p>
        <wa-input
          class="efs-poll-start-question"
          label=${t('files.pollStart.question.label')}
          .value=${d.question}
          autofocus
          ?data-invalid=${questionSaid !== undefined}
          @input=${(e: Event) => this.#setQuestion((e.target as HTMLInputElement).value, loaded)}
          >${this.#hint(questionSaid)}</wa-input
        >
        <fieldset class="wa-stack wa-gap-s efs-poll-start-choices">
          <legend>${t('files.pollStart.choices.legend')}</legend>
          <p class="efs-quiet">
            ${t(front ? 'files.pollStart.choices.hintFront' : 'files.pollStart.choices.hint')}
          </p>
          <ol
            class="wa-stack wa-gap-m efs-poll-start-list"
            @pointermove=${(e: PointerEvent) => {
              this.#pointed = e.target;
            }}
            @pointerleave=${() => {
              this.#pointed = null;
            }}
            @wa-show=${this.#tipIntent}
          >
            ${repeat(
              d.choices,
              (c) => c.id,
              (c, i) => this.#choice(c, i, d.choices.length, check, shown, files, front),
            )}
          </ol>
          <div class="wa-cluster wa-gap-s">
            <wa-button
              size="s"
              class="efs-choice-add"
              ?disabled=${atCeiling}
              @click=${() => void this.#add()}
              ><span slot="start">${appIcon('plus')}</span>${t('files.pollStart.choice.add')}</wa-button
            >
            ${
              atCeiling
                ? html`<span class="efs-quiet efs-choice-ceiling">
                    ${
                      ceiling < loaded.bio.MAX_CHOICES
                        ? t('files.pollStart.choice.ceilingPages', { count: files.length })
                        : t('files.pollStart.choice.ceilingMax', { count: loaded.bio.MAX_CHOICES })
                    }
                  </span>`
                : nothing
            }
          </div>
        </fieldset>
        ${
          decidesShown
            ? html`<wa-radio-group
                class="efs-poll-start-decides"
                label=${t('files.pollStart.decides.legend')}
                .value=${d.decides}
                @change=${(e: Event) =>
                  this.#setDecides(
                    (e.target as HTMLInputElement).value === 'front-page'
                      ? 'front-page'
                      : 'nothing',
                    ask.files,
                  )}
              >
                <wa-radio value="nothing" class="efs-poll-start-decides-nothing"
                  >${t('files.pollStart.decides.nothing')}</wa-radio
                >
                <wa-radio value="front-page" class="efs-poll-start-decides-front"
                  >${t('files.pollStart.decides.front')}</wa-radio
                >
              </wa-radio-group>`
            : nothing
        }
        ${
          front
            ? html`<p class="efs-poll-start-fixed-name">
                ${t('files.pollStart.name.front', { file: WIKI_POLL })}
              </p>`
            : html`<wa-input
                class="efs-poll-start-name"
                label=${t('files.pollStart.name.label')}
                .value=${d.name}
                ?data-invalid=${nameSaid !== undefined}
                @input=${(e: Event) =>
                  this.#edit({ name: (e.target as HTMLInputElement).value, nameEdited: true })}
                >${
                  nameSaid
                    ? this.#hint(nameSaid)
                    : html`<span slot="hint"
                        >${t('files.pollStart.name.hint', { file: pollFileName(d.name || '…') })}</span
                      >`
                }</wa-input
              >`
        }
        <dl class="efs-facts efs-poll-start-facts">
          <dt>${t('files.pollStart.standing.legend')}</dt>
          <dd class="efs-poll-start-standing">
            ${t(d.decides === 'front-page' ? 'files.pollStart.standingFront' : 'files.pollStart.standing')}
          </dd>
        </dl>
        <wa-radio-group
          class="efs-poll-start-gate"
          label=${t('files.pollStart.gate.legend')}
          .value=${gateValue ?? ''}
          ?data-invalid=${tried && gateValue === undefined}
          @change=${(e: Event) =>
            this.#edit({ gate: (e.target as HTMLInputElement).value || undefined })}
        >
          ${gates.map((g) => {
            const who = this.#who(loaded.bio, g);
            return html`<wa-radio value=${g.key} class="efs-poll-start-gate-option"
              >${t(who.id, who.values)}${
                g.countNetwork
                  ? html` ${t('files.pollStart.gate.countedOn', {
                      network: this.#networkName(loaded.bio, g),
                    })}`
                  : nothing
              }</wa-radio
            >`;
          })}
          ${tried && gateValue === undefined ? this.#hint(check.gate) : nothing}
        </wa-radio-group>
        ${
          // The poll as a whole is too large for its file (every field passing): said as typed.
          check.whole
            ? html`<p
                class="efs-field-error efs-poll-start-whole"
                role="alert"
                tabindex="-1"
                data-invalid
              >
                ${appIcon('circle-exclamation')} ${t(check.whole)}
              </p>`
            : nothing
        }
        ${
          scoping.phase === 'reading'
            ? html`<p class="wa-cluster wa-gap-xs" role="status">
                <wa-spinner></wa-spinner>${t('files.pollStart.gate.reading', {
                  network: scoping.network,
                })}
              </p>`
            : scoping.phase === 'failed'
              ? html`<wa-callout variant="danger" size="small" class="efs-poll-start-scope-failed">
                  <span slot="icon">${appIcon('circle-exclamation')}</span>
                  <p>${t('files.pollStart.gate.generationFailed', { network: scoping.network })}</p>
                </wa-callout>`
              : nothing
        }
        ${
          ready
            ? nothing
            : html`<wa-callout variant="neutral" size="small">
                <span slot="icon">${appIcon('wallet')}</span>
                <p>${walletAsk(this.host, t).message}</p>
              </wa-callout>`
        }
      </div>
      <wa-button slot="footer" appearance="outlined" @click=${() => this.#open.set(false)}
        >${t('review.cancel')}</wa-button
      >
      ${
        ready
          ? html`<wa-button
              slot="footer"
              variant="brand"
              class="efs-poll-start-review"
              ?loading=${scoping.phase === 'reading'}
              @click=${() => void this.#review(loaded, gates)}
              >${t('files.save.review')}</wa-button
            >`
          : html`<wa-button
              slot="footer"
              variant="brand"
              class="efs-poll-start-connect"
              @click=${() => walletAsk(this.host, t).act()}
              >${walletAsk(this.host, t).label}</wa-button
            >`
      }`;
  }

  /** Why no poll can be started here, with only Close. */
  #cannot(message: MessageId, values: Readonly<Record<string, string | number>> = {}) {
    const t = this.host.translator.t.bind(this.host.translator);
    return html`<wa-callout variant="neutral" size="small" class="efs-poll-start-cannot">
        <span slot="icon">${appIcon('circle-info')}</span>
        <p>${t(message, values)}</p>
      </wa-callout>
      <wa-button slot="footer" variant="brand" @click=${() => this.#open.set(false)}
        >${t('files.save.close')}</wa-button
      >`;
  }

  override render() {
    const t = this.host.translator.t.bind(this.host.translator);
    const ask = this.#ask.get();
    const open = this.#open.get() && ask !== undefined;
    const loaded = this.#loaded.get();
    let body: unknown = nothing;
    if (open && ask) {
      if (!loaded && this.#loadFailed.get()) {
        body = this.#cannot('files.pollStart.loadFailed');
      } else if (!loaded) {
        body = html`<p class="wa-cluster wa-gap-xs" role="status">
          <wa-spinner></wa-spinner>${t('files.save.planning')}
        </p>`;
      } else {
        const gates = this.#gates(loaded.bio);
        body =
          gates.kind === 'none'
            ? this.#cannot(
                gates.why === 'noGate'
                  ? 'files.pollStart.none.noGate'
                  : 'files.pollStart.none.noCounter',
              )
            : this.#form(loaded, ask, gates.gates);
      }
    }
    return html`<wa-dialog
      class="efs-poll-start"
      label=${t('files.pollStart.title')}
      ?open=${open}
      @wa-hide=${(event: Event) => {
        if (event.target !== event.currentTarget) return;
        this.#reading?.abort();
        this.#scoping.set({ phase: 'idle' });
        this.#open.set(false);
      }}
      @wa-after-hide=${(event: Event) => {
        if (event.target !== event.currentTarget) return;
        const handing = this.#handing;
        this.#handing = undefined;
        if (!handing) return;
        // The draft is handed on: a new poll starts empty. After the dialog's own focus return,
        // so the folder dialog gives focus back to Start a poll when it closes.
        this.#reset();
        setTimeout(() =>
          this.dispatchEvent(
            new CustomEvent<FolderAsk>(POLL_START_EVENT, {
              detail: handing,
              bubbles: true,
              composed: true,
            }),
          ),
        );
      }}
    >
      <p class="wa-visually-hidden" role="status">${this.#said.get()}</p>
      ${body}
    </wa-dialog>`;
  }
}

/** The folder's pages (ChoiceFile.page), by revision: what a front-page poll may choose. */
function pagesOf(files: readonly ChoiceFile[]): ReadonlySet<string> {
  return new Set(files.filter((f) => f.page).map((f) => f.revision));
}
