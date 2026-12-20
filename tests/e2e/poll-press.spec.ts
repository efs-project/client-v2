// A Vote or Take-back press on the ballot still shown (Issue 206): it reaches the review, visible
// progress, or a reason said beside the controls, and nothing is queued to run later. The client's
// own poll element (poll.ts) on a page with the SDK's Biomapper integration stubbed
// (vote-harness/): the races between a press and a read, an account change or another tab's claim
// are forced exactly, with no chain and no transcript. The claim store is the browser's own.
//
// - A read that replaced the poll with the same ballot between the draw and the press: carried,
//   one review, planned from the poll shown now. Mouse, Enter and Space alike; Take back too.
// - What the press was drawn for changed (the account's vote, its eligibility, the ballot, the
//   network): no review, no wallet, the reason said; a new press is needed.
// - While the vote is being prepared: the account's vote changing, the account changing, or
//   another tab's claim landing stops it, said, with no review and no retry once things settle.
// - The person moving to another poll while it is prepared: nothing is written to the new one.

import { expect, type Page, test } from '@playwright/test';
import { press } from './press.ts';
import { voteHarnessScript } from './vote-harness/build.ts';

const HARNESS = '/__vote-harness/';

async function open(page: Page, o: { mount?: boolean } = {}): Promise<void> {
  const script = await voteHarnessScript();
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return route.abort();
    if (url.pathname === `${HARNESS}index.html`)
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><html lang="en" class="wa-theme-default wa-light"><head><meta charset="utf-8" />
<script type="module" src="./harness.js"></script></head>
<body><main id="body"></main></body></html>`,
      });
    if (url.pathname === `${HARNESS}harness.js`)
      return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: script });
    return route.continue();
  });
  await page.goto(`${HARNESS}index.html`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('data-harness', 'ready');
  if (o.mount === false) return;
  await page.evaluate(() => window.efsVote.mount());
}

type World = {
  vote?: number | null;
  eligibility?: string;
  noVoter?: boolean;
  sameObject?: boolean;
  revision?: string;
  gate?: 'TEST' | 'UNKNOWN';
};
const setWorld = (page: Page, w: World) =>
  page.evaluate((w) => Object.assign(window.efsVote.world, w), w);
const calls = (page: Page) => page.evaluate(() => ({ ...window.efsVote.calls }));

const voteOn = (page: Page, i: number) => page.locator('wa-button.efs-poll-vote').nth(i);
const retract = (page: Page) => page.locator('wa-button.efs-poll-retract');
const review = (page: Page) => page.locator('wa-dialog.efs-poll-review');
/** The panel's line beside the controls: a live region, as every said outcome is. */
const said = (page: Page, text: string | RegExp) =>
  page.locator('.efs-poll-outcome [role="status"]').filter({ hasText: text });

const PRESS_AGAIN =
  'The poll or your account changed as you pressed. Nothing was sent. Press again.';

/** Shown, the claim store read (voting unlocked), the Vote buttons on. */
async function ready(page: Page, o: { voted?: boolean } = {}): Promise<void> {
  await expect(voteOn(page, 0)).toBeVisible();
  await expect(voteOn(page, 0)).not.toHaveAttribute('disabled');
  if (o.voted) await expect(retract(page)).not.toHaveAttribute('disabled');
}

/** No review, nothing sent, no line of an earlier action over the poll: settled for a moment. */
async function noReviewNoSend(page: Page): Promise<void> {
  await page.waitForTimeout(300);
  await expect(review(page)).toHaveCount(0);
  expect((await calls(page)).send).toBe(0);
}

test.describe('a press and a read landing between the draw and the handler', () => {
  test('the same ballot read again: the press is carried, one review, planned from the poll shown now', async ({
    page,
  }) => {
    await open(page);
    await ready(page);
    await page.evaluate(() => window.efsVote.pressOnNextRead('wa-button.efs-poll-vote'));
    await expect(review(page)).toHaveCount(1);
    await expect(review(page)).toContainText(/Vote for .?Dawn.?\./);
    expect(await calls(page)).toMatchObject({ plan: 1, send: 0 });
    expect(await page.evaluate(() => window.efsVote.plannedFrom())).toEqual([true]);
  });

  test('Take back, the same ballot read again: carried, one review of taking back the vote drawn', async ({
    page,
  }) => {
    await open(page);
    await setWorld(page, { vote: 0 });
    await page.evaluate(() => window.efsVote.readAgain());
    await ready(page, { voted: true });
    await page.evaluate(() => window.efsVote.pressOnNextRead('wa-button.efs-poll-retract'));
    await expect(review(page)).toHaveCount(1);
    await expect(review(page)).toContainText(/Take back your vote for .?Dawn.?\./);
    expect(await calls(page)).toMatchObject({ retract: 1, send: 0 });
  });

  test("Take back drawn for Dawn, the account's vote now Dusk (another tab), the poll object kept: no review of Dusk, a new press asked for", async ({
    page,
  }) => {
    await open(page);
    await setWorld(page, { vote: 0, sameObject: true });
    await page.evaluate(() => window.efsVote.readAgain());
    await ready(page, { voted: true });
    await setWorld(page, { vote: 1 });
    await page.evaluate(() => window.efsVote.pressOnNextRead('wa-button.efs-poll-retract'));
    await expect(said(page, PRESS_AGAIN)).toBeVisible();
    await noReviewNoSend(page);
    expect((await calls(page)).retract).toBe(0);
  });

  test("Vote drawn with no vote, the account's vote now Dusk (another tab), the poll object kept: no review of a change, a new press asked for", async ({
    page,
  }) => {
    await open(page);
    await setWorld(page, { sameObject: true });
    await page.evaluate(() => window.efsVote.readAgain());
    await ready(page);
    await setWorld(page, { vote: 1 });
    await page.evaluate(() => window.efsVote.pressOnNextRead('wa-button.efs-poll-vote'));
    await expect(said(page, PRESS_AGAIN)).toBeVisible();
    await noReviewNoSend(page);
    expect((await calls(page)).plan).toBe(0);
  });

  test('Vote for Dawn drawn, the account\'s vote now Dawn (another tab): said it\'s already the vote, never "press again"', async ({
    page,
  }) => {
    await open(page);
    await ready(page);
    await setWorld(page, { vote: 0 });
    await page.evaluate(() => window.efsVote.pressOnNextRead('wa-button.efs-poll-vote'));
    await expect(said(page, "That's already your vote. Nothing was sent.")).toBeVisible();
    await expect(said(page, PRESS_AGAIN)).toHaveCount(0);
    await noReviewNoSend(page);
    expect((await calls(page)).plan).toBe(0);
  });

  test('Take back drawn, the account has no vote now (another tab): said there is none, never "press again"', async ({
    page,
  }) => {
    await open(page);
    await setWorld(page, { vote: 0 });
    await page.evaluate(() => window.efsVote.readAgain());
    await ready(page, { voted: true });
    await setWorld(page, { vote: null });
    await page.evaluate(() => window.efsVote.pressOnNextRead('wa-button.efs-poll-retract'));
    await expect(said(page, 'You have no vote to take back. Nothing was sent.')).toBeVisible();
    await expect(said(page, PRESS_AGAIN)).toHaveCount(0);
    await noReviewNoSend(page);
    expect((await calls(page)).retract).toBe(0);
  });

  test('another revision of the poll file read meanwhile: said, a new press asked for', async ({
    page,
  }) => {
    await open(page);
    await ready(page);
    await setWorld(page, { revision: `0x${'02'.repeat(32)}` });
    await page.evaluate(() => window.efsVote.pressOnNextRead('wa-button.efs-poll-vote'));
    await expect(said(page, PRESS_AGAIN)).toBeVisible();
    await noReviewNoSend(page);
    expect((await calls(page)).plan).toBe(0);
  });

  test('a read with no vote for the account: said, refresh to vote', async ({ page }) => {
    await open(page);
    await ready(page);
    await setWorld(page, { noVoter: true });
    await page.evaluate(() => window.efsVote.pressOnNextRead('wa-button.efs-poll-vote'));
    await expect(said(page, /Refresh to vote\./)).toBeVisible();
    await expect(page.locator('wa-button.efs-poll-refresh')).toBeVisible();
    await noReviewNoSend(page);
    expect((await calls(page)).plan).toBe(0);
  });

  test('the gate turned the account down meanwhile: said, nothing planned', async ({ page }) => {
    await open(page);
    await ready(page);
    await setWorld(page, { eligibility: 'NOT_ELIGIBLE' });
    await page.evaluate(() => window.efsVote.pressOnNextRead('wa-button.efs-poll-vote'));
    await expect(said(page, /doesn't let your account vote now/)).toBeVisible();
    await noReviewNoSend(page);
    expect((await calls(page)).plan).toBe(0);
  });
});

test.describe('a press the page itself can’t take, said; only a missing wallet asks for one', () => {
  test('no place counts here: said, never the wallet', async ({ page }) => {
    await open(page);
    await ready(page);
    await page.evaluate(() =>
      window.efsVote.pressRightAfter('wa-button.efs-poll-vote', () => window.efsVote.dropCounts()),
    );
    await expect(said(page, "Couldn't prepare the vote. Nothing was sent.")).toBeVisible();
    expect(await page.evaluate(() => window.efsVote.walletAsks())).toBe(0);
    await noReviewNoSend(page);
  });

  test("the wallet moved to another network as it was pressed: said, never the wallet's dialog", async ({
    page,
  }) => {
    await open(page);
    await ready(page);
    await page.evaluate(() =>
      window.efsVote.pressRightAfter('wa-button.efs-poll-vote', () =>
        window.efsVote.setAvailability('WRONG_CHAIN'),
      ),
    );
    await expect(said(page, /your wallet is on another network/)).toBeVisible();
    expect(await page.evaluate(() => window.efsVote.walletAsks())).toBe(0);
    await noReviewNoSend(page);
  });

  test('the wallet disconnected as it was pressed: the wallet dialog, once; connected again, the press is not resumed', async ({
    page,
  }) => {
    await open(page);
    await ready(page);
    await page.evaluate(() =>
      window.efsVote.pressRightAfter('wa-button.efs-poll-vote', () =>
        window.efsVote.setAccount(undefined),
      ),
    );
    expect(await page.evaluate(() => window.efsVote.walletAsks())).toBe(1);
    await page.evaluate(
      (me) => window.efsVote.setAccount(me),
      '0x70997970c51812dc3a010c7d01b50e0d17dc79c8',
    );
    await ready(page);
    await noReviewNoSend(page);
    expect((await calls(page)).plan).toBe(0);
  });

  test("another tab's claim held: Vote stays disabled, with the claim's line beside it", async ({
    page,
    context,
  }) => {
    await open(page);
    await ready(page);
    const other = await context.newPage();
    await open(other, { mount: false });
    expect(await other.evaluate(() => window.efsVote.claimElsewhere())).toBe('taken');
    await expect(
      said(page, 'A vote from this browser may still be waiting in your wallet.'),
    ).toBeVisible();
    await expect(voteOn(page, 0)).toHaveAttribute('disabled');
    await noReviewNoSend(page);
  });
});

test.describe('while the vote is being prepared', () => {
  test("the account's vote changes, and the poll is read again: no review, a new press asked for, no retry", async ({
    page,
  }) => {
    await open(page);
    await ready(page);
    await page.evaluate(() => window.efsVote.hold());
    await press(voteOn(page, 0));
    await expect(
      page.getByRole('status').filter({ hasText: 'Preparing your vote…' }),
    ).toBeVisible();
    await setWorld(page, { vote: 1 });
    await page.evaluate(() => window.efsVote.readFull());
    // The read lands under the plan: the poll shown now has the account's vote for Dusk.
    await expect.poll(async () => (await calls(page)).open).toBe(2);
    await expect(page.locator('wa-button.efs-poll-vote')).toHaveCount(1);
    await page.evaluate(() => window.efsVote.release());
    await expect(said(page, PRESS_AGAIN)).toBeVisible();
    await noReviewNoSend(page);
    expect((await calls(page)).plan).toBe(1);
  });

  test('the account changes: said, no review, no wallet, no retry', async ({ page }) => {
    await open(page);
    await ready(page);
    await page.evaluate(() => window.efsVote.hold());
    await press(voteOn(page, 0));
    await page.evaluate(() =>
      window.efsVote.setAccount('0x90f79bf6eb2c4f870365e785982e1f101e93b906'),
    );
    await expect(
      said(page, "Your wallet's account changed since this vote was prepared."),
    ).toBeVisible();
    await page.evaluate(() => window.efsVote.release());
    await noReviewNoSend(page);
    await expect(
      said(page, "Your wallet's account changed since this vote was prepared."),
    ).toBeVisible();
    expect((await calls(page)).plan).toBe(1);
    expect(await page.evaluate(() => window.efsVote.walletAsks())).toBe(0);
    // Back to the first account: the press is not taken up again.
    await page.evaluate(
      (me) => window.efsVote.setAccount(me),
      '0x70997970c51812dc3a010c7d01b50e0d17dc79c8',
    );
    await ready(page);
    await noReviewNoSend(page);
    expect((await calls(page)).plan).toBe(1);
  });

  test("another tab's claim lands: no review under it, the claim's line beside the controls, no retry", async ({
    page,
    context,
  }) => {
    await open(page);
    await ready(page);
    const other = await context.newPage();
    await open(other, { mount: false });
    await page.evaluate(() => window.efsVote.hold());
    await press(voteOn(page, 0));
    expect(await other.evaluate(() => window.efsVote.claimElsewhere())).toBe('taken');
    // The claim reaches this tab (its store reads again) while the plan still waits.
    await page.waitForTimeout(300);
    await page.evaluate(() => window.efsVote.release());
    await expect(
      said(page, 'A vote from this browser may still be waiting in your wallet.'),
    ).toBeVisible();
    await expect(voteOn(page, 0)).toHaveAttribute('disabled');
    await noReviewNoSend(page);
    expect((await calls(page)).plan).toBe(1);
  });

  test('the person moves to another poll and the answer comes late: nothing written over the new one', async ({
    page,
  }) => {
    await open(page);
    await ready(page);
    await page.evaluate(() => window.efsVote.hold());
    await press(voteOn(page, 0));
    await page.evaluate(() => window.efsVote.openOther());
    await expect(page.getByRole('status').filter({ hasText: 'Preparing your vote…' })).toHaveCount(
      0,
    );
    await ready(page);
    await page.evaluate(() => window.efsVote.release());
    await noReviewNoSend(page);
    await expect(page.locator('.efs-poll-outcome')).toHaveCount(0);
    await expect(voteOn(page, 0)).not.toHaveAttribute('disabled');
  });
});

test.describe('a held plan is accepted only on what it was pressed on', () => {
  const REFRESH = 'This poll may have changed since you saw it';
  const CANT = "Couldn't prepare the vote. Nothing was sent.";

  /** Held, pressed on Dawn, the plan asked for: then `between`, then the plan answers. */
  async function heldPress(page: Page, between: () => Promise<unknown>): Promise<void> {
    await open(page);
    await ready(page);
    await page.evaluate(() => window.efsVote.hold());
    await press(voteOn(page, 0));
    await expect.poll(async () => (await calls(page)).plan).toBe(1);
    await between();
    await page.evaluate(() => window.efsVote.updateComplete());
    await page.evaluate(() => window.efsVote.release());
  }

  test('control: nothing changes while it is prepared: one review', async ({ page }) => {
    await heldPress(page, async () => undefined);
    await expect(review(page)).toHaveCount(1);
    expect(await calls(page)).toMatchObject({ plan: 1, send: 0 });
  });

  test("the element is handed another deployment's SDK while it is prepared: no review, refresh to vote", async ({
    page,
  }) => {
    await heldPress(page, () => page.evaluate(() => window.efsVote.switchDeployment()));
    await expect(said(page, REFRESH)).toBeVisible();
    await noReviewNoSend(page);
    expect((await calls(page)).plan).toBe(1);
  });

  test('the place counts go while it is prepared: no review, said', async ({ page }) => {
    await heldPress(page, () => page.evaluate(() => window.efsVote.dropCounts()));
    await expect(said(page, CANT)).toBeVisible();
    await noReviewNoSend(page);
    expect((await calls(page)).plan).toBe(1);
  });

  test("another deployment's SDK, the poll not read again: a press is not stamped with it; refreshed, a press opens one review", async ({
    page,
  }) => {
    await open(page);
    await ready(page);
    await page.evaluate(() => window.efsVote.switchDeployment());
    await page.evaluate(() => window.efsVote.updateComplete());
    await press(voteOn(page, 0));
    await expect(said(page, REFRESH)).toBeVisible();
    await noReviewNoSend(page);
    expect((await calls(page)).plan).toBe(0);
    // Refresh reads the poll through the SDK in hand: its buttons are for that deployment.
    await press(page.locator('wa-button.efs-poll-refresh'));
    await expect.poll(async () => (await calls(page)).open).toBe(2);
    await ready(page);
    await press(voteOn(page, 0));
    await expect(review(page)).toHaveCount(1);
    expect(await calls(page)).toMatchObject({ plan: 1, send: 0 });
  });

  test("the account's vote changes in another tab while it is prepared, the poll not read again: refresh to vote (a press again would meet the same), then one review", async ({
    page,
  }) => {
    await heldPress(page, () => setWorld(page, { vote: 1 }));
    await expect(said(page, REFRESH)).toBeVisible();
    await noReviewNoSend(page);
    await press(page.locator('wa-button.efs-poll-refresh'));
    await expect(page.locator('wa-button.efs-poll-vote')).toHaveCount(1);
    await ready(page);
    await press(voteOn(page, 0));
    await expect(review(page)).toHaveCount(1);
    await expect(review(page)).toContainText(/Change your vote from .?Dusk.? to .?Dawn.?\./);
  });

  test('a wallet connected but not usable here, with no network to name: said, never "press again"', async ({
    page,
  }) => {
    await open(page);
    await ready(page);
    await page.evaluate(() =>
      window.efsVote.pressRightAfter('wa-button.efs-poll-vote', () => {
        window.efsVote.setAvailability('WRONG_CHAIN');
        window.efsVote.unnamedNetwork();
      }),
    );
    await expect(said(page, CANT)).toBeVisible();
    await expect(said(page, PRESS_AGAIN)).toHaveCount(0);
    expect(await page.evaluate(() => window.efsVote.walletAsks())).toBe(0);
    await noReviewNoSend(page);
  });

  test("a vote, the gate's label unreadable in the read that lands: said (a press again would be refused after its plan)", async ({
    page,
  }) => {
    await open(page);
    await ready(page);
    await setWorld(page, { gate: 'UNKNOWN' });
    await page.evaluate(() => window.efsVote.pressOnNextRead('wa-button.efs-poll-vote'));
    await expect(said(page, /gate lets your account vote couldn't be read/)).toBeVisible();
    await noReviewNoSend(page);
    expect((await calls(page)).plan).toBe(0);
  });

  test("the send's last check finds the gate unreadable: said; a vote pressed on what it shows says the same, never a refresh", async ({
    page,
  }) => {
    await open(page);
    await ready(page);
    await press(voteOn(page, 0));
    await expect(review(page)).toHaveCount(1);
    await setWorld(page, { gate: 'UNKNOWN' });
    await press(review(page).locator('wa-button.efs-poll-send'));
    await expect(review(page)).toHaveCount(0);
    const GATE_UNREAD = /gate lets your account vote couldn't be read/;
    await expect(said(page, GATE_UNREAD)).toBeVisible();
    await press(voteOn(page, 0));
    await expect(said(page, GATE_UNREAD)).toBeVisible();
    await expect(said(page, REFRESH)).toHaveCount(0);
    await noReviewNoSend(page);
  });

  test("the send's last check read through another deployment, the first back before it lands: a press on what it shows asks for a refresh", async ({
    page,
  }) => {
    await open(page);
    await ready(page);
    // The review, for the first deployment.
    await press(voteOn(page, 0));
    await expect(review(page)).toHaveCount(1);
    // The send's last check takes the second deployment's SDK; its read is held.
    await page.evaluate(() => window.efsVote.switchDeployment());
    await page.evaluate(() => window.efsVote.holdOpen());
    const opens = (await calls(page)).open;
    // The account's vote changed meanwhile: the check refuses, and shows what it read.
    await setWorld(page, { vote: 1 });
    await press(review(page).locator('wa-button.efs-poll-send'));
    await expect.poll(async () => (await calls(page)).open).toBe(opens + 1);
    // The first deployment is back before that read lands.
    await page.evaluate(() => window.efsVote.restoreDeployment());
    await page.evaluate(() => window.efsVote.updateComplete());
    await page.evaluate(() => window.efsVote.releaseOpen());
    await expect(said(page, REFRESH)).toBeVisible();
    await expect(page.locator('wa-button.efs-poll-vote')).toHaveCount(1);
    // That read was the second deployment's: a press on it is never taken as the first's.
    await press(voteOn(page, 0));
    await expect(said(page, REFRESH)).toBeVisible();
    await noReviewNoSend(page);
    expect((await calls(page)).plan).toBe(1);
  });

  test("Take back, the gate's label unreadable in the read that lands: press again (the Take back drawn now works), then one review", async ({
    page,
  }) => {
    await open(page);
    await setWorld(page, { vote: 0 });
    await page.evaluate(() => window.efsVote.readAgain());
    await ready(page, { voted: true });
    await setWorld(page, { gate: 'UNKNOWN' });
    await page.evaluate(() => window.efsVote.pressOnNextRead('wa-button.efs-poll-retract'));
    await expect(said(page, PRESS_AGAIN)).toBeVisible();
    await noReviewNoSend(page);
    await press(retract(page));
    await expect(review(page)).toHaveCount(1);
    expect(await calls(page)).toMatchObject({ retract: 1, send: 0 });
  });
});

test.describe('from the keyboard', () => {
  for (const key of ['Enter', 'Space'] as const) {
    test(`${key} on Vote, after a read of the same ballot replaced the poll: one review`, async ({
      page,
    }) => {
      await open(page);
      await ready(page);
      await page.evaluate(() => window.efsVote.readAgain());
      await expect.poll(async () => (await calls(page)).open).toBe(2);
      await ready(page);
      await voteOn(page, 0).focus();
      await page.keyboard.press(key);
      await expect(review(page)).toHaveCount(1);
      expect(await calls(page)).toMatchObject({ plan: 1, send: 0 });
      expect(await page.evaluate(() => window.efsVote.plannedFrom())).toEqual([true]);
    });
  }

  test("Enter on Take back, the account's vote changed while preparing: said, no review", async ({
    page,
  }) => {
    await open(page);
    await setWorld(page, { vote: 0 });
    await page.evaluate(() => window.efsVote.readAgain());
    await ready(page, { voted: true });
    await page.evaluate(() => window.efsVote.hold());
    await retract(page).focus();
    await page.keyboard.press('Enter');
    await setWorld(page, { vote: 1 });
    await page.evaluate(() => window.efsVote.readFull());
    await expect.poll(async () => (await calls(page)).open).toBe(3);
    await page.evaluate(() => window.efsVote.release());
    await expect(said(page, PRESS_AGAIN)).toBeVisible();
    await noReviewNoSend(page);
  });
});
