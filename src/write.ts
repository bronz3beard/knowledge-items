// Writing: create an item, or update one, under the item's lock. Every file is written to a temp name in the store
// root first and then put into place, so a reader sees a new item whole and a replaced file old or new. An update
// places its files one by one, metadata.json last. An update that fails on the way is undone. Before an update, the
// item as it was is kept in its .history folder. Every write stores contentHash.
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { contentHash, type ArtifactBytes } from './content.js';
import { assertRealFolder, hasCode, makeStore, placeIfFree, renameLostToExisting } from './files.js';
import { saveVersion } from './history.js';
import { locked } from './item-lock.js';
import { checkInput, cleanApproval, isRecord, refusal, validateMetadata } from './metadata.js';
import * as read from './read.js';
import { escapeText, plainFsReason, quoted } from './text.js';
import { KEPT_PREFIX, KiError, TEMP_PREFIX, type KiApproval, type KiArtifact, type KiMetadata, type KiWriteResult, type StoreContext, type UpsertKiInput } from './types.js';

const notRegularMessage = (name: string, slug: string): string =>
  `The artifact ${quoted(name)} cannot be written: artifacts/${escapeText(name)} in "${slug}" is not a regular file.`;

const sameFileMessage = (name: string, slug: string): string =>
  `The artifact name ${quoted(name)} is the same file as an existing file of "${slug}" on this file system. Use that file's exact name to replace it, or another name.`;

/**
 * `KiService.upsertKnowledgeItem`. The input is checked before the store folder is made, so a bad call creates
 * nothing. The store folder is made here, by the first create, because the lock lives in it.
 */
export async function upsertKnowledgeItem(ctx: StoreContext, input: UpsertKiInput): Promise<KiWriteResult> {
  checkInput(input, ctx.nameKey);
  const approval = input.approval === undefined ? undefined : cleanApproval(input.approval);
  await makeStore(ctx.home);
  return locked(ctx, { slug: input.slug, work: () => upsertLocked(ctx, { input, approval }) });
}

async function upsertLocked(ctx: StoreContext, { input, approval }: { input: UpsertKiInput; approval: KiApproval | undefined }): Promise<KiWriteResult> {
  const itemDir = path.join(ctx.home, input.slug);
  const existing = await read.readMetadata(ctx.home, input.slug);
  const now = ctx.now().toISOString();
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
  if (input.supersedes !== undefined) metadata.supersedes = [...new Set(input.supersedes)];
  // The hash covers every artifact the item has after this write: the ones on disk, with those of the input over them.
  const files = new Map<string, ArtifactBytes>((await read.artifactFiles(ctx.home, input.slug)).map((file) => [file.name, file]));
  for (const artifact of input.artifacts) files.set(artifact.name, { name: artifact.name, bytes: Buffer.from(artifact.content) });
  const hash = contentHash(input.summary, [...files.values()]);
  metadata.contentHash = hash;
  // An approval given with the write is for the content this write leaves.
  if (approval !== undefined) metadata.approval = approval.status === 'human-approved' ? { ...approval, approvedHash: hash } : approval;
  // An approval is for the text that was approved: a change to the summary or to an artifact makes it a draft again.
  else if (isRecord(existing?.approval) && existing.approval.status === 'human-approved' && (existing.summary !== input.summary || (await changesAnArtifact(ctx, input)))) {
    metadata.approval = { status: 'draft', timestamp: now };
  }
  // Never write what validate rejects: a broken field this update does not replace stops it.
  const problems = validateMetadata(metadata).errors;
  if (problems.length > 0) throw new KiError(refusal({ slug: input.slug, problems, call: 'update' }));
  await checkArtifactTargets(ctx, { slug: input.slug, artifacts: input.artifacts });
  const metadataText = JSON.stringify(metadata, null, 2);
  const result: KiWriteResult = { slug: input.slug, metadata, artifacts: input.artifacts };

  const isNew = (await fs.lstat(itemDir).catch(() => undefined)) === undefined;
  if (isNew) {
    const similar = read.similarItems((await read.readAll(ctx.home)).items, { slug: input.slug, summary: input.summary }).map((match) => match.slug);
    if (similar.length > 0) result.similar = similar;
  }
  if (isNew && (await createWhole(ctx, { itemDir, metadataText, artifacts: input.artifacts }))) return result;
  // The item is there, or something outside this package (a copy, a person) made it a moment ago.
  if (isNew) return upsertLocked(ctx, { input, approval });
  await assertRealFolder(ctx, { dir: itemDir, slug: input.slug });
  // An item with no metadata.json is not whole: there is no version of it to keep.
  if (existing !== undefined) await saveVersion(ctx, input.slug);
  await replaceInPlace(ctx, { slug: input.slug, itemDir, metadataText, artifacts: input.artifacts });
  return result;
}

