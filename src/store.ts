// The store: one folder per item under KI_HOME.
//
//   <KI_HOME>/<slug>/metadata.json
//   <KI_HOME>/<slug>/artifacts/*.md
//
// Every write goes to a temp name in the store root (it starts with a dot, so no reader takes it for an item) and is
// renamed into place, so a reader never sees half a file or half a new item.
import { randomUUID } from 'node:crypto';
import { constants as fsConstants, type Stats } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { CLEAR_PREFIX, LOCK_PREFIX, LOCK_WAIT_MS, LockBlocked, LockBusy, acquireLock, lockIsHeld, type LockHolder, type LockOptions } from './lock.js';
import { escapeText, plainFsReason, quoted } from './text.js';

/** A slug is the item's folder name. */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,99}$/;
export const APPROVAL_STATUSES = ['draft', 'human-approved', 'rejected'] as const;
export const REQUIRED_FIELDS = ['summary', 'createdAt', 'updatedAt'] as const;
/** What a strict outside reader accepts: larger files, or more Markdown artifacts, make it refuse the item. */
export const READER_MAX_FILE_BYTES = 256 * 1024;
export const READER_MAX_ARTIFACTS = 50;
/** Temp files and folders in the store root start with this. */
export const TEMP_PREFIX = '.tmp-';
/** Old copies that a failed update could not put back: `.kept.<slug>.<id>` in the store root. A dot is not in any slug. */
export const KEPT_PREFIX = '.kept.';

export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export interface KiApproval {
  status: ApprovalStatus;
  timestamp?: string;
  by?: string;
}

/** metadata.json. Fields this library does not know are kept as they are. */
export interface KiMetadata {
  /** Short summary of the item. */
  summary: string;
  /** ISO 8601 time the item was created. */
  createdAt: string;
  /** ISO 8601 time the item was last changed. */
  updatedAt: string;
  /** Where the knowledge came from: conversation ids or URLs. */
  references?: string[];
  /** An optional tag: the project the item was written in. It never hides the item. */
  projectName?: string;
  tags?: string[];
  approval?: KiApproval;
  [field: string]: unknown;
}

export interface KiArtifact {
  name: string;
  content: string;
}

export interface KnowledgeItem {
  slug: string;
  metadata: KiMetadata;
  artifacts: KiArtifact[];
}

export interface UpsertKiInput {
  slug: string;
  summary: string;
  artifacts: KiArtifact[];
  /** Written as given: it replaces the project the item has. */
  projectName?: string;
  /** Written only when the item has no project yet (a new item, or an older one without). */
  defaultProjectName?: string;
  references?: string[];
  tags?: string[];
  approval?: KiApproval;
}

export interface KiListEntry {
  slug: string;
  /** Not set when metadata.json holds no summary text. */
  summary?: string;
  projectName?: string;
}

export interface KiListReport {
  items: KiListEntry[];
  /** Folders in the store that are not listed because they are not complete, readable items. `validate` says why. */
  skipped: string[];
}

export interface MetadataCheck {
  errors: string[];
  warnings: string[];
}

export interface KiValidation extends MetadataCheck {
  slug: string;
  ok: boolean;
}

export interface KiServiceOptions {
  /** The store folder. Default: `resolveKiHome()`. */
  home?: string;
  /** The clock, for tests. */
  now?: () => Date;
  /** How long a write waits for the item's lock. For tests and slow disks. */
  lock?: LockOptions;
  /** The key that tells two artifact names are one file, for tests. */
  artifactNameKey?: (name: string) => string;
}

/** An error whose message is meant to be shown to the caller as it is. */
export class KiError extends Error {
  override name = 'KiError';
}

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

/** The store folder: `KI_HOME` when set, else `.knowledge-items` in the home folder. */
export function resolveKiHome(env: Record<string, string | undefined> = process.env): string {
  const fromEnv = env.KI_HOME;
  if (fromEnv === undefined || fromEnv === '') return path.join(os.homedir(), '.knowledge-items');
  if (!path.isAbsolute(fromEnv)) throw new KiError(`KI_HOME must be an absolute path, but it is ${escapeText(JSON.stringify(fromEnv))}.`);
  return path.normalize(fromEnv);
}

