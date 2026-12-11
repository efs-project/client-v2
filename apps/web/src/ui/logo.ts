// The EFS logo: v1's outlined Ethereum diamond and "/EFS/" (efs-project/contracts,
// packages/nextjs/public/efs-logo.png), traced as vector paths in that PNG's pixel space so it
// keeps v1's proportions. Drawn in currentColor, so each theme colours it (app.css). The drawing
// is decorative; its accessible name is the hidden word "EFS" beside it.
import { html } from 'lit';

export function efsLogo() {
  return html`<svg
      class="efs-logo"
      viewBox="8 8 336 132"
      aria-hidden="true"
      focusable="false"
    >
      <g fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">
        <path
          d="M50.5 11.5 12.3 74.3 50.5 98.5 88.7 74.3ZM12.3 74.3 50.5 58.3 88.7 74.3M12.4 83.2 50.5 136.8 88.6 83.2 50.5 105.4Z"
        ></path>
        <path d="M50.5 11.5v125.3" stroke-width="2.2"></path>
      </g>
      <path
        fill="currentColor"
        d="M133 32.5h5.5l-38 91.5H95zM148 32.5h37v5h-31.6V69h29.1v5h-29.1v32h33.1v5H148zM204 32.5h37v5h-31.6v31.9h29.1v5h-29.1V111H204zM336.2 32.5h5.4L303.5 124H298z"
      ></path>
      <path
        fill="none"
        stroke="currentColor"
        stroke-width="5.4"
        d="M289.4 37.6C285.8 35 281 34.1 273.5 34.1 262 34.1 255 41.5 255 51 255 61 263.5 66.5 273.5 72.5 284.5 79 290.5 85 290.5 94.5 290.5 104 281.5 109.3 270 109.3 261 109.3 256 107.6 252.3 105.3"
      ></path></svg
    ><span class="wa-visually-hidden" translate="no">EFS</span>`;
}
