// "Start a poll" (docs/design/start-a-poll.md), as plain data: which gates a poll started here can
// count through, what the form's fields say, and the poll file it makes. Pure: the SDK's lists,
// its poll check and its name check are handed in, so every rule here is tested without a chain.
//
// A poll's choice is its words (James 2026-12-12: "can't just make an opinion poll? It needs a
// file?"). The format lets a choice also name a revision, its `target` (the SDK's PollChoice:
// "Absent: the choice is its label and nothing else"); here a choice names one only when the
// person links a file to it, or when the poll decides the front page (then each choice is a page).
//
// Nothing here is a protocol rule of its own (rule 4):
// - The gates are the SDK's (KNOWN_COUNTERS and KNOWN_GATES for the chain), or, on a local test
//   chain, the config's `devTestPoll`: the files network's, and each local count network's (the SDK
//   lists no counter there, and the TEST gate by its code only). The label a published poll shows is the SDK's, read from the chain (openPoll), never
//   the one offered here.
// - A field is too long only when the SDK's own poll check (encodePoll) refuses it: no limit is
//   copied here. The choice count's ceiling is the SDK's MAX_CHOICES.
// - The file's bytes are the SDK's (encodePoll); its name is the client's convention for a plain
//   poll (`<name>.poll.json`, polls.ts), checked with the SDK's checkName. A front-page poll is the
//   same format under the setting's own name (`wiki.poll.json`, polls.ts SETTING_POLLS), its choices
//   the folder's pages (Markdown files, as the Wiki reads them): nothing in the file says what it
//   decides, the name does.

import type { NameCheck } from '@efs/sdk';
import type { FolderRow } from '@efs/sdk/files';
import type {
  KnownCounter,
  KnownGate,
  PollChoice,
  PollFile,
} from '@efs/sdk/integrations/biomapper';
import type { DevTestPoll } from '../../platform/settings/model.ts';
import type { MessageId } from '../../ui/i18n.ts';
import { nameRuleMessage } from './folder-requests.ts';
import { FEATURED_POLL, POLL_SUFFIX, WIKI_POLL } from './polls.ts';
import { isMarkdown } from './preview-model.ts';
import { VIEW_POLL } from './view-model.ts';

/** One gate a poll started here can count through, with the counter on its chain. */
export interface StartGate {
  /** Stable for the form: `<chainId>|<gate>`. */
  readonly key: string;
  /** The chain the votes are counted on. */
  readonly chainId: number;
  readonly counter: string;
  readonly gate: string;
  /** The SDK's label for this gate (KnownGate.label); a local chain's TestGate is TEST. */
  readonly label: 'TEST' | 'VERIFIED_HUMANS';
  /** The SDK's name for the gate (KnownGate.name); none for a local chain's TestGate. */
  readonly name?: string;
  /**
   * The poll's scope: the config's for a local TestGate; for a Biomapper gate, Biomapper's current
   * generation, read from the gate's own log (`log`) when the poll is started.
   */
  readonly scope:
    | { readonly kind: 'fixed'; readonly scope: string }
    | { readonly kind: 'generation'; readonly log: string };
  /** The count network it is on (its config id), when that isn't the network in view. */
  readonly countNetwork?: string;
}

/** The gates on offer, or why there are none. */
export type GateChoices =
  | { readonly kind: 'gates'; readonly gates: readonly StartGate[] }
  /**
   * noCounter: the SDK lists no poll counter for any chain this site counts on (a local chain where
   * no network names a `devTestPoll` too). noGate: a counter, but no gate this app can start a poll with.
   */
  | { readonly kind: 'none'; readonly why: 'noCounter' | 'noGate' };

export interface GateInput {
  /** The network in view's chain. */
  readonly chainId: number;
  /** True while every RPC in effect is on this computer (onLocalChain). */
  readonly local: boolean;
  /** The local chain's TEST-gate contracts (devTestPollOf), if the config names them. */
  readonly devTestPoll: DevTestPoll | undefined;
  /**
   * The count networks with an RPC on (config order), each with its TEST-gate contracts
   * (countDevTestPollOf) when the config names them and its RPCs are all on this computer.
   */
  readonly countNetworks: readonly {
    readonly id: string;
    readonly chainId: number;
    readonly devTestPoll?: DevTestPoll | undefined;
  }[];
  /** The SDK's lists. */
  readonly counters: readonly KnownCounter[];
  readonly gates: readonly KnownGate[];
}