/** True when an artifact of the input is not in the item with the same text. */
async function changesAnArtifact(ctx: StoreContext, input: UpsertKiInput): Promise<boolean> {
  for (const artifact of input.artifacts) {
    const stored = await fs.readFile(path.join(ctx.home, input.slug, 'artifacts', artifact.name), 'utf8').catch(() => undefined);
    if (stored !== artifact.content) return true;
  }
  return false;
}

/**
 * Updates an item that is there. The artifacts are written to a temp folder first and counted there, so two names
 * that are one file never reach the item. Then the artifacts in `remove` are moved out (a restore), the others are
 * placed one by one, and metadata.json last. A failure on the way undoes the steps already taken, newest first. If
 * an undo step fails too, the old copies are not deleted: they are kept in the store root and the error says where.
 */
export async function replaceInPlace(
  ctx: StoreContext,
  o: { slug: string; itemDir: string; metadataText: string; artifacts: KiArtifact[]; remove?: string[] }
): Promise<void> {
  // Named after the item, so that validate can tell whose old copies a killed update left behind.
  const temp = path.join(ctx.home, `${TEMP_PREFIX}${o.slug}.${randomUUID()}`);
  const old = path.join(temp, 'old');
  const dir = path.join(o.itemDir, 'artifacts');
  const undo: Array<() => Promise<void>> = [];
  let keepTemp = false;
  try {
    await stageArtifacts(path.join(temp, 'new'), o.artifacts);
    await fs.mkdir(old);
    // An artifacts folder this call made is removed again if it is still empty; if not, that is no failure.
    if ((await fs.mkdir(dir, { recursive: true })) !== undefined) undo.push(() => fs.rmdir(dir).catch(() => undefined));
    for (const name of o.remove ?? []) {
      const target = path.join(dir, name);
      const backup = path.join(old, name);
      await fs.rename(target, backup);
      undo.push(() => fs.rename(backup, target));
    }
    for (const artifact of o.artifacts) {
      undo.push(await placeArtifact({ slug: o.slug, name: artifact.name, from: path.join(temp, 'new', artifact.name), dir, backup: path.join(old, artifact.name) }));
    }
    // A name this call reports must be an entry of its own.
    const entries = new Set(await fs.readdir(dir));
    const merged = o.artifacts.find((artifact) => !entries.has(artifact.name));
    if (merged !== undefined) throw new KiError(sameFileMessage(merged.name, o.slug));
    await writeFileAtomic(ctx, { target: path.join(o.itemDir, 'metadata.json'), text: o.metadataText });
  } catch (error) {
    const notUndone: unknown[] = [];
    for (const step of undo.reverse()) await step().catch((undoError: unknown) => notUndone.push(undoError));
    if (notUndone.length === 0) throw error;
    let kept = path.join(ctx.home, `${KEPT_PREFIX}${o.slug}.${randomUUID().slice(0, 8)}`);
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

/**
 * Refuses, before anything is written, an artifact that would land on a different existing file of the item (a
 * name that differs only in letter case or accent form), or on something that is not a regular file. The name key
 * is asked first, then the file system itself, which knows the pairs the key does not.
 */
async function checkArtifactTargets(ctx: StoreContext, { slug, artifacts }: { slug: string; artifacts: KiArtifact[] }): Promise<void> {
  const dir = path.join(ctx.home, slug, 'artifacts');
  const st = await fs.lstat(dir).catch(() => undefined);
  if (st === undefined || !st.isDirectory()) return;
  const existing = await fs.readdir(dir, { withFileTypes: true });
  for (const artifact of artifacts) {
    const twin = existing.find((entry) => entry.name !== artifact.name && ctx.nameKey(entry.name) === ctx.nameKey(artifact.name));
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
async function createWhole(ctx: StoreContext, o: { itemDir: string; metadataText: string; artifacts: KiArtifact[] }): Promise<boolean> {
  const temp = path.join(ctx.home, `${TEMP_PREFIX}${randomUUID()}`);
  try {
    await stageArtifacts(path.join(temp, 'artifacts'), o.artifacts);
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
async function placeArtifact(o: { slug: string; name: string; from: string; dir: string; backup: string }): Promise<() => Promise<void>> {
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
async function stageArtifacts(dir: string, artifacts: KiArtifact[]): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  for (const artifact of artifacts) await fs.writeFile(path.join(dir, artifact.name), artifact.content);
  if ((await fs.readdir(dir)).length !== artifacts.length) {
    throw new KiError('Two of the artifact names are the same file on this file system, so nothing was written. Use names that differ more.');
  }
}

/**
 * Writes a temp file in the store root, then renames it over `target`. A rename replaces a file in one step, so a
 * reader sees the old text or the new one. The temp name is new each time (`wx` refuses one that is there).
 */
export async function writeFileAtomic(ctx: StoreContext, { target, text }: { target: string; text: string }): Promise<void> {
  const temp = path.join(ctx.home, `${TEMP_PREFIX}${randomUUID()}`);
  try {
    await fs.writeFile(temp, text, { flag: 'wx' });
    await fs.rename(temp, target);
  } catch (error) {
    await fs.rm(temp, { force: true });
    throw error;
  }
}
