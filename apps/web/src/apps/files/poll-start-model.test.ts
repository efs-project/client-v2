import { checkName } from '@efs/sdk';
import type { FolderRow } from '@efs/sdk/files';
import {
  encodePoll,
  KNOWN_COUNTERS,
  KNOWN_GATES,
  MAX_CHOICES,
  MAX_POLL_BYTES,
  parsePoll,
} from '@efs/sdk/integrations/biomapper';
import { describe, expect, it } from 'vitest';
import en from '../../ui/messages/en.json' with { type: 'json' };
import {
  type CheckInput,
  checkDraft,
  choiceCeiling,
  choiceFiles,
  draftCount,
  draftFileName,
  draftPoll,
  filesFor,
  frontPageOffer,
  type GateInput,
  gateChoices,
  moveChoice,
  nameFromQuestion,
  type PollDraft,
  pollChecker,
  pollFileName,
  pollStem,
} from './poll-start-model.ts';

const SDK = { counters: KNOWN_COUNTERS, gates: KNOWN_GATES };
const base: GateInput = {
  chainId: 31337,
  local: false,
  devTestPoll: undefined,
  countNetworks: [],
  ...SDK,
};
const TEST_POLL = {
  counter: `0x${'9a'.repeat(20)}`,
  gate: `0x${'1c'.repeat(20)}`,
  scope: `0x${'0'.repeat(63)}1`,
};

