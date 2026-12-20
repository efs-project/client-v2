// Builds the vote press test page's script (entry.ts) once per worker, in memory, with the same Vite
// the client builds with. '@efs/sdk/integrations/biomapper' is the in-memory stub; nothing else is replaced.

import { fileURLToPath } from 'node:url';
import { build, type Rollup } from 'vite';

let built: Promise<string> | undefined;

export function voteHarnessScript(): Promise<string> {
  built ??= (async () => {
    const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
    const out = (await build({
      configFile: false,
      logLevel: 'silent',
      root: here('../../../apps/web/'),
      resolve: { alias: { '@efs/sdk/integrations/biomapper': here('./sdk-biomapper-stub.ts') } },
      build: {
        write: false,
        minify: false,
        lib: { entry: here('./entry.ts'), formats: ['es'], fileName: 'harness' },
        rollupOptions: { output: { codeSplitting: false } },
      },
    })) as Rollup.RollupOutput[] | Rollup.RollupOutput;
    const outputs = Array.isArray(out) ? out : [out];
    const chunk = outputs
      .flatMap((o) => o.output)
      .find((c): c is Rollup.OutputChunk => c.type === 'chunk' && c.isEntry);
    if (!chunk) throw new Error('the vote harness did not build');
    return chunk.code;
  })();
  return built;
}
