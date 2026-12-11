// A folder theme's CSS, made safe to adopt into the folder's own shadow root (folder-view.ts).
//
// The browser parses it (a constructed stylesheet: @import is never fetched there), then this walks
// the parse and keeps only what theme-rules.ts allows:
// - Rules: style rules (and their nested rules), @media, @supports, @container, @layer (not one
//   named as ours, `efs-…`: it could outrank the wrap floor; theme-rules.ts reservedLayer) and
//   @keyframes. Everything else goes: @import, @font-face, @property, @counter-style,
//   @font-feature-values, @page, @scope, @namespace, @starting-style and any rule this client
//   doesn't know.
// - A selector naming :host or :scope goes, and so does a top-level one starting with `&`: from
//   inside the shadow root they could style the box itself, and an !important rule on the host
//   outranks the page's own.
// - @namespace can't be deleted while other rules remain (CSSOM), so a theme with one is parsed
//   again without it and cleaned from the start.
// - Declarations: theme-rules.ts declarationVerdict. url() in an image property becomes a data: URL
//   of verified image bytes (`resolveImage`), else the declaration goes.
// - Widths (width, min-width, inline-size, min-inline-size, flex-basis) are capped at their
//   container's, `min(value, 100%)`; a size by content goes (theme-rules.ts cappedWidth).
// - prefers-reduced-motion: reduce drops @keyframes and every animation and transition.
// Nothing here fetches: images come through `resolveImage`, which reads through the SDK.

import {
  cappedWidth,
  declarationVerdict,
  motionProperty,
  onlyDataImages,
  reservedLayer,
  rewriteUrls,
} from './theme-rules.ts';
import { THEME_MAX_IMAGES, themeUrlPath } from './view-model.ts';

export interface ThemeOptions {
  /** The stylesheet's folder, as names from the poll's folder: url() is resolved from here. */
  readonly base: readonly string[];
  /** A verified image's data: URL for a path from the poll's folder, or undefined. */
  readonly resolveImage: (names: readonly string[]) => Promise<string | undefined>;
  readonly reducedMotion: boolean;
}

export interface Theme {
  readonly sheet: CSSStyleSheet;
  /** Rules and declarations left out (said quietly: "parts of this theme were left out"). */
  readonly dropped: number;
}

const ruleIs = (rule: CSSRule, name: string): boolean => {
  const ctor = (globalThis as Record<string, unknown>)[name];
  return typeof ctor === 'function' && rule instanceof (ctor as new () => CSSRule);
};

/** Rule kinds whose children are walked (and kept, once cleaned). */
const GROUPING = ['CSSMediaRule', 'CSSSupportsRule', 'CSSContainerRule', 'CSSLayerBlockRule'];

