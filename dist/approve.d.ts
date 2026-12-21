import { type ApprovalStatus, type StoreContext } from './types.js';
/** `KiService.setApproval`. The record is replaced whole, `updatedAt` is set, and every other field is kept. */
export declare function setApproval(ctx: StoreContext, { slug, status, by }: {
    slug: string;
    status: ApprovalStatus;
    by?: string;
}): Promise<void>;
