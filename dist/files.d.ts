import { type Stats } from 'node:fs';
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
/** lstat of an entry; undefined only when it is not there. No permission is an error, never "missing". */
export declare function lstatIfThere(target: string, unreadable: string): Promise<Stats | undefined>;