/**
 * The gates "Start a poll" offers. A local chain: the config's TestGates, the files network's and
 * each local count network's (a poll saved here and counted there, as `pnpm
 * demo:humanode:two-chains` seeds its own), or none; never off a local chain. A real network:
 * exactly what the SDK lists for the network in view and for each count network, a counter
 * (KNOWN_COUNTERS) beside each gate it can count through: an `eligibility` gate (the counter's
 * seam; a BiomapperLog itself is not one) with an address and its log, labelled VERIFIED_HUMANS
 * or TEST. A gate the SDK lists by code only (no address: the TestGate anywhere) isn't offered off
 * a local chain: the SDK doesn't say where it is.
 */
export function gateChoices(input: GateInput): GateChoices {
  if (input.local) {
    const tests: { readonly chainId: number; readonly t: DevTestPoll; readonly id?: string }[] = [];
    if (input.devTestPoll) tests.push({ chainId: input.chainId, t: input.devTestPoll });
    for (const n of input.countNetworks)
      if (n.devTestPoll && !tests.some((x) => x.chainId === n.chainId))
        tests.push({ chainId: n.chainId, t: n.devTestPoll, id: n.id });
    if (tests.length === 0) return { kind: 'none', why: 'noCounter' };
    return {
      kind: 'gates',
      gates: tests.map(({ chainId, t, id }) => ({
        key: `${chainId}|${t.gate}`,
        chainId,
        counter: t.counter,
        gate: t.gate,
        label: 'TEST',
        scope: { kind: 'fixed', scope: t.scope },
        ...(id ? { countNetwork: id } : {}),
      })),
    };
  }
  const chains: { readonly chainId: number; readonly countNetwork?: string }[] = [
    { chainId: input.chainId },
  ];
  for (const n of input.countNetworks)
    if (!chains.some((c) => c.chainId === n.chainId))
      chains.push({ chainId: n.chainId, countNetwork: n.id });
  const gates: StartGate[] = [];
  let counted = false;
  for (const c of chains) {
    const counter = input.counters.find((k) => k.chainId === c.chainId);
    if (!counter) continue;
    counted = true;
    for (const g of input.gates) {
      if (g.chainId !== c.chainId || !g.address || !g.log || g.kind !== 'eligibility') continue;
      if (g.label !== 'TEST' && g.label !== 'VERIFIED_HUMANS') continue;
      const gate = g.address.toLowerCase();
      gates.push({
        key: `${c.chainId}|${gate}`,
        chainId: c.chainId,
        counter: counter.address.toLowerCase(),
        gate,
        label: g.label,
        name: g.name,
        scope: { kind: 'generation', log: g.log.address.toLowerCase() },
        ...(c.countNetwork ? { countNetwork: c.countNetwork } : {}),
      });
    }
  }
  if (gates.length > 0) return { kind: 'gates', gates };
  return { kind: 'none', why: counted ? 'noGate' : 'noCounter' };
}

/** A file of the folder a choice can stand for: its name and the revision the place shows. */
export interface ChoiceFile {
  readonly name: string;
  /** The HEAD revision the place Lens shows (the choice's target), lowercase. */
  readonly revision: string;
  /**
   * A page a front-page poll can choose: a Markdown file by its name (preview-model.ts isMarkdown,
   * the rule the Preview formats by), which the Wiki reads and formats in the README's place.
   */
  readonly page: boolean;
}

/**
 * The files a choice can be linked to: the folder's file entries as listed (the place Lens), each
 * by the revision it shows now. A linked choice names a revision (the format's: a file's HEAD could
 * move after people vote), so it is the version on screen when the poll is started.
 */
export function choiceFiles(rows: readonly FolderRow[]): readonly ChoiceFile[] {
  return rows.flatMap((r) =>
    r.kind === 'file' && r.target?.kind === 'file' && r.head
      ? [
          {
            name: r.name,
            revision: r.head.record.toLowerCase(),
            page: isMarkdown(undefined, r.name),
          },
        ]
      : [],
  );
}

/** What a poll started here decides: nothing (a question), or the folder's front page. */
export type StartDecides = 'nothing' | 'front-page';

