import { type KnowledgeItem, type StoreContext, type UpsertKiInput } from './types.js';
/**
 * `KiService.upsertKnowledgeItem`. The input is checked before the store folder is made, so a bad call creates
 * nothing. The store folder is made here, by the first create, because the lock lives in it.
 */
export declare function upsertKnowledgeItem(ctx: StoreContext, input: UpsertKiInput): Promise<KnowledgeItem>;
/**
 * Writes a temp file in the store root, then renames it over `target`. A rename replaces a file in one step, so a
 * reader sees the old text or the new one. The temp name is new each time (`wx` refuses one that is there).
 */
export declare function writeFileAtomic(ctx: StoreContext, { target, text }: {
    target: string;
    text: string;
}): Promise<void>;