describe('gateChoices: who can vote, per network', () => {
  it("a local chain offers the config's TEST gate, with its scope, and nothing the SDK lists", () => {
    const r = gateChoices({ ...base, local: true, devTestPoll: TEST_POLL });
    expect(r).toEqual({
      kind: 'gates',
      gates: [
        {
          key: `31337|${TEST_POLL.gate}`,
          chainId: 31337,
          counter: TEST_POLL.counter,
          gate: TEST_POLL.gate,
          label: 'TEST',
          scope: { kind: 'fixed', scope: TEST_POLL.scope },
        },
      ],
    });
  });

  it('a local chain whose config names no poll contracts has no counter, so none', () => {
    expect(gateChoices({ ...base, local: true })).toEqual({ kind: 'none', why: 'noCounter' });
    // Even with a real network's id: a local node is never offered the real chain's gates.
    expect(gateChoices({ ...base, chainId: 5234, local: true })).toEqual({
      kind: 'none',
      why: 'noCounter',
    });
  });

  // The two-chain rehearsal (pnpm demo:humanode:two-chains): files on one local chain, the
  // poll's votes counted on a second, whose count network entry names its own TEST gate.
  const COUNT_POLL = {
    counter: `0x${'9b'.repeat(20)}`,
    gate: `0x${'1d'.repeat(20)}`,
    scope: `0x${'0'.repeat(63)}2`,
  };
  const countGate = {
    key: `26001994|${COUNT_POLL.gate}`,
    chainId: 26001994,
    counter: COUNT_POLL.counter,
    gate: COUNT_POLL.gate,
    label: 'TEST',
    scope: { kind: 'fixed', scope: COUNT_POLL.scope },
    countNetwork: 'humanode-local',
  };
  const filesGate = {
    key: `26001993|${TEST_POLL.gate}`,
    chainId: 26001993,
    counter: TEST_POLL.counter,
    gate: TEST_POLL.gate,
    label: 'TEST',
    scope: { kind: 'fixed', scope: TEST_POLL.scope },
  };
  const local: GateInput = { ...base, chainId: 26001993, local: true };

  it("a local chain counting on a local count network: that network's TEST gate, counted there", () => {
    const r = gateChoices({
      ...local,
      countNetworks: [{ id: 'humanode-local', chainId: 26001994, devTestPoll: COUNT_POLL }],
    });
    expect(r).toEqual({ kind: 'gates', gates: [countGate] });
  });

  it("both: the files network's TEST gate first, then the count network's", () => {
    const r = gateChoices({
      ...local,
      devTestPoll: TEST_POLL,
      countNetworks: [
        { id: 'humanode-local', chainId: 26001994, devTestPoll: COUNT_POLL },
        // A count network with no gate named adds nothing.
        { id: 'other-local', chainId: 26001995 },
      ],
    });
    expect(r).toEqual({ kind: 'gates', gates: [filesGate, countGate] });
  });

  it('a count network with no TEST gate named, beside a files network with none: none', () => {
    expect(
      gateChoices({ ...local, countNetworks: [{ id: 'humanode-local', chainId: 26001994 }] }),
    ).toEqual({ kind: 'none', why: 'noCounter' });
  });

  it("off a local RPC, no TEST gate from the config is offered, the count network's included", () => {
    // Even were the gates handed in (the shell drops them off a local RPC): local is false.
    expect(
      gateChoices({
        ...base,
        chainId: 26001993,
        local: false,
        devTestPoll: TEST_POLL,
        countNetworks: [{ id: 'humanode-local', chainId: 26001994, devTestPoll: COUNT_POLL }],
      }),
    ).toEqual({ kind: 'none', why: 'noCounter' });
  });

  it('Humanode mainnet (5234): exactly its Verified humans gate, counted by its counter', () => {
    const r = gateChoices({ ...base, chainId: 5234 });
    if (r.kind !== 'gates') throw new Error(r.why);
    const counter = KNOWN_COUNTERS.find((c) => c.chainId === 5234)?.address.toLowerCase();
    const listed = KNOWN_GATES.filter(
      (g) => g.chainId === 5234 && g.kind === 'eligibility' && g.address,
    );
    expect(r.gates.map((g) => g.gate)).toEqual(listed.map((g) => g.address?.toLowerCase()));
    expect(r.gates.map((g) => g.label)).toEqual(['VERIFIED_HUMANS']);
    expect(r.gates[0]?.counter).toBe(counter);
    // Its scope is Biomapper's generation, read from the gate's own log when the poll starts.
    expect(r.gates[0]?.scope).toEqual({
      kind: 'generation',
      log: listed[0]?.log?.address.toLowerCase(),
    });
    // The BiomapperLog itself (a biomapper-log gate) is no counter's gate: never offered.
    expect(r.gates.some((g) => g.gate === '0x877bb6c2d22918563c4688e68b62c2f678cc0bfd')).toBe(
      false,
    );
  });

  it("Humanode Testnet 5 (14853): its Biomapper gate, under the SDK's own label: Test", () => {
    const r = gateChoices({ ...base, chainId: 14853 });
    if (r.kind !== 'gates') throw new Error(r.why);
    expect(r.gates.map((g) => [g.label, g.name])).toEqual([
      ['TEST', KNOWN_GATES.find((g) => g.address === r.gates[0]?.gate)?.name],
    ]);
  });

  it("Testnet 5 with Humanode mainnet as a count network: each chain's gates, mainnet's named", () => {
    const r = gateChoices({
      ...base,
      chainId: 14853,
      countNetworks: [{ id: 'humanode-mainnet', chainId: 5234 }],
    });
    if (r.kind !== 'gates') throw new Error(r.why);
    expect(r.gates.map((g) => [g.chainId, g.label, g.countNetwork])).toEqual([
      [14853, 'TEST', undefined],
      [5234, 'VERIFIED_HUMANS', 'humanode-mainnet'],
    ]);
  });

  it('a network with no counter (Sepolia), and one with a counter but no gate, say why', () => {
    expect(gateChoices({ ...base, chainId: 11155111 })).toEqual({
      kind: 'none',
      why: 'noCounter',
    });
    expect(
      gateChoices({
        ...base,
        chainId: 77,
        counters: [
          {
            chainId: 77,
            address: `0x${'77'.repeat(20)}`,
            codehash: `0x${'0'.repeat(64)}`,
            name: 'x',
          },
        ],
      }),
    ).toEqual({ kind: 'none', why: 'noGate' });
  });
});

const rev = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
const input: CheckInput = { checkName, checkPoll: pollChecker(encodePoll) };
const draft = (over: Partial<PollDraft> = {}): PollDraft => ({
  decides: 'nothing',
  name: 'lunch',
  nameEdited: true,
  question: 'Soup or salad?',
  choices: [
    { id: 1, label: 'Soup', linked: true, target: rev(1) },
    { id: 2, label: 'Salad', linked: true, target: rev(2) },
  ],
  gate: 'g',
  ...over,
});

