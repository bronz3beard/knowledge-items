// Approval: set the approval record of an item, under the item's lock. Only the record and updatedAt change.
import * as path from 'node:path';
import { assertRealFolder } from './files.js';
import { locked } from './item-lock.js';
import { cleanApproval, refusal, validateMetadata } from './metadata.js';
import { assertSlug } from './paths.js';
import * as read from './read.js';
import { KiError, type ApprovalStatus, type StoreContext } from './types.js';
import * as write from './write.js';

/** `KiService.setApproval`. The record is replaced whole, `updatedAt` is set, and every other field is kept. */
export async function setApproval(ctx: StoreContext, { slug, status, by }: { slug: string; status: ApprovalStatus; by?: string }): Promise<void> {
  assertSlug(slug);
  const approval = cleanApproval({ status, by });
  const notFound = async (): Promise<KiError> => (await read.whyNoItem(ctx.home, slug)) ?? new KiError(await read.notFoundMessage(ctx.home, slug));
  // Looked up before the lock too: without an item there may be no store folder to hold a lock.
  if ((await read.readMetadata(ctx.home, slug)) === undefined) throw await notFound();
  const work = async (): Promise<void> => {
    const existing = await read.readMetadata(ctx.home, slug);
    if (existing === undefined) throw await notFound();
    await assertRealFolder(ctx, { dir: path.join(ctx.home, slug), slug });
    const now = ctx.now().toISOString();
    const metadata = { ...existing, approval: { status: approval.status, by: approval.by, timestamp: now }, updatedAt: now };
    // The same rule as an update: never write what validate rejects.
    const problems = validateMetadata(metadata).errors;
    if (problems.length > 0) throw new KiError(refusal({ slug, problems, call: 'approve' }));
    await write.writeFileAtomic(ctx, { target: path.join(ctx.home, slug, 'metadata.json'), text: JSON.stringify(metadata, null, 2) });
  };
  await locked(ctx, { slug, work });
}
