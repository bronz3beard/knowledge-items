import { type ApprovalStatus, type StoreContext } from './types.js';
/** What a person was shown: the item's content hash and its updatedAt at that time. */
export interface SeenItem {
    contentHash: string;
    updatedAt: unknown;
}
/**
 * `KiService.setApproval` and `setApprovalIfUnchanged`. The record is replaced whole, `updatedAt` is set, and every
 * other field is kept. With `seen`, the item must still be what was shown, checked under the lock.
 */
export declare function setApproval(ctx: StoreContext, { slug, status, by, note, seen }: {
    slug: string;
    status: ApprovalStatus;
    by?: string;
    note?: string;
    seen?: SeenItem;
}): Promise<void>;