describe('checkDraft: the form, field by field, by the SDK', () => {
  it('a full draft passes', () => {
    expect(checkDraft(draft(), input)).toEqual({
      name: undefined,
      question: undefined,
      labels: [undefined, undefined],
      targets: [undefined, undefined],
      gate: undefined,
      whole: undefined,
      ok: true,
    });
  });

  it('empty fields say they are needed; a blank question is empty', () => {
    const r = checkDraft(
      draft({
        name: '',
        question: '   ',
        choices: [
          { id: 1, label: '', linked: false, target: undefined },
          { id: 2, label: 'Salad', linked: true, target: rev(2) },
        ],
        gate: undefined,
      }),
      input,
    );
    expect(r).toMatchObject({
      name: 'files.pollStart.name.required',
      question: 'files.pollStart.question.required',
      labels: ['files.pollStart.choice.labelRequired', undefined],
      // A choice needs no file: its words are the choice.
      targets: [undefined, undefined],
      gate: 'files.pollStart.gate.required',
      ok: false,
    });
  });

  it("the name is the SDK's checkName on <name>.poll.json; view is the look poll's", () => {
    // files-name/3 as the chain has it (sdk-v2 fcf5779): a space at either end is part of the name.
    expect(checkDraft(draft({ name: ' lunch' }), input).name).toBeUndefined();
    expect(checkDraft(draft({ name: 'lunch ' }), input).name).toBeUndefined();
    expect(checkDraft(draft({ name: 'a/b' }), input).name).toBe(
      'files.name.rule.reservedCharacter',
    );
    expect(checkDraft(draft({ name: 'view' }), input).name).toBe('files.pollStart.name.view');
    expect(checkDraft(draft({ name: 'featured' }), input).name).toBe(
      'files.pollStart.name.featured',
    );
    expect(checkDraft(draft({ name: 'Featured' }), input).name).toBeUndefined();
    expect(checkDraft(draft({ name: 'x'.repeat(300) }), input).name).toBe(
      'files.name.rule.tooLong',
    );
  });

  it('a typed suffix is taken off before the form adds its own, and the checks run on the result', () => {
    // Plain: as typed (what is published for it does not change).
    expect(pollStem('Lunch')).toBe('Lunch');
    expect(draftFileName(draft({ name: 'Lunch' }))).toBe('Lunch.poll.json');
    // With the suffix, once or twice, in any case: one suffix, never doubled.
    expect(draftFileName(draft({ name: 'democracy.poll.json' }))).toBe('democracy.poll.json');
    expect(draftFileName(draft({ name: 'democracy.poll.json.poll.json' }))).toBe(
      'democracy.poll.json',
    );
    expect(draftFileName(draft({ name: 'Democracy.POLL.JSON' }))).toBe('Democracy.poll.json');
    // ".poll" alone would double the suffix's first part; ".json" alone doesn't, and stays.
    expect(pollFileName('democracy.Poll')).toBe('democracy.poll.json');
    expect(pollFileName('notes.json')).toBe('notes.json.poll.json');
    // A suffix in the middle is part of the name.
    expect(pollStem('a.poll.json b')).toBe('a.poll.json b');
    expect(checkDraft(draft({ name: 'democracy.poll.json' }), input).name).toBeUndefined();
    // Reserved names are refused with the suffix typed, in any case.
    expect(checkDraft(draft({ name: 'view.poll.json' }), input).name).toBe(
      'files.pollStart.name.view',
    );
    expect(checkDraft(draft({ name: 'wiki.POLL.json' }), input).name).toBe(
      'files.pollStart.name.wiki',
    );
    // Only the suffix: no name at all.
    expect(checkDraft(draft({ name: '.poll.json' }), input).name).toBe(
      'files.pollStart.name.required',
    );
    // The length and character rules see the saved name, not the typed one.
    expect(checkDraft(draft({ name: `${'x'.repeat(300)}.poll.json` }), input).name).toBe(
      'files.name.rule.tooLong',
    );
    expect(checkDraft(draft({ name: 'a/b.poll.json' }), input).name).toBe(
      'files.name.rule.reservedCharacter',
    );
  });

  it("too long is the SDK's word, never a copied number: past it, refused; at it, kept", () => {
    // Find the SDK's own edge by asking it (the format's limit is in UTF-8 bytes).
    // A binary search: since sdk-v2 fcf5779 the edge is the whole file's (64 KiB), too far to walk.
    const longest = (make: (n: number) => PollDraft, field: 'question' | 'labels') => {
      const refused = (n: number) => {
        const r = checkDraft(make(n), input);
        return (field === 'question' ? r.question : r.labels[0]) !== undefined;
      };
      let lo = 1;
      let hi = 1_000_000;
      if (!refused(hi)) throw new Error('no limit found');
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        if (refused(mid)) hi = mid;
        else lo = mid;
      }
      return lo;
    };
    const q = longest((n) => draft({ question: 'q'.repeat(n) }), 'question');
    expect(checkDraft(draft({ question: 'q'.repeat(q + 1) }), input).question).toBe(
      'files.pollStart.question.tooLong',
    );
    const l = longest(
      (n) =>
        draft({
          choices: [
            { id: 1, label: 'l'.repeat(n), linked: true, target: rev(1) },
            { id: 2, label: 'B', linked: true, target: rev(2) },
          ],
        }),
      'labels',
    );
    expect(l).toBeGreaterThan(0);
    // The same text parses back from the bytes the SDK writes at the edge. Since sdk-v2 fcf5779
    // the poll file's size (MAX_POLL_BYTES) is its only limit, so the edge is the whole file's:
    // the same choices as the field check's stand-in.
    const at = draft({
      question: 'q'.repeat(q),
      choices: [
        { id: 1, label: 'A', linked: true, target: rev(1) },
        { id: 2, label: 'B', linked: true, target: rev(2) },
      ],
    });
    expect(checkDraft(at, input).ok).toBe(true);
  });

  // The form's check is exact (sdk-v2 fcf5779: the file's size is the poll's only limit): with the
  // count the poll is written with, the edge the form finds is the edge encodePoll has. A refusal
  // at Review that the form said was fine can't happen; one byte past it the form says so.
  it('at the edge of the poll file, the form and encodePoll agree, on every gate', () => {
    const gates = [
      // A local TEST gate: its scope fixed by the config.
      {
        key: 'k',
        chainId: 31337,
        counter: TEST_POLL.counter,
        gate: TEST_POLL.gate,
        label: 'TEST' as const,
        scope: { kind: 'fixed' as const, scope: TEST_POLL.scope },
      },
      // Biomapper on a long chain id: its scope (the generation) is read only at Review.
      {
        key: 'b',
        chainId: 26_001_993,
        counter: TEST_POLL.counter,
        gate: TEST_POLL.gate,
        label: 'VERIFIED_HUMANS' as const,
        scope: { kind: 'generation' as const, log: TEST_POLL.gate },
      },
    ];
    for (const gate of gates) {
      const checked: CheckInput = { ...input, count: draftCount(gate) };
      const at = (n: number) =>
        draft({
          question: 'q'.repeat(n),
          choices: [
            { id: 1, label: 'Soup', linked: true, target: rev(1) },
            { id: 2, label: 'Salad', linked: true, target: rev(2) },
            { id: 3, label: 'l'.repeat(2000), linked: true, target: rev(3) },
          ],
        });
      // The longest question the form passes, by asking it.
      let lo = 1;
      let hi = 70_000;
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        if (checkDraft(at(mid), checked).ok) lo = mid;
        else hi = mid;
      }
      // The generation read at Review: any 32-byte word (here, not the stand-in's).
      const scope = gate.scope.kind === 'fixed' ? gate.scope.scope : `0x${'7f'.repeat(32)}`;
      const edge = encodePoll(draftPoll(at(lo), gate, scope));
      expect(edge.length).toBe(MAX_POLL_BYTES);
      expect(parsePoll(edge).ok).toBe(true);
      // One more: the form says the poll is too large (every field passes), and encodePoll refuses.
      const over = checkDraft(at(lo + 1), checked);
      expect(over).toMatchObject({
        question: undefined,
        whole: 'files.pollStart.tooLarge',
        ok: false,
      });
      expect(() => encodePoll(draftPoll(at(lo + 1), gate, scope))).toThrow();
    }
    expect(en['files.pollStart.tooLarge']).toContain('too large');
  });

  it('two choices for one file: the later one says so', () => {
    const r = checkDraft(
      draft({
        choices: [
          { id: 1, label: 'Soup', linked: true, target: rev(1) },
          { id: 2, label: 'Salad', linked: true, target: rev(1) },
        ],
      }),
      input,
    );
    expect(r.targets).toEqual([undefined, 'files.pollStart.choice.fileRepeated']);
    expect(r.ok).toBe(false);
  });

  it('one choice is not a poll (the SDK refuses fewer than two)', () => {
    const r = checkDraft(
      draft({ choices: [{ id: 1, label: 'Soup', linked: true, target: rev(1) }] }),
      input,
    );
    expect(r.ok).toBe(false);
  });

  it('every message it names is in the catalog', () => {
    const ids = [
      'files.pollStart.name.required',
      'files.pollStart.name.view',
      'files.pollStart.question.required',
      'files.pollStart.question.tooLong',
      'files.pollStart.choice.labelRequired',
      'files.pollStart.choice.labelTooLong',
      'files.pollStart.choice.pageRequired',
      'files.pollStart.choice.fileRepeated',
      'files.pollStart.gate.required',
    ];
    for (const id of ids) expect(Object.hasOwn(en, id), id).toBe(true);
  });
});