/**
 * Whether the form can start this folder's front-page poll: `ok`; `exists` when the folder already
 * shows one (one entry per name: a second would only hide behind it, or hide it); `fewPages` when
 * it has fewer than two pages to choose between. Only `ok` shows "What it decides" at all (PM
 * 2026-12-12): with nothing else to put to a vote, the form asks nothing about it.
 */
export function frontPageOffer(
  files: readonly ChoiceFile[],
  exists: boolean,
): 'ok' | 'exists' | 'fewPages' {
  if (exists) return 'exists';
  return files.filter((f) => f.page).length < 2 ? 'fewPages' : 'ok';
}

/** The files a choice can stand for when the poll decides `decides`. */
export function filesFor(
  files: readonly ChoiceFile[],
  decides: StartDecides,
): readonly ChoiceFile[] {
  return decides === 'front-page' ? files.filter((f) => f.page) : files;
}

export interface DraftChoice {
  /** Stable for the form (keyed rows, focus), never written. */
  readonly id: number;
  readonly label: string;
  /**
   * The person asked to link a file to it ("Link a file"): its file picker shows. A front-page
   * poll's choices always show theirs (each is a page).
   */
  readonly linked: boolean;
  /** The revision it stands for (ChoiceFile.revision), once picked; none: its words alone. */
  readonly target: string | undefined;
}

export interface PollDraft {
  /** What it decides: a front-page poll's name is the setting's own (`wiki.poll.json`). */
  readonly decides: StartDecides;
  /** The poll's name, without `.poll.json` (a question's; a front-page poll's is fixed). */
  readonly name: string;
  /**
   * The person typed in Name: from then on it is theirs, and the question no longer fills it
   * (nameFromQuestion).
   */
  readonly nameEdited: boolean;
  readonly question: string;
  readonly choices: readonly DraftChoice[];
  /** The gate picked (StartGate.key). */
  readonly gate: string | undefined;
}

/** What each field says now; `ok` only when every field passes and the SDK takes the poll. */
export interface DraftCheck {
  readonly name: MessageId | undefined;
  readonly question: MessageId | undefined;
  readonly labels: readonly (MessageId | undefined)[];
  readonly targets: readonly (MessageId | undefined)[];
  readonly gate: MessageId | undefined;
  /**
   * Every field passes, but the SDK refuses the poll as a whole: its file, as it will be written,
   * is over the format's size (MAX_POLL_BYTES, its only limit since sdk-v2 fcf5779), or has more
   * choices than MAX_CHOICES. Said as typed, so Review never refuses what the form let through.
   */
  readonly whole: MessageId | undefined;
  readonly ok: boolean;
}

/** Whether the SDK's poll check (encodePoll) takes `poll`. */
export type CheckPoll = (poll: PollFile) => boolean;

/** The SDK's poll check, as a yes or no: encodePoll throws (MISUSE) for anything but a poll. */
export function pollChecker(encodePoll: (poll: PollFile) => Uint8Array): CheckPoll {
  return (poll) => {
    try {
      encodePoll(poll);
      return true;
    } catch {
      return false;
    }
  };
}

// Stand-ins the SDK's check is asked about one field at a time: each passes the format, so a
// refusal is the field's own. They are never written anywhere. The poll's size (MAX_POLL_BYTES) is
// its only limit (sdk-v2 fcf5779), so every check is made with the count the poll will be written
// with (`CheckInput.count`, draftCount) once a gate is picked: the whole-poll check is then exact.
const word = (n: number) =>
  `0x${n.toString(16).padStart(64, '0')}` as NonNullable<PollChoice['target']>;
const address = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as `0x${string}`;
const STAND_IN_COUNT: PollFile['count'] = {
  kind: 'counter',
  chainId: 1,
  counter: address(1),
  gate: address(2),
  scope: word(0),
};
const standIn = (
  over: Partial<Pick<PollFile, 'question' | 'choices'>>,
  count: PollFile['count'] = STAND_IN_COUNT,
): PollFile => ({
  format: 'efs-poll/1',
  question: over.question ?? 'Q',
  choices: over.choices ?? [
    { label: 'A', target: word(1) },
    { label: 'B', target: word(2) },
  ],
  count,
});