/** The store folder must be absolute: a relative one would depend on where the caller happens to run. */
export function assertAbsoluteHome(home: unknown): asserts home is string {
  if (typeof home === 'string' && path.isAbsolute(home)) return;
  throw new KiError(`The store folder must be an absolute path, but it is ${escapeText(JSON.stringify(home) ?? String(home))}.`);
}

export function isValidSlug(slug: unknown): slug is string {
  return typeof slug === 'string' && SLUG_PATTERN.test(slug);
}

export function assertSlug(slug: unknown): asserts slug is string {
  if (isValidSlug(slug)) return;
  throw new KiError(`Not a valid slug: ${quoted(slug)}. Use lowercase letters, digits and hyphens, starting with a letter or digit, at most 100 characters.`);
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === 'string');
const isIsoTime = (value: unknown): boolean => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value));
const hasCode = (error: unknown, ...codes: string[]): boolean => codes.includes((error as NodeJS.ErrnoException | null)?.code ?? '');

/** True when renaming a folder to `target` failed because `target` is already there. */
export async function renameLostToExisting(error: unknown, target: string): Promise<boolean> {
  if (!hasCode(error, 'ENOTEMPTY', 'EEXIST', 'EPERM')) return false;
  return (await fs.lstat(target).catch(() => undefined)) !== undefined;
}

/**
 * Characters a file name must not hold: path separators, control and format characters, line separators, every
 * space but the plain one, blank-looking fillers, variation selectors, every other code point a display leaves out
 * by default, and half of a surrogate pair.
 */
const BAD_NAME_CHARACTERS = /[/\\\p{Cc}\p{Cs}\p{Cf}\p{Zl}\p{Zp}\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000\u115F\u1160\u2800\u3164\uFFA0\p{Variation_Selector}\p{Default_Ignorable_Code_Point}]/u;

function assertArtifactName(name: unknown): asserts name is string {
  const ok =
    typeof name === 'string' &&
    name !== '' &&
    name !== '.' &&
    name !== '..' &&
    name === name.trim() &&
    !BAD_NAME_CHARACTERS.test(name) &&
    Buffer.byteLength(name) <= 255;
  if (ok) return;
  throw new KiError(`Not a valid artifact name: ${quoted(name)}. Use a plain file name such as notes.md, with no folder part.`);
}

/**
 * Two names with the same key are one file on a file system that ignores letter case or accent form. Upper case
 * first, then lower: that is a full fold, so "ß" meets "SS", "ﬁ" meets "fi" and "ς" meets "σ".
 */
const nameKey = (name: string): string => name.normalize('NFC').toUpperCase().toLowerCase();

const notRegularMessage = (name: string, slug: string): string =>
  `The artifact ${quoted(name)} cannot be written: artifacts/${escapeText(name)} in "${slug}" is not a regular file.`;

const noMetadataMessage = (slug: string): string =>
  `Knowledge item "${slug}" has no metadata.json, so it is not a complete item. Create it again with the same slug to add one, or delete its folder.`;

const sameFileMessage = (name: string, slug: string): string =>
  `The artifact name ${quoted(name)} is the same file as an existing file of "${slug}" on this file system. Use that file's exact name to replace it, or another name.`;

/**
 * Makes `target` from `source` only when nothing is there: a hard link, which the disk refuses with EEXIST when the
 * name, or a name it treats as the same, is taken. Where a link cannot be made (a disk without links, a locked
 * source), an exclusive copy does the same.
 */
async function placeIfFree(source: string, target: string): Promise<void> {
  try {
    await fs.link(source, target);
  } catch (error) {
    if (!hasCode(error, 'EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EMLINK')) throw error;
    await fs.copyFile(source, target, fsConstants.COPYFILE_EXCL);
  }
}

/** JSON text, with or without a byte order mark in front. */
const parseJson = (text: string): unknown => JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