describe('a plain poll: each choice its words, a file only where one is linked', () => {
  const gate = {
    key: 'k',
    chainId: 31337,
    counter: TEST_POLL.counter,
    gate: TEST_POLL.gate,
    label: 'TEST' as const,
    scope: { kind: 'fixed' as const, scope: TEST_POLL.scope },
  };
  const plain = draft({
    name: 'Hot dogs or hamburgers',
    question: 'Hot dogs or hamburgers?',
    choices: [
      { id: 1, label: 'Hot dogs', linked: false, target: undefined },
      { id: 2, label: 'Hamburgers', linked: false, target: undefined },
    ],
  });

  it('passes with no file at all, and writes each choice as its label alone', () => {
    expect(checkDraft(plain, input).ok).toBe(true);
    const poll = draftPoll(plain, gate, TEST_POLL.scope);
    expect(poll.choices).toEqual([{ label: 'Hot dogs' }, { label: 'Hamburgers' }]);
    // The SDK writes no target key, and reads the file back as the same text-only choices.
    const bytes = encodePoll(poll);
    expect(new TextDecoder().decode(bytes)).not.toContain('target');
    const back = parsePoll(bytes);
    expect(back.ok && back.poll.choices).toEqual([{ label: 'Hot dogs' }, { label: 'Hamburgers' }]);
  });

  it('a linked file on one choice only: that choice names its revision, the other its words', () => {
    const one = draft({
      ...plain,
      choices: [
        { id: 1, label: 'Hot dogs', linked: true, target: rev(7) },
        { id: 2, label: 'Hamburgers', linked: false, target: undefined },
      ],
    });
    expect(checkDraft(one, input).ok).toBe(true);
    expect(draftPoll(one, gate, TEST_POLL.scope).choices).toEqual([
      { label: 'Hot dogs', target: rev(7) },
      { label: 'Hamburgers' },
    ]);
  });

  it('Link a file shown but nothing picked is still its words alone', () => {
    const open = draft({
      ...plain,
      choices: [
        { id: 1, label: 'Hot dogs', linked: true, target: undefined },
        { id: 2, label: 'Hamburgers', linked: false, target: undefined },
      ],
    });
    expect(checkDraft(open, input).targets).toEqual([undefined, undefined]);
    expect(draftPoll(open, gate, TEST_POLL.scope).choices[0]).toEqual({ label: 'Hot dogs' });
  });

  it('a front-page poll still needs a page for every choice', () => {
    const front = draft({ ...plain, decides: 'front-page' });
    const r = checkDraft(front, { ...input, pages: new Set([rev(1), rev(2)]) });
    expect(r.targets).toEqual([
      'files.pollStart.choice.pageRequired',
      'files.pollStart.choice.pageRequired',
    ]);
    expect(r.ok).toBe(false);
  });
});

