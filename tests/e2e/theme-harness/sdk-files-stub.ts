// Stands in for '@efs/sdk/files' in the theme test page: a folder of files held in memory, read
// as VERIFIED bytes. Only the calls theme-load.ts makes, with the result shapes the SDK documents
// (status, stage, file.size as a bigint).

const files = new Map<string, Uint8Array>();

/** The test folder: path ("themes/night.css") or a revision ("rev:…") to bytes. */
export function setFiles(entries: Record<string, string | number[]>): void {
  files.clear();
  for (const [path, value] of Object.entries(entries))
    files.set(
      path,
      typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value),
    );
}

interface Opts {
  readonly maxBytes?: bigint;
}

const opened = (bytes: Uint8Array) => ({ size: BigInt(bytes.length), bytes });

export async function openFile(_efs: unknown, ref: { recordId: string }) {
  const bytes = files.get(`rev:${ref.recordId}`);
  return bytes ? { status: 'PRESENT', file: opened(bytes) } : { status: 'MISSING' };
}

export async function readBytes(_efs: unknown, file: { bytes: Uint8Array }, o: Opts = {}) {
  if (o.maxBytes !== undefined && BigInt(file.bytes.length) > o.maxBytes)
    return { grade: 'TOO_LARGE' };
  return { grade: 'VERIFIED', bytes: file.bytes };
}

export async function readPath(_efs: unknown, names: readonly string[], o: Opts = {}) {
  const bytes = files.get(names.join('/'));
  if (!bytes) return { stage: 'path', status: 'MISSING' };
  if (o.maxBytes !== undefined && BigInt(bytes.length) > o.maxBytes)
    return { stage: 'bytes', status: 'TOO_LARGE', file: opened(bytes) };
  return { stage: 'bytes', status: 'VERIFIED', bytes, file: opened(bytes) };
}
