// Which steps of a seed are done, and what they made: progress.json in the run's state folder,
// written atomically and durably (a temporary file, fsynced, then a rename, and the folder fsynced)
// before and after every send. It is bound to one chain, one deployment (realm) and one pair of
// curator accounts, so a state folder can never steer a run on another network or for other keys.
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import type { CuratorKey, Step } from './content.ts';

export const PROGRESS_SCHEMA = 'efs-seed-progress/1';

/** What a step made: a folder's ref, a file's subject and revision, or nothing to refer to. */
export type StepOut =
  | {
      readonly kind: 'folder';
      /** A folder record, a shared path or the shared root (path and root steps send nothing). */
      readonly ref:
        | { kind: 'folder'; directory: string; owner?: string }
        | { kind: 'path'; words: readonly string[] }
        | { kind: 'root' };
    }
  | { readonly kind: 'file'; readonly subject: string; readonly revision: string }
  | { readonly kind: 'edit'; readonly subject: string; readonly revision: string }
  | { readonly kind: 'link' | 'tag' | 'adopt' | 'vote' | 'mark' | 'move' };

/** One transaction a step sent; gas figures as decimal strings once its receipt was read. */
export interface TxRecord {
  readonly hash: string;
  readonly gasLimit: string;
  readonly gasUsed?: string;
  readonly gasPrice?: string;
  readonly ok?: boolean;
}

export type StepRecord =
  | {
      readonly state: 'started';
      readonly digest: string;
      /**
       * The step's recorded outputs: its first plan's, until a save of it lands. A step planned again (its first
       * plan never reached the chain, or a stale read refused it) keeps these until the new plan's save lands
       * (`planned`): a step that did land is then still recognised by what it made (engine.ts).
       */
      readonly out: StepOut;
      /** A newer plan's outputs, while its save is being sent; they replace `out` only once it lands. */
      readonly planned?: StepOut;
      /** SHA-256 of the exact counted poll, including finalized generation scope. */
      readonly pollDigest?: string;
      readonly parts: number;
      readonly sequenceId?: string;
      readonly txs?: readonly TxRecord[];
    }
  | {
      readonly state: 'done';
      readonly digest: string;
      readonly out: StepOut;
      readonly parts: number;
      readonly sequenceId?: string;
      readonly txs: readonly TxRecord[];
      /** False when the step was settled after a restart: its transactions were not all seen. */
      readonly measured: boolean;
    };

export interface Binding {
  readonly chainId: number;
  readonly realmId: string;
  readonly accounts: Readonly<Record<CuratorKey, string>>;
}

export interface Progress {
  get(id: string): StepRecord | undefined;
  put(id: string, record: StepRecord): void;
  all(): Readonly<Record<string, StepRecord>>;
  /** A step's own digest: a saved step whose content changed is refused, never sent again. */
  stepDigest(step: Step): string;
}

const digestOf = (step: Step) => createHash('sha256').update(JSON.stringify(step)).digest('hex');

/** Progress kept in memory only (the local demo: a fresh chain every time). */
export function memoryProgress(): Progress {
  const steps: Record<string, StepRecord> = {};
  return {
    get: (id) => steps[id],
    put: (id, r) => {
      steps[id] = r;
    },
    all: () => steps,
    stepDigest: digestOf,
  };
}

/**
 * Progress in `dir`/progress.json (created, mode 700, when missing). Throws when the file there is
 * for another chain, deployment or pair of accounts.
 */
export function loadProgress(dir: string, binding: Binding) {
  const path = join(dir, 'progress.json');
  const bound = {
    chainId: binding.chainId,
    realmId: binding.realmId.toLowerCase(),
    accounts: { a: binding.accounts.a.toLowerCase(), b: binding.accounts.b.toLowerCase() },
  };
  let steps: Record<string, StepRecord> = {};
  if (existsSync(path)) {
    const doc = JSON.parse(readFileSync(path, 'utf8')) as {
      schema?: string;
      binding?: typeof bound;
      steps?: Record<string, StepRecord>;
    };
    if (doc.schema !== PROGRESS_SCHEMA)
      throw new Error(`${path} is not an ${PROGRESS_SCHEMA} file`);
    if (JSON.stringify(doc.binding) !== JSON.stringify(bound))
      throw new Error(
        `${path} is for chain ${doc.binding?.chainId}, realm ${doc.binding?.realmId}, curators ${doc.binding?.accounts.a} and ${doc.binding?.accounts.b}: not this run. Use another --state folder. Nothing was sent.`,
      );
    steps = doc.steps ?? {};
  }
  return { path, bound, steps };
}

export function fileProgress(dir: string, binding: Binding): Progress {
  const { path, bound, steps } = loadProgress(dir, binding);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Durably (FIX 4): the file's bytes, then the rename, each on disk before a send can follow, so a
  // power cut never leaves an empty or older record than what was sent.
  const save = () => {
    const tmp = `${path}.${process.pid}.tmp`;
    const fd = openSync(tmp, 'w', 0o600);
    try {
      writeFileSync(
        fd,
        `${JSON.stringify({ schema: PROGRESS_SCHEMA, binding: bound, steps }, null, 2)}\n`,
      );
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, path);
    const d = openSync(dir, 'r');
    try {
      fsyncSync(d);
    } finally {
      closeSync(d);
    }
  };
  return {
    get: (id) => steps[id],
    put: (id, r) => {
      steps[id] = r;
      save();
    },
    all: () => steps,
    stepDigest: digestOf,
  };
}
