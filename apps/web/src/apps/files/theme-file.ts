// A folder's theme file (efs-theme/1, docs/design/themes.md): parsed, checked and written as CSS
// here, pure, with no DOM. A theme is data, never CSS: Web Awesome tokens from one allowlist
// (theme-tokens.ts), each checked by its type, and a backdrop of gradients and EFS images behind
// the panes. One file holds a light set and a dark set; the reader's appearance picks one.
//
// - Unknown keys, a value of the wrong type, or a set missing a colour the floor needs: refused.
// - The contrast floor, computed here from each set's own tokens: text 4.5:1 on every surface it
//   sits on, an indicator 3:1. A set under it refuses the whole theme (a theme must never be able
//   to hide an entry or a label). Text never sits on a gradient or an image: those are only the
//   backdrop behind the panes and the rule under each pane's header, and every surface that holds
//   text is an opaque colour, so the floor is exact.
// - The CSS is written by this file from checked values only, under one selector per set.

import {
  FONT_STACKS,
  PINNED_TOKENS,
  REQUIRED_TOKENS,
  SCALE_BOUNDS,
  THEME_TOKENS,
  type TokenType,
} from './theme-tokens.ts';
import { pathNames } from './view-model.ts';

export const THEME_SCHEMA = 'efs-theme/1';
/** A theme file: a few hundred tokens' worth of JSON at most (one part of a save). */
export const THEME_FILE_MAX_BYTES = 16 * 1024;
/** Layers in a backdrop: enough for a sky, a sun and hills; each is a paint the browser draws. */
export const MAX_LAYERS = 8;
/** Colour stops in one gradient. */
export const MAX_STOPS = 12;
/** Text on a surface (WCAG 2.2 1.4.3). */
export const TEXT_FLOOR = 4.5;
/** A focus ring or a selected mark against what it sits on (WCAG 2.2 1.4.11). */
export const INDICATOR_FLOOR = 3;

export type Scheme = 'light' | 'dark';
export const SCHEMES: readonly Scheme[] = ['light', 'dark'];

/** A gradient: linear or radial, its stops as checked colours and positions. */
export interface Gradient {
  readonly kind: 'linear' | 'radial';
  readonly repeating: boolean;
  /** linear: the angle in degrees. */
  readonly angle?: number;
  /** radial: circle or ellipse, its extent and centre. */
  readonly shape?: 'circle' | 'ellipse';
  readonly extent?: string;
  readonly at?: string;
  readonly stops: readonly { readonly color: string; readonly at?: string }[];
}

/** One backdrop layer: a gradient or an EFS image (a path from the poll's folder), placed. */
export interface Layer {
  readonly paint: Gradient | { readonly image: readonly string[] };
  readonly size?: string;
  readonly position?: string;
  readonly tile?: string;
}

export interface ThemeSet {
  /** Token name to its CSS value, written from the checked value. */
  readonly tokens: ReadonlyMap<string, string>;
  /** Behind the panes: a solid colour, and layers over it. */
  readonly backdrop: { readonly color: string; readonly layers: readonly Layer[] };
  /** Under each pane's header: a band of a gradient. */
  readonly rule?: { readonly width: string; readonly paint: Gradient };
}

export interface ThemeFile {
  readonly light: ThemeSet;
  readonly dark: ThemeSet;
}

export type ThemeParse =
  | { readonly status: 'OK'; readonly theme: ThemeFile }
  /** Not efs-theme/1. */
  | { readonly status: 'UNKNOWN_SCHEMA' }
  /** Not a theme: `at` names the first thing wrong (a key path), for the reason's code. */
  | { readonly status: 'INVALID'; readonly at: string };

class Refused extends Error {
  readonly at: string;
  constructor(at: string) {
    super(at);
    this.at = at;
  }
}

