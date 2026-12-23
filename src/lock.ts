// One writer per item. A write takes the item's lock, a folder `.lock-<slug>` in the store root, and gives it back
// when it is done. Readers never take it. A dot name is not a slug, so the lock is never an item.
//
// The lock is made complete in a temp folder (with a file that says who holds it) and renamed into place. A rename
// onto a folder that holds something fails on every file system, so exactly one process gets the name, and a lock
// that can be seen always says whose it is.
//
// A lock that was left behind is removed by this code in one case only: its owner file can be read, it names this
// machine, and that process is gone. Every other lock stays until a person deletes it; the write fails and says so.
import { randomUUID } from 'node:crypto';
import { type Stats, constants as fsConstants } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/** The lock of an item is the folder `.lock-<slug>` in the store root. */
export const LOCK_PREFIX = '.lock-';
/** The right to remove the lock of a process that is gone: `.clear-<slug>`, an empty folder only one process can make. */
export const CLEAR_PREFIX = '.clear-';
/** How long a write waits for the lock before it gives up. */
export const LOCK_WAIT_MS = 10_000;
const RETRY_MS = 20;
/** The file in a lock folder that says who holds it. copy.ts keeps its hands off a temp folder that holds one. */
export const OWNER_FILE = 'owner.json';
/** Never through a link, and never waiting on a pipe. (Windows has neither flag.) */
const OWNER_OPEN = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0);
const OWNER_MAX_BYTES = 4096;
const TOKEN = /^[A-Za-z0-9-]{1,64}$/;

/** How a write waits for an item's lock. */
export interface LockOptions {
  /** The longest wait, in milliseconds. Default: `LOCK_WAIT_MS`. */
  waitMs?: number;
}

interface Owner {
  token: string;
  pid: number;
  host: string;
  at: string;
}

/** One lock folder as it was seen. */
interface Seen {
  ino: number;
  /** Undefined: there is no owner file, or it does not hold an owner. */
  owner: Owner | undefined;
  /** Set when the owner file is there and could not be read: the error's code. */
  unreadable?: string;
}

/** Why the lock was not free: what the last look at it showed. */
export type LockHolder =
  | { kind: 'this machine'; pid: number }
  | { kind: 'gone'; pid: number }
  | { kind: 'another machine'; host: string }
  | { kind: 'no owner' }
  | { kind: 'unreadable'; code: string }
  | { kind: 'unknown' };

/** The lock was not free within the waiting time. */
export class LockBusy extends Error {
  /** `holder` is what the last look at the lock showed, for the refusal message. */
  constructor(readonly holder: LockHolder) {
    super(`the lock was not free (${holder.kind})`);
  }
}
/** The entry at the lock's name is not a folder: a link or a file this package did not make. It is never touched. */
export class LockBlocked extends Error {}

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
    const whole = typeof owner?.token === 'string' && TOKEN.test(owner.token) && Number.isSafeInteger(owner.pid) && (owner.pid as number) > 0 && typeof owner.host === 'string' && typeof owner.at === 'string';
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
  if (after === undefined || !after.isDirectory() || after.ino !== before.ino) return undefined;
  if (read !== undefined && 'unreadable' in read) return { ino: before.ino, owner: undefined, unreadable: read.unreadable };
  return { ino: before.ino, owner: read };
}

/** The same folder with the same owner. A later lock at the same name has another token. */
const sameLock = (a: Seen, b: Seen | 'free' | undefined): boolean => b !== undefined && b !== 'free' && b.ino === a.ino && a.owner !== undefined && b.owner?.token === a.owner.token;

