// Small file steps that readers and writers share. A missing entry and an entry that cannot be read are never
// confused: only "not there" counts as missing.
import { constants as fsConstants, type Stats } from 'node:fs';
import * as fs from 'node:fs/promises';
import { plainFsReason } from './text.js';
import { KiError } from './types.js';

/** True when `error` is a file-system error with one of these codes. */
export const hasCode = (error: unknown, ...codes: string[]): boolean => codes.includes((error as NodeJS.ErrnoException | null)?.code ?? '');

/** True when renaming a folder to `target` failed because `target` is already there. */
export async function renameLostToExisting(error: unknown, target: string): Promise<boolean> {
  if (!hasCode(error, 'ENOTEMPTY', 'EEXIST', 'EPERM')) return false;
  return (await fs.lstat(target).catch(() => undefined)) !== undefined;
}

/**
 * Makes `target` from `source` only when nothing is there: a hard link, which the disk refuses with EEXIST when the
 * name, or a name it treats as the same, is taken. Where a link cannot be made (a disk without links, a locked
 * source), an exclusive copy does the same.
 */
export async function placeIfFree(source: string, target: string): Promise<void> {
  try {
    await fs.link(source, target);
  } catch (error) {
    if (!hasCode(error, 'EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EMLINK')) throw error;
    await fs.copyFile(source, target, fsConstants.COPYFILE_EXCL);
  }
}

/** lstat of an entry; undefined only when it is not there. No permission is an error, never "missing". */
export async function lstatIfThere(target: string, unreadable: string): Promise<Stats | undefined> {
  try {
    return await fs.lstat(target);
  } catch (error) {
    if (hasCode(error, 'ENOENT', 'ENOTDIR')) return undefined;
    throw new KiError(`${unreadable} cannot be read (${plainFsReason(error)}).`);
  }
}