export async function buildTheme(text: string, o: ThemeOptions): Promise<Theme> {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(text);
  let dropped = 0;
  const images = new Map<string, Promise<string | undefined>>();

  const image = (url: string): Promise<string | undefined> => {
    const names = themeUrlPath(o.base, url);
    if (!names) return Promise.resolve(undefined);
    const key = names.join('/');
    let found = images.get(key);
    if (!found) {
      if (images.size >= THEME_MAX_IMAGES) return Promise.resolve(undefined);
      found = o.resolveImage(names).catch(() => undefined);
      images.set(key, found);
    }
    return found;
  };

  const clean = async (style: CSSStyleDeclaration): Promise<void> => {
    const names: string[] = [];
    for (let i = 0; i < style.length; i++) {
      const name = style.item(i);
      if (name) names.push(name);
    }
    for (const name of names) {
      const value = style.getPropertyValue(name);
      const priority = style.getPropertyPriority(name);
      if (o.reducedMotion && motionProperty(name)) {
        style.removeProperty(name);
        dropped++;
        continue;
      }
      const verdict = declarationVerdict(name, value);
      if (verdict.kind === 'keep') {
        // A width is capped at its container's (theme-rules.ts cappedWidth); one the browser won't
        // take capped, or a size by content, goes.
        const capped = cappedWidth(name, value);
        if (capped === undefined) continue;
        if (capped !== null) style.setProperty(name, capped, priority);
        if (capped === null || !/min\(/i.test(style.getPropertyValue(name))) {
          style.removeProperty(name);
          dropped++;
        }
        continue;
      }
      if (verdict.kind === 'drop') {
        style.removeProperty(name);
        dropped++;
        continue;
      }
      const urls = await Promise.all(verdict.urls.map(image));
      if (urls.some((u) => u === undefined)) {
        style.removeProperty(name);
        dropped++;
        continue;
      }
      style.setProperty(name, rewriteUrls(value, urls as string[]), priority);
      // The serialization must have taken the rewrite, every url() a data: image: else it goes.
      if (!onlyDataImages(style.getPropertyValue(name))) {
        style.removeProperty(name);
        dropped++;
      }
    }
  };

  let namespaced = false;
  const walk = async (
    list: CSSRuleList,
    remove: (i: number) => void,
    top: boolean,
  ): Promise<void> => {
    for (let i = list.length - 1; i >= 0; i--) {
      const rule = list[i];
      if (!rule) continue;
      if (top && ruleIs(rule, 'CSSNamespaceRule')) {
        namespaced = true;
        continue;
      }
      if (ruleIs(rule, 'CSSStyleRule')) {
        const r = rule as CSSStyleRule;
        const selector = r.selectorText.trim();
        if (/:host|:scope/i.test(selector) || (top && selector.startsWith('&'))) {
          remove(i);
          dropped++;
          continue;
        }
        await clean(r.style);
        // Nested rules (CSS nesting) and nested declarations.
        if (r.cssRules && r.cssRules.length > 0)
          await walk(r.cssRules, (j) => r.deleteRule(j), false);
        continue;
      }
      if (ruleIs(rule, 'CSSNestedDeclarations')) {
        await clean((rule as CSSRule & { style: CSSStyleDeclaration }).style);
        continue;
      }
      // A layer named as ours (theme-rules.ts reservedLayer): it could join the wrap floor's layer
      // and outrank it, so it goes with all it holds.
      const layerNames = ruleIs(rule, 'CSSLayerBlockRule')
        ? [(rule as CSSLayerBlockRule).name]
        : ruleIs(rule, 'CSSLayerStatementRule')
          ? [...(rule as CSSLayerStatementRule).nameList]
          : [];
      if (layerNames.some(reservedLayer)) {
        remove(i);
        dropped++;
        continue;
      }
      if (GROUPING.some((g) => ruleIs(rule, g))) {
        const g = rule as CSSGroupingRule;
        await walk(g.cssRules, (j) => g.deleteRule(j), top);
        continue;
      }
      if (ruleIs(rule, 'CSSLayerStatementRule')) continue;
      if (ruleIs(rule, 'CSSKeyframesRule')) {
        if (o.reducedMotion) {
          remove(i);
          dropped++;
          continue;
        }
        const k = rule as CSSKeyframesRule;
        for (let j = 0; j < k.cssRules.length; j++) {
          const frame = k.cssRules[j] as CSSKeyframeRule | undefined;
          if (frame) await clean(frame.style);
        }
        continue;
      }
      remove(i);
      dropped++;
    }
  };

  await walk(sheet.cssRules, (i) => sheet.deleteRule(i), true);
  if (namespaced) {
    // Parsed again without @namespace (and anything that needed it), then cleaned from the start.
    const rest = [...sheet.cssRules]
      .filter((r) => !ruleIs(r, 'CSSNamespaceRule'))
      .map((r) => r.cssText)
      .join('\n');
    const again = await buildTheme(rest, o);
    return { sheet: again.sheet, dropped: dropped + 1 + again.dropped };
  }
  return { sheet, dropped };
}