/** lstat of an entry; undefined only when it is not there. No permission is an error, never "missing". */
async function lstatIfThere(target: string, unreadable: string): Promise<Stats | undefined> {
  try {
    return await fs.lstat(target);
  } catch (error) {
    if (hasCode(error, 'ENOENT', 'ENOTDIR')) return undefined;
    throw new KiError(`${unreadable} cannot be read (${plainFsReason(error)}).`);
  }
}

/** One sentence per problem a write would leave in metadata.json, each with the way out. */
function refusal(o: { slug: string; problems: string[]; call: 'update' | 'approve' }): string {
  const edit = `edit ${o.slug}/metadata.json`;
  const sentences = o.problems.map((problem) => {
    const field = (problem.split(/[ .]/)[0] ?? '') as string;
    let wayOut: string | undefined;
    if (['projectName', 'references', 'tags'].includes(field)) wayOut = o.call === 'update' ? `give ${field} in the update` : `give ${field} in an update first`;
    else if (field === 'approval') wayOut = 'run approve for this item first';
    else if (o.call === 'approve') wayOut = 'update the item first (create with the same slug)';
    return `${problem}: ${wayOut === undefined ? edit : `${wayOut}, or ${edit}`}.`;
  });
  return `"${o.slug}" was not changed, because its metadata.json holds values this call does not replace. ${sentences.join(' ')}`;
}

/** The approval record as it is stored: status, by and timestamp only, each of the right type. */
function cleanApproval(approval: unknown): KiApproval {
  if (!isRecord(approval) || !APPROVAL_STATUSES.includes(approval.status as ApprovalStatus)) {
    const shown = quoted(isRecord(approval) ? approval.status : approval);
    throw new KiError(`Not a valid approval status: ${shown}. Use ${APPROVAL_STATUSES.slice(0, -1).join(', ')} or ${APPROVAL_STATUSES.at(-1)}.`);
  }
  for (const field of ['by', 'timestamp'] as const) {
    if (approval[field] !== undefined && typeof approval[field] !== 'string') throw new KiError(`approval.${field} must be a string.`);
  }
  // An empty "by" means "not given": a reader that wants a name must never see "".
  const by = typeof approval.by === 'string' && approval.by.trim() !== '' ? approval.by : undefined;
  return { status: approval.status as ApprovalStatus, by, timestamp: approval.timestamp as string | undefined };
}

function checkInput(input: UpsertKiInput, key: (name: string) => string): void {
  if (!isRecord(input)) throw new KiError('The item must be an object with slug, summary and artifacts.');
  assertSlug(input.slug);
  if (typeof input.summary !== 'string') throw new KiError('summary must be a string.');
  if (!Array.isArray(input.artifacts)) throw new KiError('artifacts must be a list of { name, content }.');
  const seen = new Map<string, string>();
  for (const artifact of input.artifacts) {
    if (!isRecord(artifact) || typeof artifact.content !== 'string') throw new KiError('artifacts must be a list of { name, content }.');
    assertArtifactName(artifact.name);
    const twin = seen.get(key(artifact.name));
    if (twin === artifact.name) throw new KiError(`The artifact name ${quoted(artifact.name)} is given twice.`);
    if (twin !== undefined) {
      throw new KiError(
        `The artifact names ${quoted(twin)} and ${quoted(artifact.name)} are the same file on some file systems. Use names that differ in more than letter case or accents.`
      );
    }
    seen.set(key(artifact.name), artifact.name);
  }
  if (input.projectName !== undefined && typeof input.projectName !== 'string') throw new KiError('projectName must be a string.');
  if (input.defaultProjectName !== undefined && typeof input.defaultProjectName !== 'string') throw new KiError('defaultProjectName must be a string.');
  if (input.references !== undefined && !isStringList(input.references)) throw new KiError('references must be a list of strings.');
  if (input.tags !== undefined && !isStringList(input.tags)) throw new KiError('tags must be a list of strings.');
}

