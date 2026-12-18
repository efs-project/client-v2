// The poll tally test page's script (poll-tally.spec.ts): the client's own choices view, tally and
// lines (poll-choices.ts, poll-tally.ts, poll-model.ts totalLine), unchanged, drawn from plain
// counts with the built stylesheet. Built for the test only; never shipped.

import { choicesView } from '../../../apps/web/src/apps/files/poll-choices.ts';
import { totalLine } from '../../../apps/web/src/apps/files/poll-model.ts';
import { tallyOf, tieLine } from '../../../apps/web/src/apps/files/poll-tally.ts';
import { html, render } from '../../../apps/web/src/ui/element.ts';
import { loadTranslator } from '../../../apps/web/src/ui/i18n.ts';

export interface Draw {
  readonly choices: readonly {
    readonly label: string;
    readonly target?: string;
    /** A /2 choice's value (poll-tally.ts carries it; poll-tell.ts tells same captions apart). */
    readonly value?: { readonly kind: 'text'; readonly text: string };
  }[];
  readonly counts: readonly number[];
  /** The SDK's winner and why. */
  readonly winner: number;
  readonly decidedBy: 'votes' | 'tie' | 'no-votes';
  readonly mine?: number;
  /** A setting poll (its leader applies) or a plain one (it leads). */
  readonly setting: boolean;
  readonly gate: 'VERIFIED_HUMANS' | 'TEST';
}

let last: { readonly key: string; readonly counts: readonly number[] } | undefined;

async function draw(d: Draw, key = 'poll'): Promise<void> {
  const translator = await loadTranslator('en');
  const t = translator.t.bind(translator);
  const before = last?.key === key ? last.counts : undefined;
  const tally = tallyOf({
    choices: d.choices,
    counts: d.counts.map((n) => BigInt(n)),
    winner: d.winner,
    ...(d.mine !== undefined ? { mine: d.mine } : {}),
    ...(before ? { before } : {}),
  });
  last = { key, counts: d.counts };
  const total = totalLine({ label: d.gate } as never, tally.total);
  const label = d.choices[d.winner]?.label ?? '';
  // A setting poll here is the front page's kind: its first choice applies with no votes.
  const decided = tieLine(d.decidedBy, label, d.setting ? 'front-page' : undefined);
  const host = document.getElementById('body');
  if (!host) throw new Error('no #body');
  render(
    choicesView(
      {
        tally,
        ...(total ? { total } : {}),
        ...(decided ? { decided } : {}),
        linkOf: (target) => ({ href: `#/${target}`, open: () => undefined }),
        action: () => html`<button class="efs-poll-vote" type="button">Vote</button>`,
      },
      t,
    ),
    host,
  );
}

declare global {
  interface Window {
    efsPoll: { draw: typeof draw };
  }
}

window.efsPoll = { draw };
document.documentElement.dataset.harness = 'ready';