/**
 * The count a poll counted through `gate` is written with, in `scope` (draftPoll's). Before the
 * scope is known (a Biomapper generation is read at Review), a stand-in of the same length: a scope
 * is always one 32-byte word, written lower-case (encodePoll), so the poll's bytes are as long as
 * they will be. The form's check is then exact: what it passes, encodePoll takes.
 */
export function draftCount(gate: StartGate, scope?: string): PollFile['count'] {
  return {
    kind: 'counter',
    chainId: gate.chainId,
    counter: gate.counter as `0x${string}`,
    gate: gate.gate as `0x${string}`,
    scope: (scope ?? (gate.scope.kind === 'fixed' ? gate.scope.scope : word(0))) as `0x${string}`,
  };
}

/**
 * A typed name without the suffix the form adds: a trailing `.poll.json`, or `.poll` alone (what
 * would double its first part), in any case and however many times. "Lunch.poll.json" is
 * "Lunch", never "Lunch.poll.json.poll.json". A name without them is as typed.
 */
export const pollStem = (name: string): string => name.replace(/(?:\.poll(?:\.json)?)+$/iu, '');

/** The poll file's entry name for a draft's name: its stem (pollStem) and `.poll.json`. */
export const pollFileName = (name: string): string => `${pollStem(name)}${POLL_SUFFIX}`;

/** The entry name a draft saves as: the front-page poll's own, else `<name>.poll.json`. */
export const draftFileName = (draft: Pick<PollDraft, 'decides' | 'name'>): string =>
  draft.decides === 'front-page' ? WIKI_POLL : pollFileName(draft.name);

/** A field's text as written to the poll: without the spaces around it. */
const clean = (text: string): string => text.trim();

export interface CheckInput {
  readonly checkName: (name: string) => NameCheck;
  readonly checkPoll: CheckPoll;
  /**
   * The count the poll will be written with (draftCount, for the gate picked); a stand-in until a
   * gate is picked (the gate is then needed anyway).
   */
  readonly count?: PollFile['count'];
  /** The folder's pages (ChoiceFile.page revisions): a front-page poll's choices must be these. */
  readonly pages?: ReadonlySet<string>;
}

/**
 * What's wrong with a plain poll's name, if anything: checked as it is saved, without a typed
 * suffix (pollStem), so "view.poll.json" is the view poll's name and refused like "view".
 */
function nameProblem(name: string, checkName: (name: string) => NameCheck): MessageId | undefined {
  const stem = pollStem(name);
  if (stem === '') return 'files.pollStart.name.required';
  // The view poll's name is the folder's look poll (themes.md), which this form doesn't start.
  if (pollFileName(stem) === VIEW_POLL) return 'files.pollStart.name.view';
  // The wiki poll's is its front-page poll: started by choosing that, with pages for choices.
  if (pollFileName(stem) === WIKI_POLL) return 'files.pollStart.name.wiki';
  // The featured poll's is a setting poll too (its choices the folder's files): not started here.
  if (pollFileName(stem) === FEATURED_POLL) return 'files.pollStart.name.featured';
  // The SDK's own rule on the file's name (files-name/3 admits spaces at either end since
  // sdk-v2 fcf5779, so the typed part needs no check of its own).
  const check = checkName(pollFileName(stem));
  if (check.status === 'INVALID') return nameRuleMessage(check.rule);
  if (check.status !== 'VALID') return 'files.name.rule.character';
  return undefined;
}

/**
 * The name the question fills in while the person hasn't typed one (PM 2026-12-12): the question
 * as typed, without the spaces around it and a trailing question mark. Only a name the form would
 * take (the SDK's checkName, and not a setting poll's own name); else empty, for the person.
 */
export function nameFromQuestion(question: string, checkName: (name: string) => NameCheck): string {
  const stem = question
    .trim()
    .replace(/[?？]+$/u, '')
    .trim();
  return stem !== '' && nameProblem(stem, checkName) === undefined ? stem : '';
}

/**
 * Checks a draft field by field. Empty fields say they're needed; a field the SDK refuses says
 * it's too long for a poll (the format's limits are the SDK's: none is copied here). A choice is
 * its words; a file is needed only when the poll decides the front page (a page each), and two
 * choices can't stand for the same one (the format refuses a repeated target).
 */
