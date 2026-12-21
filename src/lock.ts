// One writer per item. A write takes the item's lock, a folder `.lock-<slug>` in the store root, and gives it back
// when it is done. Readers never take it. A dot name is not a slug, so the lock is never an item.
//
// The lock is made complete in a temp folder (with a file that says who holds it) and renamed into place. A rename
// onto a folder that holds something fails on every file system, so exactly one process gets the name, and a lock
// that can be seen always says whose it is.
//
// Looking at a lock and then removing it are two file calls, and nothing on a plain file system makes them one. So a
// lock is known by what cannot repeat (its folder's inode and its owner's token), a lock that is gone
// is never taken for a stale one, the right to clear one stale lock is a folder only one process can make, and what
// was moved away is deleted only after it is seen to be that lock.
//
// How old a lock is, is asked of one clock only: that of the file system the store is on. The time a holder writes
// into its lock is for people. A lock whose owner cannot be read (no permission, an I/O error) is not judged at all.
import { randomUUID } from 'node:crypto';
import { type Stats, constants as fsConstants } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export const LOCK_PREFIX = '.lock-';
/** The right to clear one stale lock: `.clear-<slug>.<lock id>.<n>`, an empty folder in the store root. */
export const CLEAR_PREFIX = '.clear-';
/** How long a write waits for the lock before it gives up. */
export const LOCK_WAIT_MS = 10_000;
/** A lock older than this, by the file system's clock, counts as left behind, even when its process seems to be there. */
export const LOCK_STALE_MS = 30_000;
/** A lock folder with no owner file, or with one that is not an owner, counts as left behind after it has stayed like that for this long. */
export const OWNERLESS_GRACE_MS = 1_000;
const RETRY_MS = 20;
const OWNER_FILE = 'owner.json';
/** Never through a link, and never waiting on a pipe. (Windows has neither flag.) */
const OWNER_OPEN = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0);
const OWNER_MAX_BYTES = 4096;
/** A token goes into a folder name, so it must be plain. This code writes a UUID. */
const TOKEN = /^[A-Za-z0-9-]{1,64}$/;
/** The number at the end of a clearing right. Any other ending is not a right of this package. */
const RIGHT_NUMBER = /^[1-9]\d{0,8}$/;

export interface LockOptions {
  waitMs?: number;
  staleMs?: number;
}

interface Owner {
  token: string;
  pid: number;
  host: string;
  at: string;
}

/** One lock folder as it was seen. The id cannot repeat: a later lock at the same name has another one. */
interface Seen {
  id: string;
  /** Undefined: there is no owner file, or it does not hold an owner. */
  owner: Owner | undefined;
  /** Set when the owner could not be read: the error's code. Such a lock is never judged and never touched. */
  unreadable?: string;
  /** When the file system says the folder was made. Undefined when it does not say. */
  madeMs: number | undefined;
}

/** The lock was not free within the waiting time. */
export class LockBusy extends Error {}
/** The entry at the lock's name is not a folder: a link or a file this package did not make. It is never touched. */
export class LockBlocked extends Error {}
/** The lock is there and could not be read for the whole waiting time, so nobody can say if it is held. `code` is the file system's error code. */
export class LockUnreadable extends Error {
  constructor(readonly code: string) {
    super(`the lock could not be read (${code})`);
  }
}

const tempName = (home: string): string => path.join(home, `.tmp-${randomUUID()}`);
const lstatIfThere = (target: string): Promise<Stats | undefined> => fs.lstat(target).catch(() => undefined);

