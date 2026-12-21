/** Where `copyItemsFromRoots` copies from, and to. */
export interface CopyOptions {
    /** Folders that hold item folders, in the order to read them. One that does not exist is passed over. */
    roots: string[];
    /** The store to copy into. Default: `resolveKiHome()`. It is made only when there is an item to copy. */
    home?: string;
}
/** What one run of `copyItemsFromRoots` did, item by item. Every list holds slugs unless it says otherwise. */
export interface CopyReport {
    /** Slugs copied into the store by this run. */
    copied: string[];
    /** Copied items that do not pass validation, with what is wrong. They are copied as they are, never changed. */
    incomplete: Array<{
        slug: string;
        problems: string[];
    }>;
    /** Slugs already in the store with the same files: nothing to do. */
    present: string[];
    /** Slugs already in the store with different files: both are kept, the store's copy is not touched. */
    conflicts: string[];
    /**
     * What was not copied, and why: a link, a special file, a folder whose name is not a slug, an item or a root that
     * could not be read (`name` is "." for a root). Plain files in a root are passed over without a word.
     */
    skipped: Array<{
        root: string;
        name: string;
        reason: string;
    }>;
    /** Roots that do not exist. That is the usual case for an old location, so it is not counted as skipped. */
    missingRoots: string[];
}
/**
 * Copies every item folder under `roots` that the store does not have yet. Each item is copied into a temp folder
 * in the store and renamed into place, so two runs at once leave one complete item: the run that loses the rename
 * removes its temp folder and counts the item as already there.
 *
 * One bad entry never stops the run: a root or an item that cannot be read is added to `skipped` with the reason,
 * and the rest is still copied. A store folder that cannot be made does stop it, with a `KiError` that says why.
 */
export declare function copyItemsFromRoots(options: CopyOptions): Promise<CopyReport>;
/** The counts as one line, for a log. */
export declare function formatCopyReport(report: CopyReport): string;
