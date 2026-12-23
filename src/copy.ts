// Copies items from other folders into the store, for moving off an older location. The caller names the folders;
// this file knows none. Sources are only read. Nothing already in the store is ever overwritten.
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { escapeText, plainFsReason } from './text.js';
import { isValidSlug, resolveKiHome } from './paths.js';
import { makeStore, renameLostToExisting, storeCannotBeMade, storeNotAFolder } from './files.js';
import * as read from './read.js';
import { OWNER_FILE } from './lock.js';
import { KiService } from './store.js';
import { SWEEP_PREFIX, TEMP_PREFIX } from './types.js';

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
  incomplete: Array<{ slug: string; problems: string[] }>;
  /** Slugs already in the store with the same files: nothing to do. */
  present: string[];
  /**
   * Slugs already in the store with different files, where the store's item has the later `updatedAt`: it was
   * changed after it was copied. Not a problem; the store's copy is not touched.
   */
  storeNewer: string[];
  /**
   * Slugs already in the store with different files, where the old copy is newer, as old, or either `updatedAt`
   * cannot be read: both are kept, the store's copy is not touched. A person should compare them.
   */
  conflicts: string[];
  /**
   * What was not copied, and why: a link, a special file, a folder whose name is not a slug, an item or a root that
   * could not be read (`name` is "." for a root). Plain files in a root are passed over without a word.
   */
  skipped: Array<{ root: string; name: string; reason: string }>;
  /** Roots that do not exist. That is the usual case for an old location, so it is not counted as skipped. */
  missingRoots: string[];
  /** Names of the temp folders in the store that a stopped copy or create left, and that this run removed. */
  removedTemps: string[];
}

/** Relative paths under `dir`, each list sorted: regular files, links, and anything else (a FIFO, a socket, a device). */
async function contents(dir: string): Promise<{ files: string[]; links: string[]; others: string[] }> {
  const files: string[] = [];
  const links: string[] = [];
  const others: string[] = [];
  const walk = async (rel: string): Promise<void> => {
    for (const entry of await fs.readdir(path.join(dir, rel), { withFileTypes: true })) {
      const relPath = path.join(rel, entry.name);
      if (entry.isSymbolicLink()) links.push(relPath);
      else if (entry.isDirectory()) await walk(relPath);
      else if (entry.isFile()) files.push(relPath);
      else others.push(relPath);
    }
  };
  await walk('');
  return { files: files.sort(), links: links.sort(), others: others.sort() };
}

/**
 * Antigravity's record of when an item was created and last opened. It changes when an item is only read, so it is
 * copied but never compared: else every item opened since its copy would be named as a conflict.
 */
const OPENED_FILE = 'timestamps.json';

/**
 * True when the two folders hold the same regular files with the same bytes, `OPENED_FILE` aside. Only regular files
 * are ever copied.
 */
async function sameFiles(source: string, target: string): Promise<boolean> {
  const compared = async (folder: string): Promise<{ files: string[] }> => {
    const { files } = await contents(folder);
    return { files: files.filter((file) => file !== OPENED_FILE) };
  };
  const [a, b] = await Promise.all([compared(source), compared(target)]);
  if (a.files.length !== b.files.length || a.files.some((file, i) => file !== b.files[i])) return false;
  for (const file of a.files) {
    const [x, y] = await Promise.all([fs.readFile(path.join(source, file)), fs.readFile(path.join(target, file))]);
    if (!x.equals(y)) return false;
  }
  return true;
}

/**
 * The item's `updatedAt` in milliseconds; NaN when its metadata.json is missing, not a regular file, cannot be read
 * or parsed, or holds no date. NaN is never later than anything, so an item without a date is never called newer.
 */
const updatedAtOf = ({ folder, slug }: { folder: string; slug: string }): Promise<number> =>
  read.readMetadata(folder, slug).then(
    (metadata) => (typeof metadata?.updatedAt === 'string' ? Date.parse(metadata.updatedAt) : NaN),
    () => NaN
  );

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;
/** Why an entry was left out, in plain words. */
const reasonOf = (error: unknown): string => (codeOf(error) !== undefined ? plainFsReason(error) : error instanceof Error ? error.message : String(error));

/** The name part after `TEMP_PREFIX` of a copy's or a create's temp folder: a `randomUUID()`, nothing else. */
const TEMP_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * A temp folder not changed for this long was left by a run that stopped; a younger one may be in use right now.
 * The same age rule as the copy this package replaces in its first user. A copy or a create makes its temp folder
 * new, so the folder's time is when that run made it.
 */
const STALE_TEMP_MS = 10 * 60 * 1000;

