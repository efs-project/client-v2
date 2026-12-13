// "Other locations" in the Preview (v1 parity F2): where else a file's bytes are stored (the
// SDK's otherLocations, the digest list of its sha256), read only when the section is opened.
//
// The seeded readme.txt (by the fixture author, anvil #0, the default Lens) has none at first.
// Then, from Node: #0 publishes an https mirror of its bytes; #2 (outside the Lens) publishes an
// ipfs:// copy and an https one, and withdraws the ipfs:// one. After a reload the list shows the
// author's mirror first, then #2's ipfs:// copy marked public and withdrawn (a stranger's https
// location is never listed), with a note for each mark.

import { AxeBuilder } from '@axe-core/playwright';
import { type Page, test } from '@playwright/test';
import { type ActAs, testChain } from './chain.ts';
import { expect, preview, SEEDED, save, sendRequests, start } from './edit-support.ts';
import { openRoot, row } from './folder-support.ts';
import { press } from './press.ts';
import { booted, dialogsAtRest, showDetails } from './support.ts';

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const section = (page: Page) => preview(page).locator('efs-files-file-locations');
const rows = (page: Page) => section(page).locator('li.efs-location');
const settled = (page: Page) =>
  expect(page.locator('efs-files-file-locations[data-reading]')).toHaveCount(0);

