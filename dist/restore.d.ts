import { type KnowledgeItem, type StoreContext } from './types.js';
/**
 * `KiService.restoreKnowledgeItem`: under the item's lock, saves the item as it is now, then makes it the saved
 * version: its metadata.json with a draft approval, a new updatedAt and contentHash, and exactly its artifacts.
 */
export declare function restoreKnowledgeItem(ctx: StoreContext, { slug, version }: {
    slug: string;
    version: string;
}): Promise<KnowledgeItem>;