/**
 * Removes the temp folders a stopped copy or create left in the store, and returns their names. Only a real folder
 * (never a link, never a file) named `TEMP_PREFIX` + a uuid, older than `STALE_TEMP_MS` and holding no lock owner
 * file is removed. An update's temp folder (`TEMP_PREFIX` + slug + "." + uuid) may hold the only old copies of an
 * item, so it is never touched: validate reports it. A store that is not there or cannot be read has nothing
 * removed: the copy reports it itself.
 */
async function removeStaleTemps(home: string): Promise<string[]> {
  const names = await fs.readdir(home).catch(() => [] as string[]);
  const removed: string[] = [];
  for (const name of names.sort()) {
    if (!name.startsWith(TEMP_PREFIX) || !TEMP_ID.test(name.slice(TEMP_PREFIX.length))) continue;
    const temp = path.join(home, name);
    const st = await fs.lstat(temp).catch(() => undefined);
    if (st === undefined || !st.isDirectory() || Date.now() - st.mtimeMs <= STALE_TEMP_MS) continue;
    // A lock being removed is renamed to a temp name and may be renamed back. A rename keeps the folder's time, so
    // its age says nothing about whether it is in use: a temp folder that holds a lock's owner file is left alone,
    // and so is one where that cannot be told (only "not there" counts as no owner file).
    const ownerFile = await fs.lstat(path.join(temp, OWNER_FILE)).then(
      () => 'there',
      (error: unknown) => (codeOf(error) === 'ENOENT' ? 'not there' : 'unknown')
    );
    if (ownerFile !== 'not there') continue;
    // Claimed first by a rename to a name only this run knows: of runs at once, one wins it and reports it.
    const claimed = path.join(home, `${SWEEP_PREFIX}${randomUUID()}`);
    if (!(await fs.rename(temp, claimed).then(() => true, () => false))) continue;
    // fs.rm removes a link it meets inside, never what the link points to. If it fails, the claimed folder stays,
    // safe to delete, and is not reported as removed.
    if (await fs.rm(claimed, { recursive: true, force: true }).then(() => true, () => false)) removed.push(name);
  }
  return removed;
}

/**
 * The real path of `target`, also when it does not exist yet: the nearest folder above it that exists, with links
 * resolved, and the rest as it is. The store may not exist yet, and it is made only when there is an item to copy.
 */
async function realPathToBe(target: string): Promise<string> {
  try {
    return await fs.realpath(target);
  } catch (error) {
    const parent = path.dirname(target);
    if (codeOf(error) !== 'ENOENT' || parent === target) throw error;
    return path.join(await realPathToBe(parent), path.basename(target));
  }
}

/**
 * Copies every item folder under `roots` that the store does not have yet. Each item is copied into a temp folder
 * in the store and renamed into place, so two runs at once leave one complete item: the run that loses the rename
 * removes its temp folder and counts the item as already there.
 *
 * One bad entry never stops the run: a root or an item that cannot be read is added to `skipped` with the reason,
 * and the rest is still copied. A store folder that cannot be made does stop it, with a `KiError` that says why.
 *
 * First it removes the temp folders that a stopped run left in the store (see `removeStaleTemps`).
 */