export function checkDraft(draft: PollDraft, input: CheckInput): DraftCheck {
  // A front-page poll's name is the setting's own: nothing to check.
  const name: MessageId | undefined =
    draft.decides === 'front-page' ? undefined : nameProblem(draft.name, input.checkName);
  const q = clean(draft.question);
  const question: MessageId | undefined =
    q === ''
      ? 'files.pollStart.question.required'
      : input.checkPoll(standIn({ question: q }, input.count))
        ? undefined
        : 'files.pollStart.question.tooLong';
  const labels = draft.choices.map((c): MessageId | undefined => {
    const label = clean(c.label);
    if (label === '') return 'files.pollStart.choice.labelRequired';
    return input.checkPoll(
      standIn(
        {
          choices: [
            { label, target: word(1) },
            { label: 'B', target: word(2) },
          ],
        },
        input.count,
      ),
    )
      ? undefined
      : 'files.pollStart.choice.labelTooLong';
  });
  const seen = new Set<string>();
  const targets = draft.choices.map((c): MessageId | undefined => {
    if (!c.target)
      return draft.decides === 'front-page' ? 'files.pollStart.choice.pageRequired' : undefined;
    if (draft.decides === 'front-page' && input.pages && !input.pages.has(c.target))
      return 'files.pollStart.choice.notPage';
    if (seen.has(c.target)) return 'files.pollStart.choice.fileRepeated';
    seen.add(c.target);
    return undefined;
  });
  const gate: MessageId | undefined =
    draft.gate === undefined ? 'files.pollStart.gate.required' : undefined;
  const fields =
    name === undefined &&
    question === undefined &&
    gate === undefined &&
    labels.every((m) => m === undefined) &&
    targets.every((m) => m === undefined);
  // Last, the whole poll as the SDK will write it (its count too, once a gate is picked): what the
  // fields can't say one at a time (the whole file's size, the choice count) is refused here, and
  // said, as typed.
  const whole =
    fields &&
    !input.checkPoll(
      standIn(
        {
          question: q,
          choices: draft.choices.map((c) => pollChoice(c)),
        },
        input.count,
      ),
    )
      ? 'files.pollStart.tooLarge'
      : undefined;
  return { name, question, labels, targets, gate, whole, ok: fields && whole === undefined };
}

/** A poll as its review shows it: the words the form wrote, and who can vote, in words. */
export interface PollShown {
  /** What it decides, when it decides something (the front page). */
  readonly decides?: 'front-page';
  readonly question: string;
  /** Each choice's words and, when it is linked to one, the name of its file, in order. */
  readonly choices: readonly { readonly label: string; readonly file?: string }[];
  readonly who: { readonly id: MessageId; readonly values: Readonly<Record<string, string>> };
  /** The count network's name, when the votes are counted on another network. */
  readonly countedOn?: string;
}

/**
 * A draft choice as the poll writes it: its words, and its file's revision only when it is linked
 * to one. A choice with no file is `{ label }` alone (the format's text-only choice).
 */
function pollChoice(c: DraftChoice): PollChoice {
  const label = clean(c.label);
  return c.target === undefined
    ? { label }
    : { label, target: c.target as NonNullable<PollChoice['target']> };
}

/** The poll a checked draft makes, counted through `gate` in `scope`. */
export function draftPoll(draft: PollDraft, gate: StartGate, scope: string): PollFile {
  return {
    format: 'efs-poll/1',
    question: clean(draft.question),
    choices: draft.choices.map((c) => pollChoice(c)),
    count: draftCount(gate, scope),
  };
}

/**
 * How many choices the form allows: the SDK's ceiling (MAX_CHOICES); for a front-page poll, no
 * more than the folder's pages too (each choice is a page of its own).
 */
export function choiceCeiling(maxChoices: number, decides: StartDecides, pages: number): number {
  return decides === 'front-page' ? Math.min(maxChoices, pages) : maxChoices;
}

/** The draft with choice `index` moved by `by` (−1 up, +1 down); unchanged at either end. */
export function moveChoice(draft: PollDraft, index: number, by: -1 | 1): PollDraft {
  const to = index + by;
  if (index < 0 || to < 0 || to >= draft.choices.length || index >= draft.choices.length)
    return draft;
  const choices = [...draft.choices];
  const [moved] = choices.splice(index, 1);
  choices.splice(to, 0, moved as DraftChoice);
  return { ...draft, choices };
}
