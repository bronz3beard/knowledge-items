// Checking items on disk against format v1, and naming what a crash or a failed update left behind. Nothing here
// writes, and nothing here takes a lock: it only looks whether one seems held.
import type { Stats } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { hasCode, lstatIfThere, storeCannotBeRead, storeNotAFolder } from './files.js';
import { contentHash } from './content.js';
import { CLEAR_PREFIX, lockIsHeld } from './lock.js';
import { checkValidateOptions, isRecord, parseJson, validateMetadata } from './metadata.js';
import { assertSlug, isValidSlug } from './paths.js';
import * as read from './read.js';
import { plainFsReason } from './text.js';
import { DEFAULT_STALE_DAYS, KEPT_PREFIX, KiError, READER_MAX_ARTIFACTS, READER_MAX_FILE_BYTES, TEMP_PREFIX, type KiValidateOptions, type KiValidation } from './types.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** What validate needs besides the store: the time now, and the other items once for a whole run. */
export interface ValidateContext {
  home: string;
  now: Date;
  options: KiValidateOptions;
  /** Every readable item, for the similar-items check. Read once by validateAll; read here when not given. */
  items?: read.StoredItem[];
}

/** What validate says about a link, or an entry of the wrong kind, where a folder or a file should be: with the way out. */
function wrongEntry({ what, entry, kind, inside }: { what: string; entry: Pick<Stats, 'isSymbolicLink'>; kind: 'folder' | 'regular file'; inside: string }): string {
  if (entry.isSymbolicLink()) return `${what} is a link, not a ${kind}. Replace the link with the ${kind === 'folder' ? 'folder' : 'file'} it points to, or delete the link`;
  return `${what} is not a ${kind}. Move it out of ${inside}, or delete it`;
}

/**
 * `KiService.validateKnowledgeItem`: the item's folder, metadata.json and artifacts against format v1, and what a
 * failed or killed update left for it in the store root. A problem is reported, never fixed.
 */
export async function validateKnowledgeItem(vctx: ValidateContext, slug: string): Promise<KiValidation> {
  const { home } = vctx;
  checkValidateOptions(vctx.options);
  assertSlug(slug);
  const itemDir = path.join(home, slug);
  const errors: string[] = [];
  const warnings: string[] = [];
  const advice: string[] = [];
  const done = (): KiValidation => ({ slug, ok: errors.length === 0, errors, warnings, advice });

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
  let parsed: unknown;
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
        parsed = parseJson(text);
      } catch {
        errors.push('metadata.json is not valid JSON. Fix the file, or remove the item');
      }
      if (parsed !== undefined) {
        const check = validateMetadata(parsed);
        errors.push(...check.errors);
        warnings.push(...check.warnings);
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
  // The content is checked only in an item whose folders and files are sound: fix those first.
  if (isRecord(parsed) && errors.length === 0) await checkContent(vctx, { slug, metadata: parsed, errors, warnings, advice });
  return done();
}

/**
 * The checks of what the item says: its files against contentHash and the approval against approvedHash, its age,
 * and the items that look like it. Each finding comes with what to do.
 */