/** Checks a parsed metadata.json against format v1. Errors break the format; warnings hide the item from some readers. */
export function validateMetadata(value: unknown): MetadataCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isRecord(value)) return { errors: ['metadata.json must hold a JSON object'], warnings };

  if (value.summary === undefined) errors.push('summary is missing');
  else if (typeof value.summary !== 'string') errors.push('summary must be a string');
  // A creation date is never rewritten, so one in another form is a warning: an error would be one no write can fix.
  if (value.createdAt === undefined) errors.push('createdAt is missing');
  else if (!isIsoTime(value.createdAt)) warnings.push('createdAt is not an ISO 8601 date and time: it is kept as it is');
  if (value.updatedAt === undefined) errors.push('updatedAt is missing');
  else if (!isIsoTime(value.updatedAt)) errors.push('updatedAt must be a date and time in ISO 8601 form');
  if (value.projectName === undefined) warnings.push('projectName is not set: it is an optional tag, but a list filtered by project does not show this item and a strict reader may pass over it. Saving the item again from a project folder sets it');
  else if (typeof value.projectName !== 'string') errors.push('projectName must be a string');
  for (const field of ['references', 'tags'] as const) {
    if (value[field] !== undefined && !isStringList(value[field])) errors.push(`${field} must be a list of strings`);
  }
  if (value.approval !== undefined) {
    const approval = value.approval;
    if (!isRecord(approval)) errors.push('approval must be an object');
    else {
      if (!APPROVAL_STATUSES.includes(approval.status as ApprovalStatus)) errors.push(`approval.status must be ${APPROVAL_STATUSES.slice(0, -1).join(', ')} or ${APPROVAL_STATUSES.at(-1)}`);
      if (approval.by !== undefined && (typeof approval.by !== 'string' || approval.by === '')) errors.push('approval.by must be a non-empty string');
      if (approval.timestamp !== undefined && typeof approval.timestamp !== 'string') errors.push('approval.timestamp must be a string');
    }
  }
  return { errors, warnings };
}

export class KiService {
  readonly home: string;
  private readonly now: () => Date;
  private readonly nameKey: (name: string) => string;
  private readonly lock: LockOptions;

  constructor(options: KiServiceOptions = {}) {
    this.home = options.home ?? resolveKiHome();
    assertAbsoluteHome(this.home);
    this.now = options.now ?? (() => new Date());
    this.nameKey = options.artifactNameKey ?? nameKey;
    this.lock = options.lock ?? {};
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
    const items: KiListEntry[] = [];
    const skipped: string[] = [];
    for (const slug of await this.itemFolders()) {
      const metadata = isValidSlug(slug) ? await this.readMetadata(slug).catch(() => undefined) : undefined;
      if (metadata === undefined) {
        skipped.push(slug);
        continue;
      }
      const project = typeof metadata.projectName === 'string' ? metadata.projectName : undefined;
      if (projectName && project !== projectName) continue;
      items.push({ slug, summary: typeof metadata.summary === 'string' ? metadata.summary : undefined, projectName: project });
    }
    return { items, skipped };
  }

  /**
   * The item with its artifacts, or null when there is none of that slug. A folder without metadata.json is an
   * error, not null: the person must learn that something is there. Links are never followed.
   */
  async readKnowledgeItem(slug: string): Promise<KnowledgeItem | null> {
    assertSlug(slug);
    const metadata = await this.readMetadata(slug);
    if (metadata === undefined) {
      if (await this.hasFolder(slug)) throw new KiError(noMetadataMessage(slug));
      return null;
    }
    const artifactsDir = path.join(this.home, slug, 'artifacts');
    const artifacts: KiArtifact[] = [];
    try {
      for (const name of await this.regularFiles(artifactsDir)) {
        artifacts.push({ name, content: await fs.readFile(path.join(artifactsDir, name), 'utf8') });
      }
    } catch (error) {
      throw new KiError(`The artifacts of "${slug}" cannot be read (${plainFsReason(error)}).`);
    }
    return { slug, metadata: metadata as KiMetadata, artifacts };
  }

