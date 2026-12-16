// Upload: what a file's declared media type is, from its bytes. Pure, so each rule is tested.
//
// - A known byte signature (media.ts) decides, whatever the name or the browser says: a PNG
//   named "notes.txt" is image/png.
// - Text (valid UTF-8, no NUL) keeps the browser's type when it says something textual
//   ("text/markdown", "application/json"); a type claiming media or nothing becomes text/plain.
// - Anything else is unknown: no type is stored (the chain admits "" as unknown).
// - Every candidate goes through the SDK's normalizeMediaType (injected): its exact string is
//   stored; a type the chain would refuse is dropped (stored as unknown, said as "isn't
//   recognized"), with the chain's reason returned for diagnostics.
// The type is a hint for readers, never proof: the Preview checks bytes against it again.

import type { MediaTypeCheck } from '@efs/sdk/files';
import { classifyContent, PDF_MIME } from './preview-model.ts';

/** A file larger than this is never read here (it can only be linked): read only under 50 MB. */
export const UPLOAD_MAX_MB = 50;

export interface UploadType {
  /** The exact string to store ("" when unknown). */
  readonly mediaType: string;
  readonly from: 'signature' | 'text' | 'unknown';
  /** Why the browser's type was dropped, when the chain's grammar refused it. */
  readonly refused?: string;
}

const MEDIA_CLAIM = /^(image|audio|video)\//i;

export function uploadMediaType(
  bytes: Uint8Array,
  browserType: string,
  normalize: (input: string) => MediaTypeCheck,
): UploadType {
  const content = classifyContent(bytes);
  let candidate: string;
  let from: UploadType['from'];
  if (content.kind === 'media') {
    candidate = content.media.mime;
    from = 'signature';
  } else if (content.kind === 'pdf') {
    // A PDF by its own signature (%PDF-), binary or plain text alike, whatever the device says:
    // stored as application/pdf, so the Preview knows it before reading it (autoReadLimit).
    candidate = PDF_MIME;
    from = 'signature';
  } else if (content.kind === 'text') {
    const claimed = browserType.trim();
    candidate =
      claimed === '' || MEDIA_CLAIM.test(claimed) || /^application\/octet-stream/i.test(claimed)
        ? 'text/plain'
        : claimed;
    from = 'text';
  } else {
    return { mediaType: '', from: 'unknown' };
  }
  const check = normalize(candidate);
  return check.ok
    ? { mediaType: check.mediaType, from }
    : { mediaType: '', from: 'unknown', refused: check.reason };
}

/**
 * A file too large to read here (it can only be linked): its type as the device reports it, if
 * the chain's grammar admits it, else "" (unknown). Never from its bytes, which aren't read.
 */
export function declaredMediaType(
  browserType: string,
  normalize: (input: string) => MediaTypeCheck,
): string {
  const claimed = browserType.trim();
  if (claimed === '' || /^application\/octet-stream/i.test(claimed)) return '';
  const check = normalize(claimed);
  return check.ok ? check.mediaType : '';
}
