// Swarm as a carrier (docs/design/swarm.md): uploading a file to a Bee the person names, reading it
// back before the EFS record is offered, reading a bzz:// file through Swarm gateways, and the
// failure cases. The Bee is the SDK's own mock (mockBee, @efs/sdk/testing), answered from a route
// on a loopback origin: nothing is ever uploaded to a real Swarm gateway (PM, 2026-12-01), and the
// public gateways' hosts are routed to the mock too, or refused.

import { createHash } from 'node:crypto';
import { AxeBuilder } from '@axe-core/playwright';
import { mockBee } from '@efs/sdk/testing';
import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, testChain } from './chain.ts';
import { expect, preview, sendRequests } from './edit-support.ts';
import { dialog, entries, openRoot, row, send, withDocs } from './folder-support.ts';
import { press } from './press.ts';
import {
  booted,
  dialogsAtRest,
  openSettings,
  serveConfig,
  serveDeployment,
  showDetails,
  TEST_CONFIG,
} from './support.ts';

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

/** The person's own Bee, as they'd type it: plain http on this computer. */
const BEE = 'http://127.0.0.1:1633';
const BATCH = 'b4'.repeat(32);
const TALK = 'A paper kite crosses a blue sky.\n';
/** The Swarm Foundation's trial upload service, as a person might paste it. */
const TRIAL = 'https://api.gateway.ethswarm.org';

/**
 * The SDK's mock Bee behind every Swarm host the page could reach: the person's Bee and, so that
 * pressing "Use public gateways" reaches no real gateway, Swarm's public read hosts. The
 * Foundation's upload host is refused outright: never uploaded to from a test.
 */
