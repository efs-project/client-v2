// The local demo's IPFS gateways: `--ipfs-gateway <https origin>` (repeatable), or
// EFS_DEV_IPFS_GATEWAYS (space- or comma-separated). This launcher names none of its own.
//
// - Given: the generated efs.config.json lists exactly these for the dev network (an explicit list
//   replaces the client's default gateways: docs/design/reads.md, "Defaults that protect the
//   person"), and a pack's external (IPFS) steps are read back through them before they are
//   seeded. A picture the gateways don't serve is skipped, saying which; the rest go on.
// - None given: the config is unchanged (the client's defaults apply), and the launcher hands the
//   engine no external step: nothing is published for a picture that isn't pinned, and one line
//   says so.
// The engine always reads an external step back before it publishes it (tools/seed/engine.ts):
// skipping is only this launcher's choice of which steps to hand it.
import type { Seed, Step } from '../seed/content.ts';
import { gatewayOrigins, type ReadBack } from '../seed/engine.ts';

export const IPFS_GATEWAY_FLAG = '--ipfs-gateway';
export const IPFS_GATEWAY_ENV = 'EFS_DEV_IPFS_GATEWAYS';

/** The gateways given on the command line, then in the environment: https origins, checked. */
export function ipfsGatewaysFrom(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): string[] {
  const given: string[] = [];
  argv.forEach((a, i) => {
    if (a === IPFS_GATEWAY_FLAG) {
      const v = argv[i + 1];
      if (!v || v.startsWith('--')) throw new Error(`${IPFS_GATEWAY_FLAG} needs an https URL`);
      given.push(v);
    } else if (a.startsWith(`${IPFS_GATEWAY_FLAG}=`))
      given.push(a.slice(IPFS_GATEWAY_FLAG.length + 1));
  });
  given.push(...(env[IPFS_GATEWAY_ENV] ?? '').split(/[\s,]+/).filter(Boolean));
  try {
    return [...new Set(gatewayOrigins(given))];
  } catch (e) {
    throw new Error((e as Error).message.replace(/ Nothing was sent\.$/, ''));
  }
}

/** The dev network's ipfsGateways in efs.config.json (efs-config/1 endpoints), or nothing. */
export function ipfsGatewayConfig(
  origins: readonly string[],
): { ipfsGateways: { url: string; label: string }[] } | Record<string, never> {
  return origins.length
    ? { ipfsGateways: origins.map((o) => ({ url: `${o}/`, label: new URL(o).host })) }
    : {};
}

type ExternalStep = Extract<Step, { do: 'external' }>;

/**
 * The pack the launcher seeds: its external steps only where the gateways serve their bytes now
 * (each read back), and a line for what it left out. With no gateway, every external step is left
 * out and one line says how many, and what the folder shows instead.
 */
export async function chooseExternals(
  seed: Seed,
  origins: readonly string[],
  readBack: ReadBack,
): Promise<{ readonly seed: Seed; readonly lines: readonly string[] }> {
  const ext = seed.steps.filter((s): s is ExternalStep => s.do === 'external');
  if (ext.length === 0) return { seed, lines: [] };
  const lines: string[] = [];
  const drop = new Set<string>();
  if (origins.length === 0) {
    for (const s of ext) drop.add(s.id);
    const folders = new Set(ext.map((s) => s.in));
    const onChain = seed.steps.filter(
      (s) => s.do === 'file' && folders.has(s.in) && s.mediaType.startsWith('image/'),
    ).length;
    lines.push(
      `${ext.length} IPFS pictures skipped: not pinned / no gateway given (${IPFS_GATEWAY_FLAG}). The folder shows its ${onChain} on-chain pictures only.`,
    );
  } else
    for (const s of ext) {
      const r = await readBack(s);
      if (r.status === 'VERIFIED') continue;
      drop.add(s.id);
      lines.push(
        `IPFS picture ${s.name} skipped: ${origins.join(', ')} did not serve exactly its bytes (${r.status}).`,
      );
    }
  return {
    seed: { ...seed, steps: seed.steps.filter((s) => !drop.has(s.id)) },
    lines,
  };
}
