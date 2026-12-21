import { type KnowledgeItem, type StoreContext, type UpsertKiInput } from './types.js';
/**
 * Creates the item, or updates it. An update merges: every metadata field the input does not give is kept as it
 * is, known or not, and artifacts the input does not name stay in place. The whole call holds the item's lock.
 */
export declare function upsertKnowledgeItem(ctx: StoreContext, input: UpsertKiInput): Promise<KnowledgeItem>;
export declare function assertRealFolder(ctx: StoreContext, dir: string, slug: string): Promise<void>;
/** Writes a temp file in the store root, then renames it over `target`. */
export declare function writeFileAtomic(ctx: StoreContext, target: string, text: string): Promise<void>;