async function routeBee(page: Page) {
  const bee = mockBee({ origin: BEE });
  bee.stamps.set(BATCH, { usable: true, batchTTL: 30 * 86_400 + 600 });
  const asked: string[] = [];
  await page.route(/^(http:\/\/127\.0\.0\.1:1633|https:\/\/bzz\.limo)\//, async (route) => {
    const request = route.request();
    asked.push(`${request.method()} ${new URL(request.url()).host}`);
    const body = request.postDataBuffer();
    const res = await bee.handle({
      method: request.method(),
      url: new URL(request.url()).pathname + new URL(request.url()).search,
      headers: request.headers(),
      body: body ? new Uint8Array(body) : null,
    });
    await route.fulfill({ status: res.status, headers: res.headers, body: Buffer.from(res.body) });
  });
  await page.route(/^https:\/\/api\.gateway\.ethswarm\.org\//, (route) => {
    // Counted like any other request, so "nothing is asked" covers the trial service too.
    asked.push(`${route.request().method()} ${new URL(route.request().url()).host}`);
    return route.abort();
  });
  return { bee, asked };
}

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const axe = async (page: Page) => {
  await dialogsAtRest(page);
  return (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations.map(
    (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`,
  );
};

/** What overflows sideways in the folder dialog (its panel, footer, regions and buttons), if anything. */
const overflow = (page: Page) =>
  page.locator('efs-files-listing wa-dialog.efs-folder-save').evaluate((d) => {
    const parts = ['dialog', 'body', 'footer'].map((p) =>
      d.shadowRoot?.querySelector<HTMLElement>(`[part~="${p}"]`),
    );
    const all = [
      document.documentElement,
      ...parts,
      ...d.querySelectorAll<HTMLElement>('.efs-swarm, .efs-link, wa-button'),
    ];
    return all.flatMap((e) =>
      e && e.scrollWidth - e.clientWidth > 1
        ? [e.className || e.getAttribute('part') || e.tagName]
        : [],
    );
  });

/** The upload dialog's "store it elsewhere" step for a small text file at the root. */
async function linkStep(page: Page, name: string, text: string) {
  await entries(page)
    .locator('input.efs-upload-input')
    .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  await press(dialog(page).locator('wa-button.efs-link-offer'));
  await expect(dialog(page).locator('.efs-link-fingerprint')).toContainText(/0x[0-9a-f]{64}/);
}

test('Upload to Swarm: public said first; nothing asked until pressed; your Bee saved to Settings before the first request; read back before the record; the address and fingerprint kept together; one send; it then opens verified from Swarm', async ({
  page,
}) => {
  const chain = await testChain(
    'client-swarm-upload',
    'anvil #6 uploads kite.txt to its own (mock) Bee with a postage batch, reads it back through that Bee, links it at the realm root, and opens it from Swarm.',
  );
  try {
    const { bee, asked } = await routeBee(page);
    await openRoot(page, chain);
    await linkStep(page, 'kite.txt', TALK);
    await press(dialog(page).locator('wa-button.efs-swarm-start'));
    const swarm = dialog(page).locator('.efs-swarm');
    await expect(dialog(page).locator('.efs-swarm-heading')).toBeFocused();
    // Before anything is sent: it's public, nothing is filled in, and the trial isn't chosen.
    await expect(swarm.locator('.efs-swarm-public')).toContainText(
      "Anyone with the address can read this file, and an upload can't be called back",
    );
    await expect(swarm.locator('wa-input.efs-swarm-endpoint input')).toHaveValue('');
    await expect(swarm.locator('wa-radio-group.efs-swarm-target')).toHaveJSProperty('value', 'own');
    await expect(swarm.locator('.efs-swarm-readers')).toContainText('You have no Swarm gateway');
    // Upload with no node: said at the field, focus on it, nothing asked of anyone.
    await press(dialog(page).locator('wa-button.efs-swarm-upload'));
    await expect(swarm.locator('wa-input.efs-swarm-endpoint')).toHaveAttribute(
      'hint',
      "Enter your Bee node's URL, or choose the free trial service.",
    );
    await expect(swarm.locator('wa-input.efs-swarm-endpoint')).toBeFocused();
    await swarm.locator('wa-input.efs-swarm-endpoint input').fill(BEE);
    await swarm.locator('wa-input.efs-swarm-batch input').fill(BATCH);
    await swarm.locator('wa-input.efs-swarm-batch input').blur();
    // A Bee on this computer can estimate how long it's kept, but only when asked to.
    await expect(swarm.locator('.efs-swarm-kept')).toContainText("Check how long it's kept");
    expect(asked).toEqual([]);
    await press(swarm.locator('wa-button.efs-swarm-ask-kept'));
    await expect(swarm.locator('.efs-swarm-kept')).toContainText(
      /About\W+30\W+days at today's price/,
    );
    expect(asked).toEqual(['GET 127.0.0.1:1633']);
    expect(await axe(page), 'the Swarm step').toEqual([]);
    chain.step(
      "Upload to Swarm: public said first; no node, said at the field; your Bee's estimate when asked",
    );

    await press(dialog(page).locator('wa-button.efs-swarm-upload'));
    // Uploaded, but not "stored": with no Swarm gateway yet, it can't be read back.
    const unverified = dialog(page).locator('.efs-swarm-unverified');
    await expect(unverified).toContainText(
      /Uploaded to\W+127\.0\.0\.1:1633\W+but you have no Swarm gateway/,
    );
    await expect(dialog(page).locator('.efs-swarm-message')).toBeFocused();
    // Saved to Settings first: every request goes to a node Settings shows.
    await expect(unverified).toContainText('Saved to Settings → Swarm uploads.');
    await expect(unverified).toContainText(
      /127\.0\.0\.1:1633\W+has the file now\. Closing doesn't remove it\./,
    );
    expect(bee.uploads).toHaveLength(1);
    expect(bee.uploads[0]?.batchId).toBe(BATCH);
    // No way past it: only reading it back, through a gateway the person adds (and is told so).
    await expect(dialog(page).locator('wa-button.efs-link-unchecked')).toHaveCount(0);
    await expect(unverified).toContainText(/see your IP address and which Swarm files you read/);
    await press(unverified.locator('wa-button.efs-swarm-read-endpoint'));
    const verified = dialog(page).locator('.efs-swarm-verified');
    await expect(verified).toContainText('Uploaded and read back: it matches this file.', {
      timeout: 20_000,
    });
    await expect(dialog(page).locator('.efs-swarm-message')).toBeFocused();
    await expect(verified).toContainText('Checked only through the same server it was uploaded to');
    // The address and the fingerprint together, to keep (the SDK's address, never built here).
    const keep = verified.locator('.efs-swarm-keep textarea');
    await expect(keep.nth(0)).toHaveValue(`bzz://${bee.uploads[0]?.reference}/`);
    await expect(keep.nth(1)).toHaveValue(/^0x[0-9a-f]{64}$/);
    expect(await axe(page), 'verified').toEqual([]);
    chain.step('Uploaded; read back through the Bee, now a Swarm gateway: verified, address kept');

    await press(dialog(page).locator('wa-button.efs-swarm-review'));
    await expect(dialog(page).locator('.efs-link-where')).toHaveText(
      `bzz://${bee.uploads[0]?.reference}/`,
    );
    await expect(dialog(page).locator('.efs-link-checked')).toContainText(
      'Checked only through the same server',
    );
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'kite.txt')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Review: links kite.txt at bzz://…, checked through the same server; one send');

    await press(row(page, 'kite.txt').locator('a.efs-entry-open'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(TALK, { timeout: 20_000 });
    await showDetails(page);
    await expect(preview(page).locator('.efs-preview-locations')).toContainText(
      `bzz://${bee.uploads[0]?.reference}/`,
    );
    await chain.idle(500);
    chain.step(
      'Open kite.txt: read from Swarm through your gateway and verified; published at bzz://…',
    );
    // Settings shows where uploads go (with the batch), and names the trial service, unchosen.
    await openSettings(page);
    const setting = page.locator('efs-swarm-upload-setting');
    await expect(setting).toContainText(/Uploads go to\W+http:\/\/127\.0\.0\.1:1633/);
    await expect(setting.locator('wa-input.efs-swarm-node-batch input')).toHaveValue(BATCH);
    await expect(setting.locator('.efs-swarm-trial-setting')).toContainText(
      'api.gateway.ethswarm.org',
    );
    expect(asked.filter((a) => a.includes('ethswarm'))).toEqual([]);
  } finally {
    await chain.finish();
  }
});

test("Upload to Swarm, when it goes wrong (at 320 px): your Bee from Settings; the trial service named with what's sent, never preselected; a refused upload says why; other bytes read back are never linked, with no way past it", async ({
  page,
}) => {
  const chain = await testChain(
    'client-swarm-failures',
    'anvil #6 saves its (mock) Bee in Settings, then tries to upload to it: refused (no usable batch), then accepted but read back as other bytes. Nothing is linked.',
  );
  try {
    const { bee, asked } = await routeBee(page);
    await openRoot(page, chain);
    // The person's own Bee, saved in Settings → Swarm uploads; the trial service only named there.
    await openSettings(page);
    const setting = page.locator('efs-swarm-upload-setting');
    await expect(setting.locator('.efs-swarm-trial-setting')).toContainText(
      'api.gateway.ethswarm.org',
    );
    await setting.locator('wa-input.efs-swarm-node-url input').fill(`${BEE}/?token=1`);
    await press(setting.locator('wa-button.efs-swarm-node-save'));
    await expect(setting.locator('.efs-field-error')).toContainText('with nothing after a ? or #');
    // The trial service is never saved as your node: it's chosen in the dialog each time.
    await setting.locator('wa-input.efs-swarm-node-url input').fill(TRIAL);
    await press(setting.locator('wa-button.efs-swarm-node-save'));
    await expect(setting.locator('.efs-field-error')).toContainText("It isn't saved here");
    await expect(setting).toContainText('None set.');
    await setting.locator('wa-input.efs-swarm-node-url input').fill(BEE);
    await press(setting.locator('wa-button.efs-swarm-node-save'));
    await expect(setting).toContainText(/Uploads go to\W+http:\/\/127\.0\.0\.1:1633/);
    await page.keyboard.press('Escape');
    await expect(page.locator('wa-drawer.efs-settings')).not.toHaveAttribute('open');

    // The rest at 320 px, the panes as tabs (Files fronted): nothing in the dialog may scroll
    // sideways (WCAG 1.4.10).
    await page.setViewportSize({ width: 320, height: 640 });
    await press(page.getByRole('tab', { name: 'Data' }));
    await expect(page.getByRole('tab', { name: 'Data' })).toHaveAttribute('aria-selected', 'true');
    await linkStep(page, 'note.txt', 'note\n');
    await press(dialog(page).locator('wa-button.efs-swarm-start'));
    const swarm = dialog(page).locator('.efs-swarm');
    // Prefilled from Settings; the trial service a choice, never preselected.
    await expect(swarm.locator('wa-input.efs-swarm-endpoint input')).toHaveValue(`${BEE}/`);
    await expect(swarm.locator('wa-radio-group.efs-swarm-target')).toHaveJSProperty('value', 'own');
    // The trial: who runs it, what's sent and what they see, before anything goes out; no batch.
    await press(swarm.locator('wa-radio.efs-swarm-trial'));
    await expect(swarm.locator('.efs-swarm-trial-note')).toContainText(
      /The file's bytes go to\W+api\.gateway\.ethswarm\.org\W+run by the Swarm Foundation/,
    );
    await expect(swarm.locator('wa-input.efs-swarm-batch')).toHaveCount(0);
    await expect(swarm.locator('.efs-swarm-kept')).toContainText('the Swarm Foundation decides');
    expect(await axe(page), 'the trial choice').toEqual([]);
    expect(await overflow(page), 'the trial choice at 320 px').toEqual([]);
    await press(swarm.locator('wa-radio.efs-swarm-own'));
    await expect(swarm.locator('wa-input.efs-swarm-endpoint input')).toHaveValue(`${BEE}/`);
    // Typed as your own node, the trial's address is refused at the field; nothing is asked.
    const endpoint = swarm.locator('wa-input.efs-swarm-endpoint');
    await endpoint.locator('input').fill(TRIAL);
    await press(dialog(page).locator('wa-button.efs-swarm-upload'));
    await expect(endpoint).toHaveAttribute('hint', /free trial service: choose it above instead/);
    await expect(endpoint).toBeFocused();
    await endpoint.locator('input').fill(`${BEE}/`);
    expect(asked).toEqual([]);

    bee.mode = 'refuse-upload';
    await press(dialog(page).locator('wa-button.efs-swarm-upload'));
    const problem = swarm.locator('.efs-swarm-problem');
    await expect(problem).toContainText(
      /127\.0\.0\.1:1633\W+refused the upload\. Check the postage batch.*\(HTTP 402\)/,
    );
    await expect(problem).toBeFocused();
    // Already in Settings: nothing saved again.
    await expect(swarm.locator('.efs-swarm-note')).toHaveCount(0);
    expect(await overflow(page), 'a refused upload at 320 px').toEqual([]);
    chain.step(
      'Your Bee from Settings; the trial named, never chosen; a refused upload (402) said',
    );

    // Accepted, but the gateway reads back other bytes: refused before any record, no bypass.
    bee.mode = 'wrong-bytes';
    await press(dialog(page).locator('wa-button.efs-swarm-upload'));
    const unverified = dialog(page).locator('.efs-swarm-unverified');
    await expect(unverified).toContainText('you have no Swarm gateway');
    await press(unverified.locator('wa-button.efs-swarm-read-endpoint'));
    await expect(unverified).toContainText(
      /took the upload, but what was read back is different from this file, so it won't be linked/,
      { timeout: 20_000 },
    );
    await expect(dialog(page).locator('wa-button.efs-link-unchecked')).toHaveCount(0);
    await expect(dialog(page).locator('wa-button.efs-swarm-review')).toHaveCount(0);
    await expect(dialog(page).locator('wa-button.efs-swarm-check-again')).toHaveCount(0);
    await expect(dialog(page).locator('wa-button.efs-swarm-back')).toHaveText('Upload again');
    expect(await axe(page), 'other bytes read back').toEqual([]);
    expect(await overflow(page), 'other bytes read back at 320 px').toEqual([]);
    await press(dialog(page).locator('wa-button.efs-swarm-close'));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'note.txt')).toHaveCount(0);
    expect(sendRequests(chain)).toHaveLength(0);
    expect(asked.filter((a) => a.includes('ethswarm'))).toEqual([]);
    await chain.idle(500);
    chain.step('Other bytes read back: never linked, no way past it, nothing sent');
  } finally {
    await chain.finish();
  }
});

