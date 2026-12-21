// Checking items on disk against format v1, and naming what a crash or a failed update left behind. Nothing here
// writes, and nothing here takes a lock: it only looks whether one seems held.
import type { Stats } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { hasCode, lstatIfThere, storeCannotBeRead, storeNotAFolder } from './files.js';
import { CLEAR_PREFIX, lockIsHeld } from './lock.js';
import { parseJson, validateMetadata } from './metadata.js';
import { assertSlug, isValidSlug } from './paths.js';
import * as read from './read.js';
import { plainFsReason } from './text.js';
import { KEPT_PREFIX, KiError, READER_MAX_ARTIFACTS, READER_MAX_FILE_BYTES, TEMP_PREFIX, type KiValidation } from './types.js';

/** What validate says about a link, or an entry of the wrong kind, where a folder or a file should be: with the way out. */
function wrongEntry({ what, entry, kind, inside }: { what: string; entry: Pick<Stats, 'isSymbolicLink'>; kind: 'folder' | 'regular file'; inside: string }): string {
  if (entry.isSymbolicLink()) return `${what} is a link, not a ${kind}. Replace the link with the ${kind === 'folder' ? 'folder' : 'file'} it points to, or delete the link`;
  return `${what} is not a ${kind}. Move it out of ${inside}, or delete it`;
}

/**
 * `KiService.validateKnowledgeItem`: the item's folder, metadata.json and artifacts against format v1, and what a
 * failed or killed update left for it in the store root. A problem is reported, never fixed.
 */
