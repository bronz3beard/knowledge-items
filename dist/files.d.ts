import { type Stats } from 'node:fs';
import { KiError, type StoreContext } from './types.js';
/** True when `error` is a file-system error with one of these codes. */
export declare const hasCode: (error: unknown, ...codes: string[]) => boolean;
/** True when renaming a folder to `target` failed because `target` is already there. */
export declare function renameLostToExisting(error: unknown, target: string): Promise<boolean>;
/**
 * Makes `target` from `source` only when nothing is there: a hard link, which the disk refuses with EEXIST when the
 * name, or a name it treats as the same, is taken. Where a link cannot be made (a disk without links, a locked
 * source), an exclusive copy does the same.
 */
export declare function placeIfFree(source: string, target: string): Promise<void>;
/** The error for a store folder that is there, or may be, but cannot be read or reached, for example for lack of permission. */
export declare const storeCannotBeRead: (home: string, error: unknown) => KiError;
/**
 * The error to throw when something is at the store's path but it is not a folder: a file, or a link to nothing or
 * to a file. A link whose folder cannot be reached, or a store whose path cannot be followed, for example for lack
 * of permission, is said as that: it may be a good store. So is a file above the store's path. Undefined when the
 * store is a folder (or a link to one), or when nothing is there.
 */
export declare function storeNotAFolder(home: string): Promise<KiError | undefined>;
/** True when nothing at all is at the store's path. Most users never make a store, so that is a normal state. */
export declare const storeIsMissing: (home: string) => Promise<boolean>;
/**
 * The error for a store folder that cannot be made. ENOTDIR from making it means a part of its path is not a folder:
 * not always a file, as a link to nothing above it gives it too.
 */
export declare function storeCannotBeMade(home: string, error: unknown): KiError;
/** Makes the store folder when it is not there. Throws a `KiError` that says why when it cannot be made. */
export declare function makeStore(home: string): Promise<void>;
/** Refuses to write into an item whose folder, or whose `artifacts` entry, is a link or a file: it is not ours to follow. */
export declare function assertRealFolder(ctx: StoreContext, { dir, slug }: {
    dir: string;
    slug: string;
}): Promise<void>;
/**
 * lstat of an entry; undefined only when it is not there. No permission is an error, never "missing": the one
 * `unreadable` makes from the file system's error.
 */
export declare function lstatIfThere(target: string, unreadable: (error: unknown) => KiError): Promise<Stats | undefined>;
