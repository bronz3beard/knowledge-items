// A write under the item's lock: lock.ts takes and gives back the lock; this file runs the write while it is held,
// and turns a lock that could not be taken into a message a person can act on.
import * as path from 'node:path';
import { CLEAR_PREFIX, LOCK_PREFIX, LOCK_WAIT_MS, LockBlocked, LockBusy, acquireLock, type LockHolder } from './lock.js';
import { escapeText, plainFsReason, quoted } from './text.js';
import { KiError, type StoreContext } from './types.js';

/** What the last look at a lock that was not free showed, for the refusal. */
function heldBy(holder: LockHolder): string {
  switch (holder.kind) {
    case 'this machine':
      return `It is held by process ${holder.pid} on this machine, which is running (after a restart that number can belong to another program).`;
    case 'gone':
      return `It was left by process ${holder.pid} on this machine, which is gone, but it could not be removed.`;
    case 'another machine':
      return `It was made on another machine (${quoted(holder.host)}), and from here nobody can tell if its process is still running.`;
    case 'no owner':
      return 'It has no owner file this package can use, so nobody can tell whose it is.';
    case 'unreadable':
      return `Its owner file could not be read (${plainFsReason(holder)}).`;
    default:
      return 'Other writers kept taking it.';
  }
}

/** Runs `work` while this process holds the lock of item `slug`. The lock is given back whatever happens. */
export async function locked<T>(ctx: StoreContext, { slug, work }: { slug: string; work: () => Promise<T> }): Promise<T> {
  const waitMs = ctx.lock.waitMs ?? LOCK_WAIT_MS;
  // The command line names a folder by its path; the MCP text (withoutPath) by its name in the store folder.
  const both = (say: (folder: (prefix: string) => string) => string): KiError =>
    new KiError(say((prefix) => `"${escapeText(path.join(ctx.home, `${prefix}${slug}`))}"`), { withoutPath: say((prefix) => `"${prefix}${slug}" in the store folder (KI_HOME)`) });
  const release = await acquireLock({ home: ctx.home, slug, ...ctx.lock }).catch((error: unknown) => {
    // A link or a file at the lock's name is not ours: it is not read, followed, moved or deleted.
    if (error instanceof LockBlocked) {
      throw both((folder) => `${folder(LOCK_PREFIX)} is not a folder made by this package: it is a link or a file. Nothing was changed. Remove it, then try again.`);
    }
    // The store folder itself cannot be used. The file system's own error names the whole path; this does not.
    if (typeof (error as NodeJS.ErrnoException | null)?.code === 'string') throw new KiError(`The store folder cannot be written (${plainFsReason(error)}). Nothing was changed.`);
    if (!(error instanceof LockBusy)) throw error;
    // This package deletes only the lock of a process that ran on this machine and is gone. Any other is for a person.
    const { holder } = error;
    throw both((folder) => {
      const toDelete = holder.kind === 'gone' ? `${folder(LOCK_PREFIX)}, and the folder ${folder(CLEAR_PREFIX)} if it is there,` : folder(LOCK_PREFIX);
      return (
        `"${slug}" was not written: its lock folder was not free within ${waitMs / 1000} seconds. ${heldBy(holder)} Nothing was changed. ` +
        `If another program is writing this item, try again when it is done. If no program is, delete the folder ${toDelete} and try again.`
      );
    });
  });
  try {
    return await work();
  } finally {
    await release().catch(() => undefined);
  }
}
