// The tab's title follows what the Files app shows (docs/v1-parity.md, A1): a folder's name, a
// file's, a tag's words or an address, as the app already names it on screen. Undefined when it
// has no name to give (the realm's root, a file opened by its link with no row behind it, a read
// still pending): the shell then shows just the product's name. Plain text with any code point
// that acts instead of showing in its bracket form (ui/visible-text.ts), since a tab title is a
// plain-text context. Pure, so each case is tested.

import { labelParts, plainVisible } from '../../ui/visible-text.ts';
import type { NavStep } from './navigation.ts';
import type { ObjectKind } from './object-kind.ts';
import { homeText, type ShownWord, shownParts } from './place-names.ts';
import type { LinkState } from './target.ts';
import { wordText } from './topic-model.ts';
import { shortId } from './who.ts';

export interface TitleInput {
  readonly link: LinkState;
  readonly kind: ObjectKind;
  /** The folders opened below the trail's start. */
  readonly path: readonly NavStep[];
  /** The walked name of the trail's first folder, when it came in by its link. */
  readonly walkedName: string | undefined;
  /** The name a file was listed under in this tab (FolderNav.nameFor). */
  readonly nameFor: (subject: string) => string | undefined;
  /** A place's words as named (place-names.ts): labels where the reader's Lens gives them. */
  readonly named?: (words: readonly string[]) => readonly ShownWord[];
  /** A home as named (place-names.ts): its label where the reader's Lens gives one. */
  readonly home?: (address: string) => ShownWord;
}

const plain = (name: string): string => plainVisible(labelParts(name));

export function filesTitle(input: TitleInput): string | undefined {
  const { link, kind } = input;
  switch (link.status) {
    case 'topic':
      // Each word's name: its label as plain() shows one, else the word (wordText is
      // plainVisible(wordParts(word)), the word form of plain() above).
      return input.named
        ? input
            .named(link.segments)
            .map((w) => plainVisible(shownParts(w)))
            .join('/')
        : link.segments.map(wordText).join('/');
    case 'home':
      return input.home ? homeText(input.home(link.address)) : shortId(link.address);
    case 'target': {
      if (kind.status === 'folder') {
        const last = input.path.at(-1);
        if (!last || last.folder.directory.toLowerCase() !== kind.folder.directory.toLowerCase())
          return undefined;
        const name =
          last.name || (input.path.length === 1 ? input.walkedName : undefined) || last.named?.text;
        return name ? plain(name) : shortId(last.folder.directory);
      }
      if (kind.status === 'file' && link.target.kind === 'file') {
        const name = input.nameFor(link.target.subject);
        return name ? plain(name) : undefined;
      }
      return undefined;
    }
    default:
      return undefined;
  }
}
