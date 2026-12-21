// The store: one folder per item under KI_HOME.
//
//   <KI_HOME>/<slug>/metadata.json
//   <KI_HOME>/<slug>/artifacts/*.md
//
// Every write goes to a temp name in the store root (it starts with a dot, so no reader takes it for an item) and is
// renamed into place, so a reader never sees half a file or half a new item.
import type { Stats } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { locked } from './item-lock.js';
import { CLEAR_PREFIX, lockIsHeld } from './lock.js';
import { plainFsReason } from './text.js';
import { hasCode, lstatIfThere } from './files.js';
import { cleanApproval, parseJson, refusal, validateMetadata } from './metadata.js';
import { assertAbsoluteHome, assertSlug, isValidSlug, nameKey, resolveKiHome } from './paths.js';
import * as read from './read.js';
import * as write from './write.js';
import {
  KEPT_PREFIX,
  KiError,
  READER_MAX_ARTIFACTS,
  READER_MAX_FILE_BYTES,
  TEMP_PREFIX,
  type ApprovalStatus,
  type KiListEntry,
  type KiListReport,
  type KiServiceOptions,
  type KiValidation,
  type KnowledgeItem,
  type StoreContext,
  type UpsertKiInput,
} from './types.js';

export class KiService {
  readonly home: string;
  private readonly ctx: StoreContext;

  constructor(options: KiServiceOptions = {}) {
    this.home = options.home ?? resolveKiHome();
    assertAbsoluteHome(this.home);
    this.ctx = { home: this.home, now: options.now ?? (() => new Date()), nameKey: options.artifactNameKey ?? nameKey, lock: options.lock ?? {} };
  }

  /**
   * Every readable item, sorted by slug; only those of `projectName` when it is given. An item whose metadata.json
   * cannot be read or parsed is passed over; one with no summary is listed without one.
   */
  async listKnowledgeItems(projectName?: string): Promise<KiListEntry[]> {
    return (await this.listKnowledgeItemsReport(projectName)).items;
  }

  /**
   * The same list, and the folders it passed over: a name that is not a slug, or a metadata.json that is missing or
   * cannot be read or parsed. They are counted with or without `projectName`, as their project cannot be known.
   */
  async listKnowledgeItemsReport(projectName?: string): Promise<KiListReport> {
    return read.listKnowledgeItemsReport(this.home, projectName);
  }

  /**
   * The item with its artifacts, or null when there is none of that slug. A folder without metadata.json is an
   * error, not null: the person must learn that something is there. Links are never followed.
   */
  async readKnowledgeItem(slug: string): Promise<KnowledgeItem | null> {
    return read.readKnowledgeItem(this.home, slug);
  }

  /**
   * Creates the item, or updates it. An update merges: every metadata field the input does not give is kept as it
   * is, known or not, and artifacts the input does not name stay in place. The whole call holds the item's lock.
   */
  async upsertKnowledgeItem(input: UpsertKiInput): Promise<KnowledgeItem> {
    return write.upsertKnowledgeItem(this.ctx, input);
  }

  /** Sets the approval record of an item. Every other field is kept. The call holds the item's lock. */
  async setApproval(slug: string, status: ApprovalStatus, by?: string): Promise<void> {
    assertSlug(slug);
    const approval = cleanApproval({ status, by });
    const notFound = async (): Promise<KiError> => new KiError((await read.hasFolder(this.home, slug)) ? read.noMetadataMessage(slug) : `Knowledge item "${slug}" was not found.`);
    // Looked up before the lock too: without an item there may be no store folder to hold a lock.
    if ((await read.readMetadata(this.home, slug)) === undefined) throw await notFound();
    await locked(this.ctx, slug, async () => {
      const existing = await read.readMetadata(this.home, slug);
      if (existing === undefined) throw await notFound();
      await write.assertRealFolder(this.ctx, path.join(this.home, slug), slug);
      const now = this.ctx.now().toISOString();
      const metadata = { ...existing, approval: { status: approval.status, by: approval.by, timestamp: now }, updatedAt: now };
      // The same rule as an update: never write what validate rejects.
      const problems = validateMetadata(metadata).errors;
      if (problems.length > 0) throw new KiError(refusal({ slug, problems, call: 'approve' }));
      await write.writeFileAtomic(this.ctx, path.join(this.home, slug, 'metadata.json'), JSON.stringify(metadata, null, 2));
    });
  }

