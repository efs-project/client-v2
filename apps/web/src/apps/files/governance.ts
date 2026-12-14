// The Governance pane: the folder's polls (polls.ts's pollsAt decides which; each is a poll.ts), on
// their own (James, 2026-12-10: dedicated panes for anything important). Self-contained, so a
// separate Vote app later is a move, not a rewrite: it is handed which polls to show (`sources`)
// and where to say what each setting poll decided (`settings`, one sink per setting), and reaches
// into nothing else of the File Browser (its tree or listing). Each poll reads and counts itself;
// only a setting poll's outcome leaves the pane (the look's and the front page's, for the Wiki),
// and only through its setting's sink.
//
// With each poll, in chrome (outside the folder's themed look): who asked, who can
// vote, what it decides, and that it is a standing poll (the leading choice applies now; a vote
// can be changed at any time). No poll has an end time, so nothing here implies one.

import type { Efs, Lens } from '@efs/sdk';
import type { ParentRef } from '@efs/sdk/files';
import type { AccountNames } from '../../platform/account-names.ts';
import type { OwnerScope } from '../../platform/scope.ts';
import type { AppHost } from '../../shell/apps.ts';
import { type ReadonlySignal, type Signal, state } from '../../state/signals.ts';
import { EfsElement, html, nothing, repeat } from '../../ui/element.ts';
import type { LastSeenPoll } from './last-seen.ts';
import type { EfsFilesPoll } from './poll.ts';
import { type SettingOutcome, sameOutcome } from './poll-model.ts';
import { type PlacePoll, type PollDecides, SETTING_POLLS } from './polls.ts';
import type { ThreadSourceLoader } from './thread-source.ts';
import { authorLabel } from './who.ts';

/** A poll to show: the session it is read through, which poll (pollsAt's), and its Lens. */
export interface PollSource {
  readonly efs: Efs;
  /** The place the poll is for (a folder's key): its outcome is said for this place only. */
  readonly place: string;
  /** The place itself: a shared path's poll has a comment thread (thread.ts). */
  readonly folder: ParentRef;
  readonly poll: PlacePoll;
  readonly lens: Lens;
}

/**
 * A poll's people as the app names an address (who asked: the poll's publisher; and whose entry
 * shows it here, when that is someone else): its name from the one lookup (platform/account-
 * names.ts) beside its short address, else the short address.
 */
export function askerName(efs: Efs, author: string, names: AccountNames | undefined): string {
  return authorLabel(efs, author, undefined, names);
}

/** What a place's setting poll decided, for that place: its winner, or that it failed. */
export interface PlaceOutcome {
  readonly place: string;
  /** The poll that said it, by its identity (`pollIdentity`): only that poll's word counts. */
  readonly poll: string;
  readonly outcome: SettingOutcome;
  /** Read right after this person's own vote, change or take-back (EfsFilesPoll.onOutcome). */
  readonly mine?: true;
}

/** One sink per setting (SETTING_POLLS): what its poll decided, for the place it decided it in. */
export type SettingSinks = Readonly<Record<PollDecides, Signal.State<PlaceOutcome | undefined>>>;

/** A sink for every setting in the table, each empty. */
export function settingSinks(): SettingSinks {
  return Object.fromEntries(
    SETTING_POLLS.map((s) => [s.decides, state<PlaceOutcome | undefined>(undefined)]),
  ) as unknown as SettingSinks;
}

/** A poll's identity: its file and the author whose entry shows it (a setting is one exact poll). */
export const pollIdentity = (file: string, author: string): string =>
  `${file.toLowerCase()}|${author.toLowerCase()}`;

/**
 * Hands on what a setting poll (`poll`, its identity) decided for a place: into its setting's
 * sink, unless it says what the sink already holds. `undefined`: the poll no longer says (the
 * sink forgets it for that place). Only the settings service's own reader calls this.
 */