/** The owner; undefined when there is no owner file or it does not hold an owner; or the code of the error that kept it from being read. */
async function readOwner(lock: string): Promise<Owner | undefined | { unreadable: string }> {
  let text: string;
  try {
    const handle = await fs.open(path.join(lock, OWNER_FILE), OWNER_OPEN);
    try {
      // A folder, a pipe or a device at the owner's name is "not an owner".
      if (!(await handle.stat()).isFile()) return undefined;
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(OWNER_MAX_BYTES), 0, OWNER_MAX_BYTES, 0);
      text = buffer.toString('utf8', 0, bytesRead);
    } finally {
      await handle.close();
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? 'unknown';
    // So is a link (ELOOP, or EMLINK on some systems) and a socket (ENXIO, EOPNOTSUPP; macOS gives errno 102, for
    // which Node has no name). Everything else says nothing about the lock.
    const socketOnMac = process.platform === 'darwin' && (error as NodeJS.ErrnoException).errno === -102;
    return socketOnMac || ['ENOENT', 'EISDIR', 'ELOOP', 'EMLINK', 'ENXIO', 'EOPNOTSUPP'].includes(code) ? undefined : { unreadable: code };
  }
  try {
    const owner = JSON.parse(text) as Partial<Owner> | null;
    const whole = typeof owner?.token === 'string' && TOKEN.test(owner.token) && typeof owner.pid === 'number' && typeof owner.host === 'string' && typeof owner.at === 'string';
    return whole ? (owner as Owner) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * What is at the lock's name: 'free' when nothing is, the lock when one folder was there before and after its owner
 * was read, and undefined when it changed in between (the caller looks again). A link or a file is never read.
 */
async function look(lock: string): Promise<Seen | 'free' | undefined> {
  const before = await lstatIfThere(lock);
  if (before === undefined) return 'free';
  if (!before.isDirectory()) throw new LockBlocked();
  const read = await readOwner(lock);
  const after = await lstatIfThere(lock);
  if (after === undefined || !after.isDirectory() || after.ino !== before.ino || after.birthtimeMs !== before.birthtimeMs) return undefined;
  const owner = read !== undefined && 'unreadable' in read ? undefined : read;
  // The later of the two times, so that a time somebody set back does not make a lock old. Without a birth time
  // (some file systems give 0) the age is not known. Where the birth time is really the time of the last change
  // to the folder, the age counts from the rename into place: never older than it is.
  const madeMs = before.birthtimeMs > 0 ? Math.max(before.birthtimeMs, before.mtimeMs) : undefined;
  const unreadable = read !== undefined && 'unreadable' in read ? read.unreadable : undefined;
  // The token makes the id of an owned lock. The birth time is left out: where Node cannot ask for the real one it
  // gives the time of the last change, which every rename moves. A lock without an owner is known by its modified
  // time, and one that cannot be read never has the id of one that could. Those two are joined with "_", which no
  // token can hold, so no owner file can be written that gives the same id.
  const ownerless = `${before.ino}_${Math.trunc(before.mtimeMs)}_${unreadable !== undefined ? 'unreadable' : 'none'}`;
  return { id: owner !== undefined ? `${before.ino}-${owner.token}` : ownerless, owner, unreadable, madeMs };
}

function processIsThere(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // No permission to signal it still means it is there.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Made on this machine by a process that is gone. */
const holderIsGone = (owner: Owner): boolean => owner.host === os.hostname() && !processIsThere(owner.pid);

/** What the file system's clock says now: the time it gives a folder made this moment. Undefined when none can be made. */
type FsNow = (fresh?: boolean) => Promise<number | undefined>;

/**
 * Asks the file system by making and removing one temp folder. The first reading is kept and counted on from with
 * a clock that never steps; `fresh` asks again. The clock of this process (Date) is not used.
 */
function fsClock(home: string): FsNow {
  let kept: { fsMs: number; at: number } | undefined;
  const ask = async (): Promise<{ fsMs: number; at: number } | undefined> => {
    const probe = tempName(home);
    try {
      await fs.mkdir(probe);
      return { fsMs: (await fs.lstat(probe)).mtimeMs, at: performance.now() };
    } catch {
      return undefined;
    } finally {
      await fs.rmdir(probe).catch(() => undefined);
    }
  };
  return async (fresh = false) => {
    if (fresh) return (await ask())?.fsMs;
    kept ??= await ask();
    return kept === undefined ? undefined : kept.fsMs + (performance.now() - kept.at);
  };
}

/**
 * Older than the stale age by the file system's clock: by the reading this writer kept, and by a fresh one too, so
 * that a clock set back in between does not make a new lock old. Never true on a time that is missing or lies in
 * the future.
 */
async function isOld(madeMs: number | undefined, fsNow: FsNow, staleMs: number): Promise<boolean> {
  if (madeMs === undefined) return false;
  for (const fresh of [false, true]) {
    const now = await fsNow(fresh);
    if (now === undefined || now - madeMs <= staleMs) return false;
  }
  return true;
}

async function tryTake(home: string, lock: string): Promise<string | undefined> {
  const owner: Owner = { token: randomUUID(), pid: process.pid, host: os.hostname(), at: new Date().toISOString() };
  const temp = tempName(home);
  try {
    // A failure here (no store, no permission) is a real error.
    await fs.mkdir(temp);
    await fs.writeFile(path.join(temp, OWNER_FILE), JSON.stringify(owner));
    try {
      await fs.rename(temp, lock);
    } catch (error) {
      // The name is taken: another process got it first. POSIX says ENOTEMPTY or EEXIST (ENOTDIR for a link or a
      // file), Windows says EPERM or EACCES.
      if (['ENOTEMPTY', 'EEXIST', 'ENOTDIR', 'EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) return undefined;
      throw error;
    }
    return owner.token;
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}

/**
 * The right to clear the lock `id`: the folder `<prefix><n>`, which only one process can make. A right that is
 * older than the stale age belongs to a process that died while clearing; then, and only then, the next number may
 * be made. Returns the folder made, or undefined when another process has the right.
 */
async function winRight(home: string, prefix: string, staleMs: number, fsNow: FsNow): Promise<string | undefined> {
  const endings = (await fs.readdir(home)).filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length));
  const top = Math.max(0, ...endings.filter((ending) => RIGHT_NUMBER.test(ending)).map(Number));
  if (top > 0) {
    const st = await lstatIfThere(path.join(home, `${prefix}${top}`));
    if (st === undefined || !(await isOld(st.mtimeMs, fsNow, staleMs))) return undefined;
  }
  const mine = path.join(home, `${prefix}${top + 1}`);
  return fs.mkdir(mine).then(() => mine, () => undefined);
}

/**
 * Moves what is at the lock's name away and deletes it, if it is the lock `id`. Anything else that was moved is put
 * back and never deleted. If the name was taken in that moment the moved folder stays under its temp name: its
 * owner has then lost the lock and says so when it is done (see `release`).
 */
async function removeLock(home: string, lock: string, id: string): Promise<boolean> {
  const gone = tempName(home);
  try {
    await fs.rename(lock, gone);
  } catch {
    return false;
  }
  const moved = await look(gone).catch(() => undefined);
  if (moved !== undefined && moved !== 'free' && moved.id === id) {
    // What cannot be deleted goes back to its name, and the lock is not taken.
    const deleted = await fs.rm(gone, { recursive: true, force: true }).then(() => true, () => false);
    if (deleted) return true;
  }
  await fs.rename(gone, lock).catch(() => undefined);
  return false;
}

/** Removes the lock that was seen, if this process gets the right to and the same lock is still there. */
async function clearStale(o: { home: string; slug: string; lock: string; seen: Seen; staleMs: number; fsNow: FsNow }): Promise<void> {
  const prefix = `${CLEAR_PREFIX}${o.slug}.${o.seen.id}.`;
  const right = await winRight(o.home, prefix, o.staleMs, o.fsNow);
  if (right === undefined) return;
  let cleared = false;
  try {
    const again = await look(o.lock).catch(() => undefined);
    if (again !== undefined && again !== 'free' && again.id === o.seen.id) cleared = await removeLock(o.home, o.lock, o.seen.id);
  } finally {
    // That lock is gone for good (its id cannot come back), so its rights are of no more use: this one, and after
    // a clearing those of processes that died before.
    const rights = cleared ? (await fs.readdir(o.home)).filter((name) => name.startsWith(prefix)).map((name) => path.join(o.home, name)) : [right];
    for (const one of rights) await fs.rmdir(one).catch(() => undefined);
  }
}

/**
 * Gives the lock back. Never fails the write that is already done: a lock that is no longer ours, or that this
 * process can no longer read or remove, is reported on stderr.
 */
async function release(o: { home: string; slug: string; lock: string; token: string }): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const seen = await look(o.lock).catch(() => undefined);
    if (seen !== undefined && seen !== 'free' && seen.owner?.token === o.token && (await removeLock(o.home, o.lock, seen.id))) return;
    await sleep(RETRY_MS);
  }
  process.stderr.write(
    `knowledge-items: the lock of "${o.slug}" could not be given back when its write ended: it was no longer held by this process, or it could not be read, or it could not be removed. Another process may have written the item at the same time.\n`
  );
}

/**
 * True while a process that may be alive holds the item's lock. For readers that want to know if a write is going
 * on. A reader writes nothing, so it does not ask the file system's clock: a lock counts as held unless its process
 * was on this machine and is gone. A lock that cannot be read counts as held.
 */
export async function lockIsHeld(o: { home: string; slug: string }): Promise<boolean> {
  const seen = await look(path.join(o.home, `${LOCK_PREFIX}${o.slug}`)).catch(() => undefined);
  if (seen === undefined || seen === 'free') return false;
  return seen.unreadable !== undefined || (seen.owner !== undefined && !holderIsGone(seen.owner));
}

/**
 * Takes the lock of one item and returns the call that gives it back. Waits, trying again every few milliseconds,
 * for at most `waitMs`; then throws LockBusy, or LockUnreadable when the lock could not be read to the end. Throws
 * LockBlocked at once when the lock's name is a link or a file. The wait is measured with a clock that never steps.
 */
export async function acquireLock(o: { home: string; slug: string } & LockOptions): Promise<() => Promise<void>> {
  const lock = path.join(o.home, `${LOCK_PREFIX}${o.slug}`);
  const staleMs = o.staleMs ?? LOCK_STALE_MS;
  const deadline = performance.now() + (o.waitMs ?? LOCK_WAIT_MS);
  const fsNow = fsClock(o.home);
  let ownerless: { id: string; since: number } | undefined;
  for (;;) {
    let unreadable: string | undefined;
    const seen = await look(lock);
    if (seen === 'free') {
      const token = await tryTake(o.home, lock);
      if (token !== undefined) return () => release({ home: o.home, slug: o.slug, lock, token });
    } else if (seen?.unreadable !== undefined) {
      // Nobody can say whose it is or if it is held: it stays, and this writer looks again.
      unreadable = seen.unreadable;
      ownerless = undefined;
    } else if (seen !== undefined) {
      // This code never makes a lock without an owner. One that stays without for the grace time is somebody's leftover.
      if (seen.owner !== undefined) ownerless = undefined;
      else if (ownerless?.id !== seen.id) ownerless = { id: seen.id, since: performance.now() };
      const stale =
        seen.owner === undefined ? performance.now() - (ownerless?.since ?? performance.now()) >= OWNERLESS_GRACE_MS : holderIsGone(seen.owner) || (await isOld(seen.madeMs, fsNow, staleMs));
      // A clearing that fails on the file system (the store cannot be listed) clears nothing; the writer goes on waiting.
      if (stale) await clearStale({ home: o.home, slug: o.slug, lock, seen, staleMs, fsNow }).catch(() => undefined);
    }
    if (performance.now() >= deadline) throw unreadable !== undefined ? new LockUnreadable(unreadable) : new LockBusy();
    await sleep(RETRY_MS + Math.random() * RETRY_MS);
  }
}
