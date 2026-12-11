// Properties: what the chain says about a node (James, 2026-12-10: "The display name of a node is a
// property"). A property is one author's PROPERTY statement (subject, key) to a value, chosen by the
// reader's Lens; anyone, contracts included, can read it on chain. This is the client's one seam for
// reading them: (subject, key, Lens) → the value and who set it. The display name (the `label` key,
// in the reader's languages) is its first user (place-names.ts); a Properties pane (key, value, who
// set it) would read through here too.
//
// Only what the SDK reads is read: today its label reads (labelOf, topicName), which take a place
// (a tag or shared path, by its words) or a home (an address). A folder, a file or the realm's root
// is not a subject they take: nothing is invented for those (their names are their entries').

import type { Address, Efs, Lens } from '@efs/sdk';

/** A node a property can be read for, as the SDK takes it. */
export type PropertySubject =
  /** A tag or shared path, by its words (each prefix is its own node). */
  | { readonly kind: 'path'; readonly words: readonly string[] }
  /** An address's home. */
  | { readonly kind: 'home'; readonly address: string };

/** A key the client reads. The display name, in the reader's languages (most preferred first). */
export type PropertyKey = { readonly kind: 'label'; readonly langs: readonly string[] };

/** A property's value as the Lens chose it, and whose statement it is. */
export interface PropertyValue {
  readonly text: string;
  /** The Lens author who set it (their principal). */
  readonly by: string;
  /** The language it was set in (a label's key). */
  readonly lang: string;
}

/**
 * A read: the value; null when nobody in the Lens sets it (proven); undefined when it couldn't be
 * read (never shown as "none").
 */
export type PropertyRead = PropertyValue | null | undefined;

const loadTags = async () => import('@efs/sdk/tags');

interface ReadOpts {
  readonly lens: Lens;
  readonly signal: AbortSignal;
}

/** One node's property (labelOf for the display name). */
export async function readProperty(
  efs: Efs,
  subject: PropertySubject,
  key: PropertyKey,
  o: ReadOpts,
): Promise<PropertyRead> {
  const { labelOf } = await loadTags();
  const place =
    subject.kind === 'home'
      ? { kind: 'home' as const, address: subject.address as Address }
      : subject.words;
  const answer = await labelOf(efs, place, {
    lens: o.lens,
    langs: key.langs,
    signal: o.signal,
  }).catch(() => undefined);
  if (answer?.status === 'PRESENT') {
    const { text, author, lang } = answer.label;
    return { text, by: author, lang };
  }
  return answer?.status === 'ABSENT_PROVEN' ? null : undefined;
}

/**
 * The display name of every node along a path, root first, in one batch (topicName): each place's
 * own label, else its word's label (the word's page), else null (the word is its name). Undefined
 * when it couldn't be read.
 */
export async function readPathLabels(
  efs: Efs,
  words: readonly string[],
  key: PropertyKey,
  o: ReadOpts,
): Promise<readonly PropertyRead[] | undefined> {
  const { topicName } = await loadTags();
  const answer = await topicName(efs, words, {
    lens: o.lens,
    langs: key.langs,
    signal: o.signal,
  }).catch(() => undefined);
  if (answer?.status !== 'PRESENT' || answer.segments.length !== words.length) return undefined;
  // A segment's label is the place's own (source "path") or its word's ("word"): both are the label
  // property, of the place or of the word's page; "none" carries no label.
  return answer.segments.map((s) =>
    s.label ? { text: s.label.text, by: s.label.author, lang: s.label.lang } : null,
  );
}