  /** Checks one item on disk against format v1. */
  async validateKnowledgeItem(slug: string): Promise<KiValidation> {
    assertSlug(slug);
    const itemDir = path.join(this.home, slug);
    const errors: string[] = [];
    const warnings: string[] = [];
    const done = (): KiValidation => ({ slug, ok: errors.length === 0, errors, warnings });

    const item = await lstatIfThere(itemDir, 'The store folder');
    if (item === undefined) throw new KiError(`Knowledge item "${slug}" was not found.`);
    const inStore = (await fs.readdir(this.home)).sort();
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
      const entry = await fs.lstat(path.join(this.home, name)).catch(() => undefined);
      if (entry === undefined || !entry.isDirectory()) return false;
      return (await read.regularFiles(path.join(this.home, name, 'old')).catch(() => [])).length > 0;
    };
    for (const name of inStore.filter((entry) => entry.startsWith(`${TEMP_PREFIX}${slug}.`))) {
      if (!(await holdsOldCopies(name))) continue;
      if (await lockIsHeld({ home: this.home, slug })) {
        // A writer at work, or a lock whose process id now belongs to another process: nobody can tell which.
        warnings.push(`an update of this item is going on, or was stopped in the middle: ${name}/old in the store folder holds old copies of its artifacts. If no write is going on, compare them with the item, then delete ${name}`);
        continue;
      }
      // Looked at again: a writer that was just finishing has removed it by now.
      if (!(await holdsOldCopies(name))) continue;
      errors.push(`an update of this item was stopped in the middle: the old copies of the artifacts it had replaced are in ${name}/old in the store folder. Compare them with the item, then delete ${name}`);
    }
    if (!item.isDirectory()) {
      errors.push(item.isSymbolicLink() ? 'the item is a link, not a folder' : 'the item is not a folder');
      return done();
    }
    let meta: Stats | undefined;
    try {
      meta = await fs.lstat(path.join(itemDir, 'metadata.json'));
    } catch (error) {
      if (!hasCode(error, 'ENOENT')) {
        errors.push(`the item cannot be read (${plainFsReason(error)})`);
        return done();
      }
    }
    if (meta === undefined) errors.push('metadata.json is missing');
    else if (!meta.isFile()) errors.push('metadata.json is not a regular file');
    else {
      const text = await fs.readFile(path.join(itemDir, 'metadata.json'), 'utf8').catch((error: unknown) => {
        errors.push(`metadata.json cannot be read (${plainFsReason(error)})`);
        return undefined;
      });
      if (text !== undefined) {
        try {
          const check = validateMetadata(parseJson(text));
          errors.push(...check.errors);
          warnings.push(...check.warnings);
        } catch {
          errors.push('metadata.json is not valid JSON');
        }
      }
      if (meta.size > READER_MAX_FILE_BYTES) warnings.push('metadata.json is larger than 256 KB: a strict reader refuses the item');
    }
    const artifactsDir = path.join(itemDir, 'artifacts');
    const art = await fs.lstat(artifactsDir).catch(() => undefined);
    if (art !== undefined && !art.isDirectory()) errors.push(art.isSymbolicLink() ? 'artifacts is a link, not a folder' : 'artifacts is not a folder');
    const entries = art?.isDirectory()
      ? await fs.readdir(artifactsDir, { withFileTypes: true }).catch((error: unknown) => {
          errors.push(`artifacts cannot be read (${plainFsReason(error)})`);
          return undefined;
        })
      : undefined;
    if (entries !== undefined) {
      let markdownFiles = 0;
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (!entry.isFile()) errors.push(`artifacts/${entry.name} is not a regular file`);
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

  /** Checks every folder in the store, sorted by name. A folder whose name is not a slug is reported, not skipped. */
  async validateAll(): Promise<KiValidation[]> {
    const results: KiValidation[] = [];
    for (const name of await read.itemFolders(this.home)) {
      if (!isValidSlug(name)) {
        results.push({ slug: name, ok: false, errors: ['the folder name is not a valid slug'], warnings: [] });
        continue;
      }
      // One item that cannot be checked is reported as such; the others are still checked.
      results.push(
        await this.validateKnowledgeItem(name).catch((error: unknown) => ({
          slug: name,
          ok: false,
          errors: [error instanceof KiError ? error.message : `the item cannot be checked (${plainFsReason(error)})`],
          warnings: [],
        }))
      );
    }
    return results;
  }

}
