/** The lock of an item is the folder `.lock-<slug>` in the store root. */
export declare const LOCK_PREFIX = ".lock-";
/** The right to remove the lock of a process that is gone: `.clear-<slug>`, an empty folder only one process can make. */
export declare const CLEAR_PREFIX = ".clear-";
/** How long a write waits for the lock before it gives up. */
export declare const LOCK_WAIT_MS = 10000;
/** The file in a lock folder that says who holds it. copy.ts keeps its hands off a temp folder that holds one. */
export declare const OWNER_FILE = "owner.json";
/** How a write waits for an item's lock. */
export interface LockOptions {
    /** The longest wait, in milliseconds. Default: `LOCK_WAIT_MS`. */
    waitMs?: number;
}
/** Why the lock was not free: what the last look at it showed. */
export type LockHolder = {
    kind: 'this machine';
    pid: number;
} | {
    kind: 'gone';
    pid: number;
} | {
    kind: 'another machine';
    host: string;
} | {
    kind: 'no owner';
} | {
    kind: 'unreadable';
    code: string;
} | {
    kind: 'unknown';
};
/** The lock was not free within the waiting time. */
export declare class LockBusy extends Error {
    readonly holder: LockHolder;
    /** `holder` is what the last look at the lock showed, for the refusal message. */
    constructor(holder: LockHolder);
}
/** The entry at the lock's name is not a folder: a link or a file this package did not make. It is never touched. */
export declare class LockBlocked extends Error {
}
/**
 * True while somebody may hold the item's lock. For readers that want to know if a write is going on. Not held:
 * no lock, a lock without an owner, and a lock whose process was on this machine and is gone.
 */
export declare function lockIsHeld(o: {
    home: string;
    slug: string;
}): Promise<boolean>;
/**
 * Takes the lock of one item and returns the call that gives it back. Waits, trying again every few milliseconds,
 * for at most `waitMs`; then throws LockBusy, which says what held the lock at the last look. Throws LockBlocked at
 * once when the lock's name is a link or a file. The wait is measured with a clock that never steps.
 */
export declare function acquireLock(o: {
    home: string;
    slug: string;
} & LockOptions): Promise<() => Promise<void>>;
