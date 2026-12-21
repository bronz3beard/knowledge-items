// Small file steps that readers and writers share. A missing entry and an entry that cannot be read are never
// confused: only "not there" counts as missing.
import { constants as fsConstants, type Stats } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { escapeText, plainFsReason } from './text.js';
import { KiError, type StoreContext } from './types.js';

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

/** An error about the store folder: with its path for the command line, and without it for the MCP server. */
const storeError = (home: string, rest: string): KiError =>
  new KiError(`The store folder ${escapeText(home)} ${rest}`, { withoutPath: `The store folder (KI_HOME) ${rest}` });

/** The error for a store folder that is there, or may be, but cannot be read or reached, for example for lack of permission. */
export const storeCannotBeRead = (home: string, error: unknown): KiError =>
  storeError(home, `cannot be read (${plainFsReason(error)}). Check that path and its permissions, or use another store folder (KI_HOME).`);

/**
 * The error to throw when something is at the store's path but it is not a folder: a file, or a link to nothing or
 * to a file. A link whose folder cannot be reached, or a store whose path cannot be followed, for example for lack
 * of permission, is said as that: it may be a good store. So is a file above the store's path. Undefined when the
 * store is a folder (or a link to one), or when nothing is there.
 */
export async function storeNotAFolder(home: string): Promise<KiError | undefined> {
  try {
    await fs.lstat(home);
  } catch (error) {
    // A link to nothing above the store gives ENOENT, as nothing there does.
    if (hasCode(error, 'ENOENT')) return undefined;
    // ENOTDIR from lstat: a part of the path above the store is a file (or a link to one).
    if (hasCode(error, 'ENOTDIR')) return storeError(home, 'cannot exist: a part of its path is a file. Move that file, or use another store folder (KI_HOME).');
    return storeCannotBeRead(home, error);
  }
  try {
    if ((await fs.stat(home)).isDirectory()) return undefined;
  } catch (error) {
    // Only these mean that no folder is behind the link.
    if (!hasCode(error, 'ENOENT', 'ENOTDIR', 'ELOOP')) return storeCannotBeRead(home, error);
  }
  return storeError(home, 'is not a folder. Move what is there, or use another store folder (KI_HOME).');
}

/** True when nothing at all is at the store's path. Most users never make a store, so that is a normal state. */
export const storeIsMissing = (home: string): Promise<boolean> => fs.lstat(home).then(() => false, (error: unknown) => hasCode(error, 'ENOENT'));

/**
 * The error for a store folder that cannot be made. ENOTDIR from making it means a part of its path is not a folder:
 * not always a file, as a link to nothing above it gives it too.
 */
export function storeCannotBeMade(home: string, error: unknown): KiError {
  const reason = hasCode(error, 'ENOTDIR') ? 'a part of its path is not a folder' : plainFsReason(error);
  return storeError(home, `cannot be made (${reason}). Use another store folder (KI_HOME), or fix that path.`);
}

/** Makes the store folder when it is not there. Throws a `KiError` that says why when it cannot be made. */
export async function makeStore(home: string): Promise<void> {
  const notAFolder = await storeNotAFolder(home);
  if (notAFolder !== undefined) throw notAFolder;
  await fs.mkdir(home, { recursive: true }).catch((error: unknown) => {
    throw storeCannotBeMade(home, error);
  });
}

/** Refuses to write into an item whose folder, or whose `artifacts` entry, is a link or a file: it is not ours to follow. */
export async function assertRealFolder(ctx: StoreContext, { dir, slug }: { dir: string; slug: string }): Promise<void> {
  for (const target of [dir, path.join(dir, 'artifacts')]) {
    const st = await fs.lstat(target).catch(() => undefined);
    if (st !== undefined && !st.isDirectory()) throw new KiError(`"${slug}" cannot be written: ${path.relative(ctx.home, target)} is not a regular folder.`);
  }
}

/**
 * lstat of an entry; undefined only when it is not there. No permission is an error, never "missing": the one
 * `unreadable` makes from the file system's error.
 */
export async function lstatIfThere(target: string, unreadable: (error: unknown) => KiError): Promise<Stats | undefined> {
  try {
    return await fs.lstat(target);
  } catch (error) {
    if (hasCode(error, 'ENOENT', 'ENOTDIR')) return undefined;
    throw unreadable(error);
  }
}
