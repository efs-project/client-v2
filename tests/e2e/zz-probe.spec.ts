import { expect, test } from '@playwright/test';
import { booted, replayRpc, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

const PERSONAS = [
  '0x70997970c51812dc3a010c7d01b50e0d17dc79c8',
  '0x90f79bf6eb2c4f870365e785982e1f101e93b906',
  '0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc',
  '0x15d34aaf54267db7d7c367839aaf71a00a2c6a65',
  '0x976ea74026e726554db657fa54763abd0c3a0aa9',
];
const W = Number(process.env.PROBE_W ?? 1440);
test('probe', async ({ page }) => {
  await page.setViewportSize({ width: W, height: 900 });
  await serveConfig(page, {
    ...TEST_CONFIG,
    networks: TEST_CONFIG.networks.map((n) => ({ ...n, lensList: PERSONAS })),
  });
  await replayRpc(page, ['pin-verified']);
  await serveDeployment(page);
  await page.goto(`./${process.env.PROBE_AT ?? '#/humanode/docs/guides/'}`);
  await booted(page);
  await expect(page.locator('.efs-lens-text')).toContainText('Hal');
  await page.waitForTimeout(300);
  console.log(
    'PROBE',
    JSON.stringify(
      await page.evaluate(() => {
        const b = document.querySelector('wa-button.efs-lens-button') as HTMLElement;
        const r = (e: Element | null | undefined) => {
          const x = e?.getBoundingClientRect();
          return x && [Math.round(x.left), Math.round(x.top), Math.round(x.width), Math.round(x.height)];
        };
        const parts = ['button', 'start', 'label', 'end'].map((p) => [
          p,
          r(b.shadowRoot?.querySelector(`[part~="${p}"]`)),
        ]);
        return {
          box: r(b),
          parts,
          words: r(document.querySelector('.efs-lens-text')),
          room: (document.querySelector('.efs-lens-text') as HTMLElement).style.cssText,
          text: (document.querySelector('.efs-lens-text') as HTMLElement).innerText,
          bar: r(document.querySelector('nav.efs-pathbar')),
          row: r(document.querySelector('.efs-subheader')),
          scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      }),
    ),
  );
});