export async function copyItemsFromRoots(options: CopyOptions): Promise<CopyReport> {
  const home = options.home ?? resolveKiHome();
  const service = new KiService({ home });
  const report: CopyReport = { copied: [], incomplete: [], present: [], storeNewer: [], conflicts: [], skipped: [], missingRoots: [], removedTemps: [] };
  const realHome = await realPathToBe(home).catch(async (error: unknown) => {
    // A file above the store is named as that, as every other call names it.
    throw (await storeNotAFolder(home)) ?? storeCannotBeMade(home, error);
  });
  const holdsStore = (realPath: string): boolean => realHome === realPath || realHome.startsWith(realPath + path.sep);
  report.removedTemps = await removeStaleTemps(home);
  // The first item to copy makes the store. A store that cannot be made stops the run: no item could be copied.
  let storeMade = false;
  let storeFailed = false;

  // A store item changed after it was copied is newer, not a conflict: else it would be named on every run.
  const alreadyThere = async ({ root, slug }: { root: string; slug: string }): Promise<void> => {
    if (await sameFiles(path.join(root, slug), path.join(home, slug))) {
      report.present.push(slug);
      return;
    }
    const [oldAt, storeAt] = await Promise.all([updatedAtOf({ folder: root, slug }), updatedAtOf({ folder: home, slug })]);
    (storeAt > oldAt ? report.storeNewer : report.conflicts).push(slug);
  };

  const copyOne = async (root: string, slug: string): Promise<void> => {
    const source = path.join(root, slug);
    const target = path.join(home, slug);
    if (holdsStore(await fs.realpath(source))) {
      report.skipped.push({ root, name: slug, reason: 'it holds the store, not copied' });
      return;
    }
    if ((await fs.lstat(target).catch(() => undefined)) !== undefined) return alreadyThere({ root, slug });

    // A run with nothing to copy leaves no folder behind.
    if (!storeMade) {
      await makeStore(home).catch((error: unknown) => {
        storeFailed = true;
        throw error;
      });
      storeMade = true;
    }
    const temp = path.join(home, `${TEMP_PREFIX}${randomUUID()}`);
    try {
      await fs.cp(source, temp, {
        recursive: true,
        errorOnExist: true,
        force: false,
        // Only folders and regular files are copied: never a link, a FIFO, a socket or a device.
        filter: async (from) => {
          const st = await fs.lstat(from);
          return st.isDirectory() || st.isFile();
        },
      });
      // Node's docs do not promise that fs.cp makes the folder when the filter leaves nothing in it to copy. Node
      // 26.8 makes it (as 20.19, 22.17 and 24.14 did); this package needs Node 26 or later. With recursive: true
      // this is a no-op when the folder is there, and the readdir below needs the folder.
      await fs.mkdir(temp, { recursive: true });
      if ((await fs.readdir(temp)).length === 0) {
        // Renaming an empty folder onto an empty folder succeeds, so it cannot tell which run was first. mkdir can.
        await fs.mkdir(target);
        await fs.rm(temp, { recursive: true, force: true });
      } else {
        await fs.rename(temp, target);
      }
    } catch (error) {
      await fs.rm(temp, { recursive: true, force: true });
      if (!(await renameLostToExisting(error, target))) throw error;
      return alreadyThere({ root, slug });
    }
    report.copied.push(slug);
    const left = await contents(source);
    for (const link of left.links) report.skipped.push({ root, name: path.join(slug, link), reason: 'a link, not copied' });
    for (const other of left.others) report.skipped.push({ root, name: path.join(slug, other), reason: 'not a regular file, not copied' });
  };

  for (const root of options.roots) {
    let entries;
    try {
      const realRoot = await fs.realpath(root);
      // A root that is the store itself (for example a link to it) has nothing to copy.
      if (realRoot === realHome) continue;
      if (realRoot.startsWith(realHome + path.sep)) {
        report.skipped.push({ root, name: '.', reason: 'the root is inside the store' });
        continue;
      }
      entries = (await fs.readdir(root, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1));
    } catch (error) {
      if (codeOf(error) === 'ENOENT') report.missingRoots.push(root);
      else report.skipped.push({ root, name: '.', reason: codeOf(error) === 'ENOTDIR' ? 'the root is not a folder' : `the root could not be read (${reasonOf(error)})` });
      continue;
    }
    for (const entry of entries) {
      // Dot names are never items: temp entries, locks and kept copies of a store given as a root.
      if (entry.name.startsWith('.')) continue;
      if (entry.isSymbolicLink()) {
        report.skipped.push({ root, name: entry.name, reason: 'a link, not followed' });
        continue;
      }
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      if (!isValidSlug(entry.name)) {
        report.skipped.push({ root, name: entry.name, reason: 'its name is not a valid slug' });
        continue;
      }
      try {
        await copyOne(root, entry.name);
      } catch (error) {
        // The store could not be made: copyOne passed on that error, and the run stops with it.
        if (storeFailed) throw error;
        report.skipped.push({ root, name: entry.name, reason: `could not be copied (${reasonOf(error)})` });
      }
    }
  }
  // Checked once all are copied: an item may name in supersedes one that is copied after it.
  for (const slug of report.copied) {
    const check = await service.validateKnowledgeItem(slug);
    const problems = [...check.errors, ...check.warnings];
    if (problems.length > 0) report.incomplete.push({ slug, problems });
  }
  report.skipped.sort((a, b) => (a.root + a.name < b.root + b.name ? -1 : 1));
  return report;
}

/** The counts as one line, for a log. */
export function formatCopyReport(report: CopyReport): string {
  const named = report.conflicts.length > 0 ? ` (${report.conflicts.map(escapeText).join(', ')})` : '';
  return (
    `knowledge-items: copied ${report.copied.length} (${report.incomplete.length} incomplete), ` +
    `already in the store ${report.present.length}, newer in the store ${report.storeNewer.length}, kept both for ${report.conflicts.length} that differ${named}, ` +
    `skipped ${report.skipped.length}, removed ${report.removedTemps.length} temp folders`
  );
}
