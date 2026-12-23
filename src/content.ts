// What an item says, as values: the content hash that shows a change to its files, and the words that search and
// the near-duplicate check compare. Nothing here touches the disk.
import { createHash } from 'node:crypto';

/** The form of `contentHash` and `approval.approvedHash`. */
export const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;

/** Two items whose words overlap by at least this much (Jaccard: shared words / all their words) are similar. */
export const SIMILAR_THRESHOLD = 0.5;

/** An artifact as bytes, for the hash. */
export interface ArtifactBytes {
  name: string;
  bytes: Buffer;
}

/**
 * The content hash of an item, in the byte format of "Content hash" in spec/format-v1.md: the line `ki-content-v1`,
 * then a record for the summary and, for each artifact sorted by the UTF-8 bytes of its name, a record for the name
 * and one for the content. A record is `<label> <byte length>\n<bytes>\n`.
 */
export function contentHash(summary: string, artifacts: readonly ArtifactBytes[]): string {
  const hash = createHash('sha256');
  hash.update('ki-content-v1\n');
  const record = (label: string, bytes: Buffer): void => {
    hash.update(`${label} ${bytes.length}\n`);
    hash.update(bytes);
    hash.update('\n');
  };
  record('summary', Buffer.from(summary));
  const sorted = artifacts.map((a) => ({ name: Buffer.from(a.name), bytes: a.bytes })).sort((a, b) => Buffer.compare(a.name, b.name));
  for (const artifact of sorted) {
    record('name', artifact.name);
    record('content', artifact.bytes);
  }
  return `sha256:${hash.digest('hex')}`;
}

/** The words of a text: runs of letters and digits, in lower case. A slug's hyphens part its words. */
export function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Shared words over all words of the two sets: 0 when both are empty. */
export function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  const all = a.size + b.size - shared;
  return all === 0 ? 0 : shared / all;
}

/** The words the near-duplicate check compares: the slug's and the summary's. The format has no title: the slug is it. */
export const itemWords = (slug: string, summary: unknown): Set<string> => new Set(words(`${slug} ${typeof summary === 'string' ? summary : ''}`));