  /**
   * Creates the item, or updates it. An update merges: every metadata field the input does not give is kept as it
   * is, known or not, and artifacts the input does not name stay in place. The whole call holds the item's lock.
   */
  async upsertKnowledgeItem(input: UpsertKiInput): Promise<KnowledgeItem> {
    checkInput(input, this.nameKey);
    const approval = input.approval === undefined ? undefined : cleanApproval(input.approval);
    await fs.mkdir(this.home, { recursive: true });
    return this.locked(input.slug, () => this.upsertLocked(input, approval));
  }

  private async upsertLocked(input: UpsertKiInput, approval: KiApproval | undefined): Promise<KnowledgeItem> {
    const itemDir = path.join(this.home, input.slug);
    const existing = await this.readMetadata(input.slug);
    const now = this.now().toISOString();
    const metadata: KiMetadata = {
      ...existing,
      summary: input.summary,
      // Set once. Whatever an older writer stored is kept as it is, never replaced.
      createdAt: existing?.createdAt !== undefined ? (existing.createdAt as string) : now,
      updatedAt: now,
    };
    if (input.projectName !== undefined) metadata.projectName = input.projectName;
    // A project the item already has is kept.
    else if (metadata.projectName === undefined && input.defaultProjectName !== undefined) metadata.projectName = input.defaultProjectName;
    if (input.references !== undefined) metadata.references = input.references;
    if (input.tags !== undefined) metadata.tags = input.tags;
    if (approval !== undefined) metadata.approval = approval;
    // An approval is for the text that was approved: a change to the summary or to an artifact makes it a draft again.
    else if (isRecord(existing?.approval) && existing.approval.status === 'human-approved' && (existing.summary !== input.summary || (await this.changesAnArtifact(input)))) {
      metadata.approval = { status: 'draft', timestamp: now };
    }
    // Never write what validate rejects: a broken field this update does not replace stops it.
    const problems = validateMetadata(metadata).errors;
    if (problems.length > 0) throw new KiError(refusal({ slug: input.slug, problems, call: 'update' }));
    await this.checkArtifactTargets(input.slug, input.artifacts);
    const metadataText = JSON.stringify(metadata, null, 2);
    const result = { slug: input.slug, metadata, artifacts: input.artifacts };

    const isNew = (await fs.lstat(itemDir).catch(() => undefined)) === undefined;
    if (isNew && (await this.createWhole({ itemDir, metadataText, artifacts: input.artifacts }))) return result;
    // The item is there, or something outside this package (a copy, a person) made it a moment ago.
    if (isNew) return this.upsertLocked(input, approval);
    await this.assertRealFolder(itemDir, input.slug);
    await this.replaceInPlace({ slug: input.slug, itemDir, metadataText, artifacts: input.artifacts });
    return result;
  }

  /** True when an artifact of the input is not in the item with the same text. */
  private async changesAnArtifact(input: UpsertKiInput): Promise<boolean> {
    for (const artifact of input.artifacts) {
      const stored = await fs.readFile(path.join(this.home, input.slug, 'artifacts', artifact.name), 'utf8').catch(() => undefined);
      if (stored !== artifact.content) return true;
    }
    return false;
  }

