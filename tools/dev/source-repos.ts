// The local launcher's --source-repo NAME=DIR (repeatable): a local checkout of a repo that a
// pack's sourced external steps name (content.ts `source`: the starter-shelf-pdfs add-on reads
// efs-project/content). The same parsing and the same reader as the seed's own command (seed.ts;
// source.ts sourceRepos and gitSources): the blob at the step's commit, never HEAD, never a fetch.
// With it and --ipfs-gateway, the launcher seeds the add-on after the starter shelf (arcade.ts
// seedSourcedPack); without either, the add-on is skipped, saying so (sourcedSkippedLine).
import type { SourceReader } from '../seed/content.ts';
import { gitSources, sourceRepos } from '../seed/source.ts';

export const SOURCE_REPO_FLAG = '--source-repo';

/** The --source-repo values on the command line, in order (`--source-repo V` or `--source-repo=V`). */
export function sourceRepoValues(argv: readonly string[]): string[] {
  const values: string[] = [];
  argv.forEach((a, i) => {
    if (a === SOURCE_REPO_FLAG) {
      const v = argv[i + 1];
      if (!v || v.startsWith('--')) throw new Error(`${SOURCE_REPO_FLAG} needs owner/name=DIR`);
      values.push(v);
    } else if (a.startsWith(`${SOURCE_REPO_FLAG}=`))
      values.push(a.slice(SOURCE_REPO_FLAG.length + 1));
  });
  return values;
}

/**
 * The launcher's source reader, or undefined with no --source-repo. Every value is checked before
 * anything starts (sourceRepos: owner/name=DIR, DIR a folder, no name twice), so a bad one starts
 * nothing; a read is gitSources's, which refuses what the checkout doesn't hold.
 */
export function devSources(argv: readonly string[]): SourceReader | undefined {
  const values = sourceRepoValues(argv);
  return values.length ? gitSources(sourceRepos(values)) : undefined;
}
