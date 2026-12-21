import { type ApprovalStatus, type StoreContext } from './types.js';
/** Sets the approval record of an item. Every other field is kept. The call holds the item's lock. */
export declare function setApproval(ctx: StoreContext, { slug, status, by }: {
    slug: string;
    status: ApprovalStatus;
    by?: string;
}): Promise<void>;