async function checkContent(
  vctx: ValidateContext,
  o: { slug: string; metadata: Record<string, unknown>; errors: string[]; warnings: string[]; advice: string[] }
): Promise<void> {
  const { home } = vctx;
  const { slug, metadata, errors, warnings, advice } = o;
  if (typeof metadata.summary === 'string') {
    const files = await read.artifactFiles(home, slug).catch(() => undefined);
    const actual = files === undefined ? undefined : contentHash(metadata.summary, files);
    if (metadata.contentHash === undefined) {
      advice.push('metadata.json has no contentHash, so a change to its files cannot be noticed (it was written before content hashes). Save the item again (create with the same slug) to record one');
    } else if (actual !== undefined && metadata.contentHash !== actual) {
      const restore = read.restoreAdvice(slug, (await read.versionNames(home, slug))[0]);
      if (await lockIsHeld({ home, slug })) warnings.push(`the summary or artifacts do not match contentHash while an update of this item is going on (or was stopped). If no write is going on: ${restore}`);
      else errors.push(`the summary or artifacts do not match contentHash: an update was stopped half-way, or a file was changed by hand. ${restore}`);
    }
    const approval = metadata.approval;
    if (actual !== undefined && isRecord(approval) && approval.status === 'human-approved' && typeof approval.approvedHash === 'string' && approval.approvedHash !== actual) {
      advice.push('approval.status is human-approved, but the content changed after it was approved, so it is not treated as approved. Read it, then approve it again');
    }
    if (isRecord(approval) && approval.status === 'human-approved' && (metadata.contentHash === undefined || approval.approvedHash === undefined)) {
      warnings.push(
        'approval.status is human-approved, but there is no contentHash or approvedHash: it was approved before content hashes, or the hashes were removed. Approve it again to bind the approval to its content'
      );
    }
  }
  const updated = typeof metadata.updatedAt === 'string' ? Date.parse(metadata.updatedAt) : Number.NaN;
  const days = Math.floor((vctx.now.getTime() - updated) / DAY_MS);
  if (!Number.isNaN(updated) && days >= (vctx.options.staleDays ?? DEFAULT_STALE_DAYS)) {
    advice.push(`not updated in ${days} days (since ${new Date(updated).toISOString().slice(0, 10)}): due for review. Update it, or create a newer item that supersedes it`);
  }
  const items = vctx.items ?? (await read.readAll(home)).items;
  checkSupersedes({ slug, metadata, items, warnings });
  for (const match of read.similarItems(items, { slug, summary: metadata.summary })) {
    advice.push(`similar to "${match.slug}" (${match.score.toFixed(2)} of their words are shared): consider merging them, or marking one as superseding the other`);
  }
}

/** What can make supersedes hide the wrong item, or nothing: a slug named twice, a missing target, a cycle. */
function checkSupersedes(o: { slug: string; metadata: Record<string, unknown>; items: readonly read.StoredItem[]; warnings: string[] }): void {
  const named = Array.isArray(o.metadata.supersedes) ? o.metadata.supersedes.filter((s): s is string => typeof s === 'string') : [];
  for (const target of new Set(named.filter((s, i) => named.indexOf(s) !== i))) {
    o.warnings.push(`supersedes names "${target}" more than once. Save the item again to keep each slug once`);
  }
  const inStore = new Set(o.items.map((item) => item.slug));
  for (const target of new Set(named.filter((s) => !inStore.has(s)))) {
    o.warnings.push(`supersedes names "${target}", which is not in the store. Remove it from supersedes, or bring that item back`);
  }
  const cycle = read.supersedesCycle(read.supersedesGraph(o.items), o.slug);
  if (cycle.length > 0) o.warnings.push(`supersedes forms a cycle (${cycle.join(', ')}): none of these items hides another in a list. Remove one supersedes link of the cycle`);
}

/** `KiService.validateAll`. No store folder: an empty list. */
export async function validateAll(vctx: ValidateContext): Promise<KiValidation[]> {
  const { home } = vctx;
  checkValidateOptions(vctx.options);
  const results: KiValidation[] = [];
  const all = { ...vctx, items: (await read.readAll(home)).items };
  for (const name of await read.itemFolders(home)) {
    if (!isValidSlug(name)) {
      results.push({ slug: name, ok: false, errors: ['the folder name is not a valid slug'], warnings: [], advice: [] });
      continue;
    }
    // One item that cannot be checked is reported as such; the others are still checked.
    results.push(
      await validateKnowledgeItem(all, name).catch((error: unknown) => ({
        slug: name,
        ok: false,
        errors: [error instanceof KiError ? error.message : `the item cannot be checked (${plainFsReason(error)})`],
        warnings: [],
        advice: [],
      }))
    );
  }
  return results;
}