/** The seeded bytes ("Meeting at 10:00.\n") as a CIDv1 raw: a well-formed ipfs:// locator. */
/** Whether anything in `selector` runs past the right edge at the current width (no sideways scroll). */
const sideways = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const scroll = Math.max(0, document.documentElement.scrollWidth - innerWidth);
    const past = [...document.querySelectorAll(`${sel} *`)]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.right > innerWidth + 0.5;
      })
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}.${el.className}`);
    return { scroll, past };
  }, selector);

const IPFS = 'ipfs://bafkreiaopnwjnxkmkwwnoiyxupo5xk43vaowd5e6pbgof4eao3yaftdn6y';
const MIRROR = 'https://mirror.example/readme.txt';
const STRANGER_HTTPS = 'https://other.example/readme.txt';

test("Other locations: none at first; then the author's mirror, and a stranger's withdrawn ipfs:// copy marked as such", async ({
  page,
}) => {
  const chain = await testChain(
    'client-other-locations',
    "A guest opens readme.txt; Other locations reads nothing until opened, then lists none. From Node: #0 (the author) publishes an https mirror of its bytes; #2 publishes an ipfs:// copy and an https one, then withdraws the ipfs:// one. After a reload: the author's mirror, then #2's ipfs:// copy marked public and withdrawn; #2's https location isn't listed.",
  );
  try {
    await start(page, chain);
    await showDetails(page);
    await expect(section(page).locator('[slot="summary"]')).toHaveText('Other locations');
    await expect(section(page).locator('.efs-file-locations-body')).toBeEmpty();
    chain.step('Open readme.txt as a guest: Other locations is closed and has read nothing');

    await press(section(page).locator('[slot="summary"]'));
    await settled(page);
    await expect(section(page).locator('.efs-locations-coverage')).toHaveText(
      'No other locations are listed for these bytes.',
    );
    await expect(rows(page)).toHaveCount(0);
    chain.step('Open Other locations: none listed');

    const publish = (locator: string) => async (sdk: ActAs) => {
      const { files, efs, writer, save } = sdk;
      const opened = await files.openFile(efs, { kind: 'file', subject: chain.ids.file } as never);
      if (opened.status !== 'PRESENT') throw new Error(`openFile: ${opened.status}`);
      const review = (await save(
        await files.planAddLocation(efs, writer, {
          content: {
            kind: 'external',
            length: opened.file.size,
            sha256: opened.file.sha256,
            locator,
            verify: false,
          },
        }),
      )) as { descriptor: string };
      return review.descriptor;
    };
    await chain.actAs?.(0, async (sdk) => {
      await publish(MIRROR)(sdk);
    });
    await chain.actAs?.(2, async (sdk) => {
      const ipfs = await publish(IPFS)(sdk);
      await publish(STRANGER_HTTPS)(sdk);
      await sdk.save(
        await sdk.files.planWithdrawLocation(sdk.efs, sdk.writer, { descriptor: ipfs as never }),
      );
      return { ipfsLocation: ipfs };
    });
    chain.step(
      'Elsewhere: #0 publishes a mirror; #2 publishes ipfs:// and https copies, withdraws the ipfs:// one',
    );

    await page.reload();
    await booted(page);
    await press(section(page).locator('[slot="summary"]'));
    await settled(page);
    await expect(rows(page)).toHaveCount(2);
    // In the order a read tries them: the file's author first, a withdrawn location last.
    await expect(rows(page).nth(0).locator('.efs-entry-name')).toHaveText(MIRROR);
    await expect(rows(page).nth(0).locator('.efs-entry-meta')).toHaveText(
      /^\s*Published by\W+Satoshi Nakamoto, address 0x\S+/,
    );
    await expect(rows(page).nth(1).locator('.efs-entry-name')).toHaveText(IPFS);
    await expect(rows(page).nth(1).locator('.efs-entry-meta')).toContainText('public');
    await expect(rows(page).nth(1).locator('.efs-entry-meta')).toContainText('withdrawn');
    // A stranger's https location is never listed.
    await expect(section(page)).not.toContainText(STRANGER_HTTPS);
    await expect(section(page).locator('.efs-locations-note')).toHaveText([
      "Public locations were published by someone outside your Lens. They're read only through your own gateways.",
      'Withdrawn locations were taken back by everyone who published them. A read tries them last.',
    ]);
    // COMPLETE: no coverage line under a list that has rows.
    await expect(section(page).locator('.efs-locations-coverage')).toHaveCount(0);
    // 320 px (rule 7): long addresses, marks and notes fit with no sideways scroll.
    await page.setViewportSize({ width: 320, height: 800 });
    await expect
      .poll(() => sideways(page, 'efs-files-file-locations'))
      .toEqual({ scroll: 0, past: [] });
    chain.step(
      'Reload and open Other locations: the mirror, then the withdrawn public ipfs:// copy',
    );

    await dialogsAtRest(page);
    const axe = await new AxeBuilder({ page })
      .include('efs-files-file-locations')
      .withTags(AXE_TAGS)
      .analyze();
    expect(axe.violations).toEqual([]);
  } finally {
    await chain.finish();
  }
});

const dialog = (page: Page) =>
  page.locator('efs-files-folder-save.efs-preview-tag-dialog wa-dialog');

test('Add a location: the bytes shown, an address read back (or linked unchecked), one send; Other locations lists it once Saved', async ({
  page,
}) => {
  const chain = await testChain(
    'client-add-location',
    "Connected as anvil #6, readme.txt (by #0, at the realm root) is opened; Other locations lists none. Add a location: the revision's fingerprint, an ipfs:// address; no gateway reads it here, so it is linked without checking; the review says where, not read back, and who tries it. One send; once Saved, Other locations lists it, published by #6.",
  );
  const d = dialog(page);
  try {
    await openRoot(page, chain);
    await press(row(page, 'readme.txt').locator('a.efs-entry-open'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(SEEDED);
    await showDetails(page);
    await press(section(page).locator('[slot="summary"]'));
    await settled(page);
    await expect(section(page).locator('.efs-locations-coverage')).toHaveText(
      'No other locations are listed for these bytes.',
    );
    chain.step('Open readme.txt as #6 and its Other locations: none');

    await press(section(page).locator('wa-button.efs-location-add'));
    await expect(d).toHaveAttribute('open', '');
    await expect(d).toHaveAttribute('label', 'Add a location');
    // The fingerprint is the revision's own: nothing is read from this device.
    await expect(d.locator('.efs-link-fingerprint')).toContainText(/0x[0-9a-f]{64}/);
    await expect(d.locator('.efs-link-fingerprint')).toContainText(`${SEEDED.length} bytes`);
    await expect(d.locator('.efs-swarm-offer')).toHaveCount(0);
    await d.locator('wa-input.efs-link-locator input').fill(IPFS);
    await press(d.locator('wa-button.efs-link-review'));
    await press(d.locator('.efs-link-unverified wa-button.efs-link-unchecked'));
    await expect(d.locator('.efs-location-says')).toContainText(
      /Adds another location for the bytes of\W+readme\.txt\W*:/,
    );
    await expect(d.locator('.efs-link-where')).toHaveText(IPFS);
    await expect(d.locator('.efs-link-unchecked-note')).toBeVisible();
    await expect(d.locator('.efs-location-who')).toHaveText(
      "Readers whose Lens includes you try it in their Lens order. Anyone else uses it only if it's an ipfs://, ar:// or bzz:// address, through their own gateways.",
    );
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step(
      'Add a location: an ipfs:// address, linked unchecked; the review says where and who',
    );

    await press(d.locator('wa-button.efs-folder-send'));
    await expect(d).not.toHaveAttribute('open');
    expect(sendRequests(chain)).toHaveLength(1);
    await expect(save(page, 'confirming')).toHaveCount(1);
    await settled(page);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first().locator('.efs-entry-name')).toHaveText(IPFS);
    await expect(rows(page).first().locator('.efs-entry-meta')).toContainText(
      /Published by\W+Adam Back, address 0x/,
    );
    chain.step('Send: one send; once Saved, Other locations lists it');
  } finally {
    await chain.finish();
  }
});