export async function validateKnowledgeItem(home: string, slug: string): Promise<KiValidation> {
  assertSlug(slug);
  const itemDir = path.join(home, slug);
  const errors: string[] = [];
  const warnings: string[] = [];
  const done = (): KiValidation => ({ slug, ok: errors.length === 0, errors, warnings });

  const item = await lstatIfThere(itemDir, (error) => storeCannotBeRead(home, error));
  if (item === undefined) throw (await storeNotAFolder(home)) ?? new KiError(await read.notFoundMessage(home, slug));
  const inStore = (await fs.readdir(home)).sort();
  for (const name of inStore.filter((entry) => entry.startsWith(`${KEPT_PREFIX}${slug}.`))) {
    errors.push(`an update failed half-way and the item may be partly updated: the old copies are in ${name} in the store folder. Compare them with the item, then delete that folder`);
  }
  if (inStore.includes(`${CLEAR_PREFIX}${slug}`)) {
    warnings.push(`the folder ${CLEAR_PREFIX}${slug} is in the store folder: while it is there, a lock left by a stopped program is not removed by itself. Delete it when no program is writing this item`);
  }
  // The temp folder of an update holds the old files it has replaced so far. With no writer at work it was left
  // by an update that was killed, and those are the only old copies.
  // A temp name that is a link is not followed: what it points to is not in the store.
  const holdsOldCopies = async (name: string): Promise<boolean> => {
    const entry = await fs.lstat(path.join(home, name)).catch(() => undefined);
    if (entry === undefined || !entry.isDirectory()) return false;
    return (await read.regularFiles(path.join(home, name, 'old')).catch(() => [])).length > 0;
  };
  for (const name of inStore.filter((entry) => entry.startsWith(`${TEMP_PREFIX}${slug}.`))) {
    if (!(await holdsOldCopies(name))) continue;
    if (await lockIsHeld({ home: home, slug })) {
      // A writer at work, or a lock whose process id now belongs to another process: nobody can tell which.
      warnings.push(`an update of this item is going on, or was stopped in the middle: ${name}/old in the store folder holds old copies of its artifacts. If no write is going on, compare them with the item, then delete ${name}`);
      continue;
    }
    // Looked at again: a writer that was just finishing has removed it by now.
    if (!(await holdsOldCopies(name))) continue;
    errors.push(`an update of this item was stopped in the middle: the old copies of the artifacts it had replaced are in ${name}/old in the store folder. Compare them with the item, then delete ${name}`);
  }
  if (!item.isDirectory()) {
    errors.push(wrongEntry({ what: 'the item', entry: item, kind: 'folder', inside: 'the store folder' }));
    return done();
  }
  let meta: Stats | undefined;
  try {
    meta = await fs.lstat(path.join(itemDir, 'metadata.json'));
  } catch (error) {
    if (!hasCode(error, 'ENOENT')) {
      errors.push(`the item cannot be read (${plainFsReason(error)}). Check the permissions of its folder, or remove the item`);
      return done();
    }
  }
  if (meta === undefined) errors.push('metadata.json is missing. Create the item again with the same slug to add one, or delete its folder');
  else if (!meta.isFile()) errors.push(wrongEntry({ what: 'metadata.json', entry: meta, kind: 'regular file', inside: "the item's folder" }));
  else {
    const text = await fs.readFile(path.join(itemDir, 'metadata.json'), 'utf8').catch((error: unknown) => {
      errors.push(`metadata.json cannot be read (${plainFsReason(error)}). Check the permissions of the file, or remove the item`);
      return undefined;
    });
    if (text !== undefined) {
      try {
        const check = validateMetadata(parseJson(text));
        errors.push(...check.errors);
        warnings.push(...check.warnings);
      } catch {
        errors.push('metadata.json is not valid JSON. Fix the file, or remove the item');
      }
    }
    if (meta.size > READER_MAX_FILE_BYTES) warnings.push('metadata.json is larger than 256 KB: a strict reader refuses the item');
  }
  const artifactsDir = path.join(itemDir, 'artifacts');
  const art = await fs.lstat(artifactsDir).catch(() => undefined);
  if (art !== undefined && !art.isDirectory()) errors.push(wrongEntry({ what: 'artifacts', entry: art, kind: 'folder', inside: "the item's folder" }));
  const entries = art?.isDirectory()
    ? await fs.readdir(artifactsDir, { withFileTypes: true }).catch((error: unknown) => {
        errors.push(`artifacts cannot be read (${plainFsReason(error)}). Check the permissions of the folder, or remove the item`);
        return undefined;
      })
    : undefined;
  if (entries !== undefined) {
    let markdownFiles = 0;
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile()) errors.push(wrongEntry({ what: `artifacts/${entry.name}`, entry, kind: 'regular file', inside: 'the artifacts folder' }));
      else if (!entry.name.endsWith('.md')) warnings.push(`artifacts/${entry.name} does not end in .md: a reader that takes only .md files will skip it`);
      else {
        markdownFiles += 1;
        if ((await fs.lstat(path.join(artifactsDir, entry.name))).size > READER_MAX_FILE_BYTES) {
          warnings.push(`artifacts/${entry.name} is larger than 256 KB: a strict reader refuses the item`);
        }
      }
    }
    if (markdownFiles > READER_MAX_ARTIFACTS) {
      warnings.push(`artifacts holds ${markdownFiles} .md files: a strict reader refuses an item with more than ${READER_MAX_ARTIFACTS}`);
    }
  }
  return done();
}

/** `KiService.validateAll`. No store folder: an empty list. */
export async function validateAll(home: string): Promise<KiValidation[]> {
  const results: KiValidation[] = [];
  for (const name of await read.itemFolders(home)) {
    if (!isValidSlug(name)) {
      results.push({ slug: name, ok: false, errors: ['the folder name is not a valid slug'], warnings: [] });
      continue;
    }
    // One item that cannot be checked is reported as such; the others are still checked.
    results.push(
      await validateKnowledgeItem(home, name).catch((error: unknown) => ({
        slug: name,
        ok: false,
        errors: [error instanceof KiError ? error.message : `the item cannot be checked (${plainFsReason(error)})`],
        warnings: [],
      }))
    );
  }
  return results;
}