const refuse = (at: string): never => {
  throw new Refused(at);
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The object at `at`, with no keys beyond `allowed`. */
function object(v: unknown, at: string, allowed: readonly string[]): Record<string, unknown> {
  if (!isObject(v)) return refuse(at);
  for (const key of Object.keys(v)) if (!allowed.includes(key)) refuse(`${at}.${key}`);
  return v;
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const HEX_ALPHA = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** A colour as `#rrggbb` or `#rrggbbaa`, lower case. */
function hex(v: unknown, at: string, alpha: boolean): string {
  if (typeof v !== 'string' || !(alpha ? HEX_ALPHA : HEX).test(v)) return refuse(at);
  const s = v.slice(1).toLowerCase();
  const full = s.length <= 4 ? [...s].map((c) => c + c).join('') : s;
  return `#${full.endsWith('ff') && full.length === 8 ? full.slice(0, 6) : full}`;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A number written plainly (no exponent), at most four decimals. */
const num = (n: number): string => String(Math.round(n * 10_000) / 10_000);

const LENGTH = /^(-?\d+(?:\.\d+)?)(px|rem|em|%)$/;

/** A length: px, rem or em (and % where `percent`), within [min, max] in rem (16px a rem). */
function length(
  v: unknown,
  at: string,
  o: { readonly min: number; readonly max: number; readonly percent?: boolean },
): string {
  if (typeof v === 'number' && v === 0) return '0';
  if (typeof v !== 'string') return refuse(at);
  const m = LENGTH.exec(v.trim());
  if (!m) return refuse(at);
  const n = Number(m[1]);
  const unit = m[2] as string;
  if (unit === '%') {
    if (!o.percent || n < -100 || n > 200) refuse(at);
    return `${num(n)}%`;
  }
  const rem = unit === 'px' ? n / 16 : n;
  if (rem < o.min || rem > o.max) refuse(at);
  return `${num(n)}${unit}`;
}

/** A token's value, checked against its type, as the CSS to write. */
function tokenValue(name: string, type: TokenType, v: unknown, at: string): string {
  switch (type) {
    case 'color':
      return hex(v, at, false);
    case 'color-alpha':
      return hex(v, at, true);
    case 'font': {
      if (typeof v !== 'string' || !Object.hasOwn(FONT_STACKS, v)) return refuse(at);
      return FONT_STACKS[v] as string;
    }
    case 'weight':
      if (!finite(v) || v < 100 || v > 900 || v % 100 !== 0) refuse(at);
      return String(v);
    case 'scale': {
      const [min, max] = SCALE_BOUNDS[name] ?? [0, 1];
      if (!finite(v) || v < min || v > max) refuse(at);
      return num(v as number);
    }
    case 'line-height':
      if (!finite(v) || v < 1 || v > 3) refuse(at);
      return num(v as number);
    case 'length':
      return length(v, at, { min: 0, max: 4 });
    case 'focus-width':
      return length(v, at, { min: 0.125, max: 0.5 });
    case 'border-style':
      if (!['solid', 'dashed', 'dotted', 'double', 'none'].includes(v as string)) refuse(at);
      return v as string;
    case 'focus-style':
      if (!['solid', 'dashed', 'dotted', 'double'].includes(v as string)) refuse(at);
      return v as string;
    case 'duration':
      if (!finite(v) || v < 0 || v > 1000) refuse(at);
      return `${num(v as number)}ms`;
  }
}

const EXTENTS = ['closest-side', 'closest-corner', 'farthest-side', 'farthest-corner'];
const TILES = ['repeat', 'no-repeat', 'repeat-x', 'repeat-y', 'space', 'round'];

/** A position: two lengths or percentages, as `x y`. */
function position(v: unknown, at: string): string {
  if (!Array.isArray(v) || v.length !== 2) return refuse(at);
  return v.map((p, i) => length(p, `${at}[${i}]`, { min: -64, max: 64, percent: true })).join(' ');
}

function gradient(v: unknown, at: string): Gradient {
  const g = object(v, at, ['type', 'repeating', 'angle', 'shape', 'extent', 'at', 'stops']);
  const kind = g.type;
  if (kind !== 'linear' && kind !== 'radial') return refuse(`${at}.type`);
  if (g.repeating !== undefined && typeof g.repeating !== 'boolean') refuse(`${at}.repeating`);
  if (!Array.isArray(g.stops) || g.stops.length < 2 || g.stops.length > MAX_STOPS)
    refuse(`${at}.stops`);
  const stops = (g.stops as unknown[]).map((s, i) => {
    const where = `${at}.stops[${i}]`;
    const stop = object(s, where, ['color', 'at']);
    const color = hex(stop.color, `${where}.color`, true);
    return stop.at === undefined
      ? { color }
      : { color, at: length(stop.at, `${where}.at`, { min: 0, max: 64, percent: true }) };
  });
  const repeating = g.repeating === true;
  if (kind === 'linear') {
    if (g.shape !== undefined || g.extent !== undefined || g.at !== undefined) refuse(at);
    const angle = g.angle ?? 180;
    if (!finite(angle) || angle < -360 || angle > 360) refuse(`${at}.angle`);
    return { kind, repeating, angle: angle as number, stops };
  }
  if (g.angle !== undefined) refuse(`${at}.angle`);
  const shape = g.shape ?? 'ellipse';
  if (shape !== 'circle' && shape !== 'ellipse') return refuse(`${at}.shape`);
  const extent = g.extent ?? 'farthest-corner';
  if (typeof extent !== 'string' || !EXTENTS.includes(extent)) refuse(`${at}.extent`);
  return {
    kind,
    repeating,
    shape,
    extent: extent as string,
    at: g.at === undefined ? '50% 50%' : position(g.at, `${at}.at`),
    stops,
  };
}

function layer(v: unknown, at: string): Layer {
  const l = object(v, at, ['gradient', 'image', 'size', 'position', 'tile']);
  if ((l.gradient === undefined) === (l.image === undefined)) refuse(at);
  let paint: Layer['paint'];
  if (l.gradient !== undefined) paint = gradient(l.gradient, `${at}.gradient`);
  else {
    const names = typeof l.image === 'string' ? pathNames(l.image) : undefined;
    paint = { image: names ?? refuse(`${at}.image`) };
  }
  let size: string | undefined;
  if (l.size !== undefined) {
    if (l.size === 'cover' || l.size === 'contain' || l.size === 'auto') size = l.size;
    else if (Array.isArray(l.size) && l.size.length === 2)
      size = l.size
        .map((s, i) =>
          s === 'auto' ? 'auto' : length(s, `${at}.size[${i}]`, { min: 0, max: 64, percent: true }),
        )
        .join(' ');
    else refuse(`${at}.size`);
  }
  if (l.tile !== undefined && !TILES.includes(l.tile as string)) refuse(`${at}.tile`);
  return {
    paint,
    ...(size ? { size } : {}),
    ...(l.position !== undefined ? { position: position(l.position, `${at}.position`) } : {}),
    ...(l.tile !== undefined ? { tile: l.tile as string } : {}),
  };
}

function themeSet(v: unknown, at: string): ThemeSet {
  const s = object(v, at, ['tokens', 'backdrop', 'rule']);
  const raw = object(s.tokens, `${at}.tokens`, [...THEME_TOKENS.keys()]);
  const tokens = new Map<string, string>();
  for (const [name, value] of Object.entries(raw)) {
    tokens.set(
      name,
      tokenValue(name, THEME_TOKENS.get(name) as TokenType, value, `${at}.tokens.${name}`),
    );
  }
  for (const name of REQUIRED_TOKENS) if (!tokens.has(name)) refuse(`${at}.tokens.${name}`);
  for (const [on, fill] of BOTH_OR_NEITHER)
    if (tokens.has(on) !== tokens.has(fill)) refuse(`${at}.tokens.${tokens.has(on) ? fill : on}`);
  const b = object(s.backdrop, `${at}.backdrop`, ['color', 'layers']);
  const layers = b.layers ?? [];
  if (!Array.isArray(layers) || layers.length > MAX_LAYERS) return refuse(`${at}.backdrop.layers`);
  const backdrop = {
    color: hex(b.color, `${at}.backdrop.color`, false),
    layers: layers.map((l, i) => layer(l, `${at}.backdrop.layers[${i}]`)),
  };
  if (s.rule === undefined) return { tokens, backdrop };
  const r = object(s.rule, `${at}.rule`, ['width', 'gradient']);
  return {
    tokens,
    backdrop,
    rule: {
      width: length(r.width, `${at}.rule.width`, { min: 0.0625, max: 0.75 }),
      paint: gradient(r.gradient, `${at}.rule.gradient`),
    },
  };
}

/** A theme file's JSON value, as JSON.parse gave it. */
export function readThemeFile(value: unknown): ThemeParse {
  if (!isObject(value)) return { status: 'INVALID', at: '$' };
  if (value.schema !== THEME_SCHEMA) return { status: 'UNKNOWN_SCHEMA' };
  try {
    const v = object(value, '$', ['schema', 'about', 'light', 'dark']);
    if (v.about !== undefined && (typeof v.about !== 'string' || v.about.length > 1024))
      refuse('$.about');
    return {
      status: 'OK',
      theme: { light: themeSet(v.light, '$.light'), dark: themeSet(v.dark, '$.dark') },
    };
  } catch (error) {
    if (error instanceof Refused) return { status: 'INVALID', at: error.at };
    throw error;
  }
}

/** A theme file's bytes: UTF-8 JSON (a leading BOM allowed), else INVALID. */
export function parseThemeFile(bytes: Uint8Array): ThemeParse {
  if (bytes.length > THEME_FILE_MAX_BYTES) return { status: 'INVALID', at: '$' };
  let value: unknown;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '');
    value = JSON.parse(text);
  } catch {
    return { status: 'INVALID', at: '$' };
  }
  return readThemeFile(value);
}

/** Every EFS image a theme names, once each (the loader reads them). */
export function themeImages(theme: ThemeFile): readonly (readonly string[])[] {
  const seen = new Map<string, readonly string[]>();
  for (const scheme of SCHEMES)
    for (const l of theme[scheme].backdrop.layers)
      if ('image' in l.paint) seen.set(l.paint.image.join('/'), l.paint.image);
  return [...seen.values()];
}

// ---------- the contrast floor ----------

/** WCAG 2.2 relative luminance of an opaque `#rrggbb`. */
export function luminance(color: string): number {
  const channel = (i: number) => {
    const c = Number.parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** The contrast ratio of two opaque colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/** One pair the floor checks: a foreground token on a background token, and the ratio it needs. */
export interface FloorPair {
  readonly fg: string;
  readonly bg: string;
  readonly need: number;
}

const SURFACES = [
  '--wa-color-surface-default',
  '--wa-color-surface-raised',
  '--wa-color-surface-lowered',
];
const TEXTS = ['--wa-color-text-normal', '--wa-color-text-quiet', '--wa-color-text-link'];

/** What Web Awesome's default theme derives a token from when a theme leaves it out. */
const DERIVED: Readonly<Record<string, string>> = {
  '--wa-form-control-background-color': '--wa-color-surface-default',
  '--wa-form-control-label-color': '--wa-color-text-normal',
  '--wa-form-control-value-color': '--wa-color-text-normal',
  '--wa-form-control-hint-color': '--wa-color-text-quiet',
  '--wa-tooltip-background-color': '--wa-color-text-normal',
  '--wa-tooltip-content-color': '--wa-color-surface-default',
};

/**
 * Inside a trusted block (`.efs-trusted`, the pin below) the neutral role is what the theme gives,
 * else derived here from the colours every theme must give (REQUIRED_TOKENS), never from Web
 * Awesome's palette, which a theme can't see: so every colour a trusted block draws is one the
 * floor computes. themeCss writes these for a set that leaves the token out.
 */
export const TRUSTED_DERIVED: Readonly<Record<string, string>> = {
  '--wa-color-neutral-fill-quiet': '--wa-color-surface-lowered',
  '--wa-color-neutral-on-quiet': '--wa-color-text-normal',
  '--wa-color-neutral-fill-normal': '--wa-color-surface-raised',
  '--wa-color-neutral-on-normal': '--wa-color-text-normal',
  '--wa-color-neutral-fill-loud': '--wa-color-text-normal',
  '--wa-color-neutral-on-loud': '--wa-color-surface-default',
  '--wa-color-neutral-border-quiet': '--wa-color-text-quiet',
  '--wa-color-neutral-border-normal': '--wa-color-text-quiet',
  '--wa-color-neutral-border-loud': '--wa-color-text-quiet',
};

/** Colour pairs a theme gives both of, or neither: a role's `on` colour and its fill. */
export const BOTH_OR_NEITHER: readonly (readonly [string, string])[] = [
  'brand',
  'neutral',
  'success',
  'warning',
  'danger',
].flatMap((role) =>
  ['quiet', 'normal', 'loud'].map(
    (level) => [`--wa-color-${role}-on-${level}`, `--wa-color-${role}-fill-${level}`] as const,
  ),
);

/**
 * The pairs, where both tokens are given (REQUIRED_TOKENS always are):
 * - text (normal, quiet, link) on each surface, and on the quiet fills a row sits on when it is
 *   selected (brand) or hovered (neutral): 4.5:1;
 * - each role's `on` colour on its own fill, at each level: 4.5:1;
 * - a form control's value, label and hint on its background, a tooltip's text on its own: 4.5:1;
 * - the focus ring, the brand's loud fill (a selected mark, a leading bar) and its loud border on
 *   each surface: 3:1.
 */
export function floorPairs(tokens: ReadonlyMap<string, string>): readonly FloorPair[] {
  const pairs: FloorPair[] = [];
  // A pair is checked when the theme gives either side: the side it leaves out is what Web
  // Awesome derives it from (DERIVED, its default.css), which the theme does give. A role's
  // fill and its `on` colour derive from palettes a theme can't see, so a theme gives both or
  // neither (readSet refuses one alone).
  const add = (fg: string, bg: string, need: number) => {
    if (!tokens.has(fg) && !tokens.has(bg)) return;
    const f = tokens.has(fg) ? fg : DERIVED[fg];
    const b = tokens.has(bg) ? bg : DERIVED[bg];
    if (f && b && tokens.has(f) && tokens.has(b)) pairs.push({ fg: f, bg: b, need });
  };
  for (const bg of [
    ...SURFACES,
    '--wa-color-brand-fill-quiet',
    '--wa-color-neutral-fill-quiet',
    '--wa-form-control-background-color',
  ])
    for (const fg of TEXTS) add(fg, bg, TEXT_FLOOR);
  for (const role of ['brand', 'neutral', 'success', 'warning', 'danger'])
    for (const level of ['quiet', 'normal', 'loud'])
      add(`--wa-color-${role}-on-${level}`, `--wa-color-${role}-fill-${level}`, TEXT_FLOOR);
  for (const fg of [
    '--wa-form-control-value-color',
    '--wa-form-control-label-color',
    '--wa-form-control-hint-color',
  ])
    add(fg, '--wa-form-control-background-color', TEXT_FLOOR);
  add('--wa-tooltip-content-color', '--wa-tooltip-background-color', TEXT_FLOOR);
  for (const bg of SURFACES)
    for (const fg of [
      '--wa-color-focus',
      '--wa-color-brand-fill-loud',
      '--wa-color-brand-border-loud',
    ])
      add(fg, bg, INDICATOR_FLOOR);
  // What a trusted block draws on the theme's surface (the pin, below): a filled button's edge
  // (Vote: the neutral loud fill) at 3:1, a plain button's words (Withdraw my vote: neutral on
  // quiet) at 4.5:1, and the words on each neutral fill. A side the theme leaves out is its
  // trusted derivation (TRUSTED_DERIVED), so these are always checked.
  const trusted = (fg: string, bg: string, need: number) => {
    const f = tokens.has(fg) ? fg : TRUSTED_DERIVED[fg];
    const b = tokens.has(bg) ? bg : TRUSTED_DERIVED[bg];
    if (f && b && tokens.has(f) && tokens.has(b) && f !== b) pairs.push({ fg: f, bg: b, need });
  };
  for (const bg of SURFACES) {
    trusted('--wa-color-neutral-fill-loud', bg, INDICATOR_FLOOR);
    trusted('--wa-color-neutral-on-quiet', bg, TEXT_FLOOR);
  }
  for (const level of ['quiet', 'normal', 'loud'])
    trusted(`--wa-color-neutral-on-${level}`, `--wa-color-neutral-fill-${level}`, TEXT_FLOOR);
  return pairs;
}

/** The first pair under the floor, in either set, with its ratio; undefined when every pair holds. */
export function floorMiss(
  theme: ThemeFile,
): { readonly scheme: Scheme; readonly pair: FloorPair; readonly ratio: number } | undefined {
  for (const scheme of SCHEMES) {
    const tokens = theme[scheme].tokens;
    for (const pair of floorPairs(tokens)) {
      const ratio = contrast(tokens.get(pair.fg) as string, tokens.get(pair.bg) as string);
      if (ratio < pair.need) return { scheme, pair, ratio };
    }
  }
  return undefined;
}

// ---------- the CSS ----------

/** The area's attribute value: made by the client, never by a theme. */
const AREA_ID = /^[a-z0-9-]{1,64}$/;

function gradientCss(g: Gradient): string {
  const stops = g.stops.map((s) => (s.at ? `${s.color} ${s.at}` : s.color)).join(', ');
  const fn = `${g.repeating ? 'repeating-' : ''}${g.kind}-gradient`;
  return g.kind === 'linear'
    ? `${fn}(${num(g.angle ?? 180)}deg, ${stops})`
    : `${fn}(${g.shape} ${g.extent} at ${g.at}, ${stops})`;
}

/**
 * A theme as one stylesheet's text: each set's tokens and backdrop on the area while the reader's
 * appearance is that set's, and the pin. `images` maps an image's path (names joined by "/") to
 * its data: URL; a layer whose image isn't there is left out and counted in `dropped`, unless its
 * path is in `stilled` (left out for the reader's reduced motion: honoured, not a refusal).
 */
export function themeCss(
  theme: ThemeFile,
  id: string,
  images: ReadonlyMap<string, string>,
  stilled: ReadonlySet<string> = new Set(),
): { readonly css: string; readonly dropped: number } {
  if (!AREA_ID.test(id)) throw new Error('bad area id');
  let dropped = 0;
  const blocks: string[] = [];
  for (const scheme of SCHEMES) {
    const set = theme[scheme];
    const area = `.efs-area[data-efs-theme="${id}"].wa-${scheme}`;
    const decls = [...set.tokens].map(([name, value]) => `${name}: ${value};`);
    const layers: Layer[] = [];
    for (const l of set.backdrop.layers) {
      if ('image' in l.paint && !images.has(l.paint.image.join('/'))) {
        if (!stilled.has(l.paint.image.join('/'))) dropped++;
      } else layers.push(l);
    }
    const paint = (l: Layer) =>
      'image' in l.paint
        ? `url("${images.get(l.paint.image.join('/')) as string}")`
        : gradientCss(l.paint);
    decls.push(`background-color: ${set.backdrop.color};`);
    if (layers.length > 0) {
      decls.push(`background-image: ${layers.map(paint).join(', ')};`);
      decls.push(`background-size: ${layers.map((l) => l.size ?? 'auto').join(', ')};`);
      decls.push(`background-position: ${layers.map((l) => l.position ?? '0% 0%').join(', ')};`);
      decls.push(`background-repeat: ${layers.map((l) => l.tile ?? 'repeat').join(', ')};`);
    }
    blocks.push(`${area} {\n  ${decls.join('\n  ')}\n}`);
    // A trusted block's neutral role, where the set leaves it out: derived from the set's own
    // colours (TRUSTED_DERIVED), as the floor checked it.
    const derived = Object.entries(TRUSTED_DERIVED)
      .filter(([token]) => !set.tokens.has(token))
      .map(([token, from]) => `${token}: var(${from});`);
    if (derived.length > 0)
      blocks.push(`:where(${area} .efs-trusted) {\n  ${derived.join('\n  ')}\n}`);
    if (set.rule)
      blocks.push(
        `${area} .efs-pane-head {\n  border-block-end: ${set.rule.width} solid transparent;\n  border-image: ${gradientCss(set.rule.paint)} 1;\n}`,
      );
    // More contrast asked for: quiet text and borders take the normal text colour, as the app's
    // own (efs-themes.css), which a theme's own values would otherwise outrank.
    blocks.push(
      `@media (prefers-contrast: more) {\n  ${area} {\n    --wa-color-text-quiet: var(--wa-color-text-normal);\n    --wa-color-surface-border: var(--wa-color-text-normal);\n  }\n}`,
    );
  }
  return { css: `${blocks.join('\n')}\n${pinCss()}`, dropped };
}

/** The custom property that keeps the app's own value of `token` (declared on :root). */
export const pinOf = (token: string): string => `--efs-app${token}`;

/**
 * What a trusted block takes from the theme: its colours, its font families and its corners. The
 * rest stays the app's (the pin puts it back): the type, space and border-width scales, weights,
 * line heights, border styles and shadows. The floor is computed on colours only; a theme may set
 * the border-width scale to 0, which would erase an outlined control's edge, or `border-style:
 * none`; and a cost or a TEST mark must never shrink below the app's size.
 */
export const TRUSTED_THEMED = (token: string): boolean =>
  token.includes('color') ||
  token.startsWith('--wa-font-family-') ||
  token.includes('radius') ||
  token === '--wa-focus-ring';

/**
 * The pin: the client's own rules at the end of a theme's sheet (a theme can't select anything).
 * - `:root` keeps the app's value of every pinned token (where no theme reaches).
 * - The dialog, trusted-block and callout rules are at zero specificity (:where), so the app's own
 *   rules for an element there still win, and read the tokens set here:
 *   - every `wa-dialog` in the area (a review, a cost, Start a poll, the editor) is the app's
 *     look, exactly: every pinned token put back, with the app's type;
 *   - a trusted block (`.efs-trusted`: a vote, a cost, the gate's mark, what a vote did) is an
 *     opaque block of the theme's own `surface-default` (never the backdrop: no image), in the
 *     theme's colours, font family and corners, every colour pair of which the floor checked
 *     (floorPairs); everything else is put back to the app's (TRUSTED_THEMED says why);
 *   - a callout in a trusted block (what a vote did) keeps the app's colours: its role colours are
 *     Web Awesome's palette, which a theme can't see, so the floor couldn't check them on its own.
 * - The gate's marks take the colour of the words they sit with (the floor checks those), never
 *   a role colour: Test and verified humans are told apart by their words, not their colour.
 *   These two rules carry the area's specificity on purpose, to win over the app's own role
 *   colours for a mark.
 */
export function pinCss(): string {
  const keep = PINNED_TOKENS.map((t) => `${pinOf(t)}: var(${t});`).join('\n  ');
  const back = (tokens: readonly string[]) =>
    tokens.map((t) => `${t}: var(${pinOf(t)});`).join('\n  ');
  const scope = '.efs-area[data-efs-theme]';
  return `:root {\n  ${keep}\n}
:where(${scope} wa-dialog) {
  ${back(PINNED_TOKENS)}
  color: var(--wa-color-text-normal);
  font-family: var(--wa-font-family-body);
  font-weight: var(--wa-font-weight-body);
  line-height: var(--wa-line-height-normal);
}
:where(${scope} .efs-trusted) {
  ${back(PINNED_TOKENS.filter((t) => !TRUSTED_THEMED(t)))}
  color: var(--wa-color-text-normal);
  font-family: var(--wa-font-family-body);
  font-weight: var(--wa-font-weight-body);
  line-height: var(--wa-line-height-normal);
  background-color: var(--wa-color-surface-default);
  background-image: none;
}
:where(${scope} .efs-trusted wa-callout) {
  ${back(PINNED_TOKENS.filter((t) => t.includes('color')))}
}
${scope} .efs-poll-mark {
  color: inherit;
  border-color: currentColor;
}
${scope} .efs-poll-mark.efs-trusted {
  color: var(--wa-color-text-normal);
}
`;
}