  /**
   * Updates an item that is there. The artifacts are written to a temp folder first and counted there, so two names
   * that are one file never reach the item. Then they are placed one by one, metadata.json last. A failure on the
   * way undoes the steps already taken, newest first. If an undo step fails too, the old copies are not deleted:
   * they are kept in the store root and the error says where.
   */
  private async replaceInPlace(o: { slug: string; itemDir: string; metadataText: string; artifacts: KiArtifact[] }): Promise<void> {
    // Named after the item, so that validate can tell whose old copies a killed update left behind.
    const temp = path.join(this.home, `${TEMP_PREFIX}${o.slug}.${randomUUID()}`);
    const old = path.join(temp, 'old');
    const dir = path.join(o.itemDir, 'artifacts');
    const undo: Array<() => Promise<void>> = [];
    let keepTemp = false;
    try {
      await this.stageArtifacts(path.join(temp, 'new'), o.artifacts);
      await fs.mkdir(old);
      // An artifacts folder this call made is removed again if it is still empty; if not, that is no failure.
      if ((await fs.mkdir(dir, { recursive: true })) !== undefined) undo.push(() => fs.rmdir(dir).catch(() => undefined));
      for (const artifact of o.artifacts) {
        undo.push(await this.placeArtifact({ slug: o.slug, name: artifact.name, from: path.join(temp, 'new', artifact.name), dir, backup: path.join(old, artifact.name) }));
      }
      // A name this call reports must be an entry of its own.
      const entries = new Set(await fs.readdir(dir));
      const merged = o.artifacts.find((artifact) => !entries.has(artifact.name));
      if (merged !== undefined) throw new KiError(sameFileMessage(merged.name, o.slug));
      await this.writeFileAtomic(path.join(o.itemDir, 'metadata.json'), o.metadataText);
    } catch (error) {
      const notUndone: unknown[] = [];
      for (const step of undo.reverse()) await step().catch((undoError: unknown) => notUndone.push(undoError));
      if (notUndone.length === 0) throw error;
      let kept = path.join(this.home, `${KEPT_PREFIX}${o.slug}.${randomUUID().slice(0, 8)}`);
      await fs.rename(old, kept).catch(() => {
        // Not even that: the copies stay where they are, and the temp folder is not removed.
        kept = old;
        keepTemp = true;
      });
      const why = (e: unknown): string => (e instanceof KiError ? e.message : plainFsReason(e));
      throw new KiError(
        `"${o.slug}" may be partly updated. The update failed (${why(error)}), and the old files could not be put back (${why(notUndone[0])}). The old copies are kept in ${kept}. Compare them with the item, then delete that folder.`
      );
    } finally {
      if (!keepTemp) await fs.rm(temp, { recursive: true, force: true });
    }
  }

  /** Runs `work` while this process holds the item's lock. The lock is given back whatever happens. */
  private async locked<T>(slug: string, work: () => Promise<T>): Promise<T> {
    const waitMs = this.lock.waitMs ?? LOCK_WAIT_MS;
    const release = await acquireLock({ home: this.home, slug, ...this.lock }).catch((error: unknown) => {
      // A link or a file at the lock's name is not ours: it is not read, followed, moved or deleted.
      if (error instanceof LockBlocked) {
        throw new KiError(`"${escapeText(path.join(this.home, `${LOCK_PREFIX}${slug}`))}" is not a folder made by this package: it is a link or a file. Nothing was changed. Remove it, then try again.`);
      }
      // The store folder itself cannot be used. The file system's own error names the whole path; this does not.
      if (typeof (error as NodeJS.ErrnoException | null)?.code === 'string') throw new KiError(`The store folder cannot be written (${plainFsReason(error)}). Nothing was changed.`);
      if (!(error instanceof LockBusy)) throw error;
      // This package deletes only the lock of a process that ran on this machine and is gone. Any other is for a person.
      const folder = (prefix: string): string => `"${escapeText(path.join(this.home, `${prefix}${slug}`))}"`;
      const toDelete = error.holder.kind === 'gone' ? `${folder(LOCK_PREFIX)}, and the folder ${folder(CLEAR_PREFIX)} if it is there,` : folder(LOCK_PREFIX);
      throw new KiError(
        `"${slug}" was not written: its lock folder was not free within ${waitMs / 1000} seconds. ${heldBy(error.holder)} Nothing was changed. ` +
          `If another program is writing this item, try again when it is done. If no program is, delete the folder ${toDelete} and try again.`
      );
    });
    try {
      return await work();
    } finally {
      await release().catch(() => undefined);
    }
  }

