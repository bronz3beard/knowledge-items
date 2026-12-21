export declare const LOCK_PREFIX = ".lock-";
/** The right to clear one stale lock: `.clear-<slug>.<lock id>.<n>`, an empty folder in the store root. */
export declare const CLEAR_PREFIX = ".clear-";
/** How long a write waits for the lock before it gives up. */
export declare const LOCK_WAIT_MS = 10000;
/** A lock older than this, by the file system's clock, counts as left behind, even when its process seems to be there. */
export declare const LOCK_STALE_MS = 30000;
/** A lock folder with no owner file, or with one that is not an owner, counts as left behind after it has stayed like that for this long. */
export declare const OWNERLESS_GRACE_MS = 1000;
export interface LockOptions {
    waitMs?: number;
    staleMs?: number;
}
/** The lock was not free within the waiting time. */
export declare class LockBusy extends Error {
}
/** The entry at the lock's name is not a folder: a link or a file this package did not make. It is never touched. */
export declare class LockBlocked extends Error {
}
/** The lock is there and could not be read for the whole waiting time, so nobody can say if it is held. `code` is the file system's error code. */
export declare class LockUnreadable extends Error {
    readonly code: string;
    constructor(code: string);
}
/**
 * True while a process that may be alive holds the item's lock. For readers that want to know if a write is going
 * on. A reader writes nothing, so it does not ask the file system's clock: a lock counts as held unless its process
 * was on this machine and is gone. A lock that cannot be read counts as held.
 */
export declare function lockIsHeld(o: {
    home: string;
    slug: string;
}): Promise<boolean>;
/**
 * Takes the lock of one item and returns the call that gives it back. Waits, trying again every few milliseconds,
 * for at most `waitMs`; then throws LockBusy, or LockUnreadable when the lock could not be read to the end. Throws
 * LockBlocked at once when the lock's name is a link or a file. The wait is measured with a clock that never steps.
 */
export declare function acquireLock(o: {
    home: string;
    slug: string;
} & LockOptions): Promise<() => Promise<void>>;
