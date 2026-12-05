// `node tools/dev/record-trail-reads.ts`: records the folder trail's downward lookups on a fresh
// @efs/fixture chain, for `apps/web/src/apps/files/folder-trail.test.ts` to replay. The test feeds
// followsDown the SDK's real lookupEntry answers (never hand-built ones):
// - a folder id no record has: INVALID, NO_RECORD, retry "transient" (sdk-v2 2775069);
// - a record of another Type (a seed file's head revision): INVALID, UNSUPPORTED_PROFILE, "never".
// Each lookup is made exactly as followsDown makes it (in the default Lens), so a replay matches.
// Needs anvil (as `pnpm test:e2e:live` does). Never edit the output by hand: record it again.

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startFixtureChain } from '@efs/fixture';
import { createEfs } from '@efs/sdk';
import { type FolderRef, lookupEntry } from '@efs/sdk/files';
import { type RpcTranscript, recordingFetch } from '@efs/sdk/testing';

/** A folder id no record has (the test reads it from the transcript's `ids`). */
const NOWHERE = `0x${'4e'.repeat(32)}`;

const OUT = fileURLToPath(
  new URL('../../tests/e2e/transcripts/unit-trail-reads.json', import.meta.url),
);

async function main(): Promise<void> {
  const chain = await startFixtureChain(
    process.env.ANVIL_PATH ? { anvilPath: process.env.ANVIL_PATH } : {},
  );
  try {
    const recording = recordingFetch(fetch as never);
    const efs = createEfs({
      rpcs: [chain.rpcUrl],
      deployment: chain.deployment as never,
      fetch: recording.fetch,
    });
    const revision = chain.seed.files[0]?.headRecordId;
    if (!revision) throw new Error('the fixture seed has no file');
    const steps: string[] = [];
    for (const [label, directory] of [
      ['nowhere', NOWHERE],
      ['revision', revision],
    ] as const) {
      const folder = { kind: 'folder', directory } as unknown as FolderRef;
      const answer = await lookupEntry(efs, { folder, name: 'x' }, { lens: efs.lens.default });
      const code = answer.status === 'INVALID' ? answer.reason.code : '';
      steps.push(`lookupEntry(${label}, "x") in the default Lens: ${answer.status} ${code}`);
    }
    const transcript: RpcTranscript & { readonly deployment: unknown } = {
      schema: 'efs-sdk-rpc-transcript/1',
      case: 'unit-trail-reads',
      note: "The folder trail's downward lookups on a fresh @efs/fixture chain (tools/dev/record-trail-reads.ts).",
      contractsCommit: chain.contracts.commit,
      ids: { nowhere: NOWHERE, revision },
      steps,
      calls: recording.calls,
      deployment: chain.deployment,
    };
    writeFileSync(OUT, `${JSON.stringify(transcript, null, 2)}\n`);
    console.log(steps.join('\n'));
    console.log(`wrote ${OUT}`);
  } finally {
    await chain.stop();
  }
}

await main();