test('Upload to Swarm into a subfolder: linked in that folder, not the one above; read back through the Bee added as a gateway on the way', async ({
  page,
}) => {
  const chain = await testChain(
    'client-swarm-subfolder',
    'anvil #6 opens docs/ (made by anvil #0), uploads sky.txt to its own (mock) Bee, adds that Bee as a Swarm gateway to read it back, and links it in docs/.',
  );
  try {
    await withDocs(chain);
    const { bee } = await routeBee(page);
    await openRoot(page, chain);
    await press(row(page, 'docs').locator('button.efs-entry-open'));
    // docs/ is empty (the seed's files sit at the root): its crumb, then its own listing read.
    await expect(page.locator('efs-files-view wa-breadcrumb-item').last()).toContainText('docs');
    await expect(entries(page)).toContainText('This folder is empty.');
    await linkStep(page, 'sky.txt', TALK);
    await press(dialog(page).locator('wa-button.efs-swarm-start'));
    const swarm = dialog(page).locator('.efs-swarm');
    await swarm.locator('wa-input.efs-swarm-endpoint input').fill(BEE);
    await press(dialog(page).locator('wa-button.efs-swarm-upload'));
    const unverified = dialog(page).locator('.efs-swarm-unverified');
    await expect(unverified).toContainText('Saved to Settings → Swarm uploads.');
    await press(unverified.locator('wa-button.efs-swarm-read-endpoint'));
    await expect(dialog(page).locator('.efs-swarm-verified')).toContainText(
      'Uploaded and read back: it matches this file.',
      { timeout: 20_000 },
    );
    chain.step('docs/: sky.txt uploaded to your Bee, read back through it as a gateway');

    await press(dialog(page).locator('wa-button.efs-swarm-review'));
    await expect(dialog(page).locator('.efs-link-where')).toHaveText(
      `bzz://${bee.uploads[0]?.reference}/`,
    );
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'sky.txt')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Review: links sky.txt in docs/ at bzz://…; one send');

    await press(page.locator('efs-files-view wa-breadcrumb-item').first());
    await expect(row(page, 'docs')).toBeVisible();
    // The seed's files sit at the root (efs-fixture-seed/6); sky.txt went only into docs/.
    await expect(row(page, 'readme.txt')).toBeVisible();
    await expect(row(page, 'sky.txt')).toHaveCount(0);
    await press(row(page, 'docs').locator('button.efs-entry-open'));
    await press(row(page, 'sky.txt').locator('a.efs-entry-open'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(TALK, { timeout: 20_000 });
    await chain.idle(500);
    chain.step('The root has no sky.txt; docs/sky.txt opens verified from Swarm');
  } finally {
    await chain.finish();
  }
});

/** Links each file from Node as anvil `index`, without the read-back (a record made elsewhere). */
async function linkedAs(
  chain: Awaited<ReturnType<typeof testChain>>,
  index: number,
  files: readonly (readonly [string, string, Uint8Array])[],
) {
  await chain.actAs?.(index, async ({ files: planners, root, lens, writer, efs, save }) => {
    const sha256 = (b: Uint8Array) =>
      `0x${createHash('sha256').update(b).digest('hex')}` as `0x${string}`;
    for (const [name, locator, bytes] of files) {
      await save(
        await planners.planCreateFile(efs, writer, {
          folder: root,
          name,
          content: {
            kind: 'external',
            length: BigInt(bytes.byteLength),
            sha256: sha256(bytes),
            locator,
            verify: false,
          },
          mediaType: 'text/plain',
          lens,
        }),
      );
    }
  });
}

test("a bzz:// file with no Swarm gateway: the Preview names Swarm's public gateways, saves them only when pressed, then reads and verifies it", async ({
  page,
}) => {
  const chain = await testChain(
    'client-swarm-read',
    'anvil #6 links read.txt at a bzz:// address its (mock) Bee serves, without checking (Node side).',
  );
  try {
    const { bee, asked } = await routeBee(page);
    const bytes = new TextEncoder().encode(TALK);
    // The mock Bee holds read.txt's bytes; the record names the address its upload answered.
    const up = await bee.handle({
      method: 'POST',
      url: '/bzz?name=read.txt',
      headers: { 'content-type': 'text/plain' },
      body: bytes,
    });
    const { reference } = JSON.parse(new TextDecoder().decode(up.body)) as { reference: string };
    await linkedAs(chain, 6, [['read.txt', `bzz://${reference}/`, bytes]]);
    chain.step('#6 links read.txt at bzz://…');
    await openRoot(page, chain);
    await press(row(page, 'read.txt').locator('a.efs-entry-open'));
    const offer = preview(page).locator('.efs-gateway-offer');
    await expect(offer).toContainText('This file is stored on Swarm');
    await expect(offer.locator('.efs-gateway-note')).toContainText(
      /Swarm Foundation, bzz\.limo\W+see your IP address and which file you read/,
    );
    // Named, never on by itself: nothing was asked of any Swarm gateway.
    expect(asked).toEqual([]);
    await press(offer.locator('wa-button.efs-gateway-public'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(TALK, { timeout: 20_000 });
    expect(asked).toContain('GET bzz.limo');
    await showDetails(page);
    await expect(preview(page).locator('.efs-preview-locations')).toContainText(
      `bzz://${reference}/`,
    );
    await chain.idle(500);
    chain.step(
      'read.txt: stored on Swarm, no gateway: offered, then read through bzz.limo, verified',
    );
  } finally {
    await chain.finish();
  }
});

test("your own Bee as a Swarm gateway never lets a record's own address reach your network: an https:// location on a private host is never fetched, even with publishers' addresses allowed", async ({
  page,
}) => {
  const chain = await testChain(
    'client-swarm-private-host',
    "anvil #0 links lan.txt at an https:// address on a private host (Node side); the reader has a Bee on this computer as a Swarm gateway and allows publishers' own addresses.",
  );
  try {
    await routeBee(page);
    const lan: string[] = [];
    await page.route(/^https?:\/\/10\.0\.0\.7\//, (route) => {
      lan.push(route.request().url());
      return route.abort();
    });
    // By anvil #0 (the default view): listed for a reader with no wallet.
    await linkedAs(chain, 0, [
      ['lan.txt', 'https://10.0.0.7/lan.txt', new TextEncoder().encode(TALK)],
    ]);
    chain.step('#0 links lan.txt at https://10.0.0.7/…');
    // The person's own Bee, on this computer, is one of their Swarm gateways (trusted config).
    await chain.attach(page);
    await serveConfig(page, {
      ...TEST_CONFIG,
      networks: TEST_CONFIG.networks.map((n) => ({
        ...n,
        swarmGateways: [{ url: `${BEE}/`, enabled: true }],
      })),
    });
    await serveDeployment(page, chain.deployment);
    await page.goto('./#/');
    await booted(page);
    // And they allow publishers' own web addresses: a public host could now be fetched, but not this.
    await openSettings(page);
    await press(page.locator('wa-switch.efs-publisher-locations'));
    await expect(page.locator('wa-switch.efs-publisher-locations')).toHaveAttribute('checked', '');
    await page.keyboard.press('Escape');
    await expect(page.locator('wa-drawer.efs-settings')).not.toHaveAttribute('open');
    await press(row(page, 'lan.txt').locator('a.efs-entry-open'));
    await showDetails(page);
    await expect(preview(page).locator('.efs-preview-result .efs-outcome-code')).toHaveText(
      'POLICY_BLOCKED',
      { timeout: 20_000 },
    );
    await expect(preview(page).locator('.efs-preview-text')).toHaveCount(0);
    await chain.idle(500);
    expect(lan).toEqual([]);
    chain.step(
      'lan.txt at https://10.0.0.7/…: POLICY_BLOCKED, never fetched, whatever gateways are set',
    );
  } finally {
    await chain.finish();
  }
});

test("a pasted address is read back before it's linked: a web address from that site alone, a private one never fetched, a bzz:// one once public Swarm gateways are added; past the check only where it couldn't run", async ({
  page,
}) => {
  const chain = await testChain(
    'client-swarm-paste',
    'anvil #6 links web.txt at an https:// address (read back from that site); paste.txt at a private https:// address is refused at the address step, then linked at a bzz:// address its (mock) Bee serves, after adding public Swarm gateways.',
  );
  try {
    const { bee, asked } = await routeBee(page);
    const site: string[] = [];
    await page.route(/^https:\/\/files\.example\.org\//, (route) => {
      site.push(route.request().url());
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/plain', 'access-control-allow-origin': '*' },
        body: TALK,
      });
    });
    const lan: string[] = [];
    await page.route(/^https?:\/\/192\.168\.1\.5\//, (route) => {
      lan.push(route.request().url());
      return route.abort();
    });
    await openRoot(page, chain);

    // A web address: read once from that site (and only it), then linked.
    await linkStep(page, 'web.txt', TALK);
    const locator = dialog(page).locator('wa-input.efs-link-locator input');
    await locator.fill('https://files.example.org/web.txt');
    await expect(dialog(page).locator('.efs-link-readers')).toContainText('files.example.org');
    await press(dialog(page).locator('wa-button.efs-link-review'));
    await expect(dialog(page).locator('.efs-link-checked')).toContainText(
      /Read back through\W+files\.example\.org\W+it matches this file\./,
      { timeout: 20_000 },
    );
    expect(site).toEqual(['https://files.example.org/web.txt']);
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'web.txt')).toBeVisible();
    chain.step('web.txt at https://files.example.org/…: read from that site, matches; one send');

    // A private web address: refused at the address step (the SDK's isPrivateHost, on the host
    // as fetch parses it), so there's no Review and nothing is fetched.
    await linkStep(page, 'paste.txt', TALK);
    const rule = dialog(page).locator('.efs-link-rule');
    const review = dialog(page).locator('wa-button.efs-link-review');
    await locator.fill('https://192.168.1.5/lan.txt');
    await expect(rule).toContainText('on a private or local network');
    await expect(review).toHaveAttribute('disabled');
    await locator.fill('https://127.1/lan.txt');
    await expect(rule).toContainText('on a private or local network');
    await expect(review).toHaveAttribute('disabled');
    await locator.press('Enter');
    await expect(dialog(page).locator('.efs-link-fingerprint')).toBeVisible();
    // No plan was made (the dialog's own count for this opening), so nothing reached the planner.
    await expect(page.locator('efs-files-listing efs-files-folder-save')).toHaveAttribute(
      'data-plans',
      '0',
    );
    expect(lan).toEqual([]);
    chain.step(
      'paste.txt at https://192.168.1.5/… and https://127.1/…: refused at the address step',
    );

    // A bzz:// address with no Swarm gateway: nothing read yet; the review offers public
    // gateways (named) or linking it without the check.
    const up = await bee.handle({
      method: 'POST',
      url: '/bzz?name=paste.txt',
      headers: { 'content-type': 'text/plain' },
      body: new TextEncoder().encode(TALK),
    });
    const { reference } = JSON.parse(new TextDecoder().decode(up.body)) as { reference: string };
    await locator.fill(`bzz://${reference}/`);
    await expect(dialog(page).locator('.efs-link-readers')).toContainText(
      'The next step offers public gateways',
    );
    await press(review);
    const check = dialog(page).locator('.efs-link-unverified');
    await expect(check).toContainText("You have no Swarm gateway, so this app can't read it back");
    await expect(check.locator('wa-button.efs-link-unchecked')).toBeVisible();
    expect(asked).toEqual([]);
    await press(check.locator('wa-button.efs-gateway-public'));
    await expect(dialog(page).locator('.efs-link-checked')).toContainText(
      /Read back through\W+Swarm Foundation, bzz\.limo\W+it matches this file\./,
      { timeout: 20_000 },
    );
    expect(asked).toContain('GET bzz.limo');
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'paste.txt')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(2);
    expect(lan).toEqual([]);
    await chain.idle(500);
    chain.step('paste.txt at bzz://…: public gateways added when pressed, read back, linked');
  } finally {
    await chain.finish();
  }
});