  /** Sets the approval record of an item. Every other field is kept. The call holds the item's lock. */
  async setApproval(slug: string, status: ApprovalStatus, by?: string): Promise<void> {
    assertSlug(slug);
    const approval = cleanApproval({ status, by });
    const notFound = async (): Promise<KiError> => new KiError((await this.hasFolder(slug)) ? noMetadataMessage(slug) : `Knowledge item "${slug}" was not found.`);
    // Looked up before the lock too: without an item there may be no store folder to hold a lock.
    if ((await this.readMetadata(slug)) === undefined) throw await notFound();
    await this.locked(slug, async () => {
      const existing = await this.readMetadata(slug);
      if (existing === undefined) throw await notFound();
      await this.assertRealFolder(path.join(this.home, slug), slug);
      const now = this.now().toISOString();
      const metadata = { ...existing, approval: { status: approval.status, by: approval.by, timestamp: now }, updatedAt: now };
      // The same rule as an update: never write what validate rejects.
      const problems = validateMetadata(metadata).errors;
      if (problems.length > 0) throw new KiError(refusal({ slug, problems, call: 'approve' }));
      await this.writeFileAtomic(path.join(this.home, slug, 'metadata.json'), JSON.stringify(metadata, null, 2));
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
      return (await this.regularFiles(path.join(this.home, name, 'old')).catch(() => [])).length > 0;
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
    for (const name of await this.itemFolders()) {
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

  /** Names of the real folders in the store root, sorted. Dot names (temp entries) and links are left out. */
  private async itemFolders(): Promise<string[]> {
    try {
      const entries = await fs.readdir(this.home, { withFileTypes: true });
      return entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort();
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return [];
      throw new KiError(`The store folder cannot be read (${plainFsReason(error)}).`);
    }
  }

  /** The parsed metadata.json of an item; undefined when the item or the file is not there. */
  private async readMetadata(slug: string): Promise<Record<string, unknown> | undefined> {
    const dir = await lstatIfThere(path.join(this.home, slug), 'The store folder');
    if (dir === undefined) return undefined;
    if (!dir.isDirectory()) throw new KiError(`"${slug}" is not a regular folder in the store, so it is not read or written.`);
    const file = path.join(this.home, slug, 'metadata.json');
    const st = await lstatIfThere(file, `"${slug}"`);
    if (st === undefined) return undefined;
    if (!st.isFile()) throw new KiError(`metadata.json of "${slug}" is not a regular file.`);
    const text = await fs.readFile(file, 'utf8').catch((error: unknown) => {
      throw new KiError(`metadata.json of "${slug}" cannot be read (${plainFsReason(error)}).`);
    });
    let parsed: unknown;
    try {
      parsed = parseJson(text);
    } catch {
      throw new KiError(`metadata.json of "${slug}" is not valid JSON. Fix the file or remove the item first.`);
    }
    if (!isRecord(parsed)) throw new KiError(`metadata.json of "${slug}" does not hold a JSON object. Fix the file or remove the item first.`);
    return parsed;
  }

  /** True when the store holds an entry named `slug`, whatever it is. */
  private async hasFolder(slug: string): Promise<boolean> {
    return (await lstatIfThere(path.join(this.home, slug), 'The store folder')) !== undefined;
  }

  /** Names of the regular files in a folder, sorted; none when the folder is missing or is a link. */
  private async regularFiles(dir: string): Promise<string[]> {
    const st = await fs.lstat(dir).catch(() => undefined);
    if (st === undefined || !st.isDirectory()) return [];
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries.filter((e) => e.isFile()).map((e) => e.name).sort();
  }

  private async assertRealFolder(dir: string, slug: string): Promise<void> {
    for (const target of [dir, path.join(dir, 'artifacts')]) {
      const st = await fs.lstat(target).catch(() => undefined);
      if (st !== undefined && !st.isDirectory()) throw new KiError(`"${slug}" cannot be written: ${path.relative(this.home, target)} is not a regular folder.`);
    }
  }

  /**
   * Refuses, before anything is written, an artifact that would land on a different existing file of the item (a
   * name that differs only in letter case or accent form), or on something that is not a regular file. The name key
   * is asked first, then the file system itself, which knows the pairs the key does not.
   */
  private async checkArtifactTargets(slug: string, artifacts: KiArtifact[]): Promise<void> {
    const dir = path.join(this.home, slug, 'artifacts');
    const st = await fs.lstat(dir).catch(() => undefined);
    if (st === undefined || !st.isDirectory()) return;
    const existing = await fs.readdir(dir, { withFileTypes: true });
    for (const artifact of artifacts) {
      const twin = existing.find((entry) => entry.name !== artifact.name && this.nameKey(entry.name) === this.nameKey(artifact.name));
      if (twin !== undefined) {
        throw new KiError(
          `The artifact name ${quoted(artifact.name)} collides with the existing file ${quoted(twin.name)} of "${slug}". Use that exact name to replace it, or another name.`
        );
      }
      const same = existing.find((entry) => entry.name === artifact.name);
      if (same !== undefined && !same.isFile()) {
        throw new KiError(notRegularMessage(artifact.name, slug));
      }
      if (same === undefined && (await fs.lstat(path.join(dir, artifact.name)).catch(() => undefined)) !== undefined) {
        throw new KiError(sameFileMessage(artifact.name, slug));
      }
    }
  }

  /** Builds a new item in a temp folder and renames it into place. False when the slug was taken meanwhile. */
  private async createWhole(o: { itemDir: string; metadataText: string; artifacts: KiArtifact[] }): Promise<boolean> {
    const temp = path.join(this.home, `${TEMP_PREFIX}${randomUUID()}`);
    try {
      await this.stageArtifacts(path.join(temp, 'artifacts'), o.artifacts);
      await fs.writeFile(path.join(temp, 'metadata.json'), o.metadataText);
      await fs.rename(temp, o.itemDir);
      return true;
    } catch (error) {
      await fs.rm(temp, { recursive: true, force: true });
      if (await renameLostToExisting(error, o.itemDir)) return false;
      throw error;
    }
  }

  /**
   * Puts one staged artifact into the item's artifacts folder and returns the step that undoes it. A name that is
   * not in the folder is placed only if it is free: the disk itself refuses it when a file it treats as the same
   * (another letter case or accent form) is there, and then so does this call. A name that is in the folder, spelled
   * the same, is replaced by a rename, and the old file is kept as `backup` for the undo.
   */
  private async placeArtifact(o: { slug: string; name: string; from: string; dir: string; backup: string }): Promise<() => Promise<void>> {
    const target = path.join(o.dir, o.name);
    if (!(await fs.readdir(o.dir)).includes(o.name)) {
      await placeIfFree(o.from, target).catch((error: unknown) => {
        throw hasCode(error, 'EEXIST') ? new KiError(sameFileMessage(o.name, o.slug)) : error;
      });
      return () => fs.unlink(target);
    }
    if (!(await fs.lstat(target)).isFile()) throw new KiError(notRegularMessage(o.name, o.slug));
    await placeIfFree(target, o.backup);
    try {
      await fs.rename(o.from, target);
    } catch (error) {
      await fs.unlink(o.backup).catch(() => undefined);
      throw error;
    }
    return () => fs.rename(o.backup, target);
  }

  /**
   * Writes the artifacts into a new folder and counts the files there. Fewer files than names means the file system
   * took two names for one file: nothing is reported as written that is not its own file on disk.
   */
  private async stageArtifacts(dir: string, artifacts: KiArtifact[]): Promise<void> {
    await fs.mkdir(dir, { recursive: true });
    for (const artifact of artifacts) await fs.writeFile(path.join(dir, artifact.name), artifact.content);
    if ((await fs.readdir(dir)).length !== artifacts.length) {
      throw new KiError('Two of the artifact names are the same file on this file system, so nothing was written. Use names that differ more.');
    }
  }

  /** Writes a temp file in the store root, then renames it over `target`. */
  private async writeFileAtomic(target: string, text: string): Promise<void> {
    const temp = path.join(this.home, `${TEMP_PREFIX}${randomUUID()}`);
    try {
      await fs.writeFile(temp, text, { flag: 'wx' });
      await fs.rename(temp, target);
    } catch (error) {
      await fs.rm(temp, { force: true });
      throw error;
    }
  }
}
