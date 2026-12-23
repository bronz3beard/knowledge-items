import { type StoreContext } from './types.js';
/**
 * Copies the item as it is now into a new version folder, then deletes the oldest beyond KEEP_VERSIONS. The copy is
 * made in a temp folder (a dot name, which no listing of versions shows) and renamed into place. The caller holds
 * the item's lock.
 */
export declare function saveVersion(ctx: StoreContext, slug: string): Promise<void>;
