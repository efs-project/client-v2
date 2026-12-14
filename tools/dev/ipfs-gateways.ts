// The local demo's IPFS gateways: `--ipfs-gateway <https origin>` (repeatable), or
// EFS_DEV_IPFS_GATEWAYS (space- or comma-separated). This launcher names none of its own.
//
// - Given: the generated efs.config.json lists exactly these for the dev network (an explicit list
//   replaces the client's default gateways: docs/design/reads.md, "Defaults that protect the
//   person"), and a pack's external (IPFS) steps are read back through them before they are
//   seeded. A picture the gateways don't serve is left out, saying which; the rest go on.
// - None given: the config is unchanged (the client's defaults apply), and the launcher hands the
//   engine no external step: nothing is published at an address that isn't pinned, and one line
//   says so.
// A picture left out is seeded as its small on-chain copy (the step's standIn), under the same
// name, so the folder has the same pictures either way: one entry per name, never both.
// The engine always reads an external step back before it publishes it (tools/seed/engine.ts):
// leaving one out is only this launcher's choice of which steps to hand it.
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
 * The step seeded in an external step's place: its small on-chain copy (Seed.standIns) as a file
 * step with the same id, folder and name, or nothing when the pack gives it none.
 */
export function standInFor(seed: Seed, step: ExternalStep): Step | undefined {
  const s = seed.standIns.get(step.id);
  return s && { id: step.id, by: step.by, do: 'file', in: step.in, name: step.name, ...s };
}

/** The seed with these external steps each replaced by its stand-in (left out without one). */
export function withStandIns(seed: Seed, ids: ReadonlySet<string>): Seed {
  return {
    ...seed,
    steps: seed.steps.flatMap((s) => {
      if (s.do !== 'external' || !ids.has(s.id)) return [s];
      const standIn = standInFor(seed, s);
      return standIn ? [standIn] : [];
    }),
  };
}

/** What the launcher shows for an external step it leaves out. */
export const insteadOf = (seed: Seed, step: ExternalStep): string =>
  seed.standIns.has(step.id) ? 'showing its small on-chain copy' : 'it has no small copy to show';

/**
 * The pack the launcher seeds: its external steps only where the gateways serve their bytes now
 * (each read back), every other one as its small on-chain copy, and a line for each change. With
 * no gateway, no external step is seeded and one line says how many.
 */
export async function chooseExternals(
  seed: Seed,
  origins: readonly string[],
  readBack: ReadBack,
): Promise<{ readonly seed: Seed; readonly lines: readonly string[] }> {
  const ext = seed.steps.filter((s): s is ExternalStep => s.do === 'external');
  if (ext.length === 0) return { seed, lines: [] };
  const lines: string[] = [];
  const out = new Set<string>();
  if (origins.length === 0) {
    for (const s of ext) out.add(s.id);
    const copies = ext.filter((s) => seed.standIns.has(s.id)).length;
    lines.push(
      `${ext.length} IPFS pictures not pinned / no gateway given (${IPFS_GATEWAY_FLAG}): showing ${copies === ext.length ? 'their' : `${copies} of their`} small on-chain copies.`,
    );
  } else
    for (const s of ext) {
      const r = await readBack(s);
      if (r.status === 'VERIFIED') continue;
      out.add(s.id);
      lines.push(
        `IPFS picture ${s.name}: ${origins.join(', ')} did not serve exactly its bytes (${r.status}); ${insteadOf(seed, s)}.`,
      );
    }
  return { seed: withStandIns(seed, out), lines };
}
