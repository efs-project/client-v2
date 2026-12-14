// The one help affordance (James, 2026-12-14: "put explanatory text behind elegant help icons so
// users can be fully informed if they want to"). A quiet question-mark button beside a control or
// a fact; a press opens a wa-popover with the explanation, Escape or a press outside closes it and
// focus goes back to the button. Nothing shows on hover alone (WCAG 1.4.13), so no tooltip guard is
// needed: the popover opens only on a press.
//
// Accessibility: wa-button drops aria-label, so the name ("About <thing>") is visually hidden text
// inside the button; the popover sets aria-haspopup="dialog" and aria-expanded on it, and its
// content is a native dialog's, read in order by screen readers once opened. The target is at
// least 24x24 px (app.css, .efs-help).
//
// The ids must be stable across renders and unique in the document (wa-popover anchors by id):
// callers pass one built from the thing the help is about.

import { html, nothing, type TemplateResult } from 'lit';
import type { Translator } from './i18n.ts';
import { appIcon } from './icons.ts';

export type HelpPlacement = 'top' | 'bottom' | 'top-start' | 'bottom-start' | 'bottom-end';

/**
 * A help button and its popover. `about` is what the help is about, already translated (the
 * button's name is "About <about>"); `content` is the explanation (one or more <p>, or a list).
 */
export function help(
  t: Translator['t'],
  id: string,
  about: string,
  content: unknown,
  placement?: HelpPlacement,
): TemplateResult {
  return helpNamed(id, t('help.about', { thing: about }), content, placement);
}

/**
 * A help whose button is a thing on the page itself (a poll's gate mark): `face` is the button's
 * content, and carries its accessible name (visible words, or hidden text beside them).
 */
export function helpFace(
  id: string,
  face: unknown,
  content: unknown,
  placement?: HelpPlacement,
): TemplateResult {
  return html`<wa-button id=${id} size="s" appearance="plain" class="efs-help efs-help-face"
      >${face}</wa-button
    ><wa-popover for=${id} placement=${placement ?? nothing} class="efs-help-popover"
      ><div class="efs-help-body">${content}</div></wa-popover
    >`;
}

/**
 * The same help, for a caller whose button already has its whole name in the catalog (the HTML
 * file player's "About running files"): `name` is the button's accessible name as given.
 */
export function helpNamed(
  id: string,
  name: string,
  content: unknown,
  placement?: HelpPlacement,
): TemplateResult {
  return html`<wa-button id=${id} size="s" appearance="plain" class="efs-help"
      >${appIcon('circle-question')}<span class="wa-visually-hidden">${name}</span></wa-button
    ><wa-popover for=${id} placement=${placement ?? nothing} class="efs-help-popover"
      ><div class="efs-help-body">${content}</div></wa-popover
    >`;
}
