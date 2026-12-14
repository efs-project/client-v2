// A seed that fails never takes the local demo down (client lead, 2026-12-14): the chain and the
// app stay up with what was seeded, and the launcher says what it left out and why. A person's
// test client is this launcher's app; a gateway refusing a file is no reason to stop it.

/** The error's own words, for a launcher line. */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Runs `seed`; on a failure, says what was left out (`what`, then the error) and returns
 * undefined, so the caller goes on with what was seeded.
 */
export async function seedKeepingUp<T>(
  what: string,
  seed: () => Promise<T>,
  say: (line: string) => void,
): Promise<T | undefined> {
  try {
    return await seed();
  } catch (error) {
    say(`${what} was left out: ${errorText(error)}`);
    return undefined;
  }
}
