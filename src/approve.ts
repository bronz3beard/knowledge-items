// Approval: set the approval record of an item, under the item's lock. Only the record, updatedAt and (for an item
// written before content hashes) contentHash change. A human-approved record holds the hash of what was approved.
import * as path from 'node:path';
import { contentHash } from './content.js';
import { assertRealFolder } from './files.js';
import { locked } from './item-lock.js';
import { cleanApproval, refusal, validateMetadata } from './metadata.js';
import { assertSlug } from './paths.js';
import * as read from './read.js';
import { KiError, type ApprovalStatus, type StoreContext } from './types.js';
import * as write from './write.js';

/** What a person was shown: the item's content hash and its updatedAt at that time. */
export interface SeenItem {
  contentHash: string;
  updatedAt: unknown;
}

/**
 * `KiService.setApproval` and `setApprovalIfUnchanged`. The record is replaced whole, `updatedAt` is set, and every
 * other field is kept. With `seen`, the item must still be what was shown, checked under the lock.
 */
export async function setApproval(
  ctx: StoreContext,
  { slug, status, by, note, seen }: { slug: string; status: ApprovalStatus; by?: string; note?: string; seen?: SeenItem }
): Promise<void> {
  assertSlug(slug);
  const approval = cleanApproval({ status, by, note });
  const notFound = async (): Promise<KiError> => (await read.whyNoItem(ctx.home, slug)) ?? new KiError(await read.notFoundMessage(ctx.home, slug));
  // Looked up before the lock too: without an item there may be no store folder to hold a lock.
  if ((await read.readMetadata(ctx.home, slug)) === undefined) throw await notFound();
  const work = async (): Promise<void> => {
    const existing = await read.readMetadata(ctx.home, slug);
    if (existing === undefined) throw await notFound();
    await assertRealFolder(ctx, { dir: path.join(ctx.home, slug), slug });
    // The files as they are now: an approval is for this content, and never for content that is not what was written.
    const actual = typeof existing.summary === 'string' ? contentHash(existing.summary, await read.artifactFiles(ctx.home, slug)) : undefined;
    if (actual !== undefined && typeof existing.contentHash === 'string' && existing.contentHash !== actual) {
      throw new KiError(
        `"${slug}" was not changed: its summary or artifacts do not match its contentHash, so nobody can tell what would be approved. Run the validate command of the knowledge-items command line first.`
      );
    }
    if (seen !== undefined && (seen.updatedAt !== existing.updatedAt || (actual !== undefined && seen.contentHash !== actual))) {
      throw new KiError(`"${slug}" was not changed: it changed after the review file was written, so it is not what you read. Run review again.`);
    }
    const now = ctx.now().toISOString();
    const record = { status: approval.status, by: approval.by, timestamp: now, note: approval.note, ...(approval.status === 'human-approved' && actual !== undefined ? { approvedHash: actual } : {}) };
    const metadata = { ...existing, ...(actual !== undefined ? { contentHash: actual } : {}), approval: record, updatedAt: now };
    // The same rule as an update: never write what validate rejects.
    const problems = validateMetadata(metadata).errors;
    if (problems.length > 0) throw new KiError(refusal({ slug, problems, call: 'approve' }));
    await write.writeFileAtomic(ctx, { target: path.join(ctx.home, slug, 'metadata.json'), text: JSON.stringify(metadata, null, 2) });
  };
  await locked(ctx, { slug, work });
}
