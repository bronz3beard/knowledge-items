import { type KiArtifact, type KiWriteResult, type StoreContext, type UpsertKiInput } from './types.js';
/**
 * `KiService.upsertKnowledgeItem`. The input is checked before the store folder is made, so a bad call creates
 * nothing. The store folder is made here, by the first create, because the lock lives in it.
 */
export declare function upsertKnowledgeItem(ctx: StoreContext, input: UpsertKiInput): Promise<KiWriteResult>;
/**
 * Updates an item that is there. The artifacts are written to a temp folder first and counted there, so two names
 * that are one file never reach the item. Then the artifacts in `remove` are moved out (a restore), the others are
 * placed one by one, and metadata.json last. A failure on the way undoes the steps already taken, newest first. If
 * an undo step fails too, the old copies are not deleted: they are kept in the store root and the error says where.
 */
export declare function replaceInPlace(ctx: StoreContext, o: {
    slug: string;
    itemDir: string;
    metadataText: string;
    artifacts: KiArtifact[];
    remove?: string[];
}): Promise<void>;
/**
 * Writes a temp file in the store root, then renames it over `target`. A rename replaces a file in one step, so a
 * reader sees the old text or the new one. The temp name is new each time (`wx` refuses one that is there).
 */
export declare function writeFileAtomic(ctx: StoreContext, { target, text }: {
    target: string;
    text: string;
}): Promise<void>;