export function decide(
  sinks: SettingSinks | undefined,
  place: string,
  poll: string,
  decides: PollDecides,
  next: SettingOutcome | undefined,
  mine: boolean,
): void {
  const sink = sinks?.[decides];
  if (!sink) return;
  const was = sink.get();
  if (next === undefined) {
    if (was?.place === place && was.poll === poll) sink.set(undefined);
    return;
  }
  if (was?.place === place && was.poll === poll && sameOutcome(was.outcome, next)) return;
  sink.set({ place, poll, outcome: next, ...(mine ? { mine: true as const } : {}) });
}

export class EfsFilesGovernance extends EfsElement {
  static override properties = {
    host: { attribute: false },
    sources: { attribute: false },
    settings: { attribute: false },
    threads: { attribute: false },
    onSeen: { attribute: false },
  };
  declare host: AppHost;
  /** The polls to show, in order (pollsAt's); empty: nothing to show. */
  declare sources: ReadonlySignal<readonly PollSource[]>;
  /** Where each setting poll's outcome goes: the one way it leaves this pane. */
  declare settings: SettingSinks | undefined;
  /** Where each poll's comment thread is read and planned (thread-source.ts). */
  declare threads: ThreadSourceLoader | undefined;
  /**
   * Told each poll's counts as read (its identity: pollIdentity), for "last seen" (last-seen.ts).
   * Write-only: nothing here or in a vote reads it back.
   */
  declare onSeen: ((poll: string, seen: LastSeenPoll) => void) | undefined;

  protected override createRenderRoot() {
    return this;
  }

  /** Nothing to start: the poll reads itself once shown. Kept so every pane starts alike. */
  start(_scope: OwnerScope): void {}

  /**
   * Brings a setting's poll at this place into view and focuses its heading (the Wiki line's
   * link to it, with this pane already on screen or just fronted). Nothing when it isn't here.
   */
  showPoll(decides: PollDecides): void {
    const poll = this.querySelector<HTMLElement>(`efs-files-poll[data-decides="${decides}"]`);
    const title = poll?.querySelector<HTMLElement>('.efs-poll-title');
    if (!poll || !title) return;
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    poll.scrollIntoView({
      block: 'start',
      inline: 'nearest',
      behavior: smooth ? 'smooth' : 'auto',
    });
    title.focus({ preventScroll: true });
  }

  #onOutcome(
    place: string,
    poll: string,
    decides: PollDecides,
    next: SettingOutcome | undefined,
    mine: boolean,
  ): void {
    decide(this.settings, place, poll, decides, next, mine);
  }

  /** A vote was sent on `file` elsewhere (the Selected item): its poll here counts again. */
  readAgain(file: string): void {
    for (const el of this.querySelectorAll<EfsFilesPoll>('efs-files-poll'))
      if (el.file?.subject.toLowerCase() === file.toLowerCase()) el.readAgain();
  }

  override render() {
    const sources = this.sources?.get() ?? [];
    if (sources.length === 0) return nothing;
    const names = this.host.names.get();
    // Keyed by the poll file, so a poll keeps its own element (its read, its vote in progress)
    // while others come and go around it.
    return html`<div class="wa-stack wa-gap-2xl efs-polls">
      ${repeat(
        sources,
        (s) => `${s.place}|${s.poll.file.subject}`,
        (s) => {
          const decides = s.poll.decides;
          return html`<efs-files-poll
            .host=${this.host}
            .efs=${s.efs}
            .file=${s.poll.file}
            .lens=${s.lens}
            .name=${s.poll.name}
            .nameOf=${(principal: string) => askerName(s.efs, principal, names)}
            .shownBy=${s.poll.author}
            .decides=${decides}
            .folder=${s.folder}
            .threads=${this.threads}
            .onSeen=${
              this.onSeen
                ? (seen: LastSeenPoll) =>
                    this.onSeen?.(pollIdentity(s.poll.file.subject, s.poll.author), seen)
                : undefined
            }
            data-decides=${decides ?? nothing}
            .onOutcome=${
              decides !== undefined
                ? (next: SettingOutcome | undefined, mine: boolean) =>
                    this.#onOutcome(
                      s.place,
                      pollIdentity(s.poll.file.subject, s.poll.author),
                      decides,
                      next,
                      mine,
                    )
                : undefined
            }
          ></efs-files-poll>`;
        },
      )}
    </div>`;
  }
}