function processIsThere(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // No permission to signal it still means it is there.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Made on this machine by a process that is gone. The one case in which this code removes a lock it does not hold. */
const holderIsGone = (owner: Owner): boolean => owner.host === os.hostname() && !processIsThere(owner.pid);

function holderOf(seen: Seen): LockHolder {
  if (seen.unreadable !== undefined) return { kind: 'unreadable', code: seen.unreadable };
  if (seen.owner === undefined) return { kind: 'no owner' };
  if (seen.owner.host !== os.hostname()) return { kind: 'another machine', host: seen.owner.host };
  return { kind: processIsThere(seen.owner.pid) ? 'this machine' : 'gone', pid: seen.owner.pid };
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
 * Moves the lock that was seen away and deletes it. What was moved is looked at first: anything else, and anything
 * that cannot be deleted, is put back and the lock is not removed.
 */
async function removeLock({ home, lock, seen }: { home: string; lock: string; seen: Seen }): Promise<boolean> {
  const gone = tempName(home);
  try {
    await fs.rename(lock, gone);
  } catch {
    return false;
  }
  if (sameLock(seen, await look(gone).catch(() => undefined))) {
    const deleted = await fs.rm(gone, { recursive: true, force: true }).then(() => true, () => false);
    if (deleted) return true;
  }
  await fs.rename(gone, lock).catch(() => undefined);
  return false;
}

/**
 * Removes the lock of a process that is gone. Looking at a lock and moving it away are two file calls; if two
 * writers did that at once, the second could move the new lock the first has taken meanwhile. So only the one that
 * makes the folder `.clear-<slug>` may do it, and it looks at the lock again first.
 */
async function clearGone(o: { home: string; slug: string; lock: string; seen: Seen }): Promise<void> {
  const right = path.join(o.home, `${CLEAR_PREFIX}${o.slug}`);
  try {
    await fs.mkdir(right);
  } catch {
    return;
  }
  try {
    if (sameLock(o.seen, await look(o.lock).catch(() => undefined))) await removeLock(o);
  } finally {
    await fs.rmdir(right).catch(() => undefined);
  }
}

/**
 * Gives the lock back. Never fails the write that is already done: a lock that is no longer ours, or that this
 * process can no longer read or remove, is reported on stderr.
 */
async function release(o: { home: string; slug: string; lock: string; token: string }): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const seen = await look(o.lock).catch(() => undefined);
    if (seen !== undefined && seen !== 'free' && seen.owner?.token === o.token && (await removeLock({ home: o.home, lock: o.lock, seen }))) return;
    await sleep(RETRY_MS);
  }
  process.stderr.write(
    `knowledge-items: the lock of "${o.slug}" could not be given back when its write ended: it was no longer held by this process, or it could not be read, or it could not be removed. Another process may have written the item at the same time.\n`
  );
}

/**
 * True while somebody may hold the item's lock. For readers that want to know if a write is going on. Not held:
 * no lock, a lock without an owner, and a lock whose process was on this machine and is gone.
 */
export async function lockIsHeld(o: { home: string; slug: string }): Promise<boolean> {
  const seen = await look(path.join(o.home, `${LOCK_PREFIX}${o.slug}`)).catch(() => undefined);
  if (seen === undefined || seen === 'free') return false;
  return seen.unreadable !== undefined || (seen.owner !== undefined && !holderIsGone(seen.owner));
}

/**
 * Takes the lock of one item and returns the call that gives it back. Waits, trying again every few milliseconds,
 * for at most `waitMs`; then throws LockBusy, which says what held the lock at the last look. Throws LockBlocked at
 * once when the lock's name is a link or a file. The wait is measured with a clock that never steps.
 */
export async function acquireLock(o: { home: string; slug: string } & LockOptions): Promise<() => Promise<void>> {
  const lock = path.join(o.home, `${LOCK_PREFIX}${o.slug}`);
  const deadline = performance.now() + (o.waitMs ?? LOCK_WAIT_MS);
  let holder: LockHolder = { kind: 'unknown' };
  for (;;) {
    const seen = await look(lock);
    if (seen === 'free') {
      const token = await tryTake(o.home, lock);
      if (token !== undefined) return () => release({ home: o.home, slug: o.slug, lock, token });
    } else if (seen !== undefined) {
      holder = holderOf(seen);
      if (seen.owner !== undefined && holderIsGone(seen.owner)) await clearGone({ home: o.home, slug: o.slug, lock, seen });
    }
    if (performance.now() >= deadline) throw new LockBusy(holder);
    await sleep(RETRY_MS + Math.random() * RETRY_MS);
  }
}