describe('nameFromQuestion: Name filled from the question, only with a name the form takes', () => {
  it('the question as typed, without the spaces around it and a trailing question mark', () => {
    expect(nameFromQuestion('Hot dogs or hamburgers?', checkName)).toBe('Hot dogs or hamburgers');
    expect(nameFromQuestion('  Soup?? ', checkName)).toBe('Soup');
    expect(nameFromQuestion('Lunch', checkName)).toBe('Lunch');
  });

  it("empty where the SDK's checkName refuses it, or it is a setting poll's own name", () => {
    expect(nameFromQuestion('', checkName)).toBe('');
    expect(nameFromQuestion('?', checkName)).toBe('');
    expect(nameFromQuestion('Cats/dogs?', checkName)).toBe('');
    expect(checkName('Cats/dogs.poll.json').status).not.toBe('VALID');
    expect(nameFromQuestion('x'.repeat(300), checkName)).toBe('');
    expect(nameFromQuestion('view', checkName)).toBe('');
    expect(nameFromQuestion('wiki?', checkName)).toBe('');
  });
});

describe('the poll file, choices and their order', () => {
  it('draftPoll trims and counts through the gate picked, in the scope given', () => {
    const poll = draftPoll(
      draft({ question: '  Soup or salad?  ' }),
      {
        key: 'k',
        chainId: 5234,
        counter: '0xc',
        gate: '0xg',
        label: 'VERIFIED_HUMANS',
        scope: { kind: 'generation', log: '0xl' },
      },
      rev(9),
    );
    expect(poll.question).toBe('Soup or salad?');
    expect(poll.count).toEqual({
      kind: 'counter',
      chainId: 5234,
      counter: '0xc',
      gate: '0xg',
      scope: rev(9),
    });
  });

  it("choiceFiles: the folder's files by the revision shown; folders and unread heads left out", () => {
    const rows = [
      {
        kind: 'file',
        name: 'a.txt',
        target: { kind: 'file' },
        head: { record: rev(10).toUpperCase().replace('0X', '0x') },
      },
      { kind: 'folder', name: 'sub', target: { kind: 'folder' } },
      { kind: 'file', name: 'b.txt', target: { kind: 'file' } },
    ] as unknown as FolderRow[];
    expect(choiceFiles(rows)).toEqual([{ name: 'a.txt', revision: rev(10), page: false }]);
  });

  it("the choice ceiling: the SDK's MAX_CHOICES; a front-page poll's, the pages there are", () => {
    expect(choiceCeiling(MAX_CHOICES, 'nothing', 0)).toBe(MAX_CHOICES);
    expect(choiceCeiling(MAX_CHOICES, 'nothing', 3)).toBe(MAX_CHOICES);
    expect(choiceCeiling(MAX_CHOICES, 'front-page', 3)).toBe(3);
    expect(choiceCeiling(MAX_CHOICES, 'front-page', 10_000)).toBe(MAX_CHOICES);
  });

  it('moveChoice moves one place, and never past either end', () => {
    const d = draft({
      choices: [
        { id: 1, label: 'A', linked: true, target: rev(1) },
        { id: 2, label: 'B', linked: true, target: rev(2) },
        { id: 3, label: 'C', linked: true, target: rev(3) },
      ],
    });
    expect(moveChoice(d, 2, -1).choices.map((c) => c.id)).toEqual([1, 3, 2]);
    expect(moveChoice(d, 0, 1).choices.map((c) => c.id)).toEqual([2, 1, 3]);
    expect(moveChoice(d, 0, -1)).toBe(d);
    expect(moveChoice(d, 2, 1)).toBe(d);
  });
});

