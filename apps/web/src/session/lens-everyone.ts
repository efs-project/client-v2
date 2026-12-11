// The everyone token in a Lens (sdk-v2 S1/S2, pack note fcf5779): a Lens is its listed authors in
// order, then optionally EVERYONE, last. The SDK decides what the token reads; this file only puts
// it on or takes it off a Lens the client already has, and lists the authors (what a person can be
// named by: the token is no one).
//
// Types only from the SDK: the token is the SDK's `Everyone` type, so a change to it fails to
// compile here; importing EVERYONE as a value would pull the SDK core into whatever imports this.

import type { Everyone, Lens, LensEntry, PrincipalId } from '@efs/sdk';

const TOKEN: Everyone = 'everyone';

/** Whether a Lens entry is the everyone token (never an author). */
export const isEveryone = (p: LensEntry): p is Everyone => p === TOKEN;

/** A Lens's listed authors, in order: the token left out. */
export const authorsOf = (lens: Lens): PrincipalId[] =>
  lens.principals.filter((p): p is PrincipalId => !isEveryone(p));

/** Whether a Lens ends with the everyone token. */
export const endsWithEveryone = (lens: Lens): boolean => lens.principals.some(isEveryone);

/**
 * The Lens with everyone last: its authors, then the token. A tag or text read in it gives the
 * authors' rows first (tier "lens"), then everyone else's that they don't decide (tier
 * "everyone", each row `fromEveryone`).
 */
export const withEveryone = (lens: Lens): Lens => ({ principals: [...authorsOf(lens), TOKEN] });

/**
 * The Lens without the token: its authors alone. Undefined when it has none (the token alone):
 * a read or a planner that needs an author must then name one itself (the writer, item 5).
 */
export const withoutEveryone = (lens: Lens): Lens | undefined => {
  const authors = authorsOf(lens);
  return authors.length > 0 ? { principals: authors } : undefined;
};