describe("a front-page poll: the setting's own name, pages for choices", () => {
  const files = [
    { name: 'welcome.md', revision: rev(1), page: true },
    { name: 'start-here.markdown', revision: rev(2), page: true },
    { name: 'notes.txt', revision: rev(3), page: false },
  ];
  const pages = new Set([rev(1), rev(2)]);

  it('choiceFiles marks a Markdown file (by its name, as the Preview formats it) as a page', () => {
    const rows = [
      { kind: 'file', name: 'Welcome.MD', target: { kind: 'file' }, head: { record: rev(1) } },
      { kind: 'file', name: 'a.txt', target: { kind: 'file' }, head: { record: rev(2) } },
    ] as unknown as FolderRow[];
    expect(choiceFiles(rows).map((f) => f.page)).toEqual([true, false]);
  });

  it('is offered with two pages, and not where the folder has one already', () => {
    expect(frontPageOffer(files, false)).toBe('ok');
    expect(frontPageOffer(files, true)).toBe('exists');
    expect(frontPageOffer(files.slice(1), false)).toBe('fewPages');
    expect(filesFor(files, 'front-page').map((f) => f.name)).toEqual([
      'welcome.md',
      'start-here.markdown',
    ]);
    expect(filesFor(files, 'nothing')).toHaveLength(3);
  });

  it('saves as wiki.poll.json with no name to check; a question may not take that name', () => {
    const front = draft({ decides: 'front-page', name: '' });
    expect(draftFileName(front)).toBe('wiki.poll.json');
    expect(draftFileName(draft())).toBe('lunch.poll.json');
    expect(checkDraft(front, { ...input, pages }).name).toBeUndefined();
    expect(checkDraft(front, { ...input, pages }).ok).toBe(true);
    expect(checkDraft(draft({ name: 'wiki' }), input).name).toBe('files.pollStart.name.wiki');
    expect(en['files.pollStart.name.wiki']).toBeDefined();
  });

  it("a choice that isn't a page is refused, by name", () => {
    const front = draft({
      decides: 'front-page',
      choices: [
        { id: 1, label: 'Welcome', linked: true, target: rev(1) },
        { id: 2, label: 'Notes', linked: true, target: rev(3) },
      ],
    });
    const r = checkDraft(front, { ...input, pages });
    expect(r.targets).toEqual([undefined, 'files.pollStart.choice.notPage']);
    expect(r.ok).toBe(false);
  });
});
